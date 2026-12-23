<h1 align="center">MSO · Manef Shell OS</h1>
<p align="center"><strong>A self-hosted control plane for AI agents.</strong><br>Manage your own Linux host from a browser, a phone, the <code>mso</code> CLI or an MCP client.</p>
<p align="center"><a href="https://manef.dev/mso/demo">Interactive Demo</a> · <a href="https://mso.manef.dev/">Full Demo</a> · <a href="./docs/QUICKSTART.md">First 10 minutes</a> · <a href="./docs/LAUNCH-READINESS.md">Launch readiness</a> · <a href="./docs/README.md">Docs</a></p>
<p align="center"><a href="https://github.com/rahmanef63/mso/actions/workflows/ci.yml"><img alt="Tests and build" src="https://github.com/rahmanef63/mso/actions/workflows/ci.yml/badge.svg" /></a> <a href="https://github.com/rahmanef63/mso/actions/workflows/security-alerts.yml"><img alt="Actual open security findings" src="https://github.com/rahmanef63/mso/actions/workflows/security-alerts.yml/badge.svg" /></a> <a href="./LICENSE"><img alt="License: PolyForm Noncommercial 1.0.0" src="https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-blue" /></a> <a href="./docs/MIGRATION-STATUS.md"><img alt="Svelte 5, Rust host and Bun API" src="https://img.shields.io/badge/runtime-Svelte_5_%2B_Rust_%2B_Bun-orange" /></a></p>
<table align="center"><tr><th><a href="#desktop">Desktop</a></th><th><a href="#mobile-and-cli">Mobile &amp; CLI</a></th><th><a href="#rust-host">Rust</a></th><th><a href="#mcp-tool-calling">MCP</a></th><th><a href="#install-or-update-mso-from-this-repo">Install</a></th><th><a href="#product-comparison">Compare</a></th></tr></table>

> **Source-available, not OSI open source.** The [PolyForm Noncommercial 1.0.0](./LICENSE) license lets you read, run, change and share MSO for noncommercial purposes. Commercial use needs a [written license](./LICENSE-EXCEPTION.md).
>
> **Status: Public Alpha / Developer Preview.** No third-party security audit. Read [the security summary](#is-mso-safe-to-expose-publicly) before you install it.

## What it is and who it is for
MSO is a web workspace for one Linux machine you own: files, terminal, code editor, system monitor, workflows, a real remote browser and AI agents. "OS" describes the look. It installs on your Linux system and does not replace it.

It fits one technical owner, or a small trusted team that shares one server. It does not fit you if you need named user accounts, SSO, tenant isolation, a hosting service or free commercial use.

## Desktop
[![MSO desktop tour with Alfa, project files, integrations, workflows and the Windows launcher](./docs/media/demo.gif)](./docs/media/demo.gif)

One Svelte 5 workspace provides the macOS, Windows, Dashboard, iOS and Android layouts. Its [window registry and implementation ledger](./docs/SVELTE-IMPLEMENTATION.md) distinguish the windows MSO builds from the external tools they display. Right-click the desktop to edit widgets or press **Ctrl+K** for commands. The recordings use synthetic data.

## Mobile and CLI
| iOS and Android | Interactive `mso` Agent terminal |
|:---:|:---:|
| [![Browse Files, Settings, Integrations and Alfa on iOS and Android](./docs/media/mobile.gif)](./docs/media/mobile.gif) | [![Start the CLI, browse skills and prepare a prompt](./docs/media/mso-cli.gif)](./docs/media/mso-cli.gif) |
| Open a folder, then use Back to return to the list. | Run `mso` and type `/skills` to inspect available skills. |

Still images: [desktop and mobile](./docs/media/mso-hero.webp) · [CLI](./docs/media/mso-cli.webp)

## Try the demo locally
This needs Git, Node and Bun, plus a C++ toolchain and Python 3 for one native module. Vite serves the demo on your computer. The browser uses synthetic API responses and an in-memory filesystem; you do not need to start the MSO API, sign in or give the demo access to your Linux files.
```bash
git clone https://github.com/rahmanef63/mso.git && cd mso
bun install --frozen-lockfile && bun run svelte:install
cd frontend/svelte && MSO_DEMO_MODE=1 bun run dev   # open http://127.0.0.1:5173
```

## Minimum machine specs
| Profile | CPU | RAM | Disk | OS & Runtime |
|---|---|---|---|---|
| **Minimum (MSO Core)** | 1 vCPU (`x86_64` / `arm64`) | 512 MiB (+ 1 GiB swap for build) | 1 GiB free | Linux (Ubuntu 22.04+ / Debian 12+), Node `22.12+`/`24.x`/`26+`, Bun `>=1.4.2` |
| **Recommended (Core + AppDeck)** | 2+ vCPU | 2 to 4 GiB | 10+ GiB free | Linux; Docker for the n8n and 9Router apps; Rust only if you build the native host |

## Install or update MSO from this repo
Run this as a normal user, not root. It works on Linux, on macOS through Lima, in WSL2, and on Android through Termux with Ubuntu PRoot. iOS and iPadOS connect as a PWA.
```bash
curl -fsSL https://raw.githubusercontent.com/rahmanef63/mso/main/scripts/install.sh | bash
mso doctor      # check the install
mso web         # open the workspace
mso             # start the terminal agent
```
In Windows PowerShell, run `iwr -useb https://raw.githubusercontent.com/rahmanef63/mso/main/scripts/install-windows.ps1 | iex`.

The installer uses a pinned release, not unreleased `main`, and checks the SHA-256 of what it downloads. To read it first, see [download, check, run](./docs/INSTALL.md#download-check-run). The app listens on **127.0.0.1** by default.

- **Update a default install:** run the installer again. It stays on the pinned release (a detached Git checkout), so `mso update` refuses there.
- **Update an install that follows `main`:** run `mso update`. Choose this channel at install time with `--ref main`.
- **Uninstall:** stop MSO, then run `mso uninstall`. It previews first and keeps your data unless you add `--purge`. See [maintenance and recovery](./docs/MAINTENANCE.md).

[Platform support](./docs/PLATFORMS.md) · [Installation guide](./docs/INSTALL.md) · [Android / Termux](./docs/TERMUX.md) · [CLI reference](./docs/CLI.md) · [Troubleshooting](./docs/TROUBLESHOOTING.md)

## Is MSO safe to expose publicly?
Not directly. Reach it through a VPN, an SSH tunnel or authenticated HTTPS.

- **An Owner session is a shell.** It can run commands and change files as the Linux user that runs MSO. Use a dedicated non-root user.
- **Login needs a password and an approved device.** Each device is Viewer, Operator or Owner. These are app roles over one Linux account, not separate users.
- **Filters are not a sandbox.** Folder limits and the command filter reduce accidents. They do not contain an Owner, or an agent with `exec` scope.
- **AI providers see what you send them.** Prompts, and files or logs that an agent reads, go to the provider you choose.

Report a vulnerability [privately on GitHub](https://github.com/rahmanef63/mso/security/advisories/new). [Security policy](./SECURITY.md) · [What is tested and what is not](./docs/SECURITY-ASSURANCE.md)

## MCP tool calling
ChatGPT, Claude Code, Codex and other Model Context Protocol clients can use MSO. MCP is off after a standard install. [Enable it](./docs/MCP.md#enable-mcp-and-choose-a-scope) on a protected HTTPS origin, start with `OS_MCP_MAX_SCOPE=read`, then follow **Settings → MCP Servers → Client Setup Guide**.

`read` allows inspection, `write` adds bounded changes and `exec` runs commands as the service user. The server checks the scope on every call. For example, a client reads CPU, memory and disk with these `tools/call` parameters:
```json
{"name":"mso_system","arguments":{"action":"snapshot"}}
```
[MCP V3 tools](./docs/mcp/README.md) · [ChatGPT setup](./docs/CHATGPT-PLUGIN.md) · [Protocol and security](./docs/MCP.md) · [Panduan Bahasa Indonesia](./docs/MCP-HOW-TO.md)

## Rust host
Bun serves the default application API. The optional Rust cockpit serves the same Svelte build, forwards supported requests to Bun, and adds its own Alfa peer endpoint (`GET/POST /api/v1/alfa/peers`); standalone Bun does not provide it. To try the cockpit, build the UI and run `bun run build:rust`, then `bun run start:rust` with Bun listening on loopback port 4005. [How to run it](./docs/RUST-SHELL-PLAN.md#run-the-rust-host) · [Migration status](./docs/MIGRATION-STATUS.md)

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

## Contribute
Small fixes are welcome. [CONTRIBUTING.md](./CONTRIBUTING.md) has a short path for a first pull request. [Architecture](./docs/ARCHITECTURE.md) · [Development](./docs/DEVELOPMENT.md) · [Product requirements](./PRD.md) · [Changelog](./docs/CHANGELOG.md) · [Code of Conduct](./CODE_OF_CONDUCT.md) · [Third-party notices](./LICENSES/THIRD-PARTY-NOTICES.md)
