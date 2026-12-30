/** One captured pointer owns the preview. Only its release can commit. */
export function trackWindowPointer(
  start: PointerEvent,
  preview: (event: PointerEvent) => void,
  finish: (commit: boolean) => void,
  // Keep click and double-click targeted at a delegated handle after capture.
  target: HTMLElement = start.currentTarget as HTMLElement,
): () => void {
  const id = start.pointerId;
  const listeners = new AbortController();
  const { signal } = listeners;
  let latest = start;
  let frame = 0;

  function stop(commit: boolean) {
    if (signal.aborted) return;
    listeners.abort();
    if (frame) cancelAnimationFrame(frame);
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
    finish(commit);
  }

  const cancel = () => stop(false);

  window.addEventListener("pointermove", (event) => {
    if (event.pointerId !== id) return;
    latest = event;
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      preview(latest);
    });
  }, { signal, passive: true });

  window.addEventListener("pointerup", (event) => {
    if (event.pointerId !== id) return;
    // Flush the actual release point even if the last move is waiting for a frame.
    preview(event);
    stop(true);
  }, { signal });

  window.addEventListener("pointercancel", (event) => {
    if (event.pointerId === id) cancel();
  }, { signal });
  target.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === id && event.target === target) cancel();
  }, { signal });
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }, { signal, capture: true });
  window.addEventListener("blur", cancel, { signal });
  window.addEventListener("pagehide", cancel, { signal });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancel();
  }, { signal });

  try {
    target.setPointerCapture(id);
  } catch {
    // Window listeners still handle a pointer whose native capture is unavailable.
  }
  return cancel;
}
