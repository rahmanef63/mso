// Pure page signals for agent browsing: bot-challenge classification, cookie-banner
// reject targets and line diffs of page snapshots. No Playwright import, so the logic is
// testable without a browser and works the same against Camoufox, Firefox or Chromium.

// Ordered: the first matching rule wins. A Cloudflare interstitial also embeds the
// challenges.cloudflare.com frame, so its "checking" rule must come before the frame rule
// that marks an embedded Turnstile widget as needing a person.
const RULES = [
  { state: "checking", vendor: "cloudflare", title: /^(just a moment|attention required)/i,
    text: /checking (if the site connection is secure|your browser)|verify(ing)? you are human/i },
  { state: "checking", vendor: "ddos-guard", title: /ddos-guard/i },
  { state: "blocked", vendor: "cloudflare", text: /sorry, you have been blocked|error code:? ?10(05|06|20)\b/i },
  { state: "blocked", vendor: "akamai", text: /access denied[\s\S]{0,400}reference\s*#/i },
  { state: "needs-user", vendor: "datadome", frame: /(^|\.)captcha-delivery\.com\//i },
  { state: "needs-user", vendor: "perimeterx", text: /press (&|and) hold/i },
  { state: "needs-user", vendor: "cloudflare", frame: /(?:^|\/\/|\.)challenges\.cloudflare\.com\//i },
  { state: "needs-user", vendor: "hcaptcha", frame: /(?:^|\/\/|\.)hcaptcha\.com\/captcha/i },
  { state: "needs-user", vendor: "recaptcha", frame: /(?:^|\/\/|\.)(?:google\.com|recaptcha\.net)\/recaptcha\//i },
];

const TEXT_WINDOW = 4000;

/**
 * @param {{ title?: string, url?: string, status?: number, text?: string, frames?: string[] }} page
 * @returns {{ state: "clear" | "checking" | "needs-user" | "blocked", vendor?: string, reason?: string }}
 */
export function classifyChallenge({ title = "", status = 0, text = "", frames = [] } = {}) {
  const body = text.slice(0, TEXT_WINDOW);
  for (const rule of RULES) {
    const hit = (rule.title && rule.title.test(title.trim()) && "title")
      || (rule.text && rule.text.test(body) && "text")
      || (rule.frame && frames.some((url) => rule.frame.test(url)) && "frame");
    if (hit) return { state: rule.state, vendor: rule.vendor, reason: `${rule.vendor} ${hit}` };
  }
  if (status === 429) return { state: "blocked", reason: "rate limited (HTTP 429)" };
  return { state: "clear" };
}

// Vendor buttons that only ever mean "reject non-essential cookies". Never an accept.
export const COOKIE_REJECT_SELECTORS = [
  "#onetrust-reject-all-handler",
  "#CybotCookiebotDialogBodyButtonDecline",
  "#didomi-notice-disagree-button",
  ".qc-cmp2-summary-buttons button[mode='secondary']",
  "button[data-testid='uc-deny-all-button']",
  "#truste-consent-required",
  ".cky-btn-reject",
  ".cmplz-deny",
];

// Whole-label match only, so a "Reject" inside a longer label is never clicked.
export const COOKIE_REJECT_TEXT = new RegExp(
  "^\\s*(" + [
    "reject all", "reject", "reject all cookies", "decline all", "decline", "deny all", "deny",
    "refuse all", "only necessary", "necessary only", "use necessary cookies only",
    "only essential cookies", "essential cookies only", "tolak semua", "tolak",
    "alle ablehnen", "ablehnen", "tout refuser", "refuser", "rechazar todo", "rifiuta tutto",
  ].join("|") + ")\\s*$",
  "i",
);

/** Splits a snapshot into trimmed, non-empty lines. */
export function snapshotLines(snapshot) {
  return String(snapshot ?? "").split("\n").map((line) => line.trimEnd()).filter((line) => line.trim());
}

/**
 * Multiset line diff of two snapshots. Order changes alone are not reported, which keeps a
 * re-read of a mostly static page to a handful of lines.
 * @returns {{ unchanged: boolean, added: string[], removed: string[], truncated: boolean }}
 */
export function diffSnapshots(previous, next, limit = 200) {
  const counts = new Map();
  for (const line of snapshotLines(previous)) counts.set(line, (counts.get(line) ?? 0) + 1);
  const added = [];
  for (const line of snapshotLines(next)) {
    const left = counts.get(line) ?? 0;
    if (left > 0) counts.set(line, left - 1);
    else added.push(line);
  }
  const removed = [];
  for (const [line, left] of counts) for (let i = 0; i < left; i += 1) removed.push(line);
  const truncated = added.length > limit || removed.length > limit;
  return {
    unchanged: added.length === 0 && removed.length === 0,
    added: added.slice(0, limit),
    removed: removed.slice(0, limit),
    truncated,
  };
}
