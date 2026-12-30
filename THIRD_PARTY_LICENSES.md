# Third-Party Licenses & Compliance Notice

**Nexxara-W** (`github.com/peakedshout/Nexxara-W`) is distributed as a single Go binary with an embedded React/TypeScript Web control plane and an optional in-process **Nexxara-core** node (full 8-extension profile).

## Go Backend Dependencies

| Module | Purpose | License | Upstream Source |
| :--- | :--- | :--- | :--- |
| `github.com/peakedshout/Nexxara-core` | Embedded Nexxara microkernel, cluster federation, and full 8 extensions | **Apache-2.0** (see Core `THIRD_PARTY_LICENSES.md` for embedded `xray-core` MPL-2.0 and transitive notices) | https://github.com/peakedshout/Nexxara-core |
| `go.yaml.in/yaml/v4` | Strict YAML parser/encoder (`KnownFields`) for Ops Mode validation | **MIT / Apache-2.0** | https://github.com/yaml/go-yaml |
| `golang.org/x/crypto` | SSH Ops client, Argon2id/bcrypt password hashing, AES-256-GCM vault | **BSD-3-Clause** | https://go.googlesource.com/crypto |

### Transitive Embedded Core Notice (`github.com/xtls/xray-core`)

Because the default `nexxara-w` binary embeds the full `Nexxara-core` extension profile (including `pkg/ext/xray`), it links unmodified upstream `github.com/xtls/xray-core` (**MPL-2.0**, https://github.com/XTLS/Xray-core) as well as its transitive dependencies (`github.com/sagernet/sing-shadowsocks` **GPL-3.0-or-later** and `github.com/juju/ratelimit` **LGPL-3.0** with static-linking exception). Distributors of prebuilt `nexxara-w` binaries should retain this notice alongside the binary.

## Embedded Web Frontend Dependencies (`web/package.json`)

| Package | Purpose | License |
| :--- | :--- | :--- |
| `react`, `react-dom`, `react-router` | SPA runtime & client-side routing | **MIT** |
| `@tanstack/react-query`, `@tanstack/react-virtual` | Async state caching & virtualized log/table rendering | **MIT** |
| `zustand` | Lightweight client state stores | **MIT** |
| `@xyflow/react` | Interactive L4 → L2 topology canvas | **MIT** |
| `elkjs` | Layered DAG graph auto-layout engine | **EPL-2.0** |
| `codemirror`, `@codemirror/*` | Syntax-highlighted YAML/JSON editor & merge diff | **MIT** |
| `uplot` | High-frequency throughput telemetry charts | **MIT** |
| `yaml` | Client-side YAML serialization & round-trip helpers | **ISC** |
| `fflate` | Client-side ZIP export for L4 mesh packages | **MIT** |
| `lucide-react` | Iconography | **ISC** |
| `cmdk` | Command palette (`⌘K` / `Ctrl+K`) | **MIT** |
| `qrcode` | Client onboarding QR code rendering | **MIT** |
| `clsx`, `tailwind-merge`, `tailwindcss` | Utility CSS styling | **MIT** |
