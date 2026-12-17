# 2026-12-17 — Agent routing and Universal Preview

Jellykit remains the manual launcher. Keep all 20 CLI adapters available to agents without adding launcher icons. Standard image conversion and thumbnails now run in process. The API and MCP capability checks accept a target format. Image and native audio previews include authorized, streamable cache artifacts.

Regression coverage in `lib/artcraft/agent-routing.test.ts` uses a temporary workspace without CLI binaries and checks routing, image dimensions, source preservation, scoped artifacts and cache reuse. Run `bun x vitest run lib/artcraft` from the repository root.
