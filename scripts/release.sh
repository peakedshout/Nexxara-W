#!/usr/bin/env bash
set -euo pipefail

VERSION="${VERSION:-$(git describe --tags --exact-match 2>/dev/null || echo v0.1.0)}"
GOTOOLCHAIN="${GOTOOLCHAIN:-auto}"
OUT_DIR="${OUT_DIR:-dist/release/${VERSION}}"
TARGETS="${TARGETS:-linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64}"
LDFLAGS="-s -w -X main.appVersion=${VERSION}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

echo "==> [1/3] Building embedded frontend bundle..."
make web-build

echo "==> [2/3] Cross-compiling Nexxara-W (${VERSION}) -> ${OUT_DIR}"
rm -rf "${OUT_DIR}"
mkdir -p "${OUT_DIR}"

for target in ${TARGETS}; do
  GOOS="${target%/*}"
  GOARCH="${target#*/}"
  EXT=""
  if [ "${GOOS}" = "windows" ]; then
    EXT=".exe"
  fi
  BIN_NAME="nexxara-w-${VERSION}-${GOOS}-${GOARCH}${EXT}"
  BIN_PATH="${OUT_DIR}/${BIN_NAME}"

  echo "  -> building ${GOOS}/${GOARCH} (${BIN_NAME})"
  CGO_ENABLED=0 GOOS="${GOOS}" GOARCH="${GOARCH}" GOTOOLCHAIN="${GOTOOLCHAIN}" \
    go build -trimpath -ldflags="${LDFLAGS}" -o "${BIN_PATH}" ./cmd/nexxara-w

  if [ "${GOOS}" = "windows" ]; then
    ZIP_PATH="${OUT_DIR}/nexxara-w-${VERSION}-${GOOS}-${GOARCH}.zip"
    if command -v zip >/dev/null 2>&1; then
      (cd "${OUT_DIR}" && cp "${ROOT_DIR}/LICENSE" "${ROOT_DIR}/THIRD_PARTY_LICENSES.md" . && zip -q -j "$(basename "${ZIP_PATH}")" "${BIN_NAME}" LICENSE THIRD_PARTY_LICENSES.md && rm -f LICENSE THIRD_PARTY_LICENSES.md)
    elif command -v python3 >/dev/null 2>&1; then
      python3 -c 'import sys, zipfile; zf=zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED); zf.write(sys.argv[2], sys.argv[3]); zf.write(sys.argv[4], "LICENSE"); zf.write(sys.argv[5], "THIRD_PARTY_LICENSES.md"); zf.close()' \
        "${ZIP_PATH}" "${BIN_PATH}" "${BIN_NAME}" "${ROOT_DIR}/LICENSE" "${ROOT_DIR}/THIRD_PARTY_LICENSES.md"
    else
      echo "ERROR: neither zip nor python3 found to archive Windows release" >&2
      exit 1
    fi
  else
    cp "${ROOT_DIR}/LICENSE" "${ROOT_DIR}/THIRD_PARTY_LICENSES.md" "${OUT_DIR}/"
    tar -C "${OUT_DIR}" -czf "${OUT_DIR}/nexxara-w-${VERSION}-${GOOS}-${GOARCH}.tar.gz" "${BIN_NAME}" LICENSE THIRD_PARTY_LICENSES.md
    rm -f "${OUT_DIR}/LICENSE" "${OUT_DIR}/THIRD_PARTY_LICENSES.md"
  fi
  rm -f "${BIN_PATH}"
done

echo "==> [3/3] Generating SHA256SUMS..."
(
  cd "${OUT_DIR}"
  shopt -s nullglob
  archives=(nexxara-w-*.tar.gz nexxara-w-*.zip)
  if [ "${#archives[@]}" -eq 0 ]; then
    echo "ERROR: no release archives found in ${OUT_DIR}" >&2
    exit 1
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${archives[@]}" > SHA256SUMS
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${archives[@]}" > SHA256SUMS
  fi
)

ls -lh "${OUT_DIR}"
