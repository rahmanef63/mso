# Phone shell follows the phone choice, and features scroll

A phone-width viewport was still drawing the Android shell after the phone
shell was set to iOS. The Android user-agent override treated the stored
default `ios` the same as "never chosen", so an Android preview kept winning.
A stored phone choice now stays iOS. Choosing the phone shell also clears a
stuck shell override.

Open feature windows on both phone shells were `overflow: hidden`, so the
feature could not scroll. The window body is now the one shell scroller
(`overflow-y: auto`, touch pan-y) for every mobile feature. Per-feature iPhone
layout stays for a later pass.
