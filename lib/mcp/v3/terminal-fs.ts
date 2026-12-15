import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import { V3ActionError } from "@/lib/capabilities/response";
import { fromLegacyTool, pickStr, stripV3ControlArgs } from "./legacy-delegate";

const str = (description: string) => ({ type: "string", description });
const bool = (description: string) => ({ type: "boolean", description });
const num = (description: string) => ({ type: "number", description });

const PATH = str("File or directory path.");
const FROM_TO_PROPS = { from: PATH, to: PATH, source: PATH, destination: PATH };
const copyMoveArgs = (id: string) => (args: Record<string, unknown>) => {
  const from = pickStr(args, "from", "source");
  const to = pickStr(args, "to", "destination");
  if (!from || !to) throw new V3ActionError("MISSING_ARGUMENT", `${id} needs { from, to }`, { protocolError: true });
  return { from, to };
};

export const TERMINAL_FS_ACTIONS: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "terminal.list",
    action: "list",
    legacyName: "fs_list",
    description: "List directory entries with names and types inside readable roots.",
    required: ["path"],
    properties: { path: PATH, includeHidden: bool("Include dotfiles. Default true.") },
  }),
  fromLegacyTool({
    id: "terminal.read",
    action: "read",
    legacyName: "fs_read",
    description: "Read one text file inside readable roots with byte count and SHA-256.",
    required: ["path"],
    properties: { path: PATH },
  }),
  fromLegacyTool({
    id: "terminal.write",
    action: "write",
    legacyName: "fs_write",
    description: "Create or overwrite a text file inside writable roots with optional hash guard.",
    required: ["path", "content"],
    properties: { path: PATH, content: str("File content."), expected_sha256: str("Optional SHA-256 guard.") },
  }),
  fromLegacyTool({
    id: "terminal.edit",
    action: "edit",
    legacyName: "fs_edit",
    description: "Replace exact text in one file inside writable roots and return a diff.",
    required: ["path"],
    properties: {
      path: PATH,
      old_string: str("Exact text to replace."),
      new_string: str("Replacement text."),
      replace_all: bool("Replace all matches."),
      expected_sha256: str("Optional SHA-256 guard."),
      dry_run: bool("Preview without writing."),
    },
  }),
  fromLegacyTool({
    id: "terminal.delete",
    action: "delete",
    legacyName: "fs_delete",
    description: "Permanently delete one file or directory inside writable roots.",
    required: ["path"],
    properties: { path: PATH },
  }),
  fromLegacyTool({
    id: "terminal.mkdir",
    action: "mkdir",
    legacyName: "fs_mkdir",
    description: "Create a directory and missing parents inside writable roots.",
    required: ["path"],
    properties: { path: PATH },
  }),
  fromLegacyTool({
    id: "terminal.copy",
    action: "copy",
    legacyName: "fs_copy",
    description: "Copy one file or directory. Accepts from/to or source/destination.",
    properties: FROM_TO_PROPS,
    mapArgs: copyMoveArgs("terminal.copy"),
  }),
  fromLegacyTool({
    id: "terminal.move",
    action: "move",
    legacyName: "fs_move",
    description: "Move or rename one file or directory. Accepts from/to or source/destination.",
    properties: FROM_TO_PROPS,
    mapArgs: copyMoveArgs("terminal.move"),
  }),
  fromLegacyTool({
    id: "terminal.stat",
    action: "stat",
    legacyName: "fs_stat",
    description: "Read bounded metadata such as kind, size and timestamps for one path.",
    required: ["path"],
    properties: { path: PATH },
  }),
  fromLegacyTool({
    id: "terminal.glob",
    action: "glob",
    legacyName: "fs_glob",
    description: "Find file paths matching a glob pattern under a readable directory.",
    properties: { pattern: str("Glob pattern."), query: str("Fallback pattern."), path: PATH, root: PATH, max_results: num("Maximum results.") },
    mapArgs: (args) => {
      const pattern = pickStr(args, "pattern", "query");
      if (!pattern) throw new V3ActionError("MISSING_ARGUMENT", "terminal.glob needs { pattern }", { protocolError: true });
      const path = pickStr(args, "path", "root");
      return { ...stripV3ControlArgs(args), pattern, ...(path ? { path } : {}) };
    },
  }),
  fromLegacyTool({
    id: "terminal.grep",
    action: "grep",
    legacyName: "fs_grep",
    description: "Search file contents by JavaScript regex inside readable roots. Accepts query for pattern.",
    properties: {
      pattern: str("JavaScript regular expression."),
      query: str("Fallback expression."),
      path: PATH,
      root: PATH,
      glob: str("Optional file filter."),
      max_matches: num("Maximum matches."),
      case_sensitive: bool("Case-sensitive match."),
    },
    mapArgs: (args) => {
      const pattern = pickStr(args, "pattern", "query");
      if (!pattern) throw new V3ActionError("MISSING_ARGUMENT", "terminal.grep needs { pattern } or { query }", { protocolError: true });
      const path = pickStr(args, "path", "root");
      return { ...stripV3ControlArgs(args), pattern, ...(path ? { path } : {}) };
    },
  }),
  fromLegacyTool({
    id: "terminal.search",
    action: "search",
    legacyName: "fs_search",
    description: "Find directories whose name contains a fragment under a readable root.",
    required: ["query"],
    properties: { query: str("Directory name fragment."), root: PATH, path: PATH },
    mapArgs: (args) => {
      const root = pickStr(args, "root", "path");
      return { ...stripV3ControlArgs(args), query: pickStr(args, "query"), ...(root ? { root } : {}) };
    },
  }),
  fromLegacyTool({
    id: "terminal.upload",
    action: "upload",
    legacyName: "fs_upload_file",
    description: "Import one validated provider file reference into writable roots.",
    properties: {
      file: { type: "object", description: "Provider file reference." },
      dest: str("Existing destination directory."),
      filename: str("Optional safe basename."),
      conflict: str("Conflict policy: error, rename or replace."),
      expected_sha256: str("SHA-256 required for replace."),
    },
  }),
  fromLegacyTool({
    id: "terminal.export",
    action: "export",
    legacyName: "fs_export_file",
    description: "Export original bytes of one readable file as an owner-bound resource.",
    required: ["path"],
    properties: { path: PATH },
  }),
  fromLegacyTool({
    id: "terminal.usage",
    action: "usage",
    legacyName: "fs_usage",
    description: "Report disk total, used and free bytes for a readable path.",
    properties: { path: PATH },
  }),
];
