# Finder table alignment

The desktop List and Details rows use the existing disclosure hit area.
At standard scale the first label begins 51 CSS pixels from the table edge.
Kind uses the complete 140 pixel slot and 16 pixel end padding while idle.
Hover, keyboard focus and the open menu reserve space for the visible
controls. The entry button still ends before those controls. Large text
and coarse pointers keep their respective target sizes.

The compact table uses a down chevron for the ascending sample and an
up chevron in reverse order. Sorting, persisted state and accessible names
are unchanged. Unsorted columns leave 6 pixels at the end of the header.
The active column makes room for the indicator.

Run node tests/finder-disclosure.browser.mjs in frontend/svelte to check
the label, column, interaction targets and scrolling. Validate sort order
and keyboard focus in a desktop Files window as well.

On wide tables, Date Modified already contributes the 8 pixel gutter.
The name field uses the remaining space up to the column boundary. At
790 pixels it measures 319 pixels. Narrow layouts retain their existing
insets. A long-name browser fixture checks clipping, title, ellipsis,
column offset and the gutter at enlarged text.
