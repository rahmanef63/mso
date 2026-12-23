// Read-only page observation: public signals, declared controls and opt-in text regions.
import { randomUUID } from "node:crypto";
import { SENSITIVE, safe } from "./agent-policy.mjs";
import { classifyChallenge } from "./page-signals.mjs";

export function createObserver({ allowed, specs, timeoutMs }) {
  async function inspect(tab, assertLease) {
    if (!allowed(tab.page.url())) throw safe("outside_scope");
    const page = tab.page;
    // Never snapshot form contents, but stop entirely at a sign-in/OTP or challenge.
    let signals;
    if (typeof page.evaluate === "function") {
      // Inspect only public signals atomically in the renderer; never read body text on a credential form.
      signals = await page.evaluate((sensitive) => document.querySelector(sensitive)
        ? { human: true }
        : { title: document.title, text: (document.body?.innerText ?? "").slice(0, 4000) }, SENSITIVE);
    } else {
      // Minimal injected page adapters in offline contract tests need not expose arbitrary evaluate().
      if (await page.locator(SENSITIVE).count()) throw safe("human_required");
      const [title, text] = await Promise.all([page.title(), page.locator("body").evaluate((node) => (node.innerText ?? "").slice(0, 4000))]);
      signals = {title,text};
    }
    if (signals.human) throw safe("human_required");
    const state = classifyChallenge({...signals, frames: page.frames().map((f) => f.url())});
    if (state.state !== "clear") throw safe("human_required");
    assertLease();
  }
  function invalidate(t) {
    t.revision = null;
    for (const handle of t.refs.values()) handle.dispose().catch(() => {});
    t.refs.clear();
  }
  async function observe(tab, assertLease) {
    invalidate(tab);
    const serial = tab.document;
    await inspect(tab, assertLease);
    const refs = new Map();
    try {
      // Independent, read-only role lookups need not pay a separate driver round-trip for each other.
      const definitions = [...specs];
      for (let i = 0; i < definitions.length; i += 8) {
        const checks = await Promise.allSettled(definitions.slice(i, i + 8).map(async ([key,spec]) => {
          const loc = tab.page.getByRole(spec.role, { name: spec.name, exact: true });
          if (await loc.count() !== 1) return;
          const [visible, handle] = await Promise.allSettled([loc.isVisible(), loc.elementHandle({ timeout: timeoutMs })]);
          if (handle.status === "rejected") throw handle.reason;
          if (visible.status === "rejected") { await handle.value.dispose(); throw visible.reason; }
          if (visible.value) refs.set(key, handle.value); else await handle.value.dispose();
        }));
        const bad = checks.find(item => item.status === "rejected");
        if (bad) throw bad.reason;
      }
      // Opt-in display regions only. Keep input values, URLs, full AX dumps, HTML and screenshots out.
      const text = await tab.page.locator("[data-mso-agent-observe]").evaluateAll((elements, sensitive) =>
        document.querySelector(sensitive) ? null : elements.slice(0, 8).map((el) => {
          if (el.matches("input,textarea,select,[contenteditable]") ||
              el.querySelector("input,textarea,select,[contenteditable]")) return "";
          return (el.innerText ?? "").slice(0, 256);
        }).filter(Boolean).join("\n").slice(0, 1024), SENSITIVE);
      if (text === null) throw safe("human_required");
      assertLease();
      if (tab.document !== serial || !allowed(tab.page.url())) throw safe("stale_document");
      tab.refs = refs; tab.revision = randomUUID();
      return { tabId: tab.id, revision: tab.revision, text, targets: [...specs.keys()].filter((key) => refs.has(key)) };
    } catch (e) {
      await Promise.allSettled([...refs.values()].map((ref) => ref.dispose()));
      throw e;
    }
  }
  return { inspect, invalidate, observe };
}
