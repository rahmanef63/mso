<h1 align="center">MSO · Manef Shell OS</h1>
<p align="center"><strong>A self-hosted control plane for AI agents.</strong><br>Manage a Linux host from a Svelte 5 desktop, the <code>mso</code> CLI or an MCP client. Serve the workspace with Rust and keep API permissions in Bun.</p>
<p align="center"><a href="https://manef.dev/mso/demo">Interactive Demo</a> · <a href="https://mso.manef.dev/">Full Demo</a> · <a href="./docs/QUICKSTART.md">First 10 minutes</a> · <a href="./docs/LAUNCH-READINESS.md">Launch readiness</a> · <a href="./docs/README.md">Docs</a></p>
<p align="center"><a href="https://github.com/rahmanef63/mso/actions/workflows/ci.yml"><img alt="Tests and build" src="https://github.com/rahmanef63/mso/actions/workflows/ci.yml/badge.svg" /></a> <a href="https://github.com/rahmanef63/mso/actions/workflows/security-alerts.yml"><img alt="Actual open security findings" src="https://github.com/rahmanef63/mso/actions/workflows/security-alerts.yml/badge.svg" /></a> <a href="./LICENSE"><img alt="License: PolyForm Noncommercial 1.0.0" src="https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-blue" /></a> <a href="./docs/MIGRATION-STATUS.md"><img alt="Svelte 5, Rust host and Bun API" src="https://img.shields.io/badge/runtime-Svelte_5_%2B_Rust_%2B_Bun-orange" /></a></p>
<table align="center"><tr><th><a href="#desktop">Desktop</a></th><th><a href="#mobile-and-cli">Mobile &amp; CLI</a></th><th><a href="#rust-host">Rust</a></th><th><a href="#mcp-tool-calling">MCP</a></th><th><a href="#install-or-update-mso-from-this-repo">Install</a></th><th><a href="#product-comparison">Compare</a></th></tr></table>

[**Workspace audit** · 37 apps, 5 shells](./docs/progress/2026-12-15-workspace-audit.md) · [**v0.3.0** · 6,192 tests passed](./docs/progress/2026-12-15-adoption-and-assurance.md) · [Local test results](./docs/progress/2026-12-15-adoption-and-assurance.md#check-results-for-the-local-work) · No independent certification claimed · [Download total unavailable](./docs/progress/2026-12-15-adoption-and-assurance.md#downloads)
## Desktop
**MSO v0.3.0** brings a new Svelte 5 interface to Files, Settings, Integrations and the rest of the workspace. Switch between macOS, Windows and Dashboard. Right-click the desktop to edit widgets or press **Ctrl+K** for **Switch apps**, **Notification Center** and **Theme presets**. [Desktop shortcuts and wallpaper options](./docs/progress/2026-12-16-svelte-shell-and-rust-assets.md)
[![MSO desktop tour with Alfa, project files, integrations, workflows and the Windows launcher](./docs/media/demo.gif)](./docs/media/demo.gif)

## Mobile and CLI
| iOS and Android | Interactive `mso` Agent terminal |
|:---:|:---:|
| [![Browse Files, Settings, Integrations and Alfa on iOS and Android](./docs/media/mobile.gif)](./docs/media/mobile.gif) | [![Start the CLI, browse skills and prepare a prompt](./docs/media/mso-cli.gif)](./docs/media/mso-cli.gif) |
| Open a folder, then use Back to return to the list. | Run `mso` and type `/skills` to inspect available skills. |

The demos use synthetic data. Static previews for [desktop and mobile](./docs/media/mso-hero.webp) and [CLI](./docs/media/mso-cli.webp) are available.

## Rust host
**How much memory does the Rust host use?** Streaming two concurrent 8 MiB downloads reduced median peak memory from **17.3 to 1.5 MiB** for the Rust process in five Linux test runs. [Reproduce the benchmark](./docs/RUST-SHELL-PLAN.md#static-asset-memory-measurement). Browser and Bun memory are separate.

Bun runs the default server and the full API. To serve Svelte through Rust, [build the host](./docs/RUST-SHELL-PLAN.md#run-the-rust-host) with `bun run build:rust` and run `bun run start:rust` alongside Bun on port 4005. Rust streams the Svelte build, negotiates Brotli or gzip for precompressed assets and answers matching ETags with an empty `304`. Uncompressed files support single byte ranges. On Linux, `--native-metrics` reads CPU, memory and process data after Bun authorizes the request. See [runtime boundaries and migration status](./docs/MIGRATION-STATUS.md).

## MCP tool calling
**How does MSO run a tool call?** A Model Context Protocol (MCP) client discovers tools with `tools/list`, then requests one with `tools/call`. [MSO MCP V3](./docs/mcp/README.md) groups actions into 20 tools. The server checks permissions at execution. For a read-only CPU, RAM and disk snapshot, use these `tools/call` parameters.
```json
{"name":"mso_system","arguments":{"action":"snapshot"}}
```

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

## Minimum machine specs
| Profile | CPU | RAM | Disk | OS & Runtime |
|---|---|---|---|---|
| **Minimum (MSO Core)** | 1 vCPU (`x86_64` / `arm64`) | 512 MiB (+ 1 GiB swap for build) | 1 GiB free | Linux (Ubuntu 22.04+ / Debian 12+), Node `22.12+`/`24.x`/`26+`, Bun `>=1.4.2` |
| **Recommended (Core + AppDeck)** | 2+ vCPU | 2 to 4 GiB | 10+ GiB free | Linux + Docker (for n8n, OpenClaw, 9Router, Camoufox) + Rust (`rustc`) for native shell builds |

## Install or update MSO from this repo
Run on Linux, macOS via Lima, Windows via WSL2 or Android via Termux and Ubuntu PRoot. Connect from iOS or iPadOS as a PWA.
```bash
curl -fsSL https://raw.githubusercontent.com/rahmanef63/mso/main/scripts/install.sh | bash
mso doctor
mso
mso web
```
In Windows PowerShell, run `iwr -useb https://raw.githubusercontent.com/rahmanef63/mso/main/scripts/install-windows.ps1 | iex`.
The installer installs the pinned release (not unreleased `main`) and checks every payload's SHA-256; see [download, check, run](./docs/INSTALL.md#download-check-run). The raw application binds to **127.0.0.1** by default. [Platform support](./docs/PLATFORMS.md) · [Full installation guide](./docs/INSTALL.md) · [Android / Termux](./docs/TERMUX.md) · [CLI reference](./docs/CLI.md)

On a detached release checkout, rerun the installer to pick up the next pinned release. On a tracked main checkout, use `mso update`. Read [maintenance and recovery](./docs/MAINTENANCE.md) before resetting or uninstalling.

## How do I connect ChatGPT, Codex or Claude Code over MCP?
The standard installer leaves MCP off. [Enable MCP](./docs/MCP.md#enable-mcp-and-choose-a-scope) on a protected HTTPS origin and start with `OS_MCP_MAX_SCOPE=read`. SI-Coder is optional.

1. Open **Settings → MCP Servers → Client Setup Guide** and choose your client.
2. Choose **Copy snippet** and follow the client instructions. For ChatGPT, use the HTTPS endpoint, select OAuth and authorize on an approved owner device.
3. Grant the minimum useful scope, refresh/scan the client's tools, and enable MSO in the conversation. Try `@MSO check server status without changing anything`.

| Direction | What it does |
|---|---|
| **Incoming** | Your AI client asks MSO to perform an authorized host or project operation. |
| **Outgoing** | MSO calls external services and project MCP servers with separate credentials. |

**What can an MCP client do?** `read` permits inspection, `write` adds bounded changes and `exec` allows execution as the service user. The token and server policy both limit access. Never paste credentials into a prompt.

[How to use MCP (Bahasa Indonesia)](./docs/MCP-HOW-TO.md) · [ChatGPT setup/reference](./docs/CHATGPT-PLUGIN.md) · [Protocol and security](./docs/MCP.md) · [Legacy tool catalog](./docs/generated/MCP-CATALOG.md)

## Develop MSO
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

MSO combines an agent workspace with MCP access. For Linux administration, compare Cockpit. For app deployment, compare Coolify and Runtipi. For metrics, compare Netdata.

[![MSO compared with nine alternatives across six capabilities. Open the full comparison for sources.](./docs/media/comparison.svg)](./docs/COMPARISON.md)

<details><summary>Compare by use case and open the evidence for each product</summary>

**Strong** marks a core strength. **Partial** means limited coverage. **Not offered** means outside the product’s core scope.

| Product and best fit | Workspace | Linux admin | App delivery | Monitoring | Roles | AI and MCP |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| [**MSO**](docs/COMPARISON.md#mso)<br>Mobile-first private Linux workspace | **Strong** | Partial | Partial | Partial | Partial | **Strong** |
| [**Cockpit**](docs/COMPARISON.md#cockpit)<br>Deep graphical Linux administration | Partial | **Strong** | Partial | Partial | **Strong** | Not offered |
| [**Coolify**](docs/COMPARISON.md#coolify)<br>Self-hosted Git/PaaS delivery | Partial | Partial | **Strong** | Partial | **Strong** | Partial |
| [**Portainer**](docs/COMPARISON.md#portainer)<br>Container and stack operations | Partial | Partial | **Strong** | Partial | Partial | Partial |
| [**Netdata**](docs/COMPARISON.md#netdata)<br>High-resolution observability and RCA | Partial | Not offered | Not offered | **Strong** | Partial | **Strong** |
| [**Tailscale SSH**](docs/COMPARISON.md#tailscale-ssh)<br>Identity-aware private remote access | Not offered | Partial | Not offered | Not offered | **Strong** | Partial |
| [**File Browser**](docs/COMPARISON.md#file-browser)<br>Archived focused web file management | Partial | Not offered | Not offered | Not offered | Partial | Not offered |
| [**ttyd**](docs/COMPARISON.md#ttyd)<br>Small, focused web terminal | Partial | Not offered | Not offered | Not offered | Partial | Not offered |
| [**CasaOS**](docs/COMPARISON.md#casaos)<br>Friendly personal-cloud home server | Partial | Partial | Partial | Partial | Not offered | Not offered |
| [**Runtipi**](docs/COMPARISON.md#runtipi)<br>Curated one-click self-hosted apps | Partial | Not offered | **Strong** | Partial | Not offered | Not offered |

</details>

[Criteria](docs/COMPARISON.md#criteria) · [Method](docs/COMPARISON.md#method) · [Notes and evidence](docs/COMPARISON.md#notes-and-evidence) · Reviewed 2026-11-24

<!-- comparison:end -->

**License ([PolyForm Noncommercial 1.0.0](./LICENSE)):** Free to use, modify, and self-host for personal, educational, and noncommercial use. **Commercial use, resale, or paid hosting is prohibited** without a written [commercial license](./LICENSE-EXCEPTION.md). · [Third-party notices](./LICENSES/THIRD-PARTY-NOTICES.md) · [Code of Conduct](./CODE_OF_CONDUCT.md) · [Workspace guide](./docs/WORKSPACE-GUIDE.md)
