# One approved HTTPS request per workflow secret

Issue #572 asked for a way to use an existing Workflow Secret in one reviewed REST call without a new
vault, a shell or a general fetch tool.

- **The binding lives outside the graph.** The owner saves the destination, header, secret name and
  payload fields, then approves that exact revision. A graph holds only the action ID and payload, so
  exporting, editing or importing a graph cannot redirect the secret.
- **Saving never approves.** Save and authorize are separate, and authorize names the reviewed revision,
  so an edit made in between is not approved unseen.
- **It is a node, not an MCP tool.** Workflow secrets belong to one device's workflows. A global tool
  would have offered the same request to every MCP client.
- **No automatic retry.** A timed out request may have been applied. The failure says if it was sent.
- **The transport is the existing one.** `safeProviderFetch` already pins the checked address and never
  follows redirects. Its plain HTTP opt-in is refused here.
- `mso workflow variable-set` used to pass the value to `jq` and `curl` as an argument, where other
  processes could read it. It now goes through STDIN.
