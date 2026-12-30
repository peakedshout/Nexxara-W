GOTOOLCHAIN ?= auto
VERSION ?= $(shell git describe --tags --exact-match 2>/dev/null || echo v0.1.0)
LDFLAGS := -s -w -X main.appVersion=$(VERSION)

.PHONY: gen-api web-install web-build web-dev build build-linux-amd64 build-linux-arm64 build-darwin-arm64 build-windows-amd64 release test test-e2e test-browser test-browser-multinode test-browser-auth regression sim-multinode vet clean

gen-api:
	cd web && npm run gen:api

web-install:
	cd web && npm install

web-build:
	cd web && npm run build
	rm -rf internal/embedweb/dist
	mkdir -p internal/embedweb/dist
	touch internal/embedweb/dist/.gitkeep
	cp -R web/dist/. internal/embedweb/dist/

web-dev:
	cd web && npm run dev

build: web-build
	mkdir -p bin
	GOTOOLCHAIN=$(GOTOOLCHAIN) go build -trimpath -ldflags="$(LDFLAGS)" -o bin/nexxara-w ./cmd/nexxara-w
	@ls -lh bin/nexxara-w

build-linux-amd64: web-build
	mkdir -p bin
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 GOTOOLCHAIN=$(GOTOOLCHAIN) go build -trimpath -ldflags="$(LDFLAGS)" -o bin/nexxara-w-linux-amd64 ./cmd/nexxara-w
	@ls -lh bin/nexxara-w-linux-amd64

build-linux-arm64: web-build
	mkdir -p bin
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOTOOLCHAIN=$(GOTOOLCHAIN) go build -trimpath -ldflags="$(LDFLAGS)" -o bin/nexxara-w-linux-arm64 ./cmd/nexxara-w
	@ls -lh bin/nexxara-w-linux-arm64

build-darwin-arm64: web-build
	mkdir -p bin
	CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 GOTOOLCHAIN=$(GOTOOLCHAIN) go build -trimpath -ldflags="$(LDFLAGS)" -o bin/nexxara-w-darwin-arm64 ./cmd/nexxara-w
	@ls -lh bin/nexxara-w-darwin-arm64

build-windows-amd64: web-build
	mkdir -p bin
	CGO_ENABLED=0 GOOS=windows GOARCH=amd64 GOTOOLCHAIN=$(GOTOOLCHAIN) go build -trimpath -ldflags="$(LDFLAGS)" -o bin/nexxara-w-windows-amd64.exe ./cmd/nexxara-w
	@ls -lh bin/nexxara-w-windows-amd64.exe

release:
	VERSION=$(VERSION) GOTOOLCHAIN=$(GOTOOLCHAIN) bash scripts/release.sh

vet:
	GOTOOLCHAIN=$(GOTOOLCHAIN) go vet ./...

test:
	GOTOOLCHAIN=$(GOTOOLCHAIN) go test -race ./internal/...
	cd web && npm run typecheck && npm test

test-e2e:
	GOTOOLCHAIN=$(GOTOOLCHAIN) go test -v -race -timeout 120s ./tests/e2e/...

test-browser:
	node scripts/e2e_browser.mjs

test-browser-multinode:
	node scripts/e2e_multinode_browser.mjs

test-browser-auth:
	node scripts/e2e_auth_setup_browser.mjs

regression:
	bash scripts/run_regression.sh

sim-multinode:
	GOTOOLCHAIN=$(GOTOOLCHAIN) go run ./tests/sim --listen 0.0.0.0:18080

clean:
	rm -rf bin web/dist internal/embedweb/dist/*
	touch internal/embedweb/dist/.gitkeep
