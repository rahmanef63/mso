// GET /api/v1/fs/raw for rust-port-compare-files.mjs. The baseline is Bun itself: the shell
// host never passed on `Range` and refused answers over 4 MB, so through it there is nothing to
// compare a part of a file or a video with. Refusals are also held against the forwarding host.
import { createHash } from "node:crypto";
import { closeSync, ftruncateSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import path from "node:path";
import { inProc } from "./rust-port-file-cases.mjs";
import { comparable, send } from "./rust-port-shadow.mjs";

const RAW = "/api/v1/fs/raw";
const MIB = 1024 * 1024;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const RANGES = ["bytes=0-0", "bytes=2-", "bytes=-3", "bytes=-30", "bytes=0-99", "bytes=9-9", "bytes=10-", "bytes=11-12", "bytes=5-4", "bytes=-0", "bytes=-", "bytes=", "bytes", "", " ", " bytes=1-2 ", "bytes=1-2 ", "bytes= 1-2", "bytes=1 -2",
  "bytes=0-1,3-4", "bytes=0-1, 3-4", "Bytes=1-2", "BYTES=1-2", "items=1-2", "bytes=+1-2", "bytes=1-+2", "bytes=1.5-2", "bytes=0x1-2", "bytes=01-02", "bytes=5-99999999999999999999999", "bytes=99999999999999999999999-", "bytes=-99999999999999999999999", "bytes=9007199254740993-", "bytes=1-2-3"];

export async function compareRaw({ ports, paths, at, nextReader, label, problems, rows }) {
  const file = (name) => `~/projects/media/${name}`;
  const url = (name, more = "") => `${RAW}?path=${encodeURIComponent(name)}${more}`;
  const handler = (reply) => reply.headers["x-mso-native-handler"] ?? "bun";
  const body = (reply) => (reply.body.length > 2000 ? `${reply.body.length}:${createHash("sha256").update(reply.body, "latin1").digest("hex")}` : reply.body);
  const facts = ({ status, headers }, text) => JSON.stringify([status, text, ...["content-type", "content-length", "content-range", "accept-ranges", "content-security-policy"].map((name) => headers[name] ?? null)]);

  async function compare(name, target, { headers = nextReader(), range, by = "fs_files", status } = {}) {
    const options = { headers: { ...headers, ...(range === undefined ? {} : { Range: range }) }, encoding: "latin1" };
    const [bun, rust, axum, viaBun] = await Promise.all([ports.bun, ports.viaRust, ports.server, ports.viaBun].map((port) => send(port, target, options)));
    const where = `[${label}] ${RAW} ${name}`;
    // The host adds the policy of the cockpit where Bun sets none, and always says how long an answer is.
    const seen = { ...rust, headers: { ...rust.headers } };
    if (!bun.headers["content-security-policy"]) delete seen.headers["content-security-policy"];
    if (!bun.headers["content-length"] && Number(rust.headers["content-length"]) === rust.body.length) delete seen.headers["content-length"];
    if (by === "bun") for (const reply of [bun, seen]) delete reply.headers["accept-ranges"];
    const [expected, actual] = [facts(bun, body(bun)), facts(seen, body(rust))];
    const same = expected === actual;
    if (!same) problems.push(`${where}\n  bun:  ${expected.slice(0, 500)}\n  rust: ${actual.slice(0, 500)}`);
    if (axum.status !== bun.status || body(axum) !== body(bun) || axum.headers["content-range"] !== bun.headers["content-range"]) problems.push(`${where}: mso-server answered ${facts(axum, body(axum)).slice(0, 300)}`);
    if (rust.headers["cache-control"] !== "no-store" || rust.headers["x-content-type-options"] !== "nosniff") problems.push(`${where}: missing protective headers ${JSON.stringify(rust.headers)}`);
    if (by !== "any" && handler(rust) !== by) problems.push(`${where}: expected ${by}, answered by ${handler(rust)}`);
    if (status && bun.status !== status) problems.push(`${where}: Bun answered ${bun.status}, so the case proves nothing`);
    if (bun.status >= 400 && range === undefined && bun.status !== 413) {
      if (comparable(viaBun) !== comparable(rust)) problems.push(`${where}: the forwarding host answered ${comparable(viaBun).slice(0, 500)}, the Rust host ${comparable(rust).slice(0, 500)}`);
    }
    rows.push({ settings: label, route: RAW, name, status: bun.status, reply: bun.status >= 400 ? bun.body : undefined, by: handler(rust) === "fs_files" ? "rust" : "bun", same });
  }

  mkdirSync(at("projects/media"), { recursive: true });
  const digits = Buffer.from("0123456789");
  for (const name of ["ten.bin", "a.svg", "A.SVG", "a.PnG", "a.html", "a.xml", "a.xhtml", "a.js", "a.css", "a.txt", "a.json", "a.pdf", "a.mp4", "a.svgz", "png", "a.png.html", "a.tar.gz", "a.", "a.jfif", "a.3gp", "héllo 🙂.webp"]) writeFileSync(path.join(at("projects/media"), name), digits);
  writeFileSync(at("projects/media/empty.mp4"), "");
  writeFileSync(at("projects/media/one.png"), PNG);
  const sparse = (name, size) => { const fd = openSync(at(`projects/media/${name}`), "w"); ftruncateSync(fd, size); closeSync(fd); };
  sparse("five.mp4", 5 * MIB + 3);
  sparse("limit.mp4", 32 * MIB);
  sparse("over.mp4", 32 * MIB + 1);

  for (const [name, value] of Object.entries(paths)) await compare(name, url(value), { by: inProc(value) ? "bun" : "fs_files" });
  for (const name of ["ten.bin", "a.svg", "A.SVG", "a.PnG", "a.html", "a.xml", "a.xhtml", "a.js", "a.css", "a.txt", "a.json", "a.pdf", "a.mp4", "a.svgz", "png", "a.png.html", "a.tar.gz", "a.", "a.jfif", "a.3gp", "héllo 🙂.webp", "one.png", "empty.mp4", "five.mp4", "limit.mp4"]) await compare(name, url(file(name)), { status: 200 });
  await compare("over the limit", url(file("over.mp4")), { status: 413 });
  for (const range of RANGES) {
    await compare(`range ${JSON.stringify(range)}`, url(file("ten.bin")), { range });
    await compare(`range ${JSON.stringify(range)} of nothing`, url(file("empty.mp4")), { range });
  }
  await compare("two range headers", url(file("ten.bin")), { range: ["bytes=0-1", "bytes=3-4"] });
  for (const range of ["bytes=0-", "bytes=1-", "bytes=-1", `bytes=${32 * MIB}-`, `bytes=${32 * MIB + 1}-`, "bytes=100-5000000"]) await compare(`range ${range} over the limit`, url(file("over.mp4")), { range });
  await compare("a range outside the roots", url("/etc/passwd"), { range: "bytes=0-1", status: 400 });
  await compare("a range of a key", url("~/projects/flat/server.pem"), { range: "bytes=0-1", status: 400 });
  await compare("a range of a folder", url("~/projects/app"), { range: "bytes=0-1", status: 400 });
  for (const query of ["", "?", "?path", "?path=", "?thumb=1", "?PATH=x"]) await compare(`query ${JSON.stringify(query)}`, RAW + query, { status: 400 });
  await compare("no cookie", url(file("ten.bin")), { headers: {}, status: 401 });
  await compare("no cookie and no path", RAW, { headers: {}, status: 401 });
  await compare("no cookie, with a range", url(file("ten.bin")), { headers: {}, range: "bytes=0-1", status: 401 });

  // Thumbnails stay with Bun; a range asks for the file itself.
  await compare("thumbnail with a range", url(file("one.png"), "&thumb=1"), { range: "bytes=0-3", status: 206 });
  await compare("not a thumbnail", url(file("ten.bin"), "&thumb=0"), { status: 200 });
  for (const [name, more] of [["one.png", "&thumb=1"], ["one.png", "&thumb=1&w=64"], ["a.PnG", "&thumb=1"], ["ten.bin", "&thumb=1"], ["a.svg", "&thumb=1"]]) {
    const headers = nextReader();
    const [viaBun, viaRust] = await Promise.all([ports.viaBun, ports.viaRust].map((port) => send(port, url(file(name), more), { headers, encoding: "latin1" })));
    if (comparable(viaBun) !== comparable(viaRust) || handler(viaRust) !== "bun") problems.push(`[${label}] ${RAW} ${name}${more}: ${comparable(viaBun).slice(0, 300)} is not ${comparable(viaRust).slice(0, 300)}`);
    rows.push({ settings: label, route: RAW, name: `${name}${more}`, status: viaBun.status, by: "bun", same: comparable(viaBun) === comparable(viaRust) });
  }

  // Four open files for each device, and a place again once one is closed.
  for (const port of [ports.bun, ports.viaRust]) {
    const headers = nextReader();
    const open = await Promise.all([1, 2, 3, 4].map(() => new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: url(file("limit.mp4")), headers: { Host: "mso.example.com", ...headers } }, (reply) => { reply.on("error", () => {}); resolve({ req, status: reply.statusCode }); });
      req.on("error", reject);
      req.end();
    })));
    const statuses = open.map(({ status }) => status);
    for (const target of [url(file("ten.bin")), url(file("one.png"), "&thumb=1"), url("/etc/passwd")]) { const reply = await send(port, target, { headers }); statuses.push(reply.status, reply.body); }
    statuses.push((await send(port, url(file("ten.bin")), { headers: nextReader() })).status);
    for (const { req } of open) { req.removeAllListeners("error"); req.on("error", () => {}); req.destroy(); }
    let after = 0;
    for (let n = 0; n < 40 && after !== 200; n += 1) { await new Promise((resolve) => setTimeout(resolve, 50)); after = (await send(port, url(file("ten.bin")), { headers })).status; }
    const busy = [429, '{"error":"file_streams_busy"}'];
    const expected = JSON.stringify([200, 200, 200, 200, ...busy, ...busy, ...busy, 200, 200]);
    if (JSON.stringify([...statuses, after]) !== expected) problems.push(`[${label}] ${RAW} four open files on ${port === ports.bun ? "Bun" : "Rust"}: ${JSON.stringify([...statuses, after])}`);
  }
}
