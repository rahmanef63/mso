# Shared UI typography and mobile shell review

The five shell profiles share the local Plus Jakarta Sans token. The first demo
checkpoint at 477353888d45 opened 43 app entry windows on the same synthetic
dataset as bcfa4a431215. This covers entry screens, with no connected services
or writes. Code and paths retain their own content typography.

The review identified clipping around a simulated display cutout and line
breaks inside file sizes and dates in narrow split panes. The iOS preview
banner now reserves the device inset and its measured height reduces the
workspace. A regular browser without the banner still uses the system inset.
Files wraps kind, size and date as distinct values. Utility cards, editor
controls and shortcut labels follow the shared interface typeface.

Check the phone demo with 0 and 47 px insets, open Settings from the home
screen, then split Files on an 820 px tablet and compare both directories.
Keep native device checks and source-layer verification open. Reference
screens, fonts and source inventories stay outside the repository.
