# Nexxara-W Cross-Compilation & Production Deployment Guide

**English** | [中文](README_CN.md)

## 1. Single-Binary Cross-Compilation

Nexxara-W builds as a pure-Go (`CGO_ENABLED=0`) static binary with the full frontend bundle embedded, so you can cross-compile for all target platforms from any workstation:

```bash
# Build a single target platform
make build-linux-amd64
make build-linux-arm64
make build-darwin-arm64
make build-windows-amd64

# Package all release targets at once (.tar.gz / .zip + SHA256SUMS)
VERSION=v0.1.0 make release

# Or package only common Linux architectures
VERSION=v0.1.0 TARGETS="linux/amd64 linux/arm64" make release
```

Release archives are written to `dist/release/<VERSION>/`.

## 2. Linux systemd Production Deployment

1. Install the binary and create a dedicated unprivileged user:
   ```bash
   sudo useradd -r -s /usr/sbin/nologin -m -d /var/lib/nexxara-w nexxara
   sudo install -m 0755 bin/nexxara-w-linux-amd64 /usr/local/bin/nexxara-w
   sudo mkdir -p /etc/nexxara-w
   ```
2. Write control-plane credentials to `/etc/nexxara-w/env` (mode `0600`; prefer an `argon2id:` hash generated via `nexxara-w hash-secret` over plaintext):
   ```bash
   HASH=$(printf 'ReplaceWithStrongRandomPassword' | /usr/local/bin/nexxara-w hash-secret)
   sudo tee /etc/nexxara-w/env >/dev/null <<EOF
   NEXXARA_W_AUTH_USER=admin
   NEXXARA_W_AUTH_PASSWORD=${HASH}
   EOF
   sudo chmod 600 /etc/nexxara-w/env
   ```
3. Install and enable the systemd unit (template: [nexxara-w.service](systemd/nexxara-w.service)):
   ```bash
   sudo cp deploy/systemd/nexxara-w.service /etc/systemd/system/nexxara-w.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now nexxara-w
   sudo systemctl status nexxara-w
   ```

## 3. HTTPS Reverse Proxy (Disable SSE Buffering)

- **Caddy** (automatic HTTPS certificates): see [deploy/caddy/Caddyfile](caddy/Caddyfile), preconfigured with `flush_interval -1`.
- **Nginx**: see [deploy/nginx/nexxara-w.conf](nginx/nexxara-w.conf), preconfigured with `proxy_buffering off` and long-lived timeouts so live telemetry/log SSE streams and WebSockets stay connected.

## 4. Production Security Checklist

- Bind `nexxara-w` to `127.0.0.1:8080` only and terminate external TLS at your reverse proxy.
- Always run with `--require-auth` (never pass `--insecure-no-auth` on a public or untrusted network).
- Enable `admission` / cluster governance only on trusted nodes; target-node Tier-2 Step-Up credentials use short-lived server-issued `nxs1.*` tokens kept strictly in RAM with automatic idle lock and server-side revocation.
