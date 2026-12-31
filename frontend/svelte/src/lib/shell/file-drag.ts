/** Host files dragged between MSO windows. The payload type predates this module: Drop Zone reads it too. */
export const FILE_DRAG_TYPE = "application/x-mso-files";

export type FileDragEntry = { name: string; kind: "file" | "dir" };
export type FileDrag = { dirPath: string; entries: FileDragEntry[] };

const join = (dir: string, name: string) => `${dir.replace(/\/+$/, "")}/${name}`;
export const fileDragPaths = (drag: FileDrag): string[] => drag.entries.map((entry) => join(drag.dirPath, entry.name));

// getData() is empty until the drop, so a hover needs the payload from here. It never leaves this page.
let current: FileDrag | null = null;
export const currentFileDrag = (): FileDrag | null => current;

export function startFileDrag(event: DragEvent, drag: FileDrag): void {
  const data = event.dataTransfer;
  if (!data || drag.entries.length === 0) return;
  data.effectAllowed = "copyMove";
  data.setData(FILE_DRAG_TYPE, JSON.stringify(drag));
  data.setData("text/plain", fileDragPaths(drag).join("\n"));
  current = drag;
  if (drag.entries.length > 1) {
    const ghost = document.createElement("div");
    ghost.className = "file-drag-count";
    ghost.textContent = `${drag.entries.length} items`;
    document.body.append(ghost);
    data.setDragImage(ghost, 12, 12);
    setTimeout(() => ghost.remove());
  }
  window.addEventListener("dragend", () => { current = null; }, { once: true });
}

export function readFileDrag(event: DragEvent): FileDrag | null {
  const raw = event.dataTransfer?.getData(FILE_DRAG_TYPE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FileDrag>;
    const entries = Array.isArray(parsed.entries) ? parsed.entries.filter((e) => typeof e?.name === "string" && e.name && !e.name.includes("/")) : [];
    return typeof parsed.dirPath === "string" && entries.length > 0 ? { dirPath: parsed.dirPath, entries } : null;
  } catch { return null; }
}

/** False for the folder the items are already in, and for a folder dropped into itself. */
export function canDropInto(drag: FileDrag, dest: string): boolean {
  const to = dest.replace(/\/+$/, "") || "/";
  if (to === (drag.dirPath.replace(/\/+$/, "") || "/")) return false;
  return !fileDragPaths(drag).some((path) => to === path || to.startsWith(`${path}/`));
}

export type FileDropOptions = {
  /** Called for host files. `dest` is the `data-drop-dir` under the pointer, or "" when the app takes files anywhere. */
  onFiles: (drag: FileDrag, dest: string, mode: "copy" | "move") => void;
  /** Called for files from the user's own computer dropped on a `data-drop-dir`. */
  onUpload?: (data: DataTransfer, dest: string) => void;
  /** Preview the same external upload destination that drop() will use. */
  onUploadTarget?: (dest: string | null, over?: DragEvent) => void;
  /** Accept anywhere in the node, without `data-drop-dir`. The files are read, never moved. */
  anywhere?: boolean;
  accepts?: (drag: FileDrag) => boolean;
};

export function fileDrop(node: HTMLElement, options: FileDropOptions) {
  let opts = options;
  let lit: HTMLElement | null = null;
  const light = (el: HTMLElement | null, over?: DragEvent) => {
    opts.onUploadTarget?.(over ? el?.dataset.dropDir ?? null : null, over);
    if (lit === el) return;
    lit?.classList.remove("is-drop-target");
    el?.classList.add("is-drop-target");
    lit = el;
  };
  function targetOf(event: DragEvent): HTMLElement | null {
    const types = event.dataTransfer?.types ?? [];
    const el = opts.anywhere ? node : (event.target as Element).closest<HTMLElement>("[data-drop-dir]");
    if (!el || !node.contains(el)) return null;
    if (types.includes(FILE_DRAG_TYPE)) {
      if (!current) return el; // Dragged from another MSO tab: checked again on drop.
      if (opts.accepts && !opts.accepts(current)) return null;
      return opts.anywhere || canDropInto(current, el.dataset.dropDir ?? "") ? el : null;
    }
    return opts.onUpload && types.includes("Files") ? el : null;
  }
  const modeOf = (event: DragEvent): "copy" | "move" => (opts.anywhere || event.ctrlKey || event.altKey ? "copy" : "move");

  function over(event: DragEvent) {
    const el = targetOf(event);
    const internal = event.dataTransfer?.types.includes(FILE_DRAG_TYPE);
    light(el, internal ? undefined : event);
    if (!el || !event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = internal ? modeOf(event) : "copy";
  }
  function leave(event: DragEvent) {
    if (!node.contains(event.relatedTarget as Node | null)) light(null);
  }
  function drop(event: DragEvent) {
    const el = targetOf(event), dest = el?.dataset.dropDir ?? "";
    light(null);
    if (!el || !event.dataTransfer) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer.types.includes(FILE_DRAG_TYPE)) {
      const drag = readFileDrag(event);
      if (drag && (opts.anywhere || canDropInto(drag, dest)) && (!opts.accepts || opts.accepts(drag))) opts.onFiles(drag, dest, modeOf(event));
    } else opts.onUpload?.(event.dataTransfer, dest);
  }
  node.addEventListener("dragover", over);
  node.addEventListener("dragleave", leave);
  node.addEventListener("drop", drop);
  return {
    update(next: FileDropOptions) { opts = next; },
    destroy() {
      light(null);
      node.removeEventListener("dragover", over);
      node.removeEventListener("dragleave", leave);
      node.removeEventListener("drop", drop);
    },
  };
}

/** Options for an app that opens dropped host files. Folders are left out: these apps take files. */
export function openDropped(open: (paths: string[]) => void, matches: (name: string) => boolean = () => true): FileDropOptions {
  const usable = (drag: FileDrag): FileDrag => ({ ...drag, entries: drag.entries.filter((e) => e.kind === "file" && matches(e.name)) });
  return { anywhere: true, accepts: (drag) => usable(drag).entries.length > 0, onFiles: (drag) => open(fileDragPaths(usable(drag))) };
}

/** Paths as shell words, with a trailing space so typing goes on. Names with control characters are left out. */
export function shellWords(paths: readonly string[]): string {
  return paths.filter((p) => !/[\u0000-\u001f\u007f]/.test(p)).map((p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`) + " ").join("");
}
