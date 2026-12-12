# Terminal stays open under Bun

The browser terminal opened a session and immediately showed Disconnected with
Closed (0) and an empty screen. Reconnect did the same thing.

`node-pty` inside the Bun server is signalled SIGHUP before the login shell
prints a prompt, so the stream's exit event is 0 and there is no output. The
same spawn under Node stays up, accepts input, and delivers Ctrl-C. Bun's own
terminal keeps the shell alive but does not deliver SIGINT, so it is not a
substitute for a host shell.

When the server is Bun, PTY sessions are owned by `scripts/pty-host.mjs` running
on Node. Node itself still spawns `node-pty` in process. The pane protocol is
unchanged.
