// Playwright helpers for agent browsing in a disposable Camoufox (or any Playwright) page:
// wait until the page has actually settled, stop at bot challenges instead of clicking
// through them, reject cookie banners, and re-read pages as diffs to keep output small.
// Read-only page access only: nothing here patches the page or masks the browser.
import {
  classifyChallenge,
  COOKIE_REJECT_SELECTORS,
  COOKIE_REJECT_TEXT,
  diffSnapshots,
  snapshotLines,
} from "./page-signals.mjs";

export { classifyChallenge, diffSnapshots } from "./page-signals.mjs";

const BUSY_SELECTOR = "[aria-busy='true'], [class*='skeleton' i], [class*='shimmer' i]";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Tracks in-flight XHR/fetch on `page`. Create it before navigating so the first requests
 * are counted. `settle()` resolves once there has been no XHR/fetch and no visible
 * skeleton/aria-busy placeholder for `quietMs`, or when `timeoutMs` runs out.
 */
export function createSettler(page) {
  const inflight = new Set();
  const track = (request) => {
    const type = request.resourceType();
    if (type === "xhr" || type === "fetch") inflight.add(request);
  };
  const done = (request) => inflight.delete(request);
  page.on("request", track);
  page.on("requestfinished", done);
  page.on("requestfailed", done);

  async function busyCount() {
    return page.evaluate((selector) => [...document.querySelectorAll(selector)].filter((node) => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    }).length, BUSY_SELECTOR).catch(() => 0);
  }

  return {
    async settle({ timeoutMs = 10_000, quietMs = 500, pollMs = 100 } = {}) {
      const started = Date.now();
      await page.waitForLoadState("domcontentloaded", { timeout: timeoutMs }).catch(() => {});
      let quietSince = 0;
      let busy = 0;
      while (Date.now() - started < timeoutMs) {
        busy = await busyCount();
        if (inflight.size === 0 && busy === 0) {
          quietSince ||= Date.now();
          if (Date.now() - quietSince >= quietMs) {
            return { settled: true, waitedMs: Date.now() - started, pending: 0, busy: 0 };
          }
        } else {
          quietSince = 0;
        }
        await sleep(pollMs);
      }
      return { settled: false, waitedMs: Date.now() - started, pending: inflight.size, busy };
    },
    dispose() {
      page.off("request", track);
      page.off("requestfinished", done);
      page.off("requestfailed", done);
    },
  };
}

/** Classifies the current page as clear, checking, needs-user or blocked. */
export async function detectChallenge(page, response) {
  const [title, text] = await Promise.all([
    page.title().catch(() => ""),
    page.locator("body").innerText({ timeout: 2_000 }).catch(() => ""),
  ]);
  return classifyChallenge({
    title,
    url: page.url(),
    status: response?.status?.() ?? 0,
    text,
    frames: page.frames().map((frame) => frame.url()),
  });
}

/**
 * Waits out a self-solving interstitial ("checking"). One still showing after `timeoutMs`
 * is reported as needs-user: hand the page to a person, do not retry or click it.
 */
export async function awaitChallenge(page, { response, timeoutMs = 15_000, pollMs = 1_000 } = {}) {
  const started = Date.now();
  let verdict = await detectChallenge(page, response);
  while (verdict.state === "checking" && Date.now() - started < timeoutMs) {
    await sleep(pollMs);
    verdict = await detectChallenge(page);
  }
  if (verdict.state === "checking") {
    return { ...verdict, state: "needs-user", reason: `${verdict.reason} did not clear in ${timeoutMs} ms` };
  }
  return verdict;
}

/** Clicks one visible "reject" control of a cookie banner, in any frame. Never accepts. */
export async function rejectCookieBanner(page) {
  for (const frame of page.frames()) {
    for (const selector of COOKIE_REJECT_SELECTORS) {
      const target = frame.locator(selector).first();
      if (await target.isVisible().catch(() => false)) {
        await target.click({ timeout: 2_000 });
        return { clicked: selector };
      }
    }
    const byText = frame.getByRole("button", { name: COOKIE_REJECT_TEXT }).first();
    if (await byText.isVisible().catch(() => false)) {
      const label = (await byText.innerText().catch(() => "")).trim();
      await byText.click({ timeout: 2_000 });
      return { clicked: `button "${label}"` };
    }
  }
  return { clicked: null };
}

/** Accessibility snapshot of the page body, falling back to visible text. */
export async function snapshot(page) {
  const body = page.locator("body");
  const aria = await body.ariaSnapshot({ timeout: 5_000 }).catch(() => "");
  return aria || body.innerText({ timeout: 5_000 }).catch(() => "");
}

/**
 * First read of a URL returns the full snapshot; later reads of the same URL return only
 * the lines that changed. Navigating elsewhere starts over with a full read.
 */
export function createReader(page) {
  let last = null;
  let lastUrl = "";
  return async function read({ full = false } = {}) {
    const url = page.url();
    const current = await snapshot(page);
    const first = full || last === null || url !== lastUrl;
    const previous = last;
    last = current;
    lastUrl = url;
    if (first) return { url, full: snapshotLines(current).join("\n") };
    return { url, diff: diffSnapshots(previous, current) };
  };
}

/**
 * Navigate, settle, check for a challenge, reject a cookie banner and read, in one step.
 * When `challenge.state` is not "clear", stop and ask the user to take over in the
 * Browser app; do not loop on the page.
 */
export async function openPage(page, url, { settleMs = 10_000, challengeMs = 15_000, rejectCookies = true } = {}) {
  const settler = createSettler(page);
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    let settled = await settler.settle({ timeoutMs: settleMs });
    const challenge = await awaitChallenge(page, { response, timeoutMs: challengeMs });
    if (challenge.state !== "clear") return { url: page.url(), status: response?.status() ?? 0, challenge, settled };
    const cookies = rejectCookies ? await rejectCookieBanner(page) : { clicked: null };
    if (cookies.clicked) settled = await settler.settle({ timeoutMs: settleMs });
    const read = createReader(page);
    return { url: page.url(), status: response?.status() ?? 0, challenge, settled, cookies, read, ...(await read()) };
  } finally {
    settler.dispose();
  }
}
