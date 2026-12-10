# 2026-12-10 Apple container chrome

Branch `cursor/apple-container-chrome-a76c`.

Containers separate by fill and drop shadow. The resting 0.5px ring is gone from `--shadow-win` and `--shadow-pop`, and macOS window frames, docks, sections, metric cards, widget cards, and the Control Center panel no longer draw a matching stroke. High contrast puts the stroke back.

Phone widget rows stay in the home column at every width, so they do not sit on the clock. The Windows monitor card stops short of the widget column. The desktop terminal key row stays hidden above 640px. Memory graph labels keep a gap and a halo. The brightness track uses the label color so it stays visible on a light panel.
