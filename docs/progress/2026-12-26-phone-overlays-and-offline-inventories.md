# Phone overlays and offline inventories

Android Quick Settings, Recents and the app drawer share the current access
lifetime. A successful sign-out, an authenticated device replacement or a
role change discards transient overlays and the app filter. The monitor stays
mounted. A failed sign-out leaves the retry action available. Polling the
same session leaves the current search alone.

Phone Control Center respects side cutouts, uses visible touch targets and
keeps a focused control in view as the dialog resizes. An almost opaque
theme surface separates actions from wallpaper and Home text even without
backdrop blur. Closing Theme presets restores the connected opener when no
custom restore callback was supplied.

## Offline contracts

The demo answers the Assistant configuration, thread, profile, session,
tool, cockpit and peer reads with synthetic data. The sample agent is
disabled. Inventory reads return example projects and zones. No external
connection, credential or peer is needed. The existing Resource Explorer
handler still takes precedence. Unsupported session details and writes
remain unavailable. The example conversation does not persist edits.

Infrastructure keeps independent errors for the two inventories. One
provider can be inspected while the other is unavailable. Authentication
and role failures still block the inventory. A superseded result or
diagnostic cannot replace a newer refresh or clear its busy state.

## Verification

Run the frontend unit suite and the phone landscape browser suite. Cover
a rejected logout followed by retry, a stable session poll with the drawer
open, an owner change, keyboard wrap, Account disclosure, a rotated focused
select and focus return after Theme presets. Check both directions of a
partial inventory failure and a successful refresh. The offline tests do
not establish sign-in, persistence, provider connectivity or native device
behavior.

## Follow-up checks on the draft

A cached monitor snapshot stays visible while the next access check is in
flight. The monitor now exposes that refresh through `aria-busy`. The phone
test holds the response until the drawer opens and waits for that same refresh
to complete before checking the search field and drawer state.

The desktop icon layer now uses the existing chrome loader on authenticated
macOS and Windows desktops, including its progress and retry handling.
Phones, Dashboard and signed-out desktops no longer load the icon layer at
startup. The bundle limit is unchanged.
