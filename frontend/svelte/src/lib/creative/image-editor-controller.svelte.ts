import { exportDocumentDataUrl, saveExportToVps, triggerImageDownload } from "./image-editor-export.ts";
import { createImageOpener } from "./image-editor-open.ts";
import {
  addDrawingLayer, insertShapeLayer, insertTextLayer, moveLayerBy, patchAdjustment, removeLayer, updateLayer,
} from "./image-editor-layer-ops.ts";
import {
  appendStrokeToDocument, applyCropToDocument, applyFilterPreset, buildAspectCropRect,
  cloneDocument, createBlankDocument, duplicateLayer, pushHistory,
  redoHistory, reorderDocumentLayers, reorderLayer, rotateTransformRight, undoHistory,
  type CropAspect, type DrawStroke, type EditorDocument, type EditorLayer, type EditorTool, type ExportFormat,
  type ShapeLayer, type StudioAdjustments,
} from "./image-editor-state.ts";
import { effectiveCanvasSize } from "./image-editor-geometry.ts";
import type { ImageEditorSession } from "./image-editor-session.svelte.ts";
import { handleEditorKey } from "./image-editor-keys.ts";

export function createImageEditorActions(s: ImageEditorSession) {
  let saveRequest: AbortController | undefined;

  /** Crop lives in stage space, so it follows the rotated canvas size. */
  function resetCrop() {
    const stage = effectiveCanvasSize(s.doc);
    s.cropRect = buildAspectCropRect(stage.width, stage.height, s.cropAspect);
  }

  function syncDocumentSelection() {
    if (!s.doc.layers.some((layer) => layer.id === s.selectedLayerId)) {
      s.selectedLayerId = s.doc.layers.at(-1)?.id ?? null;
    }
    resetCrop();
  }

  function commit(next: EditorDocument) {
    s.preEdit = null; // a discrete action discards a half-open slider edit, else undo restores it
    s.history = pushHistory(s.history, s.doc);
    s.doc = next;
  }

  function beginEdit() {
    if (!s.preEdit) s.preEdit = cloneDocument(s.doc);
  }

  function endEdit() {
    if (!s.preEdit) return;
    s.history = pushHistory(s.history, s.preEdit);
    s.preEdit = null;
  }

  const { openPath, placePath, cancelOpen } = createImageOpener(s, (next) => { commit(next); s.markClean(); },
    (layer) => { commit({ ...s.doc, layers: [...s.doc.layers, layer] }); s.activeTool = "select"; });

  return {
    openPath, placePath,
    dispose() { cancelOpen(); saveRequest?.abort(); },
    newBlank(width: number, height: number) {
      cancelOpen();
      const next = createBlankDocument(width, height);
      commit(next);
      s.markClean();
      s.selectedLayerId = next.layers[0]?.id ?? null;
      resetCrop();
      s.setNotice("ok", `Created blank canvas ${next.width}x${next.height}.`);
    },

    undo() {
      const res = undoHistory(s.history, s.doc);
      s.history = res.history;
      s.doc = res.doc;
      s.preEdit = null;
      syncDocumentSelection();
    },

    redo() {
      const res = redoHistory(s.history, s.doc);
      s.history = res.history;
      s.doc = res.doc;
      s.preEdit = null;
      syncDocumentSelection();
    },

    rotateRight() { commit({ ...s.doc, transform: rotateTransformRight(s.doc.transform) }); resetCrop(); },
    flipH() { commit({ ...s.doc, transform: { ...s.doc.transform, flipH: !s.doc.transform.flipH } }); },
    flipV() { commit({ ...s.doc, transform: { ...s.doc.transform, flipV: !s.doc.transform.flipV } }); },

    selectTool(tool: EditorTool) {
      s.activeTool = tool;
      if (tool === "crop") resetCrop();
    },

    changeCropAspect(aspect: CropAspect) {
      s.cropAspect = aspect;
      resetCrop();
    },

    applyCrop() {
      commit(applyCropToDocument(s.doc, s.cropRect));
      s.activeTool = "select";
      resetCrop();
      s.setNotice("ok", "Crop applied to every layer.");
    },

    cancelCrop() { s.activeTool = "select"; resetCrop(); },

    commitStroke(stroke: DrawStroke) {
      const res = appendStrokeToDocument(s.doc, s.selectedLayerId, stroke);
      commit(res.doc);
      s.selectedLayerId = res.layerId;
    },

    commitShape(shape: ShapeLayer) {
      const res = insertShapeLayer(s.doc, shape);
      commit(res.doc);
      s.selectedLayerId = res.layerId;
    },

    placeTextAt(pt: { x: number; y: number }) {
      const res = insertTextLayer(s.doc, pt, {
        text: s.toolOptions.textContent,
        fontSize: s.toolOptions.textFontSize,
        fontWeight: s.toolOptions.textFontWeight,
        color: s.toolOptions.textColor,
      });
      commit(res.doc);
      s.selectedLayerId = res.layerId;
    },

    placeTextCenter() {
      this.placeTextAt({ x: s.doc.width / 2 - 80, y: s.doc.height / 2 - 24 });
    },

    beginMove(id: string) { beginEdit(); s.selectedLayerId = id; },
    commitMove(moved = true) { if (moved) endEdit(); else s.preEdit = null; },
    resizeLayer(layer: EditorLayer) { s.doc = updateLayer(s.doc, layer.id, () => layer); },
    moveLayer(id: string, dx: number, dy: number) { s.doc = moveLayerBy(s.doc, id, dx, dy); },

    patchAdj(key: keyof StudioAdjustments, value: number) {
      beginEdit();
      s.doc = { ...patchAdjustment(s.doc, key, value), activeFilter: "custom" };
    },

    commitAdj() { endEdit(); },

    resetAdjustments() {
      commit(applyFilterPreset(s.doc, "original"));
      s.setNotice("ok", "Reset all adjustments.");
    },

    applyPreset(id: string) { commit(applyFilterPreset(s.doc, id)); },

    toggleVisibility(id: string) {
      commit({ ...s.doc, layers: s.doc.layers.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l)) });
    },

    changeOpacity(id: string, opacity: number) {
      beginEdit();
      s.doc = { ...s.doc, layers: s.doc.layers.map((l) => (l.id === id ? { ...l, opacity } : l)) };
    },

    moveUp(id: string) { commit({ ...s.doc, layers: reorderLayer(s.doc.layers, id, 1) }); },
    moveDown(id: string) { commit({ ...s.doc, layers: reorderLayer(s.doc.layers, id, -1) }); },
    reorderLayers(from: number, to: number) { const next = reorderDocumentLayers(s.doc, from, to); if (next !== s.doc) commit(next); },
    duplicate(id: string) {
      const res = duplicateLayer(s.doc.layers, id);
      if (!res.newId) return;
      commit({ ...s.doc, layers: res.layers });
      s.selectedLayerId = res.newId;
    },

    deleteLayer(id: string) {
      commit(removeLayer(s.doc, id));
      if (s.selectedLayerId === id) s.selectedLayerId = s.doc.layers[0]?.id ?? null;
    },

    addLayer() {
      const res = addDrawingLayer(s.doc);
      commit(res.doc);
      s.selectedLayerId = res.layerId;
    },

    downloadExport(format: ExportFormat, quality: number) {
      try {
        triggerImageDownload(exportDocumentDataUrl(s.doc, s.imageMap, format, quality), format);
        s.markClean();
        s.setNotice("ok", `Downloaded ${format.toUpperCase()} image.`);
      } catch {
        s.setNotice("error", "Canvas export failed in this browser.");
      }
    },

    async saveVps(path: string, format: ExportFormat, quality: number) {
      if (s.savingVps) return;
      const controller = saveRequest = new AbortController();
      s.savingVps = true;
      const saved = s.doc;
      try {
        await saveExportToVps(path, exportDocumentDataUrl(s.doc, s.imageMap, format, quality), controller.signal);
        if (controller.signal.aborted) return;
        s.markClean(saved);
        s.setNotice("ok", `Saved export to ${path.trim()}.`);
        s.exportOpen = false;
      } catch (err) {
        if (!controller.signal.aborted) s.setNotice("error", err instanceof Error ? err.message : "Saving to the VPS failed.");
      } finally {
        saveRequest = undefined;
        s.savingVps = false;
      }
    },

    handleKey(event: KeyboardEvent) {
      handleEditorKey(event, this);
    },
  };
}

export type ImageEditorActions = ReturnType<typeof createImageEditorActions>;
