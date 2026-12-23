// Only the trusted local launcher can create a browser. Never inherit arbitrary host credentials.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function launchFixtureBrowser(engine, { headed = false } = {}) {
  const home = await mkdtemp(join(tmpdir(), "mso-browser-home-"));
  const env = { HOME: home, TMPDIR: home, PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" };
  if (headed) for (const key of ["DISPLAY","WAYLAND_DISPLAY","XDG_RUNTIME_DIR","XAUTHORITY"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const clear = () => rm(home, { recursive:true, force:true });
  let browser;
  try { browser = await engine.launch({ headless: !headed, chromiumSandbox: true, timeout: 7000, env }); }
  catch (e) { await clear(); throw e; }
  return { browser, async close(){try {await browser.close();} finally {await clear();}} };
}
