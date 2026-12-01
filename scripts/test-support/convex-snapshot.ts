import { deflateRawSync } from "node:zlib";

function crc32(bytes: Buffer) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = value >>> 1 ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

export function zip(entries: [string, string][], compressed = false, zip64 = false) {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [filename, text] of entries) {
    const name = Buffer.from(filename), data = Buffer.from(text), packed = compressed ? deflateRawSync(data) : data;
    const header = Buffer.alloc(30), directory = Buffer.alloc(46), crc = crc32(data);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4);
    header.writeUInt16LE(compressed ? 8 : 0, 8); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(packed.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26);
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(compressed ? 8 : 0, 10); directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(packed.length, 20); directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(name.length, 28); directory.writeUInt32LE(offset, 42);
    const extra = Buffer.alloc(zip64 ? 28 : 0);
    if (zip64) {
      extra.writeUInt16LE(1); extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(data.length), 4); extra.writeBigUInt64LE(BigInt(packed.length), 12); extra.writeBigUInt64LE(BigInt(offset), 20);
      directory.writeUInt16LE(extra.length, 30); directory.writeUInt32LE(0xffffffff, 20); directory.writeUInt32LE(0xffffffff, 24); directory.writeUInt32LE(0xffffffff, 42);
    }
    local.push(header, name, packed); central.push(directory, name, extra); offset += header.length + name.length + packed.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

export function zip64Footer(archive: Buffer) {
  const end = archive.subarray(-22), start = archive.length - 22;
  const footer = Buffer.alloc(56), locator = Buffer.alloc(20);
  footer.writeUInt32LE(0x06064b50); footer.writeBigUInt64LE(44n, 4);
  footer.writeBigUInt64LE(BigInt(end.readUInt16LE(8)), 24); footer.writeBigUInt64LE(BigInt(end.readUInt16LE(10)), 32);
  footer.writeBigUInt64LE(BigInt(end.readUInt32LE(12)), 40); footer.writeBigUInt64LE(BigInt(end.readUInt32LE(16)), 48);
  locator.writeUInt32LE(0x07064b50); locator.writeBigUInt64LE(BigInt(start), 8); locator.writeUInt32LE(1, 16);
  return Buffer.concat([archive.subarray(0, -22), footer, locator, end]);
}
