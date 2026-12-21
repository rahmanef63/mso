// One table for every frame MSO embeds. A frame is only for a page MSO cannot render itself:
// a third-party app (n8n, T3 Connect, a managed app dashboard, a registered store app), the
// Camoufox viewer, an untrusted package preview, or the browser's own PDF viewer. MSO's own
// screens are Svelte components, never frames. `<iframe>` lives in EmbeddedFrame.svelte only,
// and scripts/check-architecture.mjs (`rawIframeElements`) keeps it that way, so the sandbox a
// frame gets is always read from here and can be reviewed in one place.

export type FramePolicyId =
  | "package-preview"
  | "registered-app"
  | "managed-dashboard"
  | "runtime-workspace"
  | "camoufox-viewer"
  | "t3-connect"
  | "document";

export interface FramePolicy {
  /** `sandbox` attribute; `null` means the frame is not sandboxed (the browser PDF viewer). */
  sandbox: string | null;
  /** Permissions policy (`allow` attribute), if the embedded page needs one. */
  allow?: string;
}

export const FRAME_POLICIES: Readonly<Record<FramePolicyId, FramePolicy>> = Object.freeze({
  // Untrusted package assets: scripts only, an opaque origin, no forms or popups.
  "package-preview": { sandbox: "allow-scripts" },
  // Apps an operator registered in the App Store with the iframe renderer.
  "registered-app": { sandbox: "allow-scripts allow-same-origin allow-forms" },
  // A managed app's own dashboard, opened from its detail drawer.
  "managed-dashboard": { sandbox: "allow-forms allow-modals allow-same-origin allow-scripts allow-downloads" },
  // Long-running editors such as n8n.
  "runtime-workspace": {
    sandbox: "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads",
    allow: "clipboard-read; clipboard-write; fullscreen",
  },
  // The noVNC viewer for the Camoufox browser.
  "camoufox-viewer": {
    sandbox: "allow-scripts allow-same-origin allow-forms allow-popups",
    allow: "clipboard-read; clipboard-write; fullscreen",
  },
  // T3 Connect sign-in and workspace.
  "t3-connect": { sandbox: "allow-forms allow-scripts allow-same-origin" },
  // Same-origin raw file URL rendered by the browser's PDF viewer, which refuses to run sandboxed.
  document: { sandbox: null },
});

export function framePolicy(id: FramePolicyId): FramePolicy {
  return FRAME_POLICIES[id];
}
