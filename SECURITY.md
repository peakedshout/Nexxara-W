# Security Policy

## Authentication & Exposure Model

### 1. Nexxara-W BFF Console Gate
- **Loopback vs. Non-Loopback**: Binding to any non-loopback interface (e.g. `0.0.0.0:8080`) **refuses to start** unless `--auth-pass` / `NEXXARA_W_AUTH_PASSWORD` is configured (supports plaintext or pre-hashed `argon2id:` / `bcrypt:` / `sha256:` secrets via `nexxara-w hash-secret`), or `--insecure-no-auth` is explicitly passed for trusted LAN development.
- **Full Endpoint Gating**: When BFF authentication is active (`--require-auth` or non-loopback), all `/_bff/*` operational endpoints **and** the embedded local node's `/api/v1/*` and `/metrics` routes require a valid `HttpOnly; SameSite=Strict` BFF session cookie (`nexxara_w_session`). Unauthenticated `/_bff/meta` responses redact local workspace paths and PeerID.
- **CSRF & Origin Protection**: All mutating BFF requests (`POST`, `PUT`, `PATCH`, `DELETE`) verify `Origin` against `Host` and enforce double-submit `X-CSRF-Token` validation when BFF auth is enabled.
- **Anti-SSRF & TLS Pinning**: `/_bff/targets/{profileId}/*` strictly proxies only `/api/v1/*` and `/metrics` against registered profiles in the AES-256-GCM (`0600`) vault or RAM-only ephemeral sessions, with optional CA bundle and TOFU leaf SHA-256 certificate pinning.

### 2. Nexxara-core Management API & `/metrics`
- Under `/api/v1/*`, **only `POST /api/v1/auth/login`** is unauthenticated (protected by per-IP rate limiting). All other endpoints—including `/api/v1/health`, `/api/v1/info`, and `/metrics`—enforce `authorizeAPIv1` whenever credentials (`api.username/password` or `api.bearerToken`) are configured.
- `GET /metrics` is **authenticated by default** and is exposed publicly only when `api.metricsPublic: true` is explicitly set in `manager.yaml`.

### 3. Tier-2 Step-Up & SSH Ops Mode
- **Tier-2 Step-Up Takeover**: Short-lived `nxs1.*` tokens exchanged via `POST /api/v1/cluster/nodes/{peerId}/proxy/auth/login` reside strictly in browser RAM (never `localStorage`/`sessionStorage`), obey server-enforced sliding idle timeouts, and are revoked server-side on exit (`POST .../proxy/auth/logout`).
- **PKI & SSH Ops**: `/_bff/pki/inspect` is strictly read-only and never accepts or persists CA private keys. SSH Ops enforces TOFU host-key pinning and validates `manager.yaml` / `runtime/cluster.yaml` before atomic writes with `.bak` backups.

## Reporting a Vulnerability

Please **do not** open public GitHub issues for security vulnerabilities. Report suspected vulnerabilities privately to the repository maintainers with reproduction steps, affected version/commit, and impact assessment.
