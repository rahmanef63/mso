import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { classifyChallenge, COOKIE_REJECT_TEXT, diffSnapshots } from "../claude-skills/mso-camoufox/scripts/page-signals.mjs";
import { awaitChallenge, createReader, createSettler, rejectCookieBanner } from "../claude-skills/mso-camoufox/scripts/page-kit.mjs";

describe("classifyChallenge", () => {
  it("reports a Cloudflare interstitial as checking even though it embeds the widget frame", () => {
    expect(classifyChallenge({
      title: "Just a moment...",
      status: 403,
      frames: ["https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x"],
    })).toMatchObject({ state: "checking", vendor: "cloudflare" });
  });

  it("asks for a person on captcha frames and press-and-hold", () => {
    expect(classifyChallenge({ frames: ["https://geo.captcha-delivery.com/captcha/?x"] }).state).toBe("needs-user");
    expect(classifyChallenge({ frames: ["https://www.google.com/recaptcha/api2/anchor"] }).vendor).toBe("recaptcha");
    expect(classifyChallenge({ text: "Press & Hold to confirm you are a human" }).vendor).toBe("perimeterx");
    expect(classifyChallenge({ frames: ["https://evilgoogle.com/recaptcha/api2/anchor"] }).state).toBe("clear");
    expect(classifyChallenge({ frames: ["https://notchallenges.cloudflare.com/cdn-cgi/challenge-platform/x"] }).state).toBe("clear");
  });

  it("reports hard blocks and rate limits as blocked", () => {
    expect(classifyChallenge({ text: "Sorry, you have been blocked. Error code 1020" }).state).toBe("blocked");
    expect(classifyChallenge({ text: "Access Denied\nYou don't have permission.\nReference #18.abc" }).vendor).toBe("akamai");
    expect(classifyChallenge({ status: 429 })).toMatchObject({ state: "blocked", reason: "rate limited (HTTP 429)" });
  });

  it("leaves an ordinary page clear, including one that only mentions a block", () => {
    expect(classifyChallenge({ title: "Docs", status: 200, text: "How to unblock a user", frames: ["https://example.com/"] }))
      .toEqual({ state: "clear" });
  });
});

describe("cookie reject text", () => {
  it("matches whole reject labels only, never an accept", () => {
    for (const label of ["Reject all", " Tolak semua ", "Only necessary", "Alle ablehnen"]) {
      expect(COOKIE_REJECT_TEXT.test(label), label).toBe(true);
    }
    for (const label of ["Accept all", "Reject all and continue to pay", "Manage preferences"]) {
      expect(COOKIE_REJECT_TEXT.test(label), label).toBe(false);
    }
  });
});

describe("diffSnapshots", () => {
  it("returns only the lines that changed and ignores reordering", () => {
    const before = "- heading \"Inbox\"\n- text: 3 unread\n- link \"Home\"";
    const after = "- link \"Home\"\n- heading \"Inbox\"\n- text: 4 unread";
    expect(diffSnapshots(before, after)).toEqual({
      unchanged: false, added: ["- text: 4 unread"], removed: ["- text: 3 unread"], truncated: false,
    });
    expect(diffSnapshots(before, before).unchanged).toBe(true);
  });

  it("caps long diffs and says so", () => {
    const next = Array.from({ length: 5 }, (_, i) => `line ${i}`).join("\n");
    expect(diffSnapshots("", next, 2)).toMatchObject({ added: ["line 0", "line 1"], truncated: true });
  });
});

function fakePage(state: { busy?: number; title?: string; text?: string; url?: string; frames?: string[] }) {
  const page = Object.assign(new EventEmitter(), {
    snapshots: [] as string[],
    waitForLoadState: async () => {},
    evaluate: async () => state.busy ?? 0,
    title: async () => state.title ?? "",
    url: () => state.url ?? "https://example.com/",
    frames: () => (state.frames ?? ["https://example.com/"]).map((url) => ({ url: () => url })),
    locator: () => ({
      innerText: async () => state.text ?? "",
      ariaSnapshot: async () => page.snapshots.shift() ?? "",
    }),
  });
  return page;
}

const request = (type: string) => ({ resourceType: () => type });

describe("createSettler", () => {
  it("waits for in-flight fetches and visible placeholders before reporting settled", async () => {
    const state = { busy: 1 };
    const page = fakePage(state);
    const settler = createSettler(page);
    const call = request("fetch");
    page.emit("request", call);
    page.emit("request", request("image"));
    setTimeout(() => page.emit("requestfinished", call), 60);
    setTimeout(() => { state.busy = 0; }, 120);
    const started = Date.now();
    const result = await settler.settle({ timeoutMs: 2_000, quietMs: 50, pollMs: 10 });
    expect(result).toMatchObject({ settled: true, pending: 0 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
    settler.dispose();
    expect(page.listenerCount("request")).toBe(0);
  });

  it("gives up at the timeout and reports what was still pending", async () => {
    const page = fakePage({ busy: 0 });
    const settler = createSettler(page);
    page.emit("request", request("xhr"));
    expect(await settler.settle({ timeoutMs: 80, quietMs: 10, pollMs: 10 }))
      .toMatchObject({ settled: false, pending: 1 });
  });
});

describe("awaitChallenge", () => {
  it("waits out an interstitial that clears on its own", async () => {
    const state = { title: "Just a moment..." };
    setTimeout(() => { state.title = "Shop"; }, 50);
    expect(await awaitChallenge(fakePage(state), { timeoutMs: 1_000, pollMs: 20 })).toEqual({ state: "clear" });
  });

  it("hands a stuck interstitial to a person", async () => {
    const verdict = await awaitChallenge(fakePage({ title: "Just a moment..." }), { timeoutMs: 60, pollMs: 20 });
    expect(verdict).toMatchObject({ state: "needs-user", vendor: "cloudflare" });
    expect(verdict.reason).toContain("did not clear");
  });
});

describe("rejectCookieBanner", () => {
  it("clicks the first visible vendor reject button and nothing else", async () => {
    const clicked: string[] = [];
    const frame = {
      locator: (selector: string) => ({
        first: () => ({
          isVisible: async () => selector === "#didomi-notice-disagree-button",
          click: async () => { clicked.push(selector); },
        }),
      }),
      getByRole: () => ({ first: () => ({ isVisible: async () => true }) }),
    };
    expect(await rejectCookieBanner({ frames: () => [frame] })).toEqual({ clicked: "#didomi-notice-disagree-button" });
    expect(clicked).toEqual(["#didomi-notice-disagree-button"]);
  });

  it("reports nothing clicked when no banner is visible", async () => {
    const hidden = { first: () => ({ isVisible: async () => false }) };
    const frame = { locator: () => hidden, getByRole: () => hidden };
    expect(await rejectCookieBanner({ frames: () => [frame] })).toEqual({ clicked: null });
  });
});

describe("createReader", () => {
  it("returns the full snapshot first and only the changes after", async () => {
    const page = fakePage({});
    page.snapshots.push("- heading \"Feed\"\n- text: 1 post", "- heading \"Feed\"\n- text: 2 posts");
    const read = createReader(page);
    expect(await read()).toEqual({ url: "https://example.com/", full: "- heading \"Feed\"\n- text: 1 post" });
    expect((await read()).diff).toMatchObject({ added: ["- text: 2 posts"], removed: ["- text: 1 post"] });
  });
});
