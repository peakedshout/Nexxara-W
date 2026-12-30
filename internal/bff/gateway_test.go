package bff_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/peakedshout/Nexxara-W/internal/bff"
	"github.com/peakedshout/Nexxara-W/internal/profiles"
	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
	"github.com/peakedshout/Nexxara-core/pkg/transport/identity"
)

func TestVaultEncryptionAndSanitization(t *testing.T) {
	dir := t.TempDir()
	v, err := profiles.Open(dir)
	if err != nil {
		t.Fatalf("open vault: %v", err)
	}

	pub, err := v.Upsert(profiles.UpsertInput{
		ID:         "edge-hk",
		Name:       "HK Edge",
		Kind:       profiles.KindNodeHTTP,
		BaseURL:    "https://hk.example.com:5202",
		AuthType:   "bearer",
		AuthSecret: "super-secret-token-xyz",
	})
	if err != nil {
		t.Fatalf("upsert profile: %v", err)
	}
	if !pub.HasAuthSecret {
		t.Fatalf("expected hasAuthSecret=true")
	}

	// Verify 0600 permissions and ciphertext does not leak plaintext secret.
	keyStat, err := os.Stat(filepath.Join(dir, "vault.key"))
	if err != nil || keyStat.Mode().Perm() != 0o600 {
		t.Fatalf("expected vault.key 0600, got %v (err=%v)", keyStat.Mode().Perm(), err)
	}
	encBytes, err := os.ReadFile(filepath.Join(dir, "profiles.enc"))
	if err != nil {
		t.Fatalf("read profiles.enc: %v", err)
	}
	if bytes.Contains(encBytes, []byte("super-secret-token-xyz")) {
		t.Fatalf("plaintext secret leaked in encrypted vault file")
	}

	// Reload from disk and confirm decryption.
	v2, err := profiles.Open(dir)
	if err != nil {
		t.Fatalf("reopen vault: %v", err)
	}
	got, ok := v2.Get("edge-hk")
	if !ok || got.AuthSecret != "super-secret-token-xyz" {
		t.Fatalf("reloaded profile mismatch: ok=%v secret=%q", ok, got.AuthSecret)
	}
}

func TestGatewaySSRFAndCSRFAgents(t *testing.T) {
	v, err := profiles.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	gw, err := bff.New(bff.Config{
		Version:     "test",
		Mode:        "hub",
		ListenAddr:  "0.0.0.0:8080", // Non-loopback enforces auth + CSRF
		AuthUser:    "admin",
		AuthPass:    "strong-pass-123",
		Vault:       v,
		RequireAuth: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer gw.Close()

	// Unauthenticated request to /_bff/profiles must be rejected.
	req := httptest.NewRequest(http.MethodGet, "/_bff/profiles", nil)
	rec := httptest.NewRecorder()
	gw.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 when unauthenticated, got %d", rec.Code)
	}

	// Login to acquire session + CSRF cookies.
	loginReq := httptest.NewRequest(http.MethodPost, "/_bff/auth/login", strings.NewReader(`{"username":"admin","password":"strong-pass-123"}`))
	loginRec := httptest.NewRecorder()
	gw.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("expected 200 login, got %d: %s", loginRec.Code, loginRec.Body.String())
	}
	cookies := loginRec.Result().Cookies()

	// Mutating request without X-CSRF-Token must fail with 403.
	noCsrf := httptest.NewRequest(http.MethodPost, "/_bff/profiles", strings.NewReader(`{"name":"a","kind":"node_http","baseUrl":"http://127.0.0.1:5202"}`))
	for _, c := range cookies {
		noCsrf.AddCookie(c)
	}
	noCsrfRec := httptest.NewRecorder()
	gw.ServeHTTP(noCsrfRec, noCsrf)
	if noCsrfRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without CSRF token, got %d", noCsrfRec.Code)
	}

	// SSRF guard: unregistered profile ID returns 404; non-/api/v1 path returns 403.
	ssrfReq := httptest.NewRequest(http.MethodGet, "/_bff/targets/unknown-id/api/v1/health", nil)
	for _, c := range cookies {
		ssrfReq.AddCookie(c)
	}
	ssrfRec := httptest.NewRecorder()
	gw.ServeHTTP(ssrfRec, ssrfReq)
	if ssrfRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown profile, got %d", ssrfRec.Code)
	}

	badPathReq := httptest.NewRequest(http.MethodGet, "/_bff/targets/unknown-id/etc/passwd", nil)
	for _, c := range cookies {
		badPathReq.AddCookie(c)
	}
	badPathRec := httptest.NewRecorder()
	gw.ServeHTTP(badPathRec, badPathReq)
	if badPathRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-api path, got %d", badPathRec.Code)
	}
}

func TestGatewayPKIInspectRejectsPrivateKeysAndVerifiesCert(t *testing.T) {
	v, _ := profiles.Open(t.TempDir())
	gw, err := bff.New(bff.Config{
		Version:    "test",
		Mode:       "hub",
		ListenAddr: "127.0.0.1:8080",
		Vault:      v,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer gw.Close()

	// Reject any PRIVATE KEY PEM material.
	privReq := httptest.NewRequest(http.MethodPost, "/_bff/pki/inspect", strings.NewReader(`{"certPem":"-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----"}`))
	privRec := httptest.NewRecorder()
	gw.ServeHTTP(privRec, privReq)
	if privRec.Code != http.StatusBadRequest || !strings.Contains(privRec.Body.String(), "PRIVATE_KEY_FORBIDDEN") {
		t.Fatalf("expected 400 PRIVATE_KEY_FORBIDDEN, got %d %s", privRec.Code, privRec.Body.String())
	}

	// Verify real Nexxara CA + Node cert + Signed CRL purely in memory.
	ca, err := identity.GenerateCA("test-cluster", 24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	nodeID, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	certPEM, _, err := ca.SignNodeCert(nodeID.PublicKey, "hk-exit", identity.TierMember, []string{identity.InfraHop}, 24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	crl, err := ca.SignCRL(2, []string{"revoked-peer-1"})
	if err != nil {
		t.Fatal(err)
	}
	crlBytes, _ := json.Marshal(crl)

	payload, _ := json.Marshal(map[string]string{
		"certPem":   string(certPEM),
		"caCertPem": string(ca.CertPEM),
		"crlJson":   string(crlBytes),
	})
	okReq := httptest.NewRequest(http.MethodPost, "/_bff/pki/inspect", bytes.NewReader(payload))
	okRec := httptest.NewRecorder()
	gw.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 pki inspect, got %d: %s", okRec.Code, okRec.Body.String())
	}
	var out struct {
		CertValid   *bool `json:"certValid"`
		CertRevoked *bool `json:"certRevoked"`
	}
	if err := json.Unmarshal(okRec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out.CertValid == nil || !*out.CertValid || out.CertRevoked == nil || *out.CertRevoked {
		t.Fatalf("unexpected verify result: %+v", out)
	}
}

func TestGatewayTLSPinningRejectsMismatch(t *testing.T) {
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	}))
	defer upstream.Close()

	leafSum := sha256.Sum256(upstream.Certificate().Raw)
	goodFP := hex.EncodeToString(leafSum[:])
	badFP := strings.Repeat("a", 64)

	v, _ := profiles.Open(t.TempDir())
	_, _ = v.Upsert(profiles.UpsertInput{
		ID:      "bad-pin",
		Name:    "Bad Pin",
		Kind:    profiles.KindNodeHTTP,
		BaseURL: upstream.URL,
		TLS:     profiles.TLSConfig{PinnedCertSHA256: badFP},
	})
	_, _ = v.Upsert(profiles.UpsertInput{
		ID:      "good-pin",
		Name:    "Good Pin",
		Kind:    profiles.KindNodeHTTP,
		BaseURL: upstream.URL,
		TLS:     profiles.TLSConfig{PinnedCertSHA256: goodFP},
	})

	gw, err := bff.New(bff.Config{
		Version:    "test",
		Mode:       "hub",
		ListenAddr: "127.0.0.1:8080",
		Vault:      v,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer gw.Close()

	badReq := httptest.NewRequest(http.MethodGet, "/_bff/targets/bad-pin/api/v1/health", nil)
	badRec := httptest.NewRecorder()
	gw.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadGateway {
		t.Fatalf("expected 502 on mismatched TLS pin, got %d", badRec.Code)
	}

	goodReq := httptest.NewRequest(http.MethodGet, "/_bff/targets/good-pin/api/v1/health", nil)
	goodRec := httptest.NewRecorder()
	gw.ServeHTTP(goodRec, goodReq)
	if goodRec.Code != http.StatusOK || !strings.Contains(goodRec.Body.String(), `"ok"`) {
		t.Fatalf("expected 200 on matching TLS pin, got %d %s", goodRec.Code, goodRec.Body.String())
	}
}

func TestGatewayHashedAuthPass(t *testing.T) {
	v, err := profiles.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	// Malformed hash prefix must fail fast on startup.
	if _, err := bff.New(bff.Config{
		Version:     "test",
		Mode:        "hub",
		ListenAddr:  "0.0.0.0:8080",
		AuthUser:    "admin",
		AuthPass:    "argon2id:not-a-valid-phc",
		Vault:       v,
		RequireAuth: true,
	}); err == nil {
		t.Fatalf("expected error on malformed argon2id AuthPass")
	}

	hashed, err := pcrypto.HashSecret(pcrypto.SecretAlgoArgon2id, "my-secret-pass-42")
	if err != nil {
		t.Fatalf("hash secret: %v", err)
	}

	gw, err := bff.New(bff.Config{
		Version:     "test",
		Mode:        "hub",
		ListenAddr:  "0.0.0.0:8080",
		AuthUser:    "admin",
		AuthPass:    hashed,
		Vault:       v,
		RequireAuth: true,
	})
	if err != nil {
		t.Fatalf("new gateway with argon2id hash: %v", err)
	}
	defer gw.Close()

	badReq := httptest.NewRequest(http.MethodPost, "/_bff/auth/login", strings.NewReader(`{"username":"admin","password":"wrong"}`))
	badRec := httptest.NewRecorder()
	gw.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password, got %d", badRec.Code)
	}

	okReq := httptest.NewRequest(http.MethodPost, "/_bff/auth/login", strings.NewReader(`{"username":"admin","password":"my-secret-pass-42"}`))
	okRec := httptest.NewRecorder()
	gw.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on matching argon2id password, got %d: %s", okRec.Code, okRec.Body.String())
	}
}

func TestGatewayEphemeralDirectSession(t *testing.T) {
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/health" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	}))
	defer upstream.Close()

	leafSum := sha256.Sum256(upstream.Certificate().Raw)
	goodFP := hex.EncodeToString(leafSum[:])

	vaultDir := t.TempDir()
	v, err := profiles.Open(vaultDir)
	if err != nil {
		t.Fatal(err)
	}
	gw, err := bff.New(bff.Config{
		Version:     "test",
		Mode:        "hub",
		ListenAddr:  "0.0.0.0:8080",
		AuthUser:    "admin",
		AuthPass:    "pass-1234",
		Vault:       v,
		RequireAuth: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer gw.Close()

	// Unauthenticated direct-session must be rejected (401).
	unauth := httptest.NewRequest(http.MethodPost, "/_bff/direct-session", strings.NewReader(`{"baseUrl":"`+upstream.URL+`"}`))
	unauthRec := httptest.NewRecorder()
	gw.ServeHTTP(unauthRec, unauth)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated direct-session, got %d", unauthRec.Code)
	}

	// Authenticate BFF session & obtain CSRF token.
	loginReq := httptest.NewRequest(http.MethodPost, "/_bff/auth/login", strings.NewReader(`{"username":"admin","password":"pass-1234"}`))
	loginRec := httptest.NewRecorder()
	gw.ServeHTTP(loginRec, loginReq)
	cookies := loginRec.Result().Cookies()
	var csrf string
	for _, c := range cookies {
		if c.Name == "nexxara_w_csrf" {
			csrf = c.Value
		}
	}

	// Create ephemeral direct session with TOFU pin (must NOT touch disk vault).
	createBody := `{"baseUrl":"` + upstream.URL + `","authType":"none","tls":{"pinnedCertSha256":"` + goodFP + `"}}`
	createReq := httptest.NewRequest(http.MethodPost, "/_bff/direct-session", strings.NewReader(createBody))
	for _, c := range cookies {
		createReq.AddCookie(c)
	}
	createReq.Header.Set("X-CSRF-Token", csrf)
	createRec := httptest.NewRecorder()
	gw.ServeHTTP(createRec, createReq)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 creating direct session, got %d: %s", createRec.Code, createRec.Body.String())
	}
	var created struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil || !strings.HasPrefix(created.ID, "ephemeral-") {
		t.Fatalf("unexpected direct session response: %s", createRec.Body.String())
	}

	// Verify ZERO files written to vaultDir (ephemeral is RAM-only).
	if entries, _ := os.ReadDir(vaultDir); len(entries) != 0 {
		t.Fatalf("ephemeral direct session must not write disk files, found %d entries", len(entries))
	}

	// Proxy through ephemeral target succeeds without CORS.
	proxyReq := httptest.NewRequest(http.MethodGet, "/_bff/targets/"+created.ID+"/api/v1/health", nil)
	for _, c := range cookies {
		proxyReq.AddCookie(c)
	}
	proxyRec := httptest.NewRecorder()
	gw.ServeHTTP(proxyRec, proxyReq)
	if proxyRec.Code != http.StatusOK || !strings.Contains(proxyRec.Body.String(), `"ok"`) {
		t.Fatalf("expected 200 via ephemeral direct proxy, got %d: %s", proxyRec.Code, proxyRec.Body.String())
	}

	// Delete ephemeral session cleanly -> subsequent proxy returns 404.
	delReq := httptest.NewRequest(http.MethodDelete, "/_bff/direct-session/"+created.ID, nil)
	for _, c := range cookies {
		delReq.AddCookie(c)
	}
	delReq.Header.Set("X-CSRF-Token", csrf)
	delRec := httptest.NewRecorder()
	gw.ServeHTTP(delRec, delReq)
	if delRec.Code != http.StatusOK {
		t.Fatalf("expected 200 deleting ephemeral session, got %d", delRec.Code)
	}
	afterReq := httptest.NewRequest(http.MethodGet, "/_bff/targets/"+created.ID+"/api/v1/health", nil)
	for _, c := range cookies {
		afterReq.AddCookie(c)
	}
	afterRec := httptest.NewRecorder()
	gw.ServeHTTP(afterRec, afterReq)
	if afterRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after deleting ephemeral session, got %d", afterRec.Code)
	}
}

func TestGatewayRequireAuthProtectsEmbeddedRoutesAndRedactsMeta(t *testing.T) {
	gw, err := bff.New(bff.Config{
		Version:      "0.1.0-test",
		Mode:         "unified",
		EmbeddedNode: true,
		ListenAddr:   "0.0.0.0:8080",
		RequireAuth:  true,
		AuthUser:     "admin",
		AuthPass:     "StrongPass#123",
	})
	if err != nil {
		t.Fatalf("new gateway: %v", err)
	}
	defer gw.Close()

	// 1. Pre-login /_bff/meta must not leak embeddedNode/localNode details.
	metaRec := httptest.NewRecorder()
	gw.ServeHTTP(metaRec, httptest.NewRequest(http.MethodGet, "/_bff/meta", nil))
	if metaRec.Code != http.StatusOK {
		t.Fatalf("meta status=%d", metaRec.Code)
	}
	var meta struct {
		EmbeddedNode     bool `json:"embeddedNode"`
		BFFAuthRequired  bool `json:"bffAuthRequired"`
		BFFAuthenticated bool `json:"bffAuthenticated"`
		LocalNode        any  `json:"localNode"`
	}
	if err := json.Unmarshal(metaRec.Body.Bytes(), &meta); err != nil {
		t.Fatalf("decode meta: %v", err)
	}
	if !meta.BFFAuthRequired || meta.BFFAuthenticated || meta.EmbeddedNode || meta.LocalNode != nil {
		t.Fatalf("expected pre-login /_bff/meta to redact local node state, got %+v", meta)
	}

	// 2. RequireAuth must block unauthenticated /metrics and /api/v1/health with 401.
	protected := gw.RequireAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	}))
	for _, p := range []string{"/metrics", "/api/v1/health"} {
		rec := httptest.NewRecorder()
		protected.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, p, nil))
		if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), "BFF_UNAUTHORIZED") {
			t.Fatalf("expected 401 BFF_UNAUTHORIZED on %s, got %d %s", p, rec.Code, rec.Body.String())
		}
	}

	// 3. After BFF login, RequireAuth allows /metrics and /_bff/meta exposes embeddedNode=true.
	loginReq := httptest.NewRequest(http.MethodPost, "/_bff/auth/login", strings.NewReader(`{"username":"admin","password":"StrongPass#123"}`))
	loginRec := httptest.NewRecorder()
	gw.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}
	cookies := loginRec.Result().Cookies()

	okReq := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	for _, c := range cookies {
		okReq.AddCookie(c)
	}
	okRec := httptest.NewRecorder()
	protected.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /metrics after BFF login, got %d %s", okRec.Code, okRec.Body.String())
	}

	metaAuthedReq := httptest.NewRequest(http.MethodGet, "/_bff/meta", nil)
	for _, c := range cookies {
		metaAuthedReq.AddCookie(c)
	}
	metaAuthedRec := httptest.NewRecorder()
	gw.ServeHTTP(metaAuthedRec, metaAuthedReq)
	_ = json.Unmarshal(metaAuthedRec.Body.Bytes(), &meta)
	if !meta.BFFAuthenticated || !meta.EmbeddedNode {
		t.Fatalf("expected authenticated /_bff/meta to expose embeddedNode=true, got %+v", meta)
	}
}
