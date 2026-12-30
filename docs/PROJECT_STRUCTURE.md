# Nexxara-W Project Structure & Module Guide

**English** | [中文](PROJECT_STRUCTURE_CN.md)

> This document describes the single-binary embedded architecture (Core OpenAPI `v1.0.0` + full 8-extension microkernel + `argon2id` hashed credentials).

## 1. Top-Level Directory Layout

```text
Nexxara-W/
├── cmd/nexxara-w/              # Single-binary entrypoint: mounts all 8 Core extensions, BFF gateway & embedded SPA
├── internal/
│   ├── bff/                    # BFF gateway: gateway{,_auth,_local_profiles}.go, geo.go (Geo cache/pull/chunked push), ops{,_session_actions}.go, certs.go, process metrics
│   ├── embedweb/               # go:embed static bundle & SPA fallback (build output in internal/embedweb/dist/)
│   ├── examplesapi/            # Core examples.FS scenario catalog API
│   ├── hostnode/               # In-process local Nexxara-core node lifecycle manager (ForceBuiltin, zero-side-effect startup)
│   ├── pkiapi/                 # Read-only PKI certificate/CRL inspector (never accepts or stores CA private keys)
│   ├── profiles/               # Remote node profile vault (lazily initialized AES-256-GCM 0600 storage)
│   └── sshops/                 # SSH Ops backend: dial.go, ops{,_config,_service}.go, runtime_cluster.go, certs.go, verify.go
├── web/
│   ├── openapi/                # OpenAPI 3.0.3 snapshot synchronized with Nexxara-core/api/openapi.yaml
│   └── src/
│       ├── api/                # Generated schema.d.ts types, unified 4-mode routing client (with Tier-2 proxy rewrite), opsApi, fetch-SSE
│       ├── components/         # Shared domain components: ClusterRuntimeFormFields, ConnectionsTable, FlowInspectorDrawer, DiagnosticBanner, PathBadge, TransportPolicyFields
│       ├── design-system/      # AppShell, HeaderContextSwitcher (global node/peer switcher), HelpTip, command palette (⌘K), TelemetryChart (uPlot), UI primitives
│       ├── features/
│       │   ├── access/         # Client onboarding view (endpoint probing, share URIs, QR codes)
│       │   ├── assets/         # Top-level AssetsPage (unified Geo data assets & managed TLS certificate inventory)
│       │   ├── auth/           # ConnectPage + ConnectProfileDrawer + ConnectDirectRemoteForm
│       │   ├── cluster/        # ClusterPage + ClusterGovernanceTab + ClusterAdmissionTab + ClusterNodeDetailDrawer + ClusterRuntimeConfigTab + ClusterRoutingTab + ClusterNatProbeModal
│       │   ├── dashboard/      # Overview dashboard (node status, diagnostic banners, live throughput chart, cluster peers, local inbounds, process telemetry)
│       │   ├── flows/          # FlowsPage live cross-engine flow inspector (path distribution, filters, shared connections table & Hop Trace drawer)
│       │   ├── instances/      # InstancesPage + XrayVisualWorkbench + Proxy/Forward editors + CreateInstanceDrawer + protocol drawers/
│       │   ├── ops/            # OpsPage + OpsSavedHostsCard + OpsVerifyReport + OpsModals + ManagerConfigForm + ClusterRuntimeOpsPanel + CertsPanel/CertsGenerateMode
│       │   └── topology/       # Multi-scale visual topology studio (see below)
│       ├── lib/                # layout/{types,algorithms,l3Builder,l4Builder}.ts, diagnostics.ts, sessions.ts, clusterRuntimeForm.ts, i18n.ts, url.ts, glossary.ts, xraySchemas.ts, format.ts
│       ├── providers/          # SSEBridge (automatically downgrades to polling under Tier-2 remote takeover)
│       ├── router/             # Client-side routes and guards
│       └── stores/             # connectionStore, sseStore, stepUpVaultStore (RAM-only nxs1.* sliding idle lock), uiStore
├── tests/
│   ├── e2e/                    # Go -race full integration suite (4-node real mTLS federation + workbench)
│   └── sim/                    # One-command 4-node real mTLS cluster simulator (test tokens: exit-hk=hk123 / entry-gw=gw123)
├── scripts/
│   ├── release.sh              # Cross-platform release packager (.tar.gz / .zip + LICENSE + THIRD_PARTY_LICENSES.md + SHA256SUMS)
│   ├── run_regression.sh       # Isolated (temporary HOME / XDG_CONFIG_HOME) full regression gate
│   ├── e2e_browser.mjs         # 8 single-node real-mouse CDP browser E2E scenarios
│   ├── e2e_multinode_browser.mjs   # 9 4-node mTLS / Step-Up (nxs1.*) / Header Switcher / Admission / Cert 409 / live traffic browser E2E scenarios
│   └── e2e_auth_setup_browser.mjs  # 4 --require-auth gate / CSRF / first-time setup wizard browser E2E scenarios
├── docs/                       # Project structure and module documentation
└── Makefile                    # Unified build, typecheck, test, simulator, regression & cross-compile targets
```

## 2. Topology Studio Modules (`web/src/features/topology/` & `web/src/lib/layout/`)

| File | Responsibility |
| :--- | :--- |
| [web/src/lib/layout/](../web/src/lib/layout/algorithms.ts) | Pure TypeScript layered layout & graph builders: `algorithms.ts` (Sugiyama/radial/force), `l4Builder.ts`, `l3Builder.ts`, `types.ts` |
| [topologyModel.ts](../web/src/features/topology/topologyModel.ts) | Node accent semantics (`ACCENTS`), L2 summaries & graph mapping, L4 mesh templates, bidirectional BFS lineage trace, overlap avoidance & edge label formatting |
| [meshCompiler.ts](../web/src/features/topology/meshCompiler.ts) | L4 offline mesh compiler and dynamic `fflate` dual-file ZIP export |
| [l2GraphActions.ts](../web/src/features/topology/l2GraphActions.ts) | L2 edge bind normalization, node editing, cloning & edge deletion |
| [TopologyToolbar.tsx](../web/src/features/topology/TopologyToolbar.tsx) / [TopologyLeftRail.tsx](../web/src/features/topology/TopologyLeftRail.tsx) | Scale/layout toolbar and left node search / template rail |
| [GraphNodeCard.tsx](../web/src/features/topology/GraphNodeCard.tsx) | Unified functional node cards, `FitViewController`, right-click `NodeContextMenu`, buffered CSV inputs |
| [FloatingEdge.tsx](../web/src/features/topology/FloatingEdge.tsx) | Dynamic floating Bezier/parallel edge fanning, clickable edge labels, live traffic stroke/animation, lineage dimming |
| [TopologyInspector.tsx](../web/src/features/topology/TopologyInspector.tsx) / [TopologyModals.tsx](../web/src/features/topology/TopologyModals.tsx) | Right inspector panel and lazy-loaded modals (cross-instance pairing, L1 protocol drawers, YAML preview, L4 export & deploy commands) |
| [TopologyPage.tsx](../web/src/features/topology/TopologyPage.tsx) | Top-level studio orchestrator: scale switching, unsaved-changes guard, 40-step Undo/Redo stack & SSE telemetry overlay |

## 3. Common Development & Verification Commands

| Command | Purpose |
| :--- | :--- |
| `make build` | Build frontend (into `internal/embedweb/dist/`) and compile single binary `bin/nexxara-w` |
| `make regression` | Run `go vet`, `go test -race`, `tsc`, Vitest, single-binary build & headless Chrome E2E in isolated `HOME`/`XDG_CONFIG_HOME` |
| `make vet && make test` | Go `vet` + Go `-race` unit tests + `tsc --noEmit` + `vitest` (13 suites) |
| `make test-e2e` | Run Go 4-node real mTLS federation & workbench `-race` integration suite |
| `make sim-multinode` | Launch isolated 4-node real mTLS simulator on `0.0.0.0:18080` |
| `make test-browser` | Run 8 single-node real-mouse CDP browser E2E scenarios |
| `make test-browser-multinode` | Boot 4-node simulator and run 9 multi-node browser E2E scenarios |
| `make test-browser-auth` | Boot `--require-auth` instance in an empty temp dir and run 4 auth/CSRF/wizard browser E2E scenarios |
