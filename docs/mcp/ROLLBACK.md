# MSO MCP V3 Rollback Guide

## 1. Instant runtime rollback (zero code revert)

To immediately restore legacy 129-tool / 127-tool `tools/list` discovery and legacy bootstrap instructions without reverting code:

```bash
# In .env.local or systemd service override:
MSO_MCP_CATALOG_MODE=legacy
```

Then restart the service via the supported operator lifecycle (`mso update` or authorized service restart) and rescan MCP tools in external clients (ChatGPT / Claude / Cursor).

Notes:
- Legacy tool calls (`fs_read`, `sys_stats`, `projects_list`, etc.) remain callable even in default `v3` mode unless `MSO_MCP_ALLOW_LEGACY_CALLS=0` is explicitly set.
- Switching `MSO_MCP_CATALOG_MODE` back to `v3` (or unsetting it) restores the compact 20-tool catalog.

## 2. Git branch / commit rollback

This work lives on isolated feature branch `feat/mcp-v3-consolidation` branched from `main` at `61061951`.

- Before merge: simply stay on `main` (`61061951`) or delete the feature branch/worktree after preserving any desired notes.
- After merge (if ever needed): revert the merge commit cleanly on a recovery branch:

```bash
git revert -m 1 <merge-commit-sha>
```

No database schema migrations, persistent user-data format changes, or `~/.mso` credential mutations were introduced by MCP V3.
