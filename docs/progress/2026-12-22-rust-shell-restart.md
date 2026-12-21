# Rust shell identity after an update

A Linux host may keep serving the previous executable after Cargo replaces the
release file. A matching application health response then coexists with a failed
native identity check. Retrying the build by itself cannot replace that process.

The operator can now authorize future verified updates to restart one matching
systemd user unit with `mso update --rust-restart on`. The CLI writes private
checkout-scoped state under the update lock. The Rust helper snapshots the active
service and listener before the build, then rechecks the same process, start time,
port, owner, executable, working directory and full revision before requesting a
restart. The updater still verifies native health before clearing the listener
record or marking the update successful. The default and unsupported supervisors
retain manual control. The setting leaves the unattended update timer unchanged.

The owner card retries a pending native check once, keeps a genuine failure
visible even if a remote update exists, and explains how to recover. Status reads
never submit an update or restart request.

Verification covered the Rust core and host tests, a supervisor mismatch and PID
reuse, a real loopback listener, updater policy permissions, denied restarts and
pending marker retention. A synthetic Svelte owner session at phone and desktop
widths verified a persistent warning and a successful second read without writes.
The first upgrade from the older scripts still needs the operator to restart
the confirmed unit. See [the recovery procedure](../TROUBLESHOOTING.md#check-the-running-rust-host).
