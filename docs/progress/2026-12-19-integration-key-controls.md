# Reveal and copy stored Integrations fields

The Svelte provider detail previously listed setup and MCP routes without
the native manager's saved credential actions. Owners can now open
**Integrations → provider → Connection** and use the eye or copy icon
on each stored secret field. Rotation stays separate. Hosted credentials,
shared aliases, missing fields and public fields have no reveal controls.

The snapshot carries only the field key and label for these controls.
Each interaction uses the existing audited Owner-only reveal route. It
checks the active login and the selected owner, provider, connection and
field. This does not add a capability to MCP or to session consent.

Copy keeps the field masked. Explicit reveal stays local to the field
and clears on hide, Escape, timeout, loss of visibility, lock or unmount.
Switching owners cancels the outstanding read. Clipboard history is
controlled by the browser and OS.

The browser journey exercises both desktop and phone screens, a refused
read and a late response when changing owners. Unit tests cover metadata
filtering, target selection and rejected or mismatched responses.
