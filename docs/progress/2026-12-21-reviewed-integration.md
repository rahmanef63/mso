# MSO integration review, 21 December 2026

The integration combines the stacked credential, infrastructure, shell, connection and MCP changes. The Rust workspace keeps all nine crates, with versioned local dependencies. The ported crates are built and tested before any runtime switch.

- Demo credentials are scoped to the selected owner and folder. A stale response cannot select a new owner. Switching context requires dealing with any unsaved form first.
- Dokploy retains uncertain deploy intents across a failed status lookup. The application lock protects reconciliation.
- MCP widgets read full and ChatGPT responses. Upload hints are scope-aware. Workflow manifests still use internal action IDs.
- Installer verification extends into Lima. Offline DAST evidence must match the repository, workflow, ref, target and policy.
- The macOS status controls are split to keep the existing architecture limits.

The live host, account credentials and vault data are unchanged. Regression coverage uses synthetic state. A real Lima install, a live ChatGPT upload and an online baseline scan remain separate operational checks.
