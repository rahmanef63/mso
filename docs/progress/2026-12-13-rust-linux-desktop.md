# Linux desktop session and installer, score unchanged

Rust stays 84.5% and the hybrid program stays 90.2%. R1 stays 50% because
macOS and Windows bundles do not exist. R3 stays 85% because the live
`mso.service` was not switched. The default host is still Bun.

## What landed

- The existing Linux debug binary opened a 1280x820 MSO window. The System
  Monitor card reported that the loopback API was down, which matches a
  session started with nothing listening on `127.0.0.1:4005`. The process
  was then stopped.
- `cargo tauri build` with Rust 1.100.1 and tauri-cli 2.13.0 produced
  `MSO_0.1.0_amd64.deb` (3,360,472 bytes) and `MSO_0.1.0_amd64.AppImage`
  (82,143,736 bytes). `dpkg-deb` reads the deb as package `mso` 0.1.0 amd64,
  depending on `libwebkit2gtk-4.1-0` and `libgtk-3-0`.
- Icon sizes and `icon.icns` were generated from the existing `icon.png`.
  `tauri.conf.json` keeps `targets` as `all` so macOS and Windows packaging
  stay in the config. The desktop workflow passes `--bundles deb,appimage`
  on Linux, `app,dmg` on macOS, and `nsis` on Windows, and it runs only on
  `workflow_dispatch` or a `desktop-v*` tag.
- Same-host bench of the isolated `mso-shell-host`: startup 3.769 ms, idle
  RSS 2816 KiB, active RSS 3124 KiB, native upstream calls 0. That RSS is
  the shell process alone.
- Cutover drill, proxy parity, the zero-dependency workspace (86 tests),
  and the hybrid-runtime fail-safe (default remains `bun`) passed without
  source changes.

## What is still open

macOS and Windows bundles have not been built on those operating systems.
This Linux machine has no macOS SDK and no Windows toolchain, so it cannot
emit those installers. The desktop workflow now uses `macos-15`, looks
for `mso-shell-host.exe` after a Windows cargo build, and packages the
UI after typecheck. The Linux `/proc` metrics drill stays on Linux. Production retirement
of the Bun host has not been done.
