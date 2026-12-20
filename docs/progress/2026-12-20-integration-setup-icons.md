# Reveal and copy keys in Integrations setup

Open Integrations, select a provider and choose a direct connection. Each
saved secret keeps its existing Owner-only eye and copy buttons. Reading
a saved field still uses the audited reveal route.

The add and rotate forms now use the same two icon buttons. The private
setup page and embedded form use the existing manager icons. A blank
input never fetches or copies an existing key. Entering a replacement
enables copy for exactly that draft. Copy masks the input, reports failures
without displaying the value and does not submit the form. Clipboard history
remains under browser and OS control.

Escape, page hiding, window blur or 30 seconds ends a reveal. Expired and
exhausted forms discard the draft. Public fields have no key buttons.
The browser tests use synthetic values and cover keyboard activation,
copy while masked, clipboard refusal, expiry and owner changes. No MCP
tool, permission or provider connection was added.
