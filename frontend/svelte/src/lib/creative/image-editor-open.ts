import { classifyMediaKind, resolveRawMediaUrl } from "../media/media-api.ts";
import { fileNameOf } from "../media/media-format.ts";
import type { ImageEditorSession } from "./image-editor-session.svelte.ts";
import { buildAspectCropRect, createImageDocument, type EditorDocument } from "./image-editor-state.ts";

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image failed to decode."));
    img.src = url;
  });
}

type ImageOpenState = Pick<ImageEditorSession, "setNotice" | "imageMap" | "pathInput" | "selectedLayerId" | "cropRect" | "cropAspect">;

export function createImageOpener(session: ImageOpenState, commit: (document: EditorDocument) => void) {
  let openGeneration = 0;

  async function openPath(rawPath: string) {
    const request = ++openGeneration;
    const pathAtSubmit = session.pathInput;
    const path = rawPath.trim();
    if (!path) { session.setNotice("error", "Enter an image file path to open."); return; }
    if (classifyMediaKind(path) !== "image") {
      session.setNotice("error", "Choose a supported image file.");
      return;
    }
    let url: string;
    try {
      url = resolveRawMediaUrl(path);
    } catch {
      session.setNotice("error", "Could not resolve that host path.");
      return;
    }

    session.setNotice("pending", "Loading image from host...");
    try {
      const img = await loadHtmlImage(url);
      if (request !== openGeneration) return;
      const name = fileNameOf(path);
      const next = createImageDocument(url, img.naturalWidth, img.naturalHeight, name);
      session.imageMap = new Map(session.imageMap).set(url, img);
      commit(next);
      if (session.pathInput === pathAtSubmit) session.pathInput = path;
      session.selectedLayerId = next.layers[0]?.id ?? null;
      session.cropRect = buildAspectCropRect(next.width, next.height, session.cropAspect);
      session.setNotice("ok", `Opened ${name} (${next.width} × ${next.height}).`);
    } catch {
      if (request === openGeneration) session.setNotice("error", "Could not load image from host path.");
    }
  }

  return { openPath, cancelOpen: () => { openGeneration++; } };
}
