# Terminal: xterm VT100 parity landed upstream, scrollback search highlight was off by the viewport

## What was already true

The xterm.js VT100 emulator (`@xterm/xterm` + `@xterm/addon-fit`) replaced the span
renderer, and that work is on `main` as part of `c8ced31a`
(#409, "feat(v2): audit cleanup, gate parity, and Tier 1 feature restoration").
`term-xterm.ts`, `TerminalPane.svelte`, `TerminalKeyBar.svelte` and
`tests/terminal-xterm.test.ts` on `main` are byte-identical to that commit, so the
lane's own local commit rebased onto `main` as an empty change and was dropped.

Re-verified here rather than assumed: `git diff 5747becb origin/main -- frontend/svelte/src/lib/terminal frontend/svelte/tests/terminal-xterm.test.ts` is empty.

## What was still broken

`searchLines` in `term-buffer.ts` indexes the array returned by `lines()`, which walks
the whole scrollback with `buffer.active.getLine(at)` — **absolute buffer rows**. The
pane then called:

```ts
term.select(match.line, match.start, match.length)
```

and the glue translated the row before handing it to xterm:

```ts
select: (line, start, length) => term.select(start, line - term.buffer.active.viewportY, length)
```

xterm's `select(column, row, length)` expects **buffer** coordinates, not viewport
ones. `SelectionService._getMouseBufferCoords` converts the other way by *adding*
`buffer.ydisp`, and `selectLines(start, end)` also takes raw buffer line indexes. So
subtracting `viewportY` shifted the highlight up by the scroll amount: search a string
that is on screen while scrolled down and the selection lands on a different line.

Fix: pass the row through unchanged, with a comment naming the coordinate space, plus
a guard in `terminal-xterm.test.ts` that fails if the translation comes back.

`scrollToLine` above it is correct — xterm's `scrollToLine` compares against
`buffer.ydisp` itself, so the caller-supplied absolute line is the right input there.

## Verification actually run

```sh
cd frontend/svelte && node --experimental-strip-types --test tests/*.test.ts
# 413 tests, 413 pass, 0 fail (cargo must be on PATH: tests/cutover-drill.test.ts builds rust-shell)

cd frontend/svelte && node --experimental-strip-types --test tests/terminal-xterm.test.ts
# 11 tests, 11 pass

bun run svelte:check               # svelte-check clean, 413 tests pass
bun run svelte:build               # build/ written, exit 0
bun run check:features             # healthy within ratchets
bun run svelte:audit               # clean at high/critical
```

Not run: the browser E2E suite (`bun run svelte:e2e`). No terminal journey exists in
`tests/browser.mjs` / `tests/t3-workspace.browser.mjs`, so it would not exercise this
path, and this lane did not add one.

## Remaining

The highlight fix is covered by a source-level guard, not a live emulator assertion:
`node --test` has no DOM, so `createXtermSession` cannot be exercised there. A real
regression test needs the browser suite plus a synthetic `/api/v1/term/*` backend.
