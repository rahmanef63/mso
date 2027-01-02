// Agent-card configuration variants.
import { compare, get, head, ROUTE } from "./rust-port-agent-card-harness.mjs";

export async function runConfigs() {
  await compare(
    { OS_A2A_INBOUND_ENABLED: "1", OS_PUBLIC_ORIGIN: "https://mso.hub.acme.org" },
    [
      ["public card", get(), 200],
      ["public slash", get("/"), 200],
      ["public HEAD", head(), 200],
      ["public slash HEAD", head("/"), 200],
      ["POST bare", ["POST", ROUTE], 405],
      ["POST same-origin", ["POST", ROUTE, { "Sec-Fetch-Site": "same-origin" }], 405],
      ["POST cross-site", ["POST", ROUTE, { "Sec-Fetch-Site": "cross-site" }], 405],
      ["PUT cross-site", ["PUT", ROUTE, { "Sec-Fetch-Site": "cross-site" }], 405],
      ["DELETE cross-site", ["DELETE", ROUTE, { "Sec-Fetch-Site": "cross-site" }], 405],
      ["OPTIONS", ["OPTIONS", ROUTE], 405],
      ["external session", get("?session=private-session"), 404],
      ["empty session", get("?session="), 200],
      ["space session", get("?session=+%20"), 200],
      ["duplicate session", get("?session=a&session=private"), 404],
      ["forwarded https session", get("?session=private", { "X-Forwarded-Proto": "https" }), 404],
      ["forwarded https card", get("", { "X-Forwarded-Proto": "https" }), 200],
    ],
  );

  await compare(
    { OS_A2A_INBOUND_ENABLED: "1", OS_PUBLIC_ORIGIN: "  https://Peer.Example:443/base  " },
    [
      ["normalized origin", get(), 200],
      ["normalized origin session", get("?session=private"), 404],
    ],
  );
  await compare(
    { OS_A2A_INBOUND_ENABLED: "1", OS_PUBLIC_ORIGIN: "http://mso.hub.acme.org" },
    [["http origin refused", get(), 404]],
  );
  await compare(
    { OS_A2A_INBOUND_ENABLED: "1", OS_PUBLIC_ORIGIN: "not a url" },
    [["invalid origin refused", get(), 404]],
  );
  await compare({}, [["missing origin refused", get(), 404]]);
  await compare(
    { OS_A2A_INBOUND_ENABLED: "0", OS_PUBLIC_ORIGIN: "https://mso.hub.acme.org" },
    [["disabled refused", get(), 404]],
  );
  await compare(
    {
      NEXT_PUBLIC_OS_DEMO: "1", OS_A2A_INBOUND_ENABLED: "1",
      OS_PUBLIC_ORIGIN: "https://mso.hub.acme.org",
    },
    [["demo refused", get(), 404]],
  );
  await compare(
    {
      OS_A2A_INBOUND_ENABLED: "1", OS_PUBLIC_ORIGIN: "https://mso.hub.acme.org",
      OS_A2A_ALLOW_LOOPBACK: "1", OS_A2A_LOOPBACK_ORIGIN: "http://example.com:4005",
    },
    [["invalid loopback disables card", get(), 404]],
  );

  await compare(
    port => ({
      OS_A2A_INBOUND_ENABLED: "0",
      OS_A2A_ALLOW_LOOPBACK: "1",
      OS_A2A_LOOPBACK_ORIGIN: `http://127.0.0.1:${port}`,
    }),
    [
      ["loopback card", get(), 200],
      ["loopback HEAD", head(), 200],
      ["loopback empty session", get("?session="), 200],
      ["loopback session missing", get("?session=nope"), 404],
      ["loopback forwarded https", get("", { "X-Forwarded-Proto": "https" }), 404],
      ["loopback forwarded https session", get("?session=nope", { "X-Forwarded-Proto": "https" }), 404],
      ["loopback slash", get("/"), 200],
    ],
  );

  await compare(
    port => ({
      OS_A2A_INBOUND_ENABLED: "0",
      OS_A2A_ALLOW_LOOPBACK: "1",
      OS_A2A_LOOPBACK_ORIGIN: "",
      PORT: String(port),
    }),
    [["PORT fallback origin", get(), 200]],
  );
  await compare(
    port => ({
      OS_A2A_INBOUND_ENABLED: "0",
      OS_A2A_ALLOW_LOOPBACK: "1",
      OS_A2A_LOOPBACK_ORIGIN: "",
      MSO_PORT: String(port),
    }),
    [["MSO_PORT fallback origin", get(), 200]],
  );
  await compare(
    port => ({
      OS_A2A_INBOUND_ENABLED: "1",
      OS_PUBLIC_ORIGIN: "https://mso.hub.acme.org",
      OS_A2A_ALLOW_LOOPBACK: "1",
      OS_A2A_LOOPBACK_ORIGIN: `http://127.0.0.1:${port + 1}`,
    }),
    [
      ["mismatched loopback port uses public", get(), 200],
      ["mismatched loopback port stays local", get("?session=private"), 404],
    ],
  );
}
