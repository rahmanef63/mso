/**
 * Visual viewport height synchronization.
 *
 * Mobile Safari reports `100dvh` against the layout viewport, so an open keyboard or a
 * collapsing browser bar leaves the shell taller than the visible area. MSO v1 wrote a
 * measured height into a CSS custom property on every visual viewport change; this module
 * ports that behavior to the Svelte 5 shell as a small, testable helper.
 *
 * Pinch zoom is deliberately ignored: a zoomed visual viewport shrinks to the zoomed band,
 * and locking the shell to that height would squash the layout instead of letting the user
 * pan. Only an unzoomed visual viewport may drive the measured height.
 */

const ZOOM_TOLERANCE = 0.01;

export function effectiveVisualViewportHeight(
  innerHeight: number,
  vvHeight?: number | null,
  vvScale?: number | null,
): number {
  if (typeof vvHeight === "number" && Number.isFinite(vvHeight) && vvHeight > 0) {
    const scale = typeof vvScale === "number" && Number.isFinite(vvScale) ? vvScale : 1;
    if (Math.abs(scale - 1) < ZOOM_TOLERANCE) return Math.round(vvHeight);
  }
  return Math.max(1, Math.round(innerHeight));
}

export function isStandaloneDisplayMode(win?: Window | null): boolean {
  if (!win) return false;
  if ((win.navigator as { standalone?: boolean } | undefined)?.standalone === true) return true;
  if (typeof win.matchMedia !== "function") return false;
  return win.matchMedia("(display-mode: standalone)").matches || win.matchMedia("(display-mode: fullscreen)").matches;
}

export function bindVisualViewportHeight(doc: Document, win: Window): () => void {
  const root = doc.documentElement;
  let frame = 0;

  const write = () => {
    frame = 0;
    const height = effectiveVisualViewportHeight(
      win.innerHeight,
      win.visualViewport?.height,
      win.visualViewport?.scale,
    );
    root.style.setProperty("--mso-visual-vh", `${height}px`);
  };

  const schedule = () => {
    if (frame !== 0) return;
    frame = win.requestAnimationFrame(write);
  };

  const viewport = win.visualViewport;
  write();
  win.addEventListener("resize", schedule, { passive: true });
  win.addEventListener("orientationchange", schedule, { passive: true });
  viewport?.addEventListener("resize", schedule, { passive: true });
  viewport?.addEventListener("scroll", schedule, { passive: true });

  return () => {
    if (frame !== 0) {
      win.cancelAnimationFrame(frame);
      frame = 0;
    }
    win.removeEventListener("resize", schedule);
    win.removeEventListener("orientationchange", schedule);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
  };
}
