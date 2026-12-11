import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Camoufox noVNC webroot", () => {
  it("serves distro assets through a runtime overlay with the metadata noVNC fetches", () => {
    const script = readFileSync(new URL("../../scripts/camoufox-vnc-service", import.meta.url), "utf8");
    expect(script).toContain('NOVNC_SOURCE="${CAMOUFOX_NOVNC_SOURCE:-/usr/share/novnc}"');
    expect(script).toContain("mso-camoufox-novnc");
    expect(script).toContain('NOVNC_WEBROOT/package.json');
    expect(script).toContain('websockify --web="$NOVNC_WEBROOT"');
    expect(script).not.toContain("websockify --web=/usr/share/novnc");
    expect(script).toContain('x11vnc -remote stop');
    expect(script).toContain("trap 'exit 0' TERM");
    expect(script).toContain('wait "$WEBSOCKIFY_PID"');
    expect(script).not.toContain("exec websockify");
    expect(script).not.toContain("trap cleanup EXIT INT TERM");
  });

  it("generates a private 0600 Xauthority MIT-MAGIC-COOKIE via xauth and passes -auth to Xvfb and x11vnc", () => {
    const script = readFileSync(new URL("../../scripts/camoufox-vnc-service", import.meta.url), "utf8");
    expect(script).toContain("command -v xauth");
    expect(script).toContain('chmod 600 "$XAUTH_FILE"');
    expect(script).toContain('xauth -q -f "$XAUTH_FILE" source -');
    expect(script).toContain('export XAUTHORITY="$XAUTH_FILE"');
    expect(script).toContain('Xvfb "$DISPLAY" -auth "$XAUTH_FILE"');
    expect(script).toContain('x11vnc -display "$DISPLAY" -auth "$XAUTH_FILE"');
    expect(script).toContain('rm -f "$XAUTH_FILE"');
  });
});
