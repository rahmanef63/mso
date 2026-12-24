import { clampNumber } from "./image-editor-doc-utils.ts";
import type { CropRect, DocTransform, EditorDocument, EditorLayer, ImageLayer, Point, TextLayer } from "./image-editor-types.ts";

export type LayerCorner = "nw" | "ne" | "sw" | "se";
const MIN_SIDE = 8;

let measureCtx: CanvasRenderingContext2D | null | undefined;

function textWidth(layer: TextLayer): number {
  const lines = layer.text.split("\n");
  if (measureCtx === undefined && typeof document !== "undefined") measureCtx = document.createElement("canvas").getContext("2d");
  if (!measureCtx) return Math.max(48, Math.max(...lines.map((line) => line.length)) * layer.fontSize * 0.62);
  const ctx = measureCtx;
  ctx.font = textFont(layer);
  return Math.max(MIN_SIDE, ...lines.map((line) => ctx.measureText(line).width));
}

export function textFont(layer: TextLayer): string {
  return `${layer.fontWeight} ${layer.fontSize}px system-ui, -apple-system, sans-serif`;
}

/** The layer's box in document pixels, or null for a drawing, which has no box of its own. */
export function layerBounds(layer: EditorLayer): CropRect | null {
  if (layer.kind === "drawing") return null;
  if (layer.kind === "text") {
    return { x: layer.x, y: layer.y, width: textWidth(layer), height: layer.text.split("\n").length * layer.fontSize * 1.25 };
  }
  return {
    x: Math.min(layer.x, layer.x + layer.width), y: Math.min(layer.y, layer.y + layer.height),
    width: Math.abs(layer.width), height: Math.abs(layer.height),
  };
}

/** The opened photo fills the canvas at the bottom of the stack. Dragging on it must not shift the whole picture. */
export function isBackdrop(doc: EditorDocument, layer: EditorLayer): boolean {
  return layer.kind === "image" && doc.layers[0]?.id === layer.id
    && layer.x === 0 && layer.y === 0 && layer.width === doc.width && layer.height === doc.height;
}

export function cornerPoint(box: CropRect, corner: LayerCorner): Point {
  return {
    x: corner === "nw" || corner === "sw" ? box.x : box.x + box.width,
    y: corner === "nw" || corner === "ne" ? box.y : box.y + box.height,
  };
}

const OPPOSITE: Record<LayerCorner, LayerCorner> = { nw: "se", ne: "sw", sw: "ne", se: "nw" };

/** Drags one corner to a point while the opposite corner stays put. Text scales its font, so it always keeps its ratio. */
export function resizeLayer<T extends EditorLayer>(layer: T, corner: LayerCorner, to: Point, keepRatio: boolean): T {
  const box = layerBounds(layer);
  if (!box || layer.kind === "drawing") return layer;
  const anchor = cornerPoint(box, OPPOSITE[corner]);
  const west = corner === "nw" || corner === "sw", north = corner === "nw" || corner === "ne";
  let width = Math.max(MIN_SIDE, west ? anchor.x - to.x : to.x - anchor.x);
  let height = Math.max(MIN_SIDE, north ? anchor.y - to.y : to.y - anchor.y);
  if ((keepRatio || layer.kind === "text") && box.width > 0 && box.height > 0) {
    let scale = Math.max(width / box.width, height / box.height);
    if (layer.kind === "text") scale = clampNumber(Math.round(layer.fontSize * scale), MIN_SIDE, 1000) / layer.fontSize;
    width = box.width * scale;
    height = box.height * scale;
  }
  const x = west ? anchor.x - width : anchor.x, y = north ? anchor.y - height : anchor.y;
  if (layer.kind === "text") return { ...layer, x, y, fontSize: Math.round(layer.fontSize * (height / box.height)) };
  // A line or arrow drawn leftwards or upwards has a negative size. Keep its direction.
  const flipX = layer.width < 0, flipY = layer.height < 0;
  return {
    ...layer, x: flipX ? x + width : x, y: flipY ? y + height : y,
    width: flipX ? -width : width, height: flipY ? -height : height,
  };
}

/** Inverse of stagePointToDocPoint: where a document point lands on the rotated or flipped stage. */
export function docPointToStagePoint(pt: Point, docWidth: number, docHeight: number, transform: DocTransform): Point {
  const cx = (pt.x - docWidth / 2) * (transform.flipH ? -1 : 1);
  const cy = (pt.y - docHeight / 2) * (transform.flipV ? -1 : 1);
  const rad = (transform.rotateDeg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const quarter = transform.rotateDeg === 90 || transform.rotateDeg === 270;
  return {
    x: cx * cos - cy * sin + (quarter ? docHeight : docWidth) / 2,
    y: cx * sin + cy * cos + (quarter ? docWidth : docHeight) / 2,
  };
}

/** Centres a new picture on the canvas, shrunk to fit with a margin so its corners can be grabbed. */
export function placedImage(doc: EditorDocument, id: string, src: string, name: string, width: number, height: number): ImageLayer {
  const scale = Math.min(1, (doc.width * 0.8) / width, (doc.height * 0.8) / height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  return {
    id, name, kind: "image", visible: true, opacity: 1, src,
    x: Math.round((doc.width - w) / 2), y: Math.round((doc.height - h) / 2), width: w, height: h,
  };
}
