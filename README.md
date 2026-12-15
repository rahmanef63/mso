<h1 align="center">MSO · Manef Shell OS</h1>
<p align="center"><strong>A self-hosted control plane for AI agents.</strong><br>Svelte 5 cockpit. Bun host by default. Rust shell is opt-in.</p>
<p align="center">Run a Linux workspace from your browser, terminal or Model Context Protocol (MCP) client. Inspect files, check server health and give agents scoped access to projects and workflows.</p>
<p align="center"><a href="https://manef.dev/mso/demo">Interactive Demo</a> · <a href="https://mso.manef.dev/">Full Demo</a> · <a href="./docs/QUICKSTART.md">First 10 minutes</a> · <a href="#install-or-update-mso-from-this-repo">Install</a> · <a href="./docs/LAUNCH-READINESS.md">Launch readiness</a> · <a href="./docs/README.md">Docs</a></p>
<p align="center"><a href="https://github.com/rahmanef63/mso/actions/workflows/ci.yml"><img alt="Tests and build" src="https://github.com/rahmanef63/mso/actions/workflows/ci.yml/badge.svg" /></a> <a href="https://github.com/rahmanef63/mso/actions/workflows/security-alerts.yml"><img alt="Actual open security findings" src="https://github.com/rahmanef63/mso/actions/workflows/security-alerts.yml/badge.svg" /></a> <a href="./LICENSE"><img alt="License: PolyForm Noncommercial 1.0.0" src="https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-blue" /></a> <a href="./docs/MIGRATION-STATUS.md"><img alt="Runtime: Svelte 5 UI, Bun host by default" src="https://img.shields.io/badge/runtime-Svelte_5_%2B_Bun-orange" /></a></p>

## MSO v0.3.0 preview

[![MSO Svelte desktop walkthrough with synthetic project files and system metrics](./docs/media/demo.gif)](./docs/media/demo.gif)

**Try it without a server.** The [interactive demo](https://manef.dev/mso/demo) and [full workspace](https://mso.manef.dev/) use synthetic data. Open Files and switch from macOS to Windows with the same project open. [Static preview](./docs/media/mso-hero.webp)

| What's in the preview | Try it |
|---|---|
| **Svelte 5 UI** | Switch between macOS, Windows, Android and iOS layouts or use Dashboard. Desktop apps load on demand and show a progress bar while you wait. |
| **Rust hybrid mode** | Build [`mso-shell-host`](./docs/RUST-SHELL-PLAN.md) and select `MSO_RUNTIME=hybrid` to serve the UI in front of Bun. Bun still handles the application API. |
| **MCP tool calling** | Ask an authorized client to read CPU, memory and disk usage with [`sys_stats`](./docs/generated/MCP-CATALOG.md). Start with read access. |
| **Agent handoffs** | Resume a [session](./docs/COGNITIVE-RUNTIME.md), review workflow runs and keep [project notes](./docs/AGENT-VAULT.md) separate for each repository. |

## How does MSO run a tool call?

A client discovers tools with `tools/list` and requests one with `tools/call`. MSO checks the caller's permissions again at execution. A visible tool can still be denied.

```mermaid
flowchart TD
    UI["Svelte workspace or MSO CLI"] --> API["Bun host · /api/v1"]
    Client["MCP client"] --> MCP["/mcp · OAuth and token scope"]
    API --> Guard{"Host operation allowed?"}
    MCP --> Guard
    Guard -->|No| Deny["Return a permission error"]
    Guard -->|Yes| Run["Read metrics, inspect files or run a permitted task"]
    Run --> Result["Return the result to the caller"]
```

**Do I need Rust?** No. The default installation runs on Bun. See [architecture](./docs/ARCHITECTURE.md) and [migration status](./docs/MIGRATION-STATUS.md) for the native route boundaries.

## Minimum machine specs
| Profile | CPU | RAM | Disk | OS & Runtime |
|---|---|---|---|---|
| **Minimum (MSO Core)** | 1 vCPU (`x86_64` / `arm64`) | 512 MiB (+ 1 GiB swap for build) | 1 GiB free | Linux (Ubuntu 22.04+ / Debian 12+), Node `22.12+`/`24.x`/`26+`, Bun `>=1.4.2` |
| **Recommended (Core + AppDeck)** | 2+ vCPU | 2 to 4 GiB | 10+ GiB free | Linux + Docker (for n8n, OpenClaw, 9Router, Camoufox) + Rust (`rustc`) for native shell builds |

## Install or update MSO from this repo
**Linux, macOS, Windows/WSL2, Android/Termux · iOS/iPadOS client.** MSO keeps one Linux host-runtime contract and adapts the machine around it.

| Machine | Supported path |
|---|---|
| Linux | Native host (canonical POSIX installer) |
| macOS | Lima Linux guest (canonical POSIX installer auto-routes) |
| Windows | WSL2 Linux distro (PowerShell bootstrap) |
| Android | Termux + Ubuntu PRoot (canonical POSIX installer auto-routes) |
| iOS / iPadOS | PWA/client to a protected MSO host |
```bash
curl -fsSL https://raw.githubusercontent.com/rahmanef63/mso/main/scripts/install.sh | bash
mso doctor
mso
mso web
```
Windows PowerShell: `iwr -useb https://raw.githubusercontent.com/rahmanef63/mso/main/scripts/install-windows.ps1 | iex`.
The raw application binds to **127.0.0.1** by default. [Platform support](./docs/PLATFORMS.md) · [Full installation guide](./docs/INSTALL.md) · [Android / Termux](./docs/TERMUX.md) · [CLI reference](./docs/CLI.md)

Run `mso update` to update from main. Read [maintenance and recovery](./docs/MAINTENANCE.md) before resetting or uninstalling.

## How do I connect ChatGPT, Codex or Claude Code over MCP?
The standard installer leaves MCP off. [Enable MCP](./docs/MCP.md#enable-mcp-and-choose-a-scope) on a protected HTTPS origin and start with `OS_MCP_MAX_SCOPE=read`. SI-Coder is optional.

1. Open **Settings → MCP Servers → Client Setup Guide** and choose your client.
2. Choose **Copy snippet** and follow the client instructions. For ChatGPT, use the HTTPS endpoint, select OAuth and authorize on an approved owner device.
3. Grant the minimum useful scope, refresh/scan the client's tools, and enable MSO in the conversation. Try `@MSO check server status without changing anything`.

| Direction | What it does |
|---|---|
| **Incoming** | Your AI app -> MSO -> permitted server/project operations. |
| **Outgoing** | MSO -> external services/project MCPs with separately configured credentials. |

**What can an MCP client do?** `read` permits inspection, `write` adds bounded changes and `exec` allows execution as the service user. The token and server policy both limit access. Never paste credentials into a prompt.

[How to use MCP (Bahasa Indonesia)](./docs/MCP-HOW-TO.md) · [ChatGPT setup/reference](./docs/CHATGPT-PLUGIN.md) · [Protocol and security](./docs/MCP.md) · [Generated tool catalog](./docs/generated/MCP-CATALOG.md)

## Develop MSO
<details><summary>Interactive CLI preview</summary>

![Interactive `mso` Agent terminal](./docs/media/mso-cli.webp)
</details>

```bash
bun install --frozen-lockfile && bun run svelte:install
bun run gate:smart && bun run check:features && bun run verify
bun run test:features && bun run audit:strict
```
Use Bun >=1.4.2 and Node 22.12+ / 24.x / 26+. [Product requirements](./PRD.md) · [Contributing](./CONTRIBUTING.md) · [Development](./docs/DEVELOPMENT.md) · [Modular features](./docs/MODULAR-FEATURES.md) · [Changelog](./docs/CHANGELOG.md)

## Is MSO safe to expose publicly?
**Public Alpha / Developer Preview.** Keep the host private or use authenticated HTTPS. Approve only trusted devices. Owner and `exec` access can run commands as the service user. Model providers may receive selected context. [Security policy](./SECURITY.md) · [Verification and known limits](./docs/SECURITY-ASSURANCE.md)

<!-- comparison:start -->

## Product comparison

Browser workspace · Linux host administration · Application delivery · Monitoring and observability · Roles and delegation · Built-in AI and MCP. Read the bars in that order (█ Strong, ▒ Partial, ░ Not offered).

| Product | Ratings | Strong | Partial | Not offered |
|---|---|---:|---:|---:|
| MSO | `█▒▒▒▒█` | 2 | 4 | 0 |
| Cockpit | `▒█▒▒█░` | 2 | 3 | 1 |
| Coolify | `▒▒█▒█▒` | 2 | 4 | 0 |
| Portainer | `▒▒█▒▒▒` | 1 | 5 | 0 |
| Netdata | `▒░░█▒█` | 2 | 2 | 2 |
| Tailscale SSH | `░▒░░█▒` | 1 | 2 | 3 |
| File Browser | `▒░░░▒░` | 0 | 2 | 4 |
| ttyd | `▒░░░▒░` | 0 | 2 | 4 |
| CasaOS | `▒▒▒▒░░` | 0 | 4 | 2 |
| Runtipi | `▒░█▒░░` | 1 | 2 | 3 |

[Compare individual criteria, evidence and limitations](docs/COMPARISON.md) · reviewed 2026-11-24.

<!-- comparison:end -->

**License ([PolyForm Noncommercial 1.0.0](./LICENSE)):** Free to use, modify, and self-host for personal, educational, and noncommercial use. **Commercial use, resale, or paid hosting is prohibited** without a written [commercial license](./LICENSE-EXCEPTION.md). · [Third-party notices](./LICENSES/THIRD-PARTY-NOTICES.md) · [Code of Conduct](./CODE_OF_CONDUCT.md) · [Workspace guide](./docs/WORKSPACE-GUIDE.md)
