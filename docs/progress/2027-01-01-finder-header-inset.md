# Finder list header dividers

The macOS Dialogs reference (174:9424, header 4361:10590) has a 28 px header and 19 px cells, inset 4 px above and 5 px below. Align the three dividers to those cells while retaining the full sort buttons. The cell boundaries are a geometry reference only. There is no separate divider layer or exact MSO sort state in the reference.

The disclosure browser test failed at 20 px before the change and passed at 19 px after it. Light and dark component captures covered Name, a bottom-edge Size click and Enter to reverse. Only three divider endpoints changed per frame. No new source IDs, assets or fonts.
