# Changelog

All notable changes to **Nexxara-W** are documented in this file.

## [v0.1.0] - 2026-12-30

### Added
- **Single-Binary Control Plane & BFF Gateway (`bin/nexxara-w`)**: Unified Go BFF + embedded React 19 / TypeScript SPA with zero-side-effect startup, optional in-process `Nexxara-core` full 8-extension node, AES-256-GCM `0600` remote profile vault, TOFU TLS certificate pinning, and `argon2id` secret hashing (`nexxara-w hash-secret`).
- **Top-Level Node Assets Workbench (`/assets`)**:
  - **Geo Assets (`geodata/*.dat`)**: Control-plane Geo cache with jsDelivr CDN / GitHub Releases / custom URL pull (optional mirror prefix, HTTP/SOCKS5 proxy, per-file selection, `.sha256sum` & ETag 304 checks), offline `.dat` import, 1.5 MiB gzipped chunked push over direct & cluster proxy paths, Core-side persistent `source`/`tags` metadata (`geodata/.meta.json` + `PATCH /api/v1/assets/geo/{name}`), code inspector, and `409 GEO_ASSET_IN_USE` navigation.
  - **Managed TLS Certificates (`certs/`)**: Inventory table, X25519 / WireGuard / auto-incrementing self-signed TLS keygen, PEM upload, system/cluster CA `protected` guardrail (`403 SYSTEM_CERT_PROTECTED`), and two-step delete confirmation (`ConfirmModal`).
- **Dual-Engine Instance & Routing Workbench (`/instances`)**: Full visual & raw YAML editors for `xray`, native `proxy`, `forward`, and `nxrpc`/`ssh` engines, unified 2-row routing rule cards with live Geo asset status hints & code autocomplete, and canonical `AsIs` / `IPOnDemand` `domainStrategy`.
- **Cluster Governance & Hot Runtime Config (`/cluster`)**:
  - 3-tier peer matrix (`seed`/`member`/`leaf`), `Attached Leaves` batch Kick/Ban, live ACL policy editor, `ext/admission` blacklist/whitelist governance, `resolve?detail=true` diagnostics, and NAT/P2P Probe modal.
  - Hot-apply `runtime/cluster.yaml` editor covering `transportPolicy`, `reverseLink`, `controlLink` (`transport` / `discoverAddrs` / `failback` + seed scheme mismatch warnings), `mux`, `relay`, `hop`, `trustAdminCert`, and `seeds`.
  - Server-enforced Tier-2 Step-Up takeover (`nxs1.*` RAM-only tokens, sliding idle lock, server-side revocation, automatic SSE-to-polling downgrade).
- **Multi-Scale Visual Topology Studio (`/topology`)**: L4 Cluster → L3 Multi-Instance → L2 Single-Instance → L1 Protocol Drawers with Undo/Redo, lineage highlighting, live SSE rate/RTT overlays, and L4 dual-file ZIP export.
- **Live Flows & Structured Logs (`/flows`, `/logs`)**: Cross-engine unified session table with path distribution & Hop Trace inspector; virtualized NDJSON log streaming & filtering.
- **Standalone SSH Ops Mode (`/ops`)**: Remote `manager.yaml` & `runtime/cluster.yaml` visual/YAML editing with strict local pre-flight validation (including `controlLink`, `reverseLink`, `transportPolicy`, and CA cert `hop` claim checks), PKI cert tools, systemd service control, and ephemeral SSH tunnel entry.

### Security
- Enforced `Gateway.RequireAuth` on embedded `/api/v1/*` and `/metrics` endpoints whenever BFF console authentication is active (`--require-auth` or non-loopback bind), and redacted `localNode` paths/PeerID from pre-login `/_bff/meta`.
