import { classifyMediaKind, resolveRawMediaUrl } from "../media/media-api.ts";
import { fileNameOf } from "../media/media-format.ts";
import type { ImageEditorSession } from "./image-editor-session.svelte.ts";
import { placedImage } from "./image-editor-resize.ts";
import { buildAspectCropRect, createId, createImageDocument, type EditorDocument, type ImageLayer } from "./image-editor-state.ts";

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image failed to decode."));
    img.src = url;
  });
}

type ImageOpenState = Pick<ImageEditorSession, "setNotice" | "imageMap" | "pathInput" | "selectedLayerId" | "cropRect" | "cropAspect"> & Partial<Pick<ImageEditorSession, "doc">>;

export function createImageOpener(
  session: ImageOpenState, commit: (document: EditorDocument) => void, place?: (layer: ImageLayer) => void,
) {
  let openGeneration = 0;

  async function load(rawPath: string, asLayer: boolean) {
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
      session.imageMap = new Map(session.imageMap).set(url, img);
      if (asLayer && session.doc && place) {
        const layer = placedImage(session.doc, createId("img"), url, name, img.naturalWidth, img.naturalHeight);
        place(layer);
        session.selectedLayerId = layer.id;
        session.setNotice("ok", `Added ${name} as a layer. Drag it to move, drag a corner to resize.`);
        return;
      }
      const next = createImageDocument(url, img.naturalWidth, img.naturalHeight, name);
      commit(next);
      if (session.pathInput === pathAtSubmit) session.pathInput = path;
      session.selectedLayerId = next.layers[0]?.id ?? null;
      session.cropRect = buildAspectCropRect(next.width, next.height, session.cropAspect);
      session.setNotice("ok", `Opened ${name} (${next.width} × ${next.height}).`);
    } catch {
      if (request === openGeneration) session.setNotice("error", "Could not load image from host path.");
    }
  }

  const openPath = (path: string) => load(path, false);
  const placePath = (path: string) => load(path, true);
  return { openPath, placePath, cancelOpen: () => { openGeneration++; } };
}
