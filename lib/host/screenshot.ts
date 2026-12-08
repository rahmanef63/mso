import { spawn, type ChildProcess } from "child_process";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import type { Readable, Writable } from "stream";
import { currentSessionPolicy } from "@/lib/auth/device-store";
import { mintEphemeralViewerSession } from "@/lib/auth/ephemeral-viewer";
import { MIN_SECRET_LEN } from "@/lib/auth/session";
import { configuredSessionCookieScope, LEGACY_SESSION_COOKIE } from "@/lib/auth/session-cookie";
import { CdpPipeClient } from "./cdp-pipe";

export { CdpPipeClient };

export type ScreenshotShell = "macos" | "windows" | "dashboard" | "ios" | "android";

export interface ScreenshotResult {
  mimeType: "image/png";
  data: string;
  width: number;
  height: number;
  shell: ScreenshotShell;
}

export function buildChromeArgs(profileDir: string): string[] {
  return [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--disable-extensions",
    "--disable-sync",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-pipe",
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ];
}

function clamp(n: number | undefined, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n as number), min), max);
}

function internalOrigin(): string {
  const raw = process.env.OS_SCREENSHOT_ORIGIN?.trim() || "http://127.0.0.1:4005";
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(raw)) {
    throw new Error("OS_SCREENSHOT_ORIGIN must be loopback http://127.0.0.1:<port> or localhost");
  }
  return raw;
}

async function attachPageTarget(cdp: CdpPipeClient): Promise<string> {
  const { targetInfos = [] } = await cdp.call<{ targetInfos?: Array<{ targetId: string; type: string }> }>(
    "Target.getTargets",
  );
  let targetId = targetInfos.find((t) => t.type === "page")?.targetId;
  if (!targetId) {
    const created = await cdp.call<{ targetId?: string }>("Target.createTarget", { url: "about:blank" });
    targetId = created.targetId;
  }
  if (!targetId) throw new Error("Chrome page target unavailable");
  const attached = await cdp.call<{ sessionId?: string }>("Target.attachToTarget", { targetId, flatten: true });
  if (!attached.sessionId) throw new Error("Chrome target session unavailable");
  return attached.sessionId;
}

export async function captureMsoScreen(opts?: {
  shell?: ScreenshotShell;
  width?: number;
  height?: number;
}): Promise<ScreenshotResult> {
  const shell: ScreenshotShell = opts?.shell && ["macos", "windows", "dashboard", "ios", "android"].includes(opts.shell)
    ? opts.shell
    : "macos";
  const width = clamp(opts?.width, 900, 1920, 1440);
  const height = clamp(opts?.height, 600, 1200, 900);
  const secret = process.env.OS_SESSION_SECRET ?? "";
  if (secret.length < MIN_SECRET_LEN) throw new Error("OS_SESSION_SECRET is not configured strongly enough");
  const origin = internalOrigin();
  const policy = await currentSessionPolicy(configuredSessionCookieScope());
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "mso-shot-"));
  // Dedicated ephemeral viewer-only session: never borrows a real Owner/Operator device
  // and is revoked immediately once the capture finishes.
  const ephemeral = mintEphemeralViewerSession(policy, secret, 60_000);
  let chrome: ChildProcess | undefined;
  let cdp: CdpPipeClient | undefined;

  try {
    chrome = spawn("/usr/bin/google-chrome", buildChromeArgs(profile), {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    });
    const pipeIn = chrome.stdio[3] as Writable | null;
    const pipeOut = chrome.stdio[4] as Readable | null;
    if (!pipeIn || !pipeOut) throw new Error("Chrome debugging pipe unavailable");
    cdp = new CdpPipeClient(pipeIn, pipeOut);
    chrome.once("error", (err: Error) => cdp?.close(`Chrome spawn failed: ${err.message}`));
    chrome.once("exit", (code) => cdp?.close(`Chrome exited unexpectedly (code ${code ?? "null"})`));
    const pageSession = await attachPageTarget(cdp);

    await cdp.call("Page.enable", {}, pageSession);
    await cdp.call("Runtime.enable", {}, pageSession);
    await cdp.call("Network.enable", {}, pageSession);
    await cdp.call("Emulation.setDeviceMetricsOverride", {
      width, height, deviceScaleFactor: 1, mobile: false,
      screenWidth: width, screenHeight: height,
    }, pageSession);
    // Loopback HTTP cannot accept `__Host-` cookies; use the non-Secure fallback name.
    const cookie = await cdp.call<{ success?: boolean }>("Network.setCookie", {
      name: LEGACY_SESSION_COOKIE,
      value: ephemeral.token,
      url: origin,
      path: "/",
      httpOnly: true,
      secure: false,
      sameSite: "Strict",
    }, pageSession);
    if (cookie.success === false) throw new Error("Could not seed screenshot session cookie");

    const isMobileShell = shell === "ios" || shell === "android";
    const shellPrefs = JSON.stringify({
      desktop: isMobileShell ? "macos" : shell,
      mobile: isMobileShell ? shell : "ios",
      override: shell,
    });
    await cdp.call("Page.addScriptToEvaluateOnNewDocument", {
      source: `try { localStorage.setItem('sv:shell', ${JSON.stringify(shellPrefs)}); } catch {}`,
    }, pageSession);
    await cdp.call("Page.navigate", { url: `${origin}/` }, pageSession);

    const deadline = Date.now() + 10_000;
    let ready = false;
    while (Date.now() < deadline) {
      const r = await cdp.call<{ result?: { value?: boolean } }>("Runtime.evaluate", {
        expression: `Boolean(document.querySelector('[data-chrome="${shell}"], #main-content[data-shell="${shell}"]'))`,
        returnByValue: true,
      }, pageSession).catch(() => ({ result: { value: false } }));
      if (r.result?.value) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 140));
    }
    if (!ready) throw new Error(`MSO shell did not become ready for screenshot (${shell})`);
    await new Promise((resolve) => setTimeout(resolve, 650));

    const brokenCheck = await cdp.call<{ result?: { value?: string[] } }>("Runtime.evaluate", {
      expression: `Array.from(document.querySelectorAll('img')).filter((img) => {
        const rect = img.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && (!img.complete || img.naturalWidth === 0);
      }).map((img) => img.getAttribute('src') || 'img')`,
      returnByValue: true,
    }, pageSession).catch(() => ({ result: { value: [] } }));
    const broken = brokenCheck.result?.value ?? [];
    if (broken.length > 0) {
      throw new Error(`MSO screenshot aborted: broken image assets (${broken.slice(0, 5).join(", ")})`);
    }

    const shot = await cdp.call<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false,
    }, pageSession);
    if (!shot.data) throw new Error("Chrome returned an empty screenshot");
    return { mimeType: "image/png", data: shot.data, width, height, shell };
  } finally {
    ephemeral.revoke();
    try { cdp?.close(); } catch { /* noop */ }
    try { chrome?.kill("SIGTERM"); } catch { /* noop */ }
    await fs.rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
}
