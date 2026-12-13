# Android dock fits the phone width

The Android bottom bar listed every workspace app in one row with
`overflow-x: auto`, so a phone-width preview scrolled sideways. A phone
hotseat does not do that.

The bar now keeps five apps: Alfa Assistant, Files, Code Editor, Docs, and
Workflows, falling back to the first visible apps when a role cannot see one
of those. The home grid and All apps still list the full catalog. Minimized
windows sit on a wrapping row under the bar instead of widening it.
