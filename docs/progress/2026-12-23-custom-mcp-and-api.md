# Custom MCP, custom API and two vendor MCP servers

The owner asked for custom MCP and custom API connections, ElevenLabs MCP and OpenAI MCP in Integrations.

- **ElevenLabs needed OAuth, not a key field.** Its hosted server accepts OAuth only and the local
  package is deprecated. So MSO gained a general MCP sign-in (protected resource and server discovery,
  PKCE S256, client document or dynamic registration, renewal) that Custom MCP uses too.
- **OpenAI MCP is documentation only.** That is the server OpenAI publishes. The card says so, because a
  name such as "OpenAI MCP" suggests access to models or an account.
- **Custom API is one operation, not a fetch tool.** `custom-api.request` is bound to a saved address,
  header and method list. GET is the only method until the owner allows more, and redirects are not followed.
- **A token renewal keeps the session.** The MCP transport reads its headers and redaction from the live
  connection, and a project binding identifies the grant rather than the token.
- **A signed-in connection cannot be shared or exported.** The grant belongs to the account that approved it.
- Sign-in was tested against a fake OAuth server. It was not tested against ElevenLabs itself.
