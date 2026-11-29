# 9Router integration

9Router is a managed application in MSO. This document defines the server/VPS contract so
future changes do not confuse its upstream npm CLI, Docker runtime, public access, and
optional MSO dashboard proxy.

For automatic DNS, tunnel ingress, HTTPS checks and recovery, see
[`MANAGED-DOMAINS.md`](./MANAGED-DOMAINS.md). The older
[`9ROUTER-MSO-APPHOST-RFC.md`](./archive/9ROUTER-MSO-APPHOST-RFC.md) remains historical design context.

## Distribution choice

Upstream publishes both:

- npm CLI: `npm install -g 9router` then `9router`;
- Docker: upstream tag `decolua/9router:latest`, resolved by MSO to the reviewed immutable
  digest in `security/managed-app-artifacts.env`, with port `20128` and persistent `/app/data`.

MSO uses **Docker for the managed server runtime**. The upstream README recommends Docker for
server/VPS use, and one owner avoids running two 9Router servers against the same port/data.
`scripts/managed-app-9router` is MSO's adapter for install/update/status/uninstall; it is not
evidence that upstream lacks a CLI.

## Runtime contract

Default container:

```text
name: 9router
image: decolua/9router@sha256:<reviewed digest from security/managed-app-artifacts.env>
restart: unless-stopped
host bind: 127.0.0.1:20128 -> container 20128 (0.0.0.0 only with NINE_ROUTER_EXPOSE_PUBLIC=1)
state: ~/.9router -> /app/data
DATA_DIR: /app/data
proxy network: joins `NINE_ROUTER_PROXY_NETWORK` (default `dokploy-network`) when that network exists, while keeping the host port loopback-only
health: GET http://127.0.0.1:20128/api/health
health/version display: GET http://127.0.0.1:20128/api/health and /api/version
update identity: running RepoDigest == security/managed-app-artifacts.env
```

MSO uses loopback for trusted internal health/version calls. Docker does not publish the
port publicly unless the operator explicitly opts in.

## Domain/split-origin UI with explicit public-IP exception

A 9Router installation must not depend on a domain. Only when `NINE_ROUTER_EXPOSE_PUBLIC=1` and MSO sees a globally-routable IPv4
on the host, its managed-app view advertises:

```text
http://<public-ip>:20128
```

The MSO 9Router window offers **UI / CLI**. When a split-origin domain is already configured,
**UI embeds that dashboard inside the feature shell**, the same way Hermes does. The direct
public-IP URL is only the fallback for installations without a domain. An HTTP public-IP URL
is not put in an HTTPS iframe because browsers block mixed content; in that fallback case MSO
opens the direct UI as a separate origin.

A custom domain is optional. Saved Cloudflare domain settings now reconcile DNS and tunnel
ingress after install/update/start/restart; readiness requires verified public HTTPS and
MSO authorization. Domain failures remain separate from runtime health. If a domain already
exists, set it explicitly instead of generating another hostname:

```dotenv
NINE_ROUTER_PUBLIC_URL=https://9-router.example.com
```

The managed-app API advertises a verified generated domain when available, followed by an
explicit `NINE_ROUTER_PUBLIC_URL` or direct `IP:20128` **only when
`NINE_ROUTER_EXPOSE_PUBLIC=1`**. The feature's existing explicit HTTPS app URL remains an
embedding override because it is already a
separate origin; this also preserves the application's own origin-scoped browser session.

## Split-origin embedding when a domain is configured

When the deployment already has a domain, use the same explicit split-origin contract as other vendor dashboards. This is the preferred UI path on that deployment:

```dotenv
NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE={id}.mso.example.com
OS_PUBLIC_ORIGIN=https://mso.example.com
```

Use `mso domain setup` once, deploy the template, then `mso mapp enable 9router`.
Only the exact `9router.mso.example.com` DNS/TLS route is provisioned. Opening the app from
MSO exchanges a short-lived app-bound ticket for a host-only app cookie. The cockpit cookie
is never widened; `OS_SESSION_COOKIE_DOMAIN` is obsolete. MSO prefers a configured app host over the
public-IP fallback and renders the dashboard in-shell. A failing domain must still not make the
running 9Router runtime appear unavailable.

An older standalone hostname such as `9-router.example.com` should proxy over the shared internal Docker network to `http://9router:20128` when Traefik runs in Docker. Do not target the host bridge IP while the host publish remains loopback-only. MSO does not need to delete or replace it when enabling managed-app support.

## CLI view

Do not auto-run any of these in the MSO terminal:

```text
9router          # starts a server
9router status   # not an upstream command
```

For the MSO-owned Docker runtime the safe opening command is:

```bash
docker logs --tail 80 9router
```

The terminal remains interactive afterwards. The upstream npm CLI can still be used
manually for its documented subcommands when an operator intentionally installed it, but it
is not MSO's server lifecycle authority.

## Lifecycle

- **Install**: pull image, create data directory, run container, wait for `/api/health`.
- **Start/stop/restart**: Docker lifecycle against the detected `9router` container.
- **Update check**: app `/api/version` response.
- **Update**: pre-update MSO state backup, pull image, recreate container, preserve data
  mount, wait for health.
- **Uninstall preview**: reports the container that would be removed and state/image kept.
- **Uninstall**: remove the container only. `~/.9router` and image remain.
- **Restore**: uses the normal managed-app state snapshot rules while the app is stopped.

## Verification

On a server where 9Router is installed:

```bash
./scripts/managed-app-9router --version
./scripts/managed-app-9router check --json
./scripts/managed-app-9router status
./scripts/managed-app-9router uninstall --yes --dry-run
curl -fsS http://127.0.0.1:20128/api/health
```

For a public-IP installation also confirm the public address responds from the intended
network. A local curl to the public address proves binding/routing on the host but does not
prove an upstream cloud firewall permits arbitrary external clients.

## Failure map

- **Old standalone domain works, new `9router.mso...` does not**: run
  `mso domain doctor 9router`; the DNS/tunnel/HTTPS diagnosis is separate from application health.
- **`401` on an anonymous split-origin request**: expected. Open the application from MSO
  to exchange a fresh app ticket; cockpit cookies do not authorize the app hostname.
- **`/health` says 404**: expected endpoint is `/api/health`.
- **npm update fails with ownership errors after Docker use**: do not mix npm-owned runtime
  updates with the Docker-managed `~/.9router` server state. Keep Docker as the VPS owner.
