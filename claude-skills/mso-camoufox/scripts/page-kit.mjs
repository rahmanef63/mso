// Playwright helpers for agent browsing in a disposable Camoufox (or any Playwright) page:
// wait until the page has actually settled, stop at bot challenges instead of clicking
// through them, reject cookie banners, and re-read pages as diffs to keep output small.
// Read-only page access only: nothing here patches the page or masks the browser.
import { performance } from "node:perf_hooks";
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

const deadlineAfter = (ms) => {
  if (!Number.isFinite(ms) || ms < 0 || ms > 2_147_483_647) throw new RangeError("Invalid page observation timeout");
  return performance.now() + ms;
};

// Some read-only Playwright calls don't accept a timeout and can also finish late.
// Ignore their late result (including rejection); never retry a mutation here.
async function readBefore(deadline, read) {
  const remaining = Math.ceil(deadline - performance.now());
  if (remaining <= 0) return { state: "timeout" };
  let timer;
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => read(remaining)).then(
        (value) => ({ state: "observed", value }),
        () => ({ state: "unavailable" }),
      ),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ state: "timeout" }), remaining); }),
    ]);
    // A slow synchronous/renderer response can run before an overdue timer.
    return performance.now() >= deadline ? { state: "timeout" } : result;
  } finally {
    clearTimeout(timer);
  }
}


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
    }).length, BUSY_SELECTOR);
  }

  return {
    async settle({ timeoutMs = 10_000, quietMs = 500, pollMs = 100 } = {}) {
      const deadline = deadlineAfter(timeoutMs);
      const elapsed = () => Math.round(performance.now() - (deadline - timeoutMs));
      const unavailable = (reason, busy = null) => ({
        settled: false, waitedMs: elapsed(), pending: inflight.size, busy, reason,
      });
      const load = await readBefore(deadline, (timeout) => page.waitForLoadState("domcontentloaded", { timeout }));
      if (load.state !== "observed") return unavailable(load.state === "timeout" ? "timeout" : "load_unavailable");
      let quietSince = null, busy = null;
      while (performance.now() < deadline) {
        const probe = await readBefore(deadline, busyCount);
        if (probe.state !== "observed") return unavailable(probe.state === "timeout" ? "timeout" : "probe_unavailable");
        if (!Number.isSafeInteger(probe.value) || probe.value < 0) return unavailable("probe_unavailable");
        busy = probe.value;
        const now = performance.now();
        if (now >= deadline) return unavailable("timeout", busy);
        if (inflight.size === 0 && busy === 0) {
          quietSince ??= now;
          if (now - quietSince >= quietMs) {
            return { settled: true, waitedMs: elapsed(), pending: 0, busy: 0 };
          }
        } else {
          quietSince = null;
        }
        await sleep(Math.min(Math.max(1, pollMs), Math.ceil(deadline - now)));
      }
      return unavailable("timeout", busy);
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

/** Observation under one time budget. An observed blank page is "", an unreadable page is not. */
export async function snapshot(page, { timeoutMs = 5_000 } = {}) {
  const body = page.locator("body");
  const deadline = deadlineAfter(timeoutMs);
  // Reserve half the total budget for the visible-text fallback if ARIA hangs.
  const aria = await readBefore(deadline - timeoutMs / 2, (timeout) => body.ariaSnapshot({ timeout }));
  if (aria.state === "observed" && typeof aria.value === "string" && aria.value) return aria.value;
  const text = await readBefore(deadline, (timeout) => body.innerText({ timeout }));
  if (text.state === "observed" && typeof text.value === "string") return text.value;
  const code = text.state === "timeout" ? "snapshot_timeout" : "snapshot_unavailable";
  throw Object.assign(new Error(code), { code });
}

/**
 * First read of a URL returns a full snapshot; later successful reads yield line diffs.
 * On failure, { url, unavailable: true, reason } doesn't change the last successful snapshot.
 */
export function createReader(page) {
  let last = null;
  let lastUrl = "";
  return async function read({ full = false, timeoutMs } = {}) {
    const url = page.url();
    let current;
    try {
      current = await snapshot(page, { timeoutMs });
    } catch (error) {
      if (!["snapshot_timeout", "snapshot_unavailable"].includes(error?.code)) throw error;
      return { url, unavailable: true, reason: error.code };
    }
    if (url !== page.url()) return { url, unavailable: true, reason: "document_changed" };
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
