/**
 * Provider brand marks for the integrations console.
 *
 * Each provider gets a stable brand colour and a generic vector mark from a small
 * shared vocabulary (cloud, chat, code, card, spark, cube, key, bolt, mail, lock).
 * The marks are drawn here rather than shipped as vendor logos so the console has a
 * consistent visual language and no third-party artwork needs to be vendored.
 */

export type ProviderMark = "cloud" | "chat" | "code" | "card" | "spark" | "cube" | "key" | "bolt" | "mail" | "lock";

export type ProviderBrand = {
  id: string;
  label: string;
  colour: string;
  mark: ProviderMark;
  monogram: string;
};

const BRANDS: Record<string, Omit<ProviderBrand, "id">> = {
  dokploy: { label: "Dokploy", colour: "#8B5CF6", mark: "cube", monogram: "DK" },
  cloudflare: { label: "Cloudflare", colour: "#F38020", mark: "cloud", monogram: "CF" },
  vercel: { label: "Vercel", colour: "#6B7280", mark: "bolt", monogram: "VC" },
  convex: { label: "Convex", colour: "#EE4444", mark: "cube", monogram: "CX" },
  supabase: { label: "Supabase", colour: "#3ECF8E", mark: "bolt", monogram: "SB" },
  "custom-api": { label: "Custom API", colour: "#0EA5E9", mark: "code", monogram: "AP" },
  "elevenlabs-mcp": { label: "ElevenLabs", colour: "#6B7280", mark: "chat", monogram: "11" },
  "openai-mcp": { label: "OpenAI Docs", colour: "#10A37F", mark: "spark", monogram: "OD" },
  mcp: { label: "Custom MCP", colour: "#6366F1", mark: "spark", monogram: "MC" },
  telegram: { label: "Telegram", colour: "#229ED9", mark: "chat", monogram: "TG" },
  discord: { label: "Discord", colour: "#5865F2", mark: "chat", monogram: "DC" },
  github: { label: "GitHub", colour: "#8B949E", mark: "code", monogram: "GH" },
  linear: { label: "Linear", colour: "#5E6AD2", mark: "code", monogram: "LN" },
  clerk: { label: "Clerk", colour: "#7C4DFF", mark: "lock", monogram: "CL" },
  openai_app: { label: "OpenAI", colour: "#10A37F", mark: "spark", monogram: "AI" },
  "openai-app": { label: "OpenAI", colour: "#10A37F", mark: "spark", monogram: "AI" },
  stripe: { label: "Stripe", colour: "#635BFF", mark: "card", monogram: "ST" },
  doku: { label: "Doku", colour: "#E11D48", mark: "card", monogram: "DO" },
  hostinger: { label: "Hostinger", colour: "#673DE6", mark: "cloud", monogram: "HS" },
  resend: { label: "Resend", colour: "#0EA5E9", mark: "mail", monogram: "RS" },
  composio: { label: "Composio", colour: "#F97316", mark: "spark", monogram: "CO" },
  "google-oauth-app": { label: "Google", colour: "#4285F4", mark: "lock", monogram: "GO" },
  "google-search-console": { label: "Search Console", colour: "#34A853", mark: "spark", monogram: "SC" },
  "google-analytics": { label: "Analytics", colour: "#F9AB00", mark: "spark", monogram: "GA" },
  "mso-password": { label: "Local password", colour: "#0EA5E9", mark: "key", monogram: "PW" },
};

const MARK_SEQUENCE: ProviderMark[] = ["cube", "cloud", "bolt", "spark", "chat", "code", "card", "mail", "key", "lock"];
const COLOUR_SEQUENCE = ["#8B5CF6", "#0EA5E9", "#F97316", "#10B981", "#EC4899", "#6366F1", "#F59E0B", "#14B8A6"];

function monogramFor(id: string, fallbackLabel: string): string {
  const source = (fallbackLabel || id).replace(/[^A-Za-z0-9 ]/g, " ").trim();
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase() || id.slice(0, 2).toUpperCase();
}

function hash(value: string): number {
  let out = 0;
  for (let i = 0; i < value.length; i += 1) out = (out * 31 + value.charCodeAt(i)) >>> 0;
  return out;
}

/** Stable brand for a provider id. Unknown providers get a deterministic mark. */
export function providerBrand(id: string, fallbackLabel = ""): ProviderBrand {
  const known = BRANDS[id];
  if (known) return { id, ...known };
  const seed = hash(id);
  return {
    id,
    label: fallbackLabel || id,
    colour: COLOUR_SEQUENCE[seed % COLOUR_SEQUENCE.length],
    mark: MARK_SEQUENCE[seed % MARK_SEQUENCE.length],
    monogram: monogramFor(id, fallbackLabel),
  };
}

export function knownProviderIds(): string[] {
  return Object.keys(BRANDS);
}

/** SVG path data for a mark, drawn inside a 24x24 viewBox. */
export function markPath(mark: ProviderMark): string {
  switch (mark) {
    case "cloud":
      return "M7 18h10a4 4 0 0 0 .4-7.98A6 6 0 0 0 6 11.5A3.5 3.5 0 0 0 7 18Z";
    case "chat":
      return "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7A2.5 2.5 0 0 1 17.5 16H10l-4.5 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5Z";
    case "code":
      return "M9.5 8 5 12l4.5 4M14.5 8 19 12l-4.5 4";
    case "card":
      return "M3.5 8.5A2 2 0 0 1 5.5 6.5h13a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2ZM3.5 11h17";
    case "spark":
      return "M12 4l1.9 4.6L18.5 10l-4.6 1.9L12 16.5l-1.9-4.6L5.5 10l4.6-1.4Z";
    case "cube":
      return "M12 3.5 19.5 7.5v9L12 20.5 4.5 16.5v-9ZM4.5 7.5 12 11.5l7.5-4M12 11.5v9";
    case "key":
      return "M14.5 5.5a4 4 0 1 1-3.3 6.2L5 18v-2.5h2.5V13H10l1.2-1.2a4 4 0 0 1 3.3-6.3Z";
    case "bolt":
      return "M13 3.5 6.5 13.5H11l-1 7 6.5-10H12Z";
    case "mail":
      return "M3.5 7.5A2 2 0 0 1 5.5 5.5h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2ZM3.5 8 12 13.5 20.5 8";
    case "lock":
      return "M7 11V8.5a5 5 0 0 1 10 0V11M5.5 11h13v9h-13Z";
    default:
      return "M5 12h14";
  }
}
