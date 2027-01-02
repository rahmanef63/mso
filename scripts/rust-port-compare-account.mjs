#!/usr/bin/env node
// The GET projection only, using disposable JSON. No account updates.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signed } from "./lib/rust-port-home.mjs";
import { checkReads } from "./lib/rust-port-read-check.mjs";

const path = "/api/auth/account", viewer = signed(3);
const get = [path, viewer, 200];
const corrupt = [path, viewer, 500, "GET", "corrupt"];
const marker = "account";
await checkReads(marker, {}, () => ({
  cases: [get, [path, {}, 401, "GET", "unauthorized"], [path, signed(4), 401],
    [path + "/?test", signed(2), 200], [path, signed(1), 200], [path, viewer, 200, "HEAD"],
    [path, { "Sec-Fetch-Site": "same-origin" }, 405, "PATCH"],
    [path, { "Sec-Fetch-Site": "cross-site" }, 403, "DELETE"]],
  unported: [[path, "POST"], [path + "/", "POST"], [path + "/icon", "GET"]],
  fallback: 0,
}));
const profile = (icon, name = "   A   B  ") => JSON.stringify({ extra: "discard", icon, name });
const preset = { type: "preset", id: "shield", extra: "discard" };
const library = value => ({ type: "library", value });
const src = "data:image/gif;base64," + Buffer.from("GIF89a0123456789").toString("base64");
for (const [data, test] of [
  [profile(preset), get],
  [profile(library("phosphor:Star?c=0A00bf"), "😀".repeat(20)), get],
  [profile(library("emoji:🌱")), get],
  [profile({ type: "image", src }), get],
  [profile({ type: "image", src: src.replace("gif", "png") }), corrupt],
  [profile(library("lucide:__proto__")), corrupt],
  [profile(preset, "A\tB"), corrupt],
  [profile(preset, "😀".repeat(21)), corrupt],
  [profile({ type: "preset", id: "unknown" }), corrupt],
  ["{", corrupt], ["[]", corrupt], [null, corrupt],
]) {
  await checkReads(marker, { OS_ACCOUNT_STORE: "~/profile.json" }, home => {
    const file = join(home, "profile.json");
    if (data === null) mkdirSync(file);
    else writeFileSync(file, data);
    return { cases: [test, [path, {}, 401, "GET", "unauthorized"]] };
  });
}
await checkReads(marker, { NEXT_PUBLIC_OS_DEMO: "1" }, () => ({
  cases: [[path, {}, 403, "GET", "demo"], [path, signed(1), 403, "GET", "demo"]],
}));
