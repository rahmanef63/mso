import { createHash } from "node:crypto";
import type { SkillMarketRow, SkillMarketState } from "@/lib/contracts/skill-market";

export type ListedSkill = Omit<SkillMarketRow, "revision" | "canInstall" | "canRemove">;
export type Installation = {
  ino: number;
  mtimeMs: number;
  mode: number;
  names?: readonly string[];
  body?: string | null;
  raw?: string | null;
};

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export function hasMarketFiles(names: readonly string[]) {
  return names.length === 2 && names.includes("SKILL.md") && names.includes(".mso-market.json");
}

// GET and the locked POST recheck each capture their own exact catalog text.
// Never cache across calls or reserialize JSON. These bytes and JS number
// formatting are part of revisions already held by clients.
export function marketProjection(catalog: string) {
  const catalogDigest = sha(catalog);
  return (row: ListedSkill, target: Installation | null): SkillMarketRow => {
    let state: SkillMarketState = "not-installed", signature = "absent";
    if (target) {
      const { ino, mtimeMs, mode, names, body, raw } = target;
      state = "conflict";
      signature = `${ino}:${mtimeMs}:${mode}`;
      if (names) {
        signature += ":" + [...names].sort().join(",");
        if (hasMarketFiles(names)) {
          signature += ":" + sha((body ?? "") + "\0" + (raw ?? ""));
          let marker;
          try { marker = JSON.parse(raw ?? "null"); } catch { marker = null; }
          if (body && marker?.id === row.id && typeof marker.sha256 === "string") {
            state = sha(body) !== marker.sha256 ? "modified" : row.state === "installed" ? "installed" : "update-available";
          }
        }
      }
    }
    return {
      ...row, state, revision: sha(JSON.stringify([row.id, row.version, catalogDigest, state, signature])),
      canInstall: state === "not-installed" || state === "update-available",
      canRemove: state === "installed" || state === "update-available",
    };
  };
}
