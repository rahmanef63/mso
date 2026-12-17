// Deterministic VEA-aligned routing between pure-code previews and ArtCraft CLIs.
import path from "node:path";
import { getArtCraftApp } from "./manifest";
import type { ExecutionEngine, RoutingDecision } from "./types";

export const DEFAULT_PREVIEW_CAPS = { imageMaxPx: 1920, videoPosterHeightPx: 540, textureResolutionPx: 128 };

export interface RouteArtCraftTaskInput {
  action: string;
  inputPath?: string;
  format?: string;
  outputFormat?: string;
  appId?: string;
  preferEngine?: ExecutionEngine;
  fidelity?: "standard" | "high";
  cachedPreviewAvailable?: boolean;
  allowArtCraft?: boolean;
  memoryAdmissible?: boolean;
  memoryBlockReason?: string;
}

const FORMAT_APP: Record<string, string> = {
  psd: "photocraft", xcf: "photocraft", pcraft: "photocraft",
  vcraft: "vectorcraft", eps: "vectorcraft", ai: "vectorcraft",
  fig: "figcraft", fcraft: "figcraft",
  docx: "wordcraft", doc: "wordcraft", odt: "wordcraft", rtf: "wordcraft", wcraft: "wordcraft",
  xlsx: "gridcraft", ods: "gridcraft", gcraft: "gridcraft",
  pptx: "deckcraft", odp: "deckcraft", dcraft: "deckcraft",
  pdf: "pdfcraft",
  dxf: "cadcraft", dwg: "cadcraft", cadcraft: "cadcraft",
  stl: "solidcraft", step: "solidcraft", stp: "solidcraft", obj: "solidcraft", glb: "solidcraft", scraft: "solidcraft",
  filmcraft: "filmcraft", mp4: "filmcraft", mov: "filmcraft", webm: "filmcraft",
  effectcraft: "effectcraft", ecrf: "effectcraft",
  anicraft: "anicraft", acrf: "anicraft",
  designcraft: "designcraft", pub: "designcraft",
  dng: "lightcraft", raw: "lightcraft", cr2: "lightcraft", nef: "lightcraft", arw: "lightcraft", lcraft: "lightcraft",
  tcraft: "texturecraft",
  mcraft: "materialcraft", mtlx: "materialcraft",
  eml: "mailcraft", mbox: "mailcraft",
  ncraft: "notecraft",
  yaml: "craft-anything", yml: "craft-anything",
};

function pureCodeSupports(format: string, action: string, fidelity: "standard" | "high", outputFormat?: string): boolean {
  const a = action.trim().toLowerCase();
  if ((format === "csv" || format === "tsv") && ["inspect", "preview", "filter"].includes(a)) return true;
  if (format === "json" && ["inspect", "preview", "format", "query"].includes(a)) return true;
  if ((format === "txt" || format === "md") && ["inspect", "preview"].includes(a)) return true;
  if (format === "eml" && ["inspect", "preview"].includes(a)) return true;
  if (format === "svg" && ["inspect", "preview", "sanitize"].includes(a) && fidelity !== "high") return true;
  if (["png", "jpg", "jpeg", "webp"].includes(format) && fidelity === "standard") {
    if (["preview", "inspect"].includes(a)) return true;
    if (["resize", "thumbnail", "convert"].includes(a)) {
      return !outputFormat || ["png", "jpg", "jpeg", "webp"].includes(outputFormat.toLowerCase().replace(/^\./, ""));
    }
  }
  if (["wav", "mp3", "ogg"].includes(format) && a === "preview") return true;
  return false;
}

function resolveApp(format: string, action: string): string | null {
  const a = action.trim().toLowerCase();
  if (a === "video-poster" || a === "poster") return "filmcraft";
  if (format === "svg") return "vectorcraft";
  if (["png", "jpg", "jpeg", "webp", "tiff"].includes(format)) return a === "develop" ? "lightcraft" : "photocraft";
  if (format === "txt" || format === "md") return a === "sample" || a === "notebook" ? "notecraft" : "wordcraft";
  if (format === "csv" || format === "tsv") return "gridcraft";
  if (format === "json") return a === "build" ? "solidcraft" : null;
  if (["wav", "mp3", "ogg", "flac", "scraft-audio"].includes(format)) return "soundcraft";
  if (a === "build" && ["stl", "step", "obj", "json"].includes(format)) return "solidcraft";
  return FORMAT_APP[format] ?? null;
}

function validateSafety(appId: string, action: string): { ok: boolean; blockReason?: string; fallbackHint?: string } {
  const a = action.trim().toLowerCase();
  if (appId === "craft-anything" && a !== "inspect") {
    return {
      ok: false,
      blockReason: "craft-anything is restricted to read-only inspection; target code execution is disabled.",
      fallbackHint: "Use action inspect or route to a format-specific pure-code/ArtCraft handler.",
    };
  }
  const videoApps = new Set(["filmcraft", "effectcraft", "anicraft"]);
  const videoActions = /^(?:full[-_]?render|render[-_]?full|render|export|transcode|video[-_]?render)$/;
  if (videoApps.has(appId) && (videoActions.test(a) || a.includes("full"))) {
    return {
      ok: false,
      blockReason: "Full video render is blocked in preview; only a single capped poster/keyframe is permitted.",
      fallbackHint: "Use action preview to render a capped poster frame (filmcraft <=540p).",
    };
  }
  return { ok: true };
}

function withGuards(decision: RoutingDecision, input: RouteArtCraftTaskInput): RoutingDecision {
  if (decision.engine !== "artcraft" || !decision.allowed) return decision;
  const reasons: string[] = [];
  if (input.allowArtCraft === false) reasons.push("ArtCraft execution is disabled by policy (allowArtCraft=false).");
  if (input.memoryAdmissible === false) reasons.push(input.memoryBlockReason ? `ArtCraft job blocked by memory admission: ${input.memoryBlockReason}` : "ArtCraft job blocked by memory admission guard.");
  if (reasons.length === 0) return decision;
  return {
    ...decision,
    allowed: false,
    blockReason: reasons.join(" "),
    fallbackHint: "Use a lightweight pure-code preview for supported formats, free memory, or enable ArtCraft execution.",
  };
}

export function routeArtCraftTask(input: RouteArtCraftTaskInput): RoutingDecision {
  const action = input.action.trim();
  const lower = action.toLowerCase();
  const rawFormat = input.format && input.format.trim() ? input.format : input.inputPath ? path.extname(input.inputPath) : "";
  const format = rawFormat.trim().toLowerCase().replace(/^\./, "");
  const fidelity: "standard" | "high" = input.fidelity === "high" ? "high" : "standard";
  const previewCaps = { ...DEFAULT_PREVIEW_CAPS };
  const base = { action, fidelity, previewCaps };

  if (lower === "preview" && input.cachedPreviewAvailable) {
    return { ...base, engine: "pure-code", appId: null, reason: "Cached preview hit; zero ArtCraft spawn.", policySource: "vea", allowed: true };
  }

  if (input.appId?.trim() && input.preferEngine === "pure-code") {
    return { ...base, engine: "pure-code", appId: null, policySource: "explicit-override", allowed: false,
      reason: "Conflicting engine selections.", blockReason: "Omit appId when requesting pure-code." };
  }

  if (input.appId && input.appId.trim()) {
    const entry = getArtCraftApp(input.appId);
    if (!entry) {
      return { ...base, engine: "artcraft", appId: null, reason: `Unknown ArtCraft app "${input.appId}".`, policySource: "explicit-override", allowed: false, blockReason: `Unknown ArtCraft app: ${input.appId} is not in the manifest.`, fallbackHint: "Use a manifest app id or pure-code routing." };
    }
    const safety = validateSafety(entry.id, lower);
    if (!safety.ok) {
      return { ...base, engine: "artcraft", appId: entry.id, reason: `Blocked unsafe explicit override for ${entry.id} (${action}).`, policySource: "explicit-override", allowed: false, blockReason: safety.blockReason, fallbackHint: safety.fallbackHint };
    }
    return withGuards({ ...base, engine: "artcraft", appId: entry.id, reason: `Explicit ArtCraft override: ${entry.id} for ${format || "input"} ${action}.`, policySource: "explicit-override", allowed: true }, input);
  }

  if (input.preferEngine === "pure-code") {
    if (!pureCodeSupports(format, lower, "standard", input.outputFormat)) {
      const suggested = resolveApp(format, lower);
      return { ...base, engine: "pure-code", appId: null, reason: `Pure-code cannot handle ${format || "input"} ${action}.`, policySource: "explicit-override", allowed: false, blockReason: `Pure-code unsupported: format "${format || "unknown"}" action "${action}".`, fallbackHint: suggested ? `Use ArtCraft app ${suggested}.` : "Use a supported format or manifest appId." };
    }
    return { ...base, engine: "pure-code", appId: null, reason: `Explicit pure-code preference for ${format} ${action}; zero ArtCraft spawn.`, policySource: "explicit-override", allowed: true };
  }

  if (input.preferEngine === "artcraft") {
    const resolved = resolveApp(format, lower);
    if (!resolved) {
      return { ...base, engine: "artcraft", appId: null, reason: `No ArtCraft app matches ${format || "input"} ${action}.`, policySource: "explicit-override", allowed: false, blockReason: `No manifest app matches format "${format || "unknown"}" and action "${action}".`, fallbackHint: "Use pure-code for supported previews or pass a manifest appId." };
    }
    const safety = validateSafety(resolved, lower);
    if (!safety.ok) {
      return { ...base, engine: "artcraft", appId: resolved, reason: `Blocked ${resolved} for ${format || "input"} ${action}.`, policySource: "explicit-override", allowed: false, blockReason: safety.blockReason, fallbackHint: safety.fallbackHint };
    }
    return withGuards({ ...base, engine: "artcraft", appId: resolved, reason: `Explicit ArtCraft preference routed to ${resolved} for ${format || "input"} ${action}.`, policySource: "explicit-override", allowed: true }, input);
  }

  if (pureCodeSupports(format, lower, fidelity, input.outputFormat)) {
    return { ...base, engine: "pure-code", appId: null, reason: `Pure-code ${format || "input"} ${lower}; zero ArtCraft spawn.`, policySource: "vea", allowed: true };
  }

  const appId = resolveApp(format, lower);
  if (!appId) {
    return { ...base, engine: "artcraft", appId: null, reason: `No routing policy for ${format || "unknown format"} ${action}.`, policySource: "vea", allowed: false, blockReason: `Unsupported format/action: format="${format || "unknown"}", action="${action}".`, fallbackHint: "Use pure-code preview for supported formats or specify a manifest appId." };
  }
  const safety = validateSafety(appId, lower);
  if (!safety.ok) {
    return { ...base, engine: "artcraft", appId, reason: `Blocked ${appId} for ${format || "input"} ${action}: ${safety.blockReason}`, policySource: "vea", allowed: false, blockReason: safety.blockReason, fallbackHint: safety.fallbackHint };
  }
  return withGuards({ ...base, engine: "artcraft", appId, reason: `Routed to ${appId} for ${format || "input"} ${action}${fidelity === "high" ? " (high fidelity)" : ""}; native CLI fidelity required.`, policySource: "vea", allowed: true }, input);
}
