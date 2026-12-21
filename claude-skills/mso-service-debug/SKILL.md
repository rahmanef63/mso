---
name: mso-service-debug
description: "Diagnose an MSO or managed-app failure with the smallest safe path: telemetry, bounded status and logs, one scoped system batch only when needed, then restart and verify."
metadata:
  mso:
    risk: medium
    policy: observe-before-restart
---

# /mso-service-debug — diagnose before touching service state

Call `mso_workflow(action="start")` directly for a multi-step incident and carry its exact `workflow_id` on every operational call. Begin with `mso_system(action="stats")`, `mso_apps(action="list")`, and `mso_apps(action="logs")`; these answer most CPU, memory, stopped-service, and journal questions without shell power.

For MCP failures, compare Bun `/api/health` with `mso update status`. The latter locates
the checkout even when invoked from a Windows-mounted WSL directory. The optional
`node scripts/lib/rust-runtime.mjs` diagnostic requires the checkout root. It checks
the active executable and native `/healthz` against the build. A missing, stale or
unverified shell needs operator attention. A standalone Bun result cannot verify a proxy.

If an approved restart is needed, first establish which supervisor owns this checkout.
Only the owner should restart the confirmed service. Then repeat `mso update status`
and one harmless authenticated read through the same client. For protocol mismatches
check the header and body version through the MCP route. Preserve strict validation.
Summarize only the status and error class. Never paste service arguments or raw logs.

Do not restart first and erase the failure state. Record the first concrete error, inspect its configuration/source, then make the smallest repair. Prefer `mso_apps(action="power")` for known managed applications. After restart, verify active state, endpoint health, relevant logs, and—when UI changed—capture the MSO screen. Save the verified route with `mso_workflow(action="finish")`.
