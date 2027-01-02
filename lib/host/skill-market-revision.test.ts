import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { marketProjection, type ListedSkill, type Installation } from "./skill-market-revision";

const row: ListedSkill = {
  id: "sample", version: "1", title: "Fixture", description: "", source: "local", security: "", state: "installed",
};
const stat = { ino: 42, mtimeMs: 1234.125, mode: 16832 };
const body = "sample\n";
const raw = JSON.stringify({ id: row.id, sha256: createHash("sha256").update(body).digest("hex") });
const pair = { ...stat, names: ["SKILL.md", ".mso-market.json"], body, raw };

// Frozen from the 6a700882 installation routine with fixed filesystem metadata.
const vectors: [string, Installation | null, ListedSkill["state"], string, boolean, boolean, string][] = [
  ["absent", null, "not-installed", "not-installed", true, false, "1394accd0143a30f134081ee4628225c3c0da581453ec0a9583b98bef7955c98"],
  ["non-directory", stat, "conflict", "conflict", false, false, "1132f0c9852cb3506702a4e0d54a957b3d8fefc06456fdd5f7a3bf317460e330"],
  ["empty", { ...stat, names: [] }, "conflict", "conflict", false, false, "735d918fd00cc087cfa0b3b7217fe9739cfd317cecb13d9f4694d90e6ff6bbd5"],
  ["extra files", { ...pair, names: [...pair.names, "ä", "a"] }, "conflict", "conflict", false, false, "ae325a9c901434a7ff3b988869c16be6f240fea731433dc6c37d79d2b134d4cd"],
  ["current", pair, "installed", "installed", false, true, "4b6f4aa488aa8a1adc5b6c2c5800f648a4b04b544de4c05b6a9a36b51489c5bd"],
  ["old managed version", pair, "modified", "update-available", true, true, "94c2aa8af96f90617d63af514b94ba062af302531c043bdae54354cf300a58e3"],
  ["edited", { ...pair, body: "other" }, "installed", "modified", false, false, "33f49bf18b636b696103ab6271d576be199203942e9834fca57b74e05ab75e8c"],
  ["invalid marker", { ...pair, raw: "{" }, "installed", "conflict", false, false, "d4b9126fa1e59139f0424f2944db08d95824c4edf18026bc0fcf15c1086c043b"],
  ["unreadable body", { ...pair, body: null }, "conflict", "conflict", false, false, "18033269923848c5f6151565b0701cbe6292e162d837863c9f4c623f3559d44b"],
];

it.each(vectors)("preserves the revision and permissions for %s", (_, target, listed, state, canInstall, canRemove, revision) => {
  const project = marketProjection("{}\n");
  expect(project({ ...row, state: listed }, target)).toEqual({ ...row, state, canInstall, canRemove, revision });
});
