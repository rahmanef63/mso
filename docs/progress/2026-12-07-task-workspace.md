# MSO Task Scheduler, Task Manager and Explorer

The shell now opens Explorer, Task Scheduler and Task Manager as separate apps.
Task Scheduler saves ordinary workflow graphs. Create a daily, one-time or
interval schedule, then choose a saved workflow with a manual entry or an
ordered pair of active local/A2A seats from Organization. A one-time run keeps
its existing durable claim across restarts and receipt deletion. Pause and
resume change one schedule node with a revision check. A trigger already
dispatched can finish. A scheduled workflow can use its existing integration
connections, project flows and webhook configuration.

Agent steps created by Task Scheduler wait for a completed A2A task or an
immediate agent message. Local steps use the existing durable session worker.
The next step remains blocked when the first task fails, asks for input, or
misses its completion window. An accepted remote task is sent once per step and
polled for up to about two minutes. A manual retry starts a new run and may send
another request. Sharing the selected result with a following agent and saving
it as a report are opt-in. Task Manager shows existing receipts and the
current Owner device's Local Agent inbox.

Explorer reads private session artifact manifests as an Owner, with search,
source labels, preview and download. Progress reports can originate from a
scheduled agent chain, an explicit workflow output or an existing artifact
publisher. Registered formats are JSON reports and PNG, JPEG or WebP images.
An external webhook can deliver a JSON report or links inside that report.
In Workflows, use an active Webhook Trigger with an existing secret-variable
name, then connect it to an Output step with “Save JSON report to Explorer”
enabled and a report value path of `input.body`. Send a request to
`/api/v1/workflows/webhook/<graph-id>/<node-id>` with the configured authorization
and a stable idempotency key per delivery. The same artifact retention and quotas still apply.
