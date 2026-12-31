# 2026-12-31 Shared semantic typography tokens, feature token parity, and 72bd9d26 UI reconciliation

## Summary

- Reconciled the UI-only subset of prior candidate `72bd9d265746` / `7cfff2a6e7f8` onto `origin/main` (`16232e7a`): single `WindowFrame` drag/resize ownership with explicit `data-window-grip`, removal of the nonfunctional window pin button (preserving Keep on Top in desktop floating menus), hiding unfinished widgets (`widget-visibility.ts`), Files folder search (`FilesFolderSearch.svelte`) with Escape/Cancel/Clear/IME focus recovery, external drag/drop target preview (`dropEntries`, `previewTarget`), and reusable `Intl.Collator` file sorting. Zero backend, auth, or network routes were changed.
- Added a single authoritative semantic typography, focus, and motion token layer in `frontend/svelte/src/styles.css` with per-shell specialization across all five shells (`macos`, `windows`, `ios`, `android`, `dashboard`) in `frontend/svelte/src/lib/shell/feature-surface.css` and `frontend/svelte/src/lib/shell/os-chrome.css`, grounded in verified macOS 27 and iOS/iPadOS 27 FigCraft scales plus authentic Windows, Android, and Dashboard platform conventions.
- Consolidated `.win-title` ownership across shell chrome, eliminated the global `.win-title` collision in `WindowsSettings` (renamed to `.win-settings-title`), defined missing `dashboard` `--shell-font`/`--shell-dur`/`--shell-ease` tokens, extended reduced-motion resets to all five shells, replaced hardcoded monospace in `MediaMarkdown.svelte` with `var(--font-mono)`, and removed feature-local `.feature-header` `0.875rem` overrides in `memory-graph` and `workflows`.
- Migrated all 25 non-shell feature modules to shared semantic typography and shell radius tokens, lowering `feature.boundaries.json` ratchets from `pixelFontSizeDeclarations: 103` to `0` and `fixedRadiusDeclarations: 334` to `0`, with contract unit tests in `frontend/svelte/tests/typography-tokens.test.ts`.

## Reference audit note

- Exhaustive search across local FigCraft archives (`MSO-Files.figcraft`, `MSO.figcraft`, `macOS-27-Community.figcraft`, `iOS-iPadOS-27-Community-Windows-Fonts-Fixed.figcraft`), prior Drive reports, and repository docs found no artifact labelled `MSO S1`; S1 parity is explicitly recorded as missing/unverified rather than claimed.
- Native Figma prototype gesture timing and live Console Studio Local board links remain unavailable in this environment; browser verification covers synthetic Chromium fixtures across desktop, tablet, and mobile viewports.
