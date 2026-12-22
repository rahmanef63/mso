import {
  CROP_ASPECTS, type CropAspect, type CropRect, type DrawStroke, type EditorDocument,
  type EditorLayer, type Point, type ShapeLayer,
} from "./image-editor-types.ts";
import { clampNumber, cloneDocument, createId } from "./image-editor-doc-utils.ts";
import { stageRectToDocRect } from "./image-editor-geometry.ts";
import { jsonClone } from "./json-clone.ts";

export function reorderLayer(layers: readonly EditorLayer[], id: string, delta: -1 | 1): EditorLayer[] {
  const idx = layers.findIndex((l) => l.id === id);
  if (idx < 0) return [...layers];
  const target = idx + delta;
  if (target < 0 || target >= layers.length) return [...layers];
  const next = [...layers];
  const [moved] = next.splice(idx, 1);
  if (moved) next.splice(target, 0, moved);
  return next;
}

/**
 * Move a layer to a new slot in the panel's display order (topmost row first, i.e. the reverse
 * of document order where the last layer paints on top). Returns the layers in document order,
 * which is exactly the z-order the canvas renderer uses.
 */
export function moveLayerToDisplayIndex(
  layers: readonly EditorLayer[],
  fromDisplay: number,
  toDisplay: number,
): EditorLayer[] {
  const unchanged = [...layers];
  const display = [...layers].reverse();
  if (!Number.isFinite(fromDisplay) || !Number.isFinite(toDisplay)) return unchanged;
  const from = Math.trunc(fromDisplay);
  if (from < 0 || from >= display.length) return unchanged;
  const to = Math.min(display.length - 1, Math.max(0, Math.trunc(toDisplay)));
  if (to === from) return unchanged;
  const [moved] = display.splice(from, 1);
  if (!moved) return unchanged;
  display.splice(to, 0, moved);
  return display.reverse();
}

/**
 * Insertion slot (0..rowCount) for a pointer at `clientY` given each row's vertical midpoint.
 * Dragging above the first midpoint inserts before row 0; below the last inserts after the end.
 */
export function dropInsertIndex(midpoints: readonly number[], clientY: number): number {
  for (let i = 0; i < midpoints.length; i += 1) {
    if (clientY < midpoints[i]!) return i;
  }
  return midpoints.length;
}

/**
 * Convert a drop insertion slot into the final display index of the dragged row. Removing the
 * row first shifts every slot after it down by one, which is why a downward drag subtracts one.
 */
export function dragDropDestination(fromDisplay: number, insertSlot: number): number {
  return insertSlot > fromDisplay ? insertSlot - 1 : insertSlot;
}

/** Apply a display-index reorder to a document, returning the same reference when nothing moves. */
export function reorderDocumentLayers<T extends { layers: readonly EditorLayer[] }>(
  doc: T,
  fromDisplay: number,
  toDisplay: number,
): T {
  const layers = moveLayerToDisplayIndex(doc.layers, fromDisplay, toDisplay);
  if (layers.every((layer, i) => layer === doc.layers[i])) return doc;
  return { ...doc, layers };
}

/** Row class for the layer currently being dragged or the row that shows the drop line. */
export function layerDropClass(
  drag: { from: number; insert: number } | null,
  displayIndex: number,
  rowCount: number,
): string {
  if (!drag) return "";
  if (drag.from === displayIndex) return "dragging";
  if (drag.insert === displayIndex) return "drop-before";
  if (drag.insert >= rowCount && displayIndex === rowCount - 1) return "drop-after";
  return "";
}

export function duplicateLayer(layers: readonly EditorLayer[], id: string): { layers: EditorLayer[]; newId: string | null } {
  const idx = layers.findIndex((l) => l.id === id);
  if (idx < 0) return { layers: [...layers], newId: null };
  const clone = jsonClone(layers[idx]!);
  clone.id = createId(clone.kind);
  clone.name = `${clone.name} Copy`;
  if (clone.kind === "text" || clone.kind === "shape") {
    clone.x += 20;
    clone.y += 20;
  }
  const next = [...layers];
  next.splice(idx + 1, 0, clone);
  return { layers: next, newId: clone.id };
}

export function appendStrokeToDocument(
  doc: EditorDocument,
  selectedLayerId: string | null,
  stroke: DrawStroke,
): { doc: EditorDocument; layerId: string } {
  const target = doc.layers.find((l) => l.id === selectedLayerId && l.kind === "drawing")
    ?? [...doc.layers].reverse().find((l) => l.kind === "drawing");
  if (target && target.kind === "drawing") {
    return {
      layerId: target.id,
      doc: {
        ...doc,
        layers: doc.layers.map((l) => (l.id === target.id && l.kind === "drawing" ? { ...l, strokes: [...l.strokes, stroke] } : l)),
      },
    };
  }
  const layerId = createId("draw");
  return {
    layerId,
    doc: {
      ...doc,
      layers: [...doc.layers, { id: layerId, name: `Drawing ${doc.layers.length + 1}`, kind: "drawing", visible: true, opacity: 1, strokes: [stroke] }],
    },
  };
}

export function buildAspectCropRect(docWidth: number, docHeight: number, aspect: CropAspect): CropRect {
  const entry = CROP_ASPECTS.find((a) => a.id === aspect);
  if (!entry || entry.ratio === null) return { x: 0, y: 0, width: docWidth, height: docHeight };
  let w = docWidth;
  let h = w / entry.ratio;
  if (h > docHeight) {
    h = docHeight;
    w = h * entry.ratio;
  }
  const width = Math.max(Math.min(16, docWidth), Math.round(w));
  const height = Math.max(Math.min(16, docHeight), Math.round(h));
  return { x: Math.round((docWidth - width) / 2), y: Math.round((docHeight - height) / 2), width, height };
}

export function clampCropRect(rect: CropRect, docWidth: number, docHeight: number): CropRect {
  const width = Math.round(clampNumber(rect.width, Math.min(16, docWidth), docWidth));
  const height = Math.round(clampNumber(rect.height, Math.min(16, docHeight), docHeight));
  const x = Math.round(clampNumber(rect.x, 0, Math.max(0, docWidth - width)));
  const y = Math.round(clampNumber(rect.y, 0, Math.max(0, docHeight - height)));
  return { x, y, width, height };
}

/** `stageCrop` is what the person sees: coordinates of the rotated and flipped stage. */
export function applyCropToDocument(doc: EditorDocument, stageCrop: CropRect): EditorDocument {
  const crop = clampCropRect(stageRectToDocRect(stageCrop, doc), doc.width, doc.height);
  const layers: EditorLayer[] = doc.layers.map((layer) => {
    if (layer.kind === "image" || layer.kind === "text" || layer.kind === "shape") {
      return { ...layer, x: layer.x - crop.x, y: layer.y - crop.y };
    }
    return {
      ...layer,
      strokes: layer.strokes.map((s) => ({
        ...s,
        points: s.points.map((pt) => ({ x: pt.x - crop.x, y: pt.y - crop.y })),
      })),
    };
  });
  return { ...doc, width: crop.width, height: crop.height, layers };
}

export function hitTestLayer(doc: EditorDocument, pt: Point): EditorLayer | null {
  for (let i = doc.layers.length - 1; i >= 0; i -= 1) {
    const layer = doc.layers[i]!;
    if (!layer.visible) continue;
    if (layer.kind === "text") {
      const approxW = Math.max(48, layer.text.length * layer.fontSize * 0.62);
      const approxH = layer.fontSize * 1.25;
      if (pt.x >= layer.x && pt.x <= layer.x + approxW && pt.y >= layer.y && pt.y <= layer.y + approxH) return layer;
    } else if (layer.kind === "shape") {
      const minX = Math.min(layer.x, layer.x + layer.width) - 8;
      const maxX = Math.max(layer.x, layer.x + layer.width) + 8;
      const minY = Math.min(layer.y, layer.y + layer.height) - 8;
      const maxY = Math.max(layer.y, layer.y + layer.height) + 8;
      if (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY) return layer;
    }
  }
  return null;
}
