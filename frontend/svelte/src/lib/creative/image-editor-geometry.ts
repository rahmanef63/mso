import type { CropRect, DocTransform, EditorDocument, Point } from "./image-editor-types.ts";

export function effectiveCanvasSize(doc: EditorDocument): { width: number; height: number } {
  const quarter = doc.transform.rotateDeg === 90 || doc.transform.rotateDeg === 270;
  return quarter ? { width: doc.height, height: doc.width } : { width: doc.width, height: doc.height };
}

export function stagePointToDocPoint(
  stagePt: Point,
  docWidth: number,
  docHeight: number,
  transform: DocTransform,
): Point {
  const quarter = transform.rotateDeg === 90 || transform.rotateDeg === 270;
  const effW = quarter ? docHeight : docWidth;
  const effH = quarter ? docWidth : docHeight;
  let cx = stagePt.x - effW / 2;
  let cy = stagePt.y - effH / 2;
  const rad = (-transform.rotateDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = cx * cos - cy * sin;
  const ry = cx * sin + cy * cos;
  cx = transform.flipH ? -rx : rx;
  cy = transform.flipV ? -ry : ry;
  return { x: cx + docWidth / 2, y: cy + docHeight / 2 };
}

export function stageRectToDocRect(rect: CropRect, doc: EditorDocument): CropRect {
  const a = stagePointToDocPoint({ x: rect.x, y: rect.y }, doc.width, doc.height, doc.transform);
  const b = stagePointToDocPoint(
    { x: rect.x + rect.width, y: rect.y + rect.height }, doc.width, doc.height, doc.transform,
  );
  return {
    x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y),
  };
}

export type CropHandle = "move" | "nw" | "ne" | "sw" | "se";

/** Moves or resizes a crop. A corner drag keeps the opposite corner fixed, with or without a ratio. */
export function dragCropRect(
  start: CropRect, handle: CropHandle, dx: number, dy: number, ratio: number | null,
  stageWidth: number, stageHeight: number,
): CropRect {
  const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  if (handle === "move") {
    return {
      ...start,
      x: Math.round(within(start.x + dx, 0, stageWidth - start.width)),
      y: Math.round(within(start.y + dy, 0, stageHeight - start.height)),
    };
  }
  const west = handle === "nw" || handle === "sw";
  const north = handle === "nw" || handle === "ne";
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  const maxW = west ? right : stageWidth - start.x;
  const maxH = north ? bottom : stageHeight - start.y;
  let width = within(start.width + (west ? -dx : dx), Math.min(16, maxW), maxW);
  let height = within(start.height + (north ? -dy : dy), Math.min(16, maxH), maxH);
  if (ratio !== null) {
    width = Math.min(Math.max(width, 16 * ratio), maxW, maxH * ratio);
    height = width / ratio;
  }
  width = Math.round(width);
  height = Math.round(height);
  return { x: west ? right - width : start.x, y: north ? bottom - height : start.y, width, height };
}
