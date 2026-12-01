import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { IntegrationError } from "./identity";
import type { SnapshotTable, SnapshotInventory } from "@/lib/contracts/convex-snapshot";
export type { SnapshotTable, SnapshotInventory } from "@/lib/contracts/convex-snapshot";

export const SNAPSHOT_MAX_BYTES = 64 * 1024 * 1024;
const digest = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const invalid = () => new IntegrationError("invalid_convex_snapshot");

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => JSON.stringify(key) + ":" + canonical(item)).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Inspect bytes without extracting paths or returning documents/authentication material. */
export function inspectSnapshot(bytes: Buffer): SnapshotInventory {
  try {
    if (bytes.length < 22 || bytes.length > SNAPSHOT_MAX_BYTES) throw invalid();
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557) && bytes.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw invalid();
    if (end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length) throw invalid();
    const count = bytes.readUInt16LE(end + 10), directory = bytes.readUInt32LE(end + 16);
    if (bytes.readUInt32LE(end + 4) || bytes.readUInt16LE(end + 8) !== count || count === 65535 || count > 20000) throw invalid();
    let directoryEnd = end;
    // Convex's streaming writer emits this footer even for sub-megabyte exports.
    if (end >= 76 && bytes.readUInt32LE(end - 20) === 0x07064b50) {
      const position = bytes.readBigUInt64LE(end - 12);
      if (position > BigInt(end - 76)) throw invalid();
      const zip64 = Number(position);
      if (bytes.readUInt32LE(end - 16) || bytes.readUInt32LE(end - 4) !== 1 || bytes.readUInt32LE(zip64) !== 0x06064b50) throw invalid();
      if (bytes.readBigUInt64LE(zip64 + 4) !== 44n || zip64 + 56 !== end - 20 || bytes.readUInt32LE(zip64 + 16) || bytes.readUInt32LE(zip64 + 20)) throw invalid();
      if (bytes.readBigUInt64LE(zip64 + 24) !== BigInt(count) || bytes.readBigUInt64LE(zip64 + 32) !== BigInt(count)) throw invalid();
      if (bytes.readBigUInt64LE(zip64 + 40) !== BigInt(bytes.readUInt32LE(end + 12)) || bytes.readBigUInt64LE(zip64 + 48) !== BigInt(directory)) throw invalid();
      directoryEnd = zip64;
    }
    if (directory + bytes.readUInt32LE(end + 12) !== directoryEnd) throw invalid();
    const names = new Set<string>(), tables: SnapshotTable[] = [], fileHashes: string[] = [];
    let cursor = directory, expanded = 0, files = 0, rows = 0;
    for (let index = 0; index < count; index++) {
      if (bytes.readUInt32LE(cursor) !== 0x02014b50) throw invalid();
      const flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10);
      const crc = bytes.readUInt32LE(cursor + 16), length = bytes.readUInt16LE(cursor + 28);
      let compressed = bytes.readUInt32LE(cursor + 20), size = bytes.readUInt32LE(cursor + 24), offset = bytes.readUInt32LE(cursor + 42);
      const name = bytes.subarray(cursor + 46, cursor + 46 + length).toString("utf8");
      const extraEnd = cursor + 46 + length + bytes.readUInt16LE(cursor + 30);
      if (bytes.readUInt16LE(cursor + 34)) throw invalid();
      if ([compressed, size, offset].includes(0xffffffff)) {
        let found = false;
        for (let extra = cursor + 46 + length; extra + 4 <= extraEnd;) {
          const tag = bytes.readUInt16LE(extra), length = bytes.readUInt16LE(extra + 2), next = extra + 4 + length;
          if (next > extraEnd) throw invalid();
          if (tag === 1) {
            let value = extra + 4;
            const read = () => {
              if (value + 8 > next) throw invalid();
              const result = bytes.readBigUInt64LE(value); value += 8;
              if (result > BigInt(SNAPSHOT_MAX_BYTES)) throw invalid();
              return Number(result);
            };
            if (size === 0xffffffff) size = read();
            if (compressed === 0xffffffff) compressed = read();
            if (offset === 0xffffffff) offset = read();
            found = true; break;
          }
          extra = next;
        }
        if (!found) throw invalid();
      }
      cursor += 46 + length + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
      if (!name || names.has(name) || name.includes("\\") || name.includes("\0") || name.startsWith("/") || name.split("/").includes("..")) throw invalid();
      names.add(name);
      if (flags & 1 || ![0, 8].includes(method) || size > 32 * 1024 * 1024 || (expanded += size) > 128 * 1024 * 1024) throw invalid();
      if (offset + 30 > directory || bytes.readUInt32LE(offset) !== 0x04034b50) throw invalid();
      const localLength = bytes.readUInt16LE(offset + 26);
      if (bytes.subarray(offset + 30, offset + 30 + localLength).toString("utf8") !== name) throw invalid();
      const start = offset + 30 + localLength + bytes.readUInt16LE(offset + 28);
      if (start + compressed > directory) throw invalid();
      const packed = bytes.subarray(start, start + compressed);
      const data = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: 32 * 1024 * 1024 });
      if (data.length !== size || crc32(data) !== crc) throw invalid();
      if (name.endsWith("/documents.jsonl")) {
        const table = name.slice(0, -"/documents.jsonl".length);
        if (table.split("/").at(-1) === "_tables") continue;
        const documents: string[] = [], ids: string[] = [];
        for (const line of data.toString("utf8").split("\n")) {
          if (!line.trim()) continue;
          const row: unknown = JSON.parse(line);
          if (!row || typeof row !== "object" || Array.isArray(row) || typeof (row as Record<string, unknown>)._id !== "string") throw invalid();
          ids.push((row as { _id: string })._id); documents.push(canonical(row));
          if (++rows > 500000) throw invalid();
        }
        if (new Set(ids).size !== ids.length) throw invalid();
        tables.push({ name: table, rows: ids.length, idsSha256: digest(ids.sort().join("\n")), contentSha256: digest(documents.sort().join("\n")) });
      } else if (!name.endsWith("/") && /(?:^|\/)_storage\//.test(name)) {
        files++; fileHashes.push(name + ":" + digest(data));
      } else if (!name.endsWith("/") && name !== "README.md" && !name.endsWith("/generated_schema.jsonl")) throw invalid();
    }
    if (cursor !== directoryEnd || !names.has("_tables/documents.jsonl")) throw invalid();
    return { tables: tables.sort((a, b) => a.name.localeCompare(b.name)), files, filesSha256: digest(fileHashes.sort().join("\n")), rows };
  } catch { throw invalid(); }
}
