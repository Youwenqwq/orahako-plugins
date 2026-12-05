# Herdr Local Bridge

Zero-dependency Node.js (>= 24) bridge that exposes Herdr's local Unix domain socket (`~/.config/herdr/herdr.sock`) over loopback HTTP + SSE for the Orahako `youwen.herdr` Web plugin.

## Quick start

```bash
node archived/herdr/bridge/herdr-bridge.mjs
```

On first launch, the bridge generates a random Bearer token at `~/.config/herdr/bridge-token` (`0600`) and prints it to stdout. Paste that token into the Orahako Herdr plugin's connection settings.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `HERDR_BRIDGE_HOST` | `127.0.0.1` | Bind address |
| `HERDR_BRIDGE_PORT` | `4789` | Bind port |
| `HERDR_SOCKET_PATH` | `~/.config/herdr/herdr.sock` | Herdr Unix socket path |
| `HERDR_BRIDGE_TOKEN` | auto-generated in `~/.config/herdr/bridge-token` | Bearer token for `/rpc` and `/events` |
| `HERDR_BRIDGE_ORIGINS` | `""` | Comma-separated extra allowed `Origin` values (in addition to `localhost`, `127.0.0.1`, and `https://orahako.welain.com`) |

## Optional: `systemd --user` service

Create `~/.config/systemd/user/herdr-bridge.service`:

```ini
[Unit]
Description=Herdr Local HTTP/SSE Bridge for Orahako
After=default.target

[Service]
ExecStart=/usr/bin/env node /home/youwenqwq/projects/orahako/orahako-plugins/archived/herdr/bridge/herdr-bridge.mjs
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
```

Then enable it:

```bash
systemctl --user daemon-reload
systemctl --user enable --now herdr-bridge.service
```
