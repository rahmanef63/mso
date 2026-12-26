# Window focus, mobile drafts and reachable controls

A small Files window clipped the snap chooser. macOS and Windows now share a
keyboard-accessible chooser that fits the work area. Press Up or Down on Maximize
to open it and Escape to return focus. The menu touches its trigger so a slow
pointer can reach it without closing it. The titlebar keeps the Files background
opaque on dark macOS and leaves room for the title on narrow Windows frames.

Dashboard now reveals the selected tile beneath its actual header and returns
the list of minimized windows to view on Overview. Resizing preserves the
selection and narrow screens keep minimized labels legible. Filtering does not reset an
intentional workspace scroll. The visible labels on Dashboard launchers and
macOS status buttons are included in their accessible names. Integrations
confirmation text now tracks the currently displayed provider.

An unsaved Clipboard draft follows its exact open window when Android Home
unmounts the panel. Closing the window, changing access or signing out clears
that memory. It is never written to the layout. Both phone shells respect side
insets. Android overlays keep keyboard focus and the app drawer scrolls full
icon rows. The iOS Back label uses a stronger mix of the current theme colors.

The signed-in Dashboard scrolls within its own viewport. Its header measurement
is applied after ResizeObserver delivery so WebKit can settle the layout. A
quick resize back to the original width also rechecks the selected tile.
System Monitor uses an opaque theme surface for Details. On Android its compact
buttons are at least 48 px tall. Widget headings and the inactive window pin
use the theme foreground colors without a second opacity reduction.

## Regression coverage

Use the Svelte snap geometry tests and the existing window-shell and
phone-landscape browser suites. Exercise the 240 by 180 minimum window,
the wrapped Dashboard header, Home and Recents, reopening a closed Clipboard,
and a 568 by 320 phone with simulated 44 px side cutouts. The tests use
synthetic fixtures. Physical devices, real sign-in, connected services and
deployment need separate evidence.
