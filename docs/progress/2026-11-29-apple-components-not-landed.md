# The 853-line Apple components: not landed, on purpose

Earlier I told Rahman these were worth landing as unlanded work. That was wrong, and this
note records why so nobody re-opens it from the same starting point.

## What they are

Three untracked files sitting in the `t3/apple-settings-files-ui` worktree:

| File | Lines |
| --- | --- |
| `AppSquircleIcon.svelte` | 164 |
| `AppleSheet.svelte` | 422 |
| `AppleSlider.svelte` | 267 |

They look substantial, and they are not on `main`. Both of those facts are true and neither
of them means "pending work".

## Why they are not

**1. They are not in the branch's own commits.** `git cat-file -e 1524ef50:<path>` fails for
all three. The branch tip does not contain them; they exist only as untracked files in the
working directory. Uncommitted leftovers, not a branch's deliverable.

**2. Two commits deliberately deleted them as dead code.**

- `09dfc6c8 fix(svelte): remove dead frontend files/assets and fix ControlCenter bugs`
- `c8ced31a feat(v2): audit cleanup, gate parity, and Tier 1 feature restoration (#409)`

`git log --diff-filter=D` names those two for all three paths. Restoring them would undo a
deletion that was made on purpose, twice.

**3. Nothing imports them.** `grep -rn "AppleSheet|AppleSlider|AppSquircleIcon"` over the
whole repo returns no reference outside the three files themselves. They are not in
`shell-registry.ts`, not in `feature-contracts.ts`, and `AppleSheet` is imported only by
itself via `AppSquircleIcon`.

**4. The thing they would replace already works.** `ControlCenter.svelte` renders its own
vertical sliders at line 424 onward: `role="slider"`, `aria` wiring, a `.cc-vslider:focus-visible`
ring. `AppleSwitch`, `AppleSegmented`, `AppleAccentPicker`, `AppleDeviceSwitcher` and
`AppleIcons` are the Apple controls `main` actually kept and uses. There is no gap these
three would fill.

## What was done instead

Nothing. The files stay where they are, untouched. The worktree is left alone rather than
deleted, so the decision is reversible if a human disagrees with the reasoning above.

If they are ever wanted, the honest framing is "a design experiment that was abandoned", not
"853 lines of lost work". Landing them would need a consumer, tests, and a `feature-contracts`
entry, which is a feature decision, not a cleanup.
