import type { CapabilityTool } from "@/lib/capabilities/tool";
import { defineV3Tool } from "@/lib/capabilities/registry";
import { TERMINAL_FS_ACTIONS } from "./terminal-fs";
import { TERMINAL_EXEC_ACTIONS } from "./terminal-exec";

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const bool = (description: string) => ({ type: "boolean", description });

export const V3_TERMINAL_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_terminal",
  title: "MSO Terminal & Files",
  // ChatGPT passes a conversation file only to parameters listed here; the
  // legacy fs_upload_file bridge carried it, and the upload action needs it too.
  meta: { "openai/fileParams": ["file"] },
  description:
    "Consolidated terminal and filesystem capability for one runtime. Use for directory listing, reading, writing, editing, copying, moving, deleting, metadata, glob and content search, guarded uploads and exports, disk usage, shell execution, bounded background jobs, and interactive PTY sessions. Filesystem changes stay inside configured roots; execute and PTY actions require exec scope, reject mismatched targets, and never grant admin privilege via arguments.",
  category: "terminal",
  properties: {
    path: str("File or directory path inside configured roots."),
    from: str("Source path for copy or move."),
    to: str("Destination path for copy or move."),
    source: str("Source path alias for copy or move."),
    destination: str("Destination path alias for copy or move."),
    content: str("Text content for write."),
    query: str("Search fragment or fallback pattern."),
    pattern: str("Glob or regular expression pattern."),
    root: str("Search root directory."),
    glob: str("Optional glob filter for grep."),
    max_matches: num("Maximum grep matches."),
    max_results: num("Maximum glob results."),
    case_sensitive: bool("Case-sensitive grep match."),
    old_string: str("Exact text to replace for edit."),
    new_string: str("Replacement text for edit."),
    replace_all: bool("Replace all edit matches."),
    dry_run: bool("Preview edit without writing."),
    expected_sha256: str("Optional SHA-256 concurrency guard."),
    includeHidden: bool("Include dotfiles when listing."),
    file: { type: "object", description: "Provider file reference for upload." },
    dest: str("Destination directory for upload."),
    filename: str("Optional safe upload basename."),
    conflict: str("Upload conflict policy: error, rename or replace."),
    command: str("Shell command line for execute or job.start."),
    cwd: str("Working directory for commands or PTY open."),
    cols: num("Terminal columns for PTY open."),
    rows: num("Terminal rows for PTY open."),
    target: str("Target selector. Defaults to local; must match this runtime."),
    privilege: str("Privilege selector. Only user is accepted; admin is always refused."),
    timeout_ms: num("Shorter execute timeout in milliseconds. The limit is 30000."),
    timeoutMs: num("Alias for timeout_ms."),
    job_id: str("Identifier for job.status or job.cancel."),
    id: str("Job or PTY session identifier alias."),
    session_id: str("Identifier for PTY write, read or close."),
    sessionId: str("PTY session identifier alias."),
    input: str("Input text or bytes for PTY write."),
    data: str("Input alias for PTY write."),
    max_bytes: num("Maximum PTY output bytes."),
    since_offset: num("Absolute PTY replay offset."),
  },
  actions: [...TERMINAL_FS_ACTIONS, ...TERMINAL_EXEC_ACTIONS],
});

export const V3_TERMINAL_TOOLS: CapabilityTool[] = [V3_TERMINAL_TOOL];
