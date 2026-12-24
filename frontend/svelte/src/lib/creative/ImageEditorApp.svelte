<script lang="ts">
  import { classifyMediaKind } from "../media/media-api.ts";
  import { fileDrop, openDropped } from "../shell/file-drag.ts";
  import "./ImageEditorApp.css";
  import { onDestroy } from "svelte";
  import ImageEditorExportModal from "./ImageEditorExportModal.svelte";
  import ImageEditorInspector from "./ImageEditorInspector.svelte";
  import ImageEditorStage from "./ImageEditorStage.svelte";
  import ImageEditorToolbar from "./ImageEditorToolbar.svelte";
  import ImageEditorTopBar from "./ImageEditorTopBar.svelte";
  import { createImageEditorActions } from "./image-editor-controller.svelte.ts";
  import { effectiveCanvasSize } from "./image-editor-geometry.ts";
  import { ImageEditorSession } from "./image-editor-session.svelte.ts";

  let { initialPath = "", onDirtyChange }: { initialPath?: string; onDirtyChange?: (dirty: boolean) => void } = $props();
  const s = new ImageEditorSession();
  const ed = createImageEditorActions(s);
  let outputSize = $derived(effectiveCanvasSize(s.doc));
  onDestroy(ed.dispose);
  $effect(() => onDirtyChange?.(s.dirty));
  let root: HTMLElement;
  let width = $state(0);
  let compact = $derived(width < 960);
  let compactInspector = $state(false);
  let inspectorVisible = $derived(compact ? compactInspector : s.inspectorOpen);

  let lastInitial = "";
  $effect(() => {
    const next = initialPath.trim();
    if (next && next !== lastInitial) {
      lastInitial = next;
      void ed.openPath(next);
    }
  });

  $effect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (s.exportOpen || event.defaultPrevented || root?.closest(".win-frame")?.getAttribute("data-focused") === "false") return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.tagName === "SELECT")) return;
      ed.handleKey(event);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
</script>

<section class="image-editor-root" bind:this={root} bind:clientWidth={width} class:compact aria-labelledby="image-editor-title" data-image-loaded={s.hasImage ? "true" : "false"}
  use:fileDrop={openDropped((paths) => void (s.canUndo ? ed.placePath(paths[0]) : ed.openPath(paths[0])), (name) => classifyMediaKind(name) === "image")}>
  <div class="top-slot">
    <ImageEditorTopBar
      bind:pathInput={s.pathInput}
      docWidth={s.doc.width}
      docHeight={s.doc.height}
      rotateDeg={s.doc.transform.rotateDeg}
      canUndo={s.canUndo}
      canRedo={s.canRedo}
      zoomMode={s.zoomMode}
      inspectorOpen={inspectorVisible}
      onLoadPath={(path) => void ed.openPath(path)}
      onPlacePath={(path) => void ed.placePath(path)}
      onNewBlank={(w, h) => ed.newBlank(w, h)}
      onUndo={() => ed.undo()}
      onRedo={() => ed.redo()}
      onZoomChange={(mode) => s.setZoom(mode)}
      onOpenExport={() => s.openExport()}
      onToggleInspector={() => { if (compact) compactInspector = !compactInspector; else s.toggleInspector(); }}
    />
  </div>

  {#if s.notice}
    <p class="feedback {s.notice.tone}" role={s.notice.tone === "error" ? "alert" : "status"}>{s.notice.text}</p>
  {/if}

  <div class="rail-slot" hidden={compact && inspectorVisible}>
    <ImageEditorToolbar
      activeTool={s.activeTool}
      flipH={s.doc.transform.flipH}
      flipV={s.doc.transform.flipV}
      cropAspect={s.cropAspect}
      bind:toolOptions={s.toolOptions}
      onSelectTool={(tool) => ed.selectTool(tool)}
      onRotate={() => ed.rotateRight()}
      onFlipH={() => ed.flipH()}
      onFlipV={() => ed.flipV()}
      onCropAspectChange={(aspect) => ed.changeCropAspect(aspect)}
      onApplyCrop={() => ed.applyCrop()}
      onCancelCrop={() => ed.cancelCrop()}
      onAddText={() => ed.placeTextCenter()}
    />
  </div>

  <div class="stage-slot">
    <ImageEditorStage
      doc={s.doc}
      imageMap={s.imageMap}
      activeTool={s.activeTool}
      selectedLayerId={s.selectedLayerId}
      zoomMode={s.zoomMode}
      bind:cropRect={s.cropRect}
      cropAspect={s.cropAspect}
      toolOptions={s.toolOptions}
      onSelectLayer={(id) => s.selectLayer(id)}
      onCommitStroke={(stroke) => ed.commitStroke(stroke)}
      onMoveLayer={(id, dx, dy) => ed.moveLayer(id, dx, dy)}
      onResizeLayer={(layer) => ed.resizeLayer(layer)}
      onBeginMove={(id) => ed.beginMove(id)}
      onCommitMove={(moved) => ed.commitMove(moved)}
      onCommitShape={(shape) => ed.commitShape(shape)}
      onPlaceTextAt={(pt) => ed.placeTextAt(pt)}
      onApplyCrop={() => ed.applyCrop()}
      onCancelCrop={() => ed.cancelCrop()}
    />
  </div>

  {#if inspectorVisible}
    <div class="inspector-slot">
      <ImageEditorInspector
        bind:activeTab={s.inspectorTab}
        adjustments={s.doc.adjustments}
        activeFilter={s.doc.activeFilter}
        layers={s.doc.layers}
        selectedLayerId={s.selectedLayerId}
        onPatchAdjustment={(key, value) => ed.patchAdj(key, value)}
        onCommitAdjustment={() => ed.commitAdj()}
        onResetAdjustments={() => ed.resetAdjustments()}
        onApplyPreset={(id) => ed.applyPreset(id)}
        onSelectLayer={(id) => s.selectLayer(id)}
        onAddDrawingLayer={() => ed.addLayer()}
        onToggleVisibility={(id) => ed.toggleVisibility(id)}
        onOpacityChange={(id, opacity) => ed.changeOpacity(id, opacity)}
        onOpacityCommit={() => ed.commitAdj()}
        onMoveUp={(id) => ed.moveUp(id)}
        onMoveDown={(id) => ed.moveDown(id)}
        onReorder={(from, to) => ed.reorderLayers(from, to)}
        onDuplicate={(id) => ed.duplicate(id)}
        onDelete={(id) => ed.deleteLayer(id)}
      />
    </div>
  {/if}

  <ImageEditorExportModal
    open={s.exportOpen}
    outputWidth={outputSize.width}
    outputHeight={outputSize.height}
    defaultVpsPath=""
    savingVps={s.savingVps}
    onClose={() => s.closeExport()}
    onDownload={(format, quality) => ed.downloadExport(format, quality)}
    onSaveToVps={(path, format, quality) => void ed.saveVps(path, format, quality)}
  />
</section>
