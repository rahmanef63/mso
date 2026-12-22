# Callable agent browser demo

This directory is an optional, non-sensitive MSO **project**, not an additional global MCP tool. Keep it inside the MSO checkout so that it imports the version-matched local browser broker. A trusted operator can register this directory as a project on an isolated test installation. The repository itself, the human Browser app and all existing project permissions remain unchanged.

1. Use the existing project capability discovery with the operator-registered project ID. Expect the single function `browse_demo`.
2. An already-authorized caller of `project_function_call` for that exact project/function can invoke it with `{"steps":["snapshot","type_query","show_details","open_summary","download_sample"],"query":"motion"}`. Never grant broader exec just to run this demo.
3. The function starts a fresh Chromium process and a private fixture on a random loopback port. It returns the observed text from each completed step and the verified sample byte count/checksum. It closes both at the end of each invocation. If the browser or OS sandbox is unavailable, the child exits nonzero; `code:0` and `JSON.parse(stdout).ok === true` are both required for a pass.

Use the canonical project tools as your client's version exposes them. No fields accept agent identity, network targets, paths, scripts, secrets, or selectors; the actual authority check remains in the existing MSO entry point. This fixture grants no access to authentication, live web accounts, other projects or arbitrary commands. It does not persist a session across calls. See the [operator contract](../../docs/progress/2026-12-22-local-agent-browser.md).

An MSO saved profile restricted to `mso-readonly` does **not** gain this function. The function name does not pin its implementation: use a reviewed, immutable checkout and pinned dependencies owned by the operator. Loopback here denotes synthetic test content, not multi-tenant service authentication.

A step can take up to ten seconds; the one-shot recipe also has a 25-second internal deadline and the project function a 30-second outer bound. These timeouts report failure or uncertain delivery; none replays a click.
