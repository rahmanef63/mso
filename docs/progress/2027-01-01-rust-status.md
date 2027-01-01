# Viewer status on the Linux development server

Port the explicit GET /api/status read against main 0a314efc, independently of the catalog draft. This takes the development table from 13 to 14 of 210 explicit API method pairs on this branch. The shell host keeps forwarding the request. All 141 Bun route modules remain in place.

Session validation precedes user and root lookup. Forwarding hints only describe access posture. An uncertain session goes to Bun and fails closed when unavailable. The root lists describe configuration without reading those paths or changing permissions. No response cache is added.

The existing auth shadow comparison adds 19 status cases, including a successful second cookie after fallback and a denied read. It also stops synthetic Bun and checks both outcomes. Run with Node and --debug after a locked debug build of mso-server and mso-shell-host. The fixture uses isolated state. Default roots assume both processes start with the same working directory and home.
