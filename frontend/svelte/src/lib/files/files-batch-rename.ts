import { validateEntryName } from "./files-path-utils.ts";

export type BatchRenameMode = "find" | "prefix" | "suffix" | "number";
export type BatchRenameIssue = "ok" | "invalid" | "collision";

export type BatchRenameSpec = {
  mode: BatchRenameMode;
  findText: string;
  replaceText: string;
  caseSensitive: boolean;
  affix: string;
  keepExtension: boolean;
  baseName: string;
  startIndex: number;
  padWidth: number;
  separator: string;
};

export type BatchRenameRow = {
  from: string;
  to: string;
  changed: boolean;
  issue: BatchRenameIssue;
  reason?: string;
};

export type RenameStep = {
  from: string;
  to: string;
};

export function defaultBatchRenameSpec(): BatchRenameSpec {
  return {
    mode: "find",
    findText: "",
    replaceText: "",
    caseSensitive: false,
    affix: "",
    keepExtension: true,
    baseName: "item",
    startIndex: 1,
    padWidth: 2,
    separator: "-",
  };
}

export function splitStemAndExt(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return { stem: name, ext: "" };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

function replaceLiteral(
  source: string,
  findText: string,
  replaceText: string,
  caseSensitive: boolean,
): string {
  if (!findText) return source;
  if (caseSensitive) return source.split(findText).join(replaceText);
  const lowerSrc = source.toLowerCase();
  const lowerFind = findText.toLowerCase();
  let out = "";
  let pos = 0;
  while (pos < source.length) {
    const idx = lowerSrc.indexOf(lowerFind, pos);
    if (idx === -1) {
      out += source.slice(pos);
      break;
    }
    out += source.slice(pos, idx) + replaceText;
    pos = idx + findText.length;
  }
  return out;
}

function proposedName(name: string, index: number, spec: BatchRenameSpec): string {
  if (spec.mode === "find") {
    return replaceLiteral(name, spec.findText, spec.replaceText, spec.caseSensitive);
  }
  if (spec.mode === "prefix") {
    return `${spec.affix}${name}`;
  }
  if (spec.mode === "suffix") {
    if (!spec.keepExtension) return `${name}${spec.affix}`;
    const { stem, ext } = splitStemAndExt(name);
    return `${stem}${spec.affix}${ext}`;
  }
  const start = Number.isFinite(spec.startIndex) ? Math.max(0, Math.trunc(spec.startIndex)) : 1;
  const width = Number.isFinite(spec.padWidth) ? Math.max(1, Math.min(6, Math.trunc(spec.padWidth))) : 2;
  const num = String(start + index).padStart(width, "0");
  const { stem, ext } = splitStemAndExt(name);
  const base = spec.baseName.trim() || stem;
  const suffixExt = spec.keepExtension ? ext : "";
  return `${base}${spec.separator}${num}${suffixExt}`;
}

export function computeBatchRenamePlan(
  selectedNames: readonly string[],
  allDirectoryNames: readonly string[],
  spec: BatchRenameSpec,
): BatchRenameRow[] {
  const selectedSet = new Set(selectedNames);
  const occupied = new Set(allDirectoryNames.filter((n) => !selectedSet.has(n)));
  const targets = selectedNames.map((from, idx) => proposedName(from, idx, spec));
  const counts = new Map<string, number>();
  for (const to of targets) counts.set(to, (counts.get(to) ?? 0) + 1);

  return selectedNames.map((from, idx) => {
    const to = targets[idx];
    const err = validateEntryName(to, "New name");
    if (err) return { from, to, changed: from !== to, issue: "invalid", reason: err };
    if ((counts.get(to) ?? 0) > 1) {
      return { from, to, changed: from !== to, issue: "collision", reason: "Duplicate target name in batch" };
    }
    if (occupied.has(to)) {
      return { from, to, changed: from !== to, issue: "collision", reason: "Target already exists in folder" };
    }
    return { from, to, changed: from !== to, issue: "ok" };
  });
}

export function canApplyBatchRename(rows: readonly BatchRenameRow[]): boolean {
  return rows.some((r) => r.changed) && rows.every((r) => r.issue === "ok");
}

/**
 * Orders rename operations safely when target names overlap with other source names
 * (e.g. a->b, b->c or swap a<->b), inserting a unique temporary name to break cycles.
 */
export function buildSafeRenameSteps(
  rows: readonly BatchRenameRow[],
  existingNames: readonly string[],
): RenameStep[] {
  const pending = new Map<string, string>();
  for (const row of rows) {
    if (row.issue === "ok" && row.changed) pending.set(row.from, row.to);
  }
  const taken = new Set<string>([...existingNames, ...pending.keys(), ...pending.values()]);
  const steps: RenameStep[] = [];
  let tmpSeq = 0;

  const allocTemp = (seed: string): string => {
    let candidate = "";
    do {
      tmpSeq += 1;
      candidate = `.mso-rename-tmp-${tmpSeq}-${seed.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    } while (taken.has(candidate));
    taken.add(candidate);
    return candidate;
  };

  while (pending.size > 0) {
    let progressed = false;
    for (const [from, to] of [...pending.entries()]) {
      if (!pending.has(to)) {
        steps.push({ from, to });
        pending.delete(from);
        progressed = true;
      }
    }
    if (!progressed) {
      const [cycleFrom, cycleTo] = pending.entries().next().value as [string, string];
      const tempName = allocTemp(cycleFrom);
      steps.push({ from: cycleFrom, to: tempName });
      pending.delete(cycleFrom);
      pending.set(tempName, cycleTo);
    }
  }
  return steps;
}
