# Task Scheduler cadence edit and next-run preview

A saved schedule row could previously only be paused, resumed or deleted by
removing the whole workflow. Fixing a mistyped time meant recreating the
schedule and its action steps. Rows now carry an inline cadence editor and an
honest next-run line.

## Cadence edit

- `lib/workflow/schedule-store.ts` adds `setWorkflowScheduleConfig`, a
  cadence-only edit that runs inside `reviseGraph`: the caller's
  `expected_revision` is still enforced, the graph must be active, and the node
  must be a schedule. Action nodes, pinned organization targets, edges and
  positions are copied through untouched, and the new config is validated with
  `validateWorkflowSchedule` before it is stored.
- `POST /api/v1/workflows` `action=schedule_update` shares the pause/resume
  branch: operator role, `409` when the revision moved, `400` for a missing or
  invalid config.
- `TaskSchedulerApp` shows "Edit cadence" only for active schedules whose cron
  this editor can restate (daily, interval, one-time). A custom cron such as
  `0 9 1 * 3` stays read-only and says so instead of being silently rewritten.
  `ScheduleTimingFields` is shared by the create form and the row editor, so
  both write one config shape.

## Next run

`GET /api/v1/workflows?schedule_next=1` returns the next firing minute per saved
schedule node, computed by `nextScheduleRun` in `lib/workflow/schedule.ts`. That
function walks candidate minutes and confirms each one with `scheduleBucket`,
the same decision the scheduler tick uses, so the UI cannot advertise a minute
the scheduler would skip. The row labels the value as a preview of the saved
cadence, not a scheduler claim, and says "Paused" or "No further run" when that
is the truth.

## Mobile regression fixed in the same change

The new row actions first collapsed the text column to zero width at 390px:
`li` used a flex row with `flex: none` on the action group, so the wrapped text
column shrank until words stacked one letter per line. The row is now a
two-column grid with `minmax(0, 1fr)` for the text and a single-column fallback
below 30rem.

## Next-run preview: half-hour offset DST

Australia/Lord_Howe runs on +10:30 with a 30-minute DST shift, so 02:30 local can land at both
:00 and :30 inside the same UTC hour and a local time can be skipped or repeated by 30 minutes. The
preview walked one arithmetic candidate per cron minute per UTC hour, which silently skipped the
02:30 fire on 2026-10-04 (+11), reporting the next day instead. It now detects a UTC hour whose
local hour did not advance by exactly one and scans that hour minute by minute, letting
`scheduleBucket` decide. That path is only taken across transitions, so the ordinary scan cost is
unchanged. Covered by a minute-by-minute oracle comparison plus fold, gap, month and year rollover
cases.

## Cadence edit: inline revision-mismatch recovery

Saving a cadence edit while another writer had moved the graph produced a global banner
("Workflow changed on the server. Refresh before retrying.") while the editor stayed open. The
typed values survived, but the only way forward was to guess: refresh the whole app, reopen the
editor, retype, and hope the next save won the race.

A stale revision is now handled in place and kept distinct from a rejected config:

- `409` keeps the editor open with the typed values, shows an inline alert, and replaces Save with
  "Reload latest and save", which takes focus so a keyboard user is not left on a dead button.
- recovery is two deliberate steps, never reload-and-save in one click: "Reload latest cadence"
  reads the newer revision and shows its cadence in full, and only then an explicit "Save my
  values" replaces it. A one-click reload-and-save would have overwritten another editor's change
  to that same schedule without ever showing it.
- the reload distinguishes an unrelated graph revision ("this schedule's cadence is still the one
  you opened") from a changed cadence ("Another editor saved a different cadence ... Saving your
  values will replace the cadence shown above"), and warns before the replace.
- typed values survive both steps. A second stale conflict after a reload returns to the review
  step rather than saving. If the schedule was deleted meanwhile the editor closes with an
  explicit message.
- a validation error or a non-409 rejection stays a plain inline error with no recovery button, so
  the user is never invited to retry a request that will fail again.

## Review split

This branch is the scheduler-only slice, rebased onto `main` at `873ae77a`. The Task Manager retry
fixes and the Explorer download fixes from the same working session were left out on purpose; they
touch `workflow-runs-api.ts`, `resource-explorer/*` and their suites and are not needed for a
scheduler review. Every scheduler file on this branch is byte-identical to the verified candidate
(`6af30842`); the only differences are the untouched retry block in
`tests/task-workspace.browser.mjs` and the `test:browser` list, which here names only the scheduler
suites.

## Preview and reload failures stay honest

Two claims were unsupported by the data. A failed next-run preview cleared the map and the row said
"No further run for this cadence" — a statement about the schedule made from a failed read. And a
reload whose graph list could not be read fell through to the stale rows and reported "this
schedule's cadence is still the one you opened" as if it had just checked.

Now: the row says "Next run preview is unavailable. Refresh to try again." when the preview failed
(and still says "Paused" for a paused schedule, which remains true); a reload that cannot read says
"Could not read the newer revision. Your values are kept; reload again to retry.", offers no "Save
my values", and keeps the editor and typed values. Recovering once the service returns works from
the same button. `nextRunText` is a pure helper with unit tests for each state.

## Verification

- `lib/workflow/schedule.test.ts`: interval, one-time, daily and weekly cron
  next-run cases plus an agreement check that the previewed minute fires and no
  earlier minute does.
- `lib/workflow/task-workspace.test.ts`: cadence edit keeps action nodes, edges
  and positions, rejects an invalid config, a stale revision and a non-schedule
  node.
- `app/api/v1/workflows/schedule-edit.test.ts`: operator requirement, revision
  forwarding, 409/400 responses, next-run map including a paused node.
- `frontend/svelte/tests/task-schedule.test.ts`: cadence round-trip, including
  that a custom cron is not reported as editable.
- `frontend/svelte/tests/task-workspace.browser.mjs`: real Chromium at
  1366x900 and 390x844 drives pause, resume, next-run, cadence edit and the
  paused message.

## Not proven

- The preview is computed from the saved config on the server, not read from the
  scheduler's own timer state, so it does not account for a run already claimed
  in the current minute.
- No DST-transition browser check for the row label; `nextScheduleRun` reuses
  the tested `scheduleBucket` timezone path.
