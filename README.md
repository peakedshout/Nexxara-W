# Nexxara-W

**English** | [中文](README_CN.md)

**Nexxara-W** (`github.com/peakedshout/Nexxara-W`) is the standalone, single-binary Web control plane and lightweight Go BFF management gateway for [**Nexxara-core**](https://github.com/peakedshout/Nexxara-core) (microkernel + 3-tier `seed`/`member`/`leaf` cluster identity + 5D orthogonal supply, OpenAPI 3.0.3 `v1.0.0`).

## Key Capabilities

- **Single Binary, Single Process, Zero-Side-Effect Startup (`bin/nexxara-w`)**
  - Embeds the full frontend bundle; launching `./bin/nexxara-w` writes **no files, no passwords, and no keys** until explicitly triggered in the UI.
  - Mounts all 8 Core extensions (`admission`, `cluster`, `forward`, `graph`, `nxrpc`, `proxy`, `ssh`, `xray`).
  - Supports **in-process local nodes** (`sdk.NewNode(ForceBuiltin: true)`), **Hub BFF remote management** (AES-256-GCM `0600` Profile Vault, TOFU SHA-256 pinning, cross-NAT `0x02 Admin Stream`), and **Direct mode**.
- **Global Context Switcher & Diagnostic-to-Remediation Engine**
  - Top-header **Context Switcher** switches seamlessly among the local node, saved remote profiles, and online cluster peers (in-place Tier-2 Step-Up takeover) while preserving the active route.
  - Built-in diagnostic engine surfaces actionable banners across Dashboard, Cluster, and Flows for CA `hop` claim mismatches, degraded/partitioned anchors, `POLICY_DENIED` transport rejections, instance errors, symmetric NAT, `ReverseLink` single-anchor degradation, and high relay fallback ratios—with one-click navigation to remediation controls.
- **Live Flows & Path Inspector (`/flows`)**
  - Unified cross-engine session table (`Direct`, `P2P · QUIC`, `P2P · TCP`, `Relay · E2EE`, `Local · Mem`) with server-computed monotonic rates, proportional path distribution filters, friendly instance names, and a structured **Hop Trace** inspector drawer (shared with the Instances `Connections` tab).
- **Multi-Scale Visual Topology Studio (L4 → L3 → L2 → L1)**
  - **L4 Cluster**: 3-tier peers (`seed` / `member` / `leaf`), control-plane federation & data-plane edges, on-demand `Leaves` toggle, 15s-cached Tier-1 remote summary in the inspector, 3 mesh templates, dual-file (`service.yaml` + `manager.yaml`) ZIP export, direct local apply, and per-node CLI bootstrap commands.
  - **L3 Multi-Instance**: atomic cross-instance pairing (`nxrpc_reverse` / `nxrpc_forward` / local port / tunnel mesh), external endpoints, and full lifecycle actions (`start` / `stop` / `restart` / `delete`).
  - **L2 Single-Instance & L1 Protocol Drawers**: visual Inbound/Router/Outbound/Tunnel authoring, bidirectional bind normalization, YAML compile preview with warning/error severity, and protocol drawers with managed TLS certs & `409 CERT_IN_USE` protection.
  - **Precision Editing & Live Telemetry**: Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`), unsaved-changes guard, upstream/downstream lineage highlighting, right-click node context menu, quick node search & focus, bilingual glossary tooltips (`?`), and SSE live rate/RTT overlay.
- **3-Tier Cluster Governance, Hot Runtime Config & Step-Up Takeover**
  - Live peer matrix, collapsible `Attached Leaves` with multi-select batch Kick/Ban, live `GET/PUT /api/v1/cluster/policy` ACL editor, `ext/admission` dynamic blacklist/whitelist (with `allowlist` lockout guardrail & online peer import), `resolve?detail=true` candidate breakdown, and NAT/P2P Probe diagnostics.
  - **Hot-Apply Runtime Config (`runtime/cluster.yaml`)**: live editing of `reachability`, `visibility`, `tags`, `hop`, `trustAdminCert`, bilateral `transportPolicy` (`direct` / `p2p` / `relay`), `controlLink` (`transport` / `discoverAddrs` / `failback` with seed-scheme conflict warnings), `reverseLink` active/standby redundancy (`auto` / `dual` / `cross_anchor` / `single` + `preferTransport`), `mux`, `exports`, and `relay` caps without restarting the daemon.
  - **Server-Enforced Tier-2 Step-Up Takeover**: exchanges target credentials via `POST /proxy/auth/login` for short-lived `nxs1.*` session tokens kept strictly in browser RAM, enforces sliding idle TTL with server-side revocation (`POST /proxy/auth/logout`), auto-locks with inline re-unlock on expiry/revocation, and downgrades SSE to polling.
- **Node Assets & Dual-Engine Geo Routing (`/assets`, `/instances`)**
  - **Geo Data Assets (`geodata/*.dat`)**: Control-plane cache with jsDelivr CDN / GitHub Releases / custom URL pull (optional mirror prefix, HTTP/SOCKS5 proxy, per-file selection, `.sha256sum` & ETag 304), offline `.dat` import, 1.5 MiB gzipped chunked push over direct & cluster proxy paths, persistent node-side `source` & `tags` (`PATCH /api/v1/assets/geo/{name}`), code inspector, and `409 GEO_ASSET_IN_USE` navigation.
  - **Managed TLS Certificates (`certs/`)**: Inventory table with X25519 / WireGuard / auto-incrementing self-signed keygen, PEM upload, system/cluster CA `protected` guardrails (`403 SYSTEM_CERT_PROTECTED`), and two-step delete confirmations.
  - **Dual-Engine Routing (`xray` & native `proxy`)**: Unified 2-row routing rule cards with live Geo asset status hints, code autocomplete, and canonical `AsIs` / `IPOnDemand` `domainStrategy`.
- **Standalone SSH Ops Mode (`/ops`)**
  - Independent full-screen remote operations workbench over SSH (key / password / agent, jump host, SOCKS5/HTTP proxy, TOFU host-key pinning, sudo).
  - Visual & raw YAML editing of `manager.yaml` and `runtime/cluster.yaml` (sharing the same runtime config form kernel and local pre-flight validation), PKI certificate issuance/inspection, systemd service control & log tailing, live effectiveness verification, `.bak` backups, and ephemeral SSH tunnel entry into the target's control plane.

## Quick Start

### Build & Run Single Binary

```bash
make build
# Local LAN / dev without auth
./bin/nexxara-w --listen 0.0.0.0:8080 --insecure-no-auth

# Production / shared network with BFF auth gate
./bin/nexxara-w --listen 0.0.0.0:8080 --require-auth --auth-user admin --auth-pass 'YourStrongPass'
```

### Launch the 4-Node Real mTLS Cluster Simulator

Boots an isolated 4-node cluster (`seed-coord` + `outbound_only entry-gw` + `public exit-hk` + `leaf-c1`) in a temporary directory on `:18080` (Step-Up test tokens: `exit-hk` → `hk123`, `entry-gw` → `gw123`):

```bash
make sim-multinode
```

## Testing & Verification

```bash
make regression              # Isolated full gate: go vet + go test -race + tsc + Vitest + build + Auth (A1-A4) & Multi-Node (M1-M9) Chrome E2E
make vet                     # Go static analysis
make test                    # Go unit tests (-race) + TypeScript typecheck + Vitest (13 suites)
make test-e2e                # Go 4-node real mTLS federation + workbench -race E2E
make test-browser            # 8 single-node real-mouse CDP browser E2E scenarios
make test-browser-multinode  # 9 multi-node / Step-Up (nxs1.*) / Header Switcher / Admission / TLS / traffic CDP E2E scenarios
make test-browser-auth       # 4 auth gate / CSRF / first-time setup wizard CDP E2E scenarios
```

## Documentation

- [Security Policy & Authentication Model](SECURITY.md)
- [Third-Party Licenses & Compliance Notice](THIRD_PARTY_LICENSES.md)
- [Changelog](CHANGELOG.md)
- [Cross-Compilation & Production Deployment (systemd / Nginx / Caddy)](deploy/README.md)
- [Project Structure & Module Guide](docs/PROJECT_STRUCTURE.md)
