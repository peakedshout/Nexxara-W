#!/usr/bin/env bash
set -euo pipefail

# Consolidated zero-side-effect regression matrix for Nexxara-W:
#   1. Go vet + Go race tests
#   2. Frontend TypeScript check + Vitest unit tests + Vite production build (embedded into bin/nexxara-w)
#   3. Isolated headless Chrome CDP E2E (Auth/Setup A1-A4 + Multi-Node M1-M10)
#      using a temporary HOME/XDG_CONFIG_HOME so ~/.config/nexxara-w/profiles.json is never touched.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> [1/4] Go vet & race tests"
GOTOOLCHAIN=auto go vet ./...
GOTOOLCHAIN=auto go test -race ./internal/...

echo "==> [2/4] Frontend typecheck, Vitest & single-binary build"
(cd web && npm run typecheck && npm test)
make build

echo "==> [3/4] Isolated headless Chrome Auth/Setup E2E (A1-A4)"
TMP_HOME="$(mktemp -d)"
cleanup() {
  sleep 0.3 || true
  rm -rf "$TMP_HOME" || true
}
trap cleanup EXIT

REAL_HOME="$HOME"
run_isolated() {
  env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u all_proxy -u ALL_PROXY \
    HOME="$TMP_HOME" \
    XDG_CONFIG_HOME="$TMP_HOME/.config" \
    GOPATH="${GOPATH:-$REAL_HOME/go}" \
    GOMODCACHE="${GOMODCACHE:-$REAL_HOME/go/pkg/mod}" \
    GOCACHE="${GOCACHE:-$REAL_HOME/.cache/go-build}" \
    GOTOOLCHAIN=local \
    "$@"
}

run_isolated node scripts/e2e_auth_setup_browser.mjs

echo "==> [4/4] Isolated headless Chrome Multi-Node E2E (M1-M10)"
run_isolated node scripts/e2e_multinode_browser.mjs

echo ""
echo "ALL REGRESSION CHECKS PASSED."
