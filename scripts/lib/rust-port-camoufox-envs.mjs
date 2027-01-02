// Environment-specific suites for the Camoufox session differential comparison.
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { session } from "./rust-port-shadow.mjs";
import { PATH, crossSite, owner } from "./rust-port-camoufox-session.mjs";
import { defaultPassword } from "./rust-port-camoufox-files.mjs";

const host = (value) => ({ headers: { ...owner, Host: value } });
const suite = (name, env, tests, setup = defaultPassword, settings) => ({ name, env, setup, settings, tests });

export function camoufoxEnvSuites() {
  const suites = [];
  const add = (...args) => suites.push(suite(...args));
  add("valid configured origin", { CAMOUFOX_VIEWER_ORIGIN: "https://browser.example.net" }, [
    { headers: owner },
    host("browser.example.net"),
    { ...host("browser.example.net"), method: "POST", kind: "native" },
    { ...host("camoufox.example.com"), kind: "fallback" },
  ]);
  add("trimmed configured origin", { CAMOUFOX_VIEWER_ORIGIN: "  https://browser.example.net  " }, [
    { headers: owner },
  ]);
  add("configured origin default port", { CAMOUFOX_VIEWER_ORIGIN: "https://camoufox.example.com:443" }, [
    { headers: owner },
    host("camoufox.example.com"),
  ]);
  add("configured origin empty query", { CAMOUFOX_VIEWER_ORIGIN: "https://camoufox.example.com?" }, [
    { headers: owner },
    host("camoufox.example.com"),
  ]);
  add("configured origin empty hash", { CAMOUFOX_VIEWER_ORIGIN: "https://camoufox.example.com#" }, [
    { headers: owner },
  ]);
  add("configured origin upper trailing dot", { CAMOUFOX_VIEWER_ORIGIN: "https://CAMOUFOX.Example.COM." }, [
    { headers: owner },
    { ...host("camoufox.example.com."), kind: "fallback" },
  ]);
  for (const value of [
    "http://camoufox.example.com",
    "https://user:pass@camoufox.example.com",
    "https://camoufox.example.com:8443",
    "https://camoufox.example.com/path",
    "https://camoufox.example.com/?q=1",
    "https://camoufox.example.com/#x",
    "https://mso.example.com",
    "   ",
  ]) {
    add("invalid configured origin " + JSON.stringify(value), { CAMOUFOX_VIEWER_ORIGIN: value }, [
      { headers: owner },
    ]);
  }
  add("derived operator sibling", { OS_PUBLIC_ORIGIN: "https://mso.operator.test" }, [
    host("mso.operator.test"),
    host("camoufox.operator.test"),
    host("CAMOUFOX.OPERATOR.TEST:443"),
  ]);
  add("derived uppercase trailing dot cockpit", { OS_PUBLIC_ORIGIN: "https://MSO.Operator.Test." }, [
    host("mso.operator.test."),
    host("camoufox.operator.test."),
  ]);
  add("two label cockpit has no sibling", { OS_PUBLIC_ORIGIN: "https://example.com" }, [
    host("example.com"),
  ]);
  add("template parent derives sibling", {
    OS_PUBLIC_ORIGIN: "",
    NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE: "{id}.mso.example.com",
  }, [host("localhost"), host("camoufox.example.com")]);
  add("single label cockpit uses template namespace", {
    OS_PUBLIC_ORIGIN: "https://localhost",
    NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE: "{id}.mso.example.com",
  }, [host("localhost"), host("camoufox.mso.example.com")]);
  add("template without token is disabled", {
    OS_PUBLIC_ORIGIN: "",
    NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE: "mso.example.com",
  }, [host("localhost")]);
  add("bare template token yields single label viewer", {
    OS_PUBLIC_ORIGIN: "",
    NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE: "{id}",
  }, [host("localhost")]);
  add("invalid public origin falls to template parent", {
    OS_PUBLIC_ORIGIN: "invalid",
    NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE: "{id}.mso.example.com",
  }, [host("localhost")]);
  add("password env override", { CAMOUFOX_VNC_PASSWD_TEXT: "custom.txt" }, [
    { headers: owner },
    { headers: { ...owner, Host: "mso.example.com" }, target: PATH + "?mode=viewer" },
  ], (home) => {
    defaultPassword(home);
    const file = join(home, "../custom.txt");
    writeFileSync(file, "custompw\n", { mode: 0o600 });
    chmodSync(file, 0o600);
  });
  add("empty password env override wins", { CAMOUFOX_VNC_PASSWD_TEXT: "" }, [
    { headers: owner },
    { headers: owner, target: PATH + "?mode=viewer" },
  ], (home) => {
    defaultPassword(home);
  });
  add("demo mode", { NEXT_PUBLIC_OS_DEMO: "1" }, [
    { headers: owner },
    { headers: {} },
    host("camoufox.example.com"),
    { headers: owner, method: "HEAD" },
    { headers: { ...owner, ...crossSite }, method: "POST" },
  ]);
  const shortCookie = { Cookie: "__Host-session=" + session({}, "too-short-secret") };
  add("short signing secret real session", { OS_SESSION_SECRET: "too-short-secret" }, [
    { headers: owner, kind: "fallback" },
    { headers: shortCookie, kind: "fallback" },
    { headers: {}, kind: "fallback" },
  ]);
  return suites;
}
