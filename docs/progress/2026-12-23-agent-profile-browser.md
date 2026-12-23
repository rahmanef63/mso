# A saved profile can have its own browser

Issue #574 asked for a browser an agent owns, without giving it the operator's.

- **The grant is not part of the profile.** Profiles are cloned and edited, and a grant must not travel
  with either. It is stored beside the profile store and names one exact revision.
- **The tool is local to a profile run.** A global MCP tool would have offered it to every client.
- **The browser runs in its own process.** The typed adapter from #575 is reused, but a child process holds
  it. Pause and revoke can then end an action that is in progress by ending the process group, and the server
  never loads the browser driver.
- **Outcomes outlive the grant.** When a grant ends during an action, page text is withheld but the result
  still says if the action was applied or is unknown.
- **Cookies are never kept.** The adapter is anonymous, so a kept cookie could only be a sign-in.
- **The button says Pause, not Take over.** The Owner has no view of this browser, so the UI does not
  suggest one. A sign-in handoff would need a viewer and is not included.

Verified with real Chromium against a loopback fixture. Not verified on a deployed host.
