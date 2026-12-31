export { marqueeSelect } from "../shell/marquee-select.ts";
export { fileDrop } from "../shell/file-drag.ts";
import { startFileDrag, type FileDragEntry, type FileDropOptions } from "../shell/file-drag.ts";

const nameOf = (row: HTMLElement) => row.dataset.entryRow ?? row.dataset.entryName ?? "";
const entryOf = (row: HTMLElement): FileDragEntry => ({ name: nameOf(row), kind: row.dataset.entryKind === "dir" ? "dir" : "file" });

/** One dragstart handler for the rows of every view and pane. A selected row takes its whole selection along. */
export function dragEntries(event: DragEvent, selected: ReadonlySet<string>, selectNames: (names: string[]) => void): void {
  const row = (event.target as Element).closest?.<HTMLElement>("[data-entry-dir]");
  const dirPath = row?.dataset.entryDir;
  if (!row || !dirPath) return;
  const own = entryOf(row), split = row.closest("[data-split-pane]");
  const rows = [...(split ?? row.closest(".entry-pane"))?.querySelectorAll<HTMLElement>("[data-entry-row]") ?? []];
  const picked = split ? new Set(rows.filter((el) => el.classList.contains("selected")).map(nameOf)) : selected;
  if (!row.dataset.entryRow || !picked.has(own.name)) {
    if (!split) selectNames(row.dataset.entryRow ? [own.name] : []);
    startFileDrag(event, { dirPath, entries: [own] });
    return;
  }
  // Rows scrolled out of a long list are not mounted; their kind only labels the Drop Zone chip.
  const kinds = new Map(rows.map((el) => [nameOf(el), entryOf(el).kind]));
  startFileDrag(event, { dirPath, entries: [...picked].map((name) => ({ name, kind: kinds.get(name) ?? "file" })) });
}

/** A drag within MSO transfers names between panes. Only external files use the upload preview. */
export function dropEntries(
  transfer: (mode: "copy" | "move", source: string, names: string[], dest: string) => void,
  onUpload: FileDropOptions["onUpload"],
  onUploadTarget: FileDropOptions["onUploadTarget"],
): FileDropOptions {
  return {
    onFiles: (drag, dest, mode) => transfer(mode, drag.dirPath, drag.entries.map((entry) => entry.name), dest),
    onUpload,
    onUploadTarget,
  };
}

/** The date, type and size cells sit beside the row's button in some views. A click there means the same thing. */
export function forwardRowClick(node: HTMLElement) {
  const click = (event: MouseEvent) => {
    const target = event.target as Element;
    const row = target.closest<HTMLElement>("[data-entry-row]");
    if (!row || target.closest("button, a, input, label, form")) return;
    const open = row.querySelector<HTMLElement>("[data-entry-open], .split-entry-btn, .icon-open");
    const { detail, ctrlKey, metaKey, shiftKey } = event;
    if (detail > 0) open?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail, ctrlKey, metaKey, shiftKey }));
  };
  node.addEventListener("click", click);
  return { destroy: () => node.removeEventListener("click", click) };
}
