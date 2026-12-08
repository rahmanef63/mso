import { isIP } from "node:net";

const FORWARDED_HEADERS = ["x-forwarded-for", "forwarded", "cf-connecting-ip", "x-real-ip"] as const;
let warnedUntrustedProxy = false;

function hasForwardedHeaders(headers: Headers): boolean {
  return FORWARDED_HEADERS.some((name) => Boolean(headers.get(name)?.trim()));
}

/** Forwarded attribution requires an explicit proxy count and a firewalled origin. Never authorization. */
export function clientIp(req: Request): string {
  const trusted = Number(process.env.OS_TRUSTED_PROXY_HOPS ?? "0");
  const trail = req.headers.get("x-forwarded-for") ?? "";
  if (!Number.isInteger(trusted) || trusted < 1) {
    if (!warnedUntrustedProxy && hasForwardedHeaders(req.headers)) {
      warnedUntrustedProxy = true;
      console.warn(
        "[request-ip] Forwarded proxy headers were received while OS_TRUSTED_PROXY_HOPS is unset or 0; callers share the 'unknown' IP rate-limit bucket. Set OS_TRUSTED_PROXY_HOPS to your reverse proxy hop count.",
      );
    }
    return "unknown";
  }
  if (trusted > 16 || trail.length > 4096) return "unknown";
  const hops = trail.split(",").map(value => value.trim());
  const address = hops[hops.length - trusted];
  return hops.length <= 32 && address && isIP(address) ? address : "unknown";
}
