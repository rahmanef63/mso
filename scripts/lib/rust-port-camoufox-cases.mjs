// Base synthetic states for the Camoufox session differential comparison.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  OPERATOR,
  OWNER,
  OWNER_PARENT,
  PATH,
  REVOKED,
  VIEWER,
  alternateHost,
  badSignature,
  bearerOnly,
  crossSite,
  ephemeralViewer,
  forgedHeader,
  forgedSignature,
  invalidThenOwner,
  legacyOwner,
  originMatch,
  originOther,
  ownerRequest,
  request,
  sameOrigin,
  sessionWith,
  validThenBad,
  viewerHost,
} from "./rust-port-camoufox-session.mjs";
import { linkPassword, passwordFile, resetPassword } from "./rust-port-camoufox-files.mjs";

export function camoufoxStates() {
  const states = [];
  const add = (name, setup, requests) => states.push({ name, setup, requests });
  const withSession = (id, overrides) => {
    const s = sessionWith(id, overrides);
    return request(s.headers, { parent: s.parent });
  };

  add("auth and edge defaults", (home) => {
    resetPassword(home);
    passwordFile(home, "vncpassword\n");
  }, [
    ownerRequest(),
    ownerRequest(PATH + "/"),
    ownerRequest(PATH + "?x=1"),
    ownerRequest(PATH + "/?test=1"),
    ownerRequest(PATH, "HEAD"),
    ownerRequest(PATH + "/", "HEAD"),
    request(OPERATOR.headers, { parent: OPERATOR.parent }),
    request(VIEWER.headers),
    request({}),
    request({}, { target: PATH + "/" }),
    request({}, { target: PATH, method: "HEAD" }),
    withSession(1, { expires_at: 1 }),
    withSession(9),
    withSession(1, { cookie_epoch: "old-epoch-00000000" }),
    withSession(1, { cookie_scope: "domain:example.com" }),
    withSession(1, { issued_at: 999 }),
    request(REVOKED.headers),
    request(legacyOwner.headers, { parent: OWNER_PARENT }),
    request(validThenBad, { parent: OWNER_PARENT }),
    request(forgedHeader),
    request(bearerOnly),
    request(badSignature, { kind: "fallback" }),
    request(forgedSignature, { kind: "fallback" }),
    request(invalidThenOwner, { kind: "fallback", parent: OWNER_PARENT }),
    request({}, { rawLines: ["Cookie: theme=1", `Cookie: ${OPERATOR.headers.Cookie}`], parent: OPERATOR.parent }),
    request({}, {
      rawLines: ["Cookie: __Host-session=bad.signature", `Cookie: ${OPERATOR.headers.Cookie}`],
      kind: "fallback",
      parent: OPERATOR.parent,
    }),
    request({}, {
      rawLines: [`Cookie: theme=\xe9; ${OPERATOR.headers.Cookie}`],
      kind: "fallback",
      parent: OPERATOR.parent,
    }),
    request({}, { rawLines: ["Cookie: theme=\xe9"], kind: "fallback" }),
    request(ephemeralViewer, { kind: "fallback" }),
    request(alternateHost, { kind: "fallback", parent: OWNER_PARENT }),
    ownerRequest(PATH, "PUT"),
    ownerRequest(PATH, "PUT", "native", crossSite),
    request({}, { target: PATH, method: "PUT" }),
    ownerRequest(PATH, "PATCH", "native", crossSite),
    request(crossSite, { target: PATH, method: "PATCH" }),
    ownerRequest(PATH, "DELETE", "native", crossSite),
    ownerRequest(PATH, "DELETE"),
    request(sameOrigin, { target: PATH, method: "DELETE" }),
    request(originMatch, { target: PATH, method: "DELETE" }),
    request(originOther, { target: PATH, method: "DELETE" }),
    ownerRequest(PATH, "OPTIONS"),
    request(sameOrigin, { target: PATH, method: "OPTIONS" }),
    ownerRequest(PATH, "POST", "native", sameOrigin),
    ownerRequest(PATH, "POST", "native", crossSite),
    request({}, { target: PATH, method: "POST" }),
    request(sameOrigin, { target: PATH, method: "POST" }),
    ownerRequest(PATH, "POST", "native", { Origin: "https://elsewhere.test" }),
    ownerRequest(PATH, "TRACE"),
    ownerRequest("http://mso.example.com" + PATH, "GET", "native"),
    request(viewerHost),
    request({ ...crossSite, Host: "camoufox.example.com" }, { target: PATH, method: "POST" }),
    request({ ...OWNER.headers, Host: "CAMOUFOX.EXAMPLE.COM.:443" }),
    ownerRequest(PATH + "/?mode=viewer"),
    ownerRequest(PATH + "/?mode=view%65r&x=1"),
    ownerRequest(PATH + "?mode=VIEWER"),
    ownerRequest(PATH + "?mode=viewer+"),
    ownerRequest(PATH + "?x=1&mode=viewer&mode=other"),
  ]);

  add("parent expiry variants", (home) => {
    resetPassword(home);
    passwordFile(home, "vncpassword\n");
  }, [
    withSession(1, { parent_expires_at: null }),
    withSession(1, { parent_expires_at: 12345 }),
    withSession(1, { parent_expires_at: 1e21 }),
    withSession(1, { issued_at: 1e21 }),
    withSession(1, { issued_at: 12345.5, extra: { z: 1 } }),
    withSession(1, { parent_expires_at: "12345" }),
    withSession(1, { parent_expires_at: false }),
    withSession(1, { parent_expires_at: {} }),
  ]);

  add("missing password file", (home) => resetPassword(home), [
    ownerRequest(),
    ownerRequest(PATH + "?mode=viewer"),
    ownerRequest(PATH, "HEAD"),
  ]);

  add("empty and whitespace password", (home) => {
    resetPassword(home);
    passwordFile(home, " \t\r\n\u00a0\u1680\u2000\u202f\u3000\ufeff\n");
  }, [ownerRequest(), ownerRequest(PATH + "?mode=viewer")]);

  add("password escaping and JS trim", (home) => {
    resetPassword(home);
    passwordFile(home, "\t\"pw\\x\"\nline\u0085 \n");
  }, [ownerRequest(), ownerRequest(PATH + "?mode=viewer")]);

  add("invalid UTF-8 password", (home) => {
    resetPassword(home);
    passwordFile(home, Buffer.from([0x61, 0xff, 0x62, 0x0a]));
  }, [ownerRequest(), ownerRequest(PATH + "?mode=viewer")]);

  add("directory at password path", (home) => {
    resetPassword(home);
    mkdirSync(join(home, ".vnc/passwd.txt"), { recursive: true, mode: 0o700 });
  }, [ownerRequest(), ownerRequest(PATH + "?mode=viewer")]);

  add("symlinked password file", (home) => {
    resetPassword(home);
    const dir = join(home, ".vnc");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const target = join(dir, "passwd-target.txt");
    writeFileSync(target, "linkedpw\n", { mode: 0o600 });
    chmodSync(target, 0o600);
    linkPassword(home, "passwd-target.txt");
  }, [ownerRequest()]);

  return states;
}

export const UNPORTED = [
  ["/api/v1/camoufox/service", "GET", OWNER.headers],
  ["/api/v1/camoufox/service", "POST", { ...OWNER.headers, ...sameOrigin }],
  ["/api/v1/camoufox/service/", "GET", OWNER.headers],
  ["/api/v1/camoufox/service/extra", "GET", OWNER.headers],
  [PATH + "//", "GET", OWNER.headers],
  [PATH + "/extra", "GET", OWNER.headers],
  ["/api/v1/camoufox/sessionX", "GET", OWNER.headers],
  ["/api/v1/camoufox", "GET", OWNER.headers],
  ["/api/v1/camoufox/", "GET", OWNER.headers],
  ["/api/v1/camoufox/other", "GET", OWNER.headers],
];
