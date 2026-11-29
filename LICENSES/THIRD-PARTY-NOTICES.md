# Third-party notices

MSO itself is licensed under [PolyForm Noncommercial 1.0.0](../LICENSE). This file records the
licenses of other work that MSO depends on, vendors, or mirrors. The per-project analysis lives
in [`../docs/references/`](../docs/references/README.md).

Verified against the actual manifests on 2026-11-29: root `package.json`,
`frontend/svelte/package.json`, `rust-shell/Cargo.toml` and `rust-shell/Cargo.lock`.

## Bundled or mirrored content

| Artifact in this repo | Upstream | License | Notice |
|---|---|---|---|
| `lib/appearance/presets/registry-data.json` | [jnsahaj/tweakcn](https://github.com/jnsahaj/tweakcn) | Apache-2.0 | [`Apache-2.0.txt`](./Apache-2.0.txt) |
| `lib/infra/provider-icons.ts` | [simple-icons/simple-icons](https://github.com/simple-icons/simple-icons) | CC0-1.0 | path data only; brand trademarks stay with their owners |
| `frontend/svelte/src/lib/settings/theme-preset-{refined,bold,warm,artistic,moody}.ts` | derived from the tweakcn preset registry | Apache-2.0 | palette data transcribed into TypeScript; the Svelte tree's own catalogue, 29 entries |

Nothing from the React frontend survives: `components/ui/*` (shadcn/ui) and
`frontend/slices/icon-picker/lib/twemoji.ts` are **not present** in this repository. A
`components.json` file remains at the root and is the only shadcn residue; it configures no
build and no imported source. `frontend/slices/` and `components/ui/` do not exist, and a
repository search for `twemoji` returns zero hits. Do not cite either as a bundled dependency.

## First-party runtime dependencies (npm, installed not vendored)

`node_modules` is resolved from `bun.lock`; nothing under it is committed.

| Package | Version | License | Role |
|---|---|---|---|
| `@anthropic-ai/sdk` | `^1.8.0` | Apache-2.0 | assistant provider client |
| `node-pty` | `^1.1.0` | MIT | PTY for the terminal module, patched via `patches/node-pty@1.1.0.patch` |
| `sharp` | `^0.35.5` | Apache-2.0 | image processing for wallpapers, icons and media |
| `yaml` | `^2.9.1` | ISC | config and manifest parsing |

`node-pty` is listed under `trustedDependencies` because its native build runs at install
time. Two transitive packages under `@img/` ship as LGPL-3.0-or-later
(`@img/sharp-libvips-linux-x64`, `@img/sharp-libvips-linuxmusl-x64`); they are loaded
dynamically by `sharp` and are not modified or statically linked by MSO.

## Development and test dependencies (npm, installed not vendored)

Root `devDependencies`:

| Package | Version | License |
|---|---|---|
| `@axe-core/playwright` | `^4.14.0` | MPL-2.0 |
| `@eslint/js` | `^10.0.1` | MIT |
| `@playwright/test` | `^1.65.1` | Apache-2.0 |
| `@types/node` | `^22.20.5` | MIT |
| `@vitest/coverage-v8` | `5.1.0` | MIT |
| `@xterm/xterm` | `^6.0.0` | MIT |
| `eslint` | `^10.0.0` | MIT |
| `fast-check` | `^4.10.2` | MIT |
| `parse5` | `8.1.1` | MIT |
| `typescript` | `^5.9.3` | Apache-2.0 |
| `typescript-eslint` | `^8.72.2` | MIT |
| `vite` | `^8.3.8` | MIT |
| `vitest` | `5.1.0` | MIT |

`frontend/svelte` `devDependencies`:

| Package | Version | License |
|---|---|---|
| `@sveltejs/adapter-static` | `4.0.1` | MIT |
| `@sveltejs/kit` | `3.1.1` | MIT |
| `@sveltejs/vite-plugin-svelte` | `7.3.1` | MIT |
| `@types/node` | `^22.20.5` | MIT |
| `svelte` | `5.57.3` | MIT |
| `svelte-check` | `4.7.8` | MIT |
| `typescript` | `^6.0.0` | Apache-2.0 |
| `vite` | `8.3.5` | MIT |

`@axe-core/playwright` is MPL-2.0: it is used only as a test-time accessibility scanner
(`scripts/e2e/*.mjs`) and is neither bundled nor redistributed. `@xterm/xterm` is MIT and is
consumed by the CLI capture tooling (`scripts/capture-cli.mjs`); the browser terminal module
renders its own ANSI handling (`frontend/svelte/src/lib/terminal/term-ansi.ts`) and does not
bundle xterm.

## Rust workspace

`rust-shell/Cargo.toml` declares a workspace with two members, both first-party:
`crates/mso-shell-core` and `crates/mso-shell-host`. Both inherit
`license = "LicenseRef-PolyForm-Noncommercial-1.0.0"` from the workspace package block.

`rust-shell/Cargo.lock` currently resolves **only** these two packages: no third-party crate
is pinned. The core crate's dependency table is empty by design ("Zero-dependency Rust hybrid
shell core"), and the host crate depends only on `mso-shell-core`. There is therefore no Rust
third-party license obligation to record today. A future Tauri v2 desktop member (Stage R1)
would introduce crates.io dependencies and must update this file in the same change.

## Pinned artifacts downloaded at install time, not committed

| Runtime | Upstream | License | Pin |
|---|---|---|---|
| Camoufox browser | [daijro/camoufox](https://github.com/daijro/camoufox) | MPL-2.0 | `v156.0.1-beta.36`; archive and tree SHA-256 per platform in `scripts/camoufox-artifact.json` |
| Orca IDE | [stablyai/orca](https://github.com/stablyai/orca) | MIT | `v1.4.230`; upstream LICENSE and THIRD_PARTY_NOTICES extracted and digest-checked by `scripts/orca/asar-license.mjs` |
| 9Router | [decolua/9router](https://github.com/decolua/9router) | MIT | image digest `decolua/9router@sha256:f00fe389…` in `security/managed-app-artifacts.env` |
| Hermes Agent | [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent) | MIT | installer pinned to tag `v2026.8.27`, image digest in `security/managed-app-artifacts.env` |
| OpenClaw | [openclaw/openclaw](https://github.com/openclaw/openclaw) | MIT | operator-installed |
| OSV-Scanner | [google/osv-scanner](https://github.com/google/osv-scanner) | Apache-2.0 | image digest `ghcr.io/google/osv-scanner@sha256:8108ae94…` in `.github/workflows/security-core.yml` |

## Named for comparison only

Cockpit, Coolify, Portainer, Netdata, Tailscale SSH, File Browser, ttyd, CasaOS and Runtipi
appear in [`../docs/COMPARISON.md`](../docs/COMPARISON.md) as documented competitors. None of
their code is present here. See
[`docs/references/comparison-only.md`](../docs/references/comparison-only.md) for the
per-project license list, which includes GPL-3.0 projects that must not be bundled without a
compliance review.

n8n is licensed under the Sustainable Use License (fair-code). MSO bundles no n8n code and
only frames an operator-supplied instance; see
[`docs/references/n8n.md`](../docs/references/n8n.md).
