package bff

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/peakedshout/Nexxara-W/internal/examplesapi"
	"github.com/peakedshout/Nexxara-W/internal/hostnode"
	"github.com/peakedshout/Nexxara-W/internal/pkiapi"
	"github.com/peakedshout/Nexxara-W/internal/profiles"
	"github.com/peakedshout/Nexxara-W/internal/sshops"
	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
)

const (
	sessionCookieName = "nexxara_w_session"
	csrfCookieName    = "nexxara_w_csrf"
	csrfHeaderName    = "X-CSRF-Token"
)

// Config configures the Nexxara-W BFF Gateway.
type Config struct {
	Version             string
	Mode                string // "unified" | "hub"
	EmbeddedNode        bool
	ListenAddr          string
	RequireAuth         bool
	AllowInsecureNoAuth bool
	AuthUser            string
	AuthPass            string
	GeoCacheDir         string
	Vault               *profiles.Vault
	HostNode            *hostnode.Manager
	RunCtx              context.Context
}

// Gateway serves all /_bff/* endpoints with strict anti-SSRF, CSRF, and TLS pinning protections.
type Gateway struct {
	cfg           Config
	authRequired  bool
	sessionSecret []byte
	procSampler   *procSampler
	opsManager    *sshops.Manager
	geoMu         sync.Mutex
	geoHTTPClient *http.Client

	mu             sync.Mutex
	transports     map[string]*http.Transport
	ephemeral      map[string]profiles.TargetProfile
	ephemeralOrder []string
	sshTunnels     map[string]string // ephemeral target ID -> ops session ID
	sessions       map[string]time.Time
	loginHits      map[string][]time.Time
}

const (
	ephemeralPrefix      = "ephemeral-"
	maxEphemeralSessions = 16
)

// New creates a new BFF Gateway.
func New(cfg Config) (*Gateway, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	authReq := cfg.RequireAuth || (!IsLoopbackListen(cfg.ListenAddr) && !cfg.AllowInsecureNoAuth)
	if authReq && strings.TrimSpace(cfg.AuthPass) == "" {
		return nil, errors.New("bff: non-loopback or auth-required mode needs non-empty AuthPass")
	}
	if strings.TrimSpace(cfg.AuthPass) != "" {
		if _, err := pcrypto.ValidateSecretFormat(strings.TrimSpace(cfg.AuthPass)); err != nil {
			return nil, fmt.Errorf("bff: invalid AuthPass format: %w", err)
		}
	}
	if strings.TrimSpace(cfg.AuthUser) == "" {
		cfg.AuthUser = "admin"
	}
	return &Gateway{
		cfg:           cfg,
		authRequired:  authReq,
		sessionSecret: secret,
		procSampler:   newProcSampler(),
		opsManager:    sshops.NewManager(),
		transports:    make(map[string]*http.Transport),
		ephemeral:     make(map[string]profiles.TargetProfile),
		sshTunnels:    make(map[string]string),
		sessions:      make(map[string]time.Time),
		loginHits:     make(map[string][]time.Time),
	}, nil
}

// Close releases SSH Ops sessions and idle HTTP transports.
func (g *Gateway) Close() {
	if g.opsManager != nil {
		g.opsManager.Close()
	}
	g.mu.Lock()
	for _, tr := range g.transports {
		tr.CloseIdleConnections()
	}
	g.transports = make(map[string]*http.Transport)
	g.sshTunnels = make(map[string]string)
	g.mu.Unlock()
}

// ApplySecurityHeaders applies baseline hardening headers to SPA and BFF responses.

func (g *Gateway) Register(mux *http.ServeMux) {
	mux.Handle("/_bff/", g)
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ApplySecurityHeaders(w)
	sub := strings.TrimPrefix(r.URL.Path, "/_bff")

	switch {
	case sub == "/meta":
		g.handleMeta(w, r)
		return
	case sub == "/auth/login":
		g.handleLogin(w, r)
		return
	case sub == "/auth/logout":
		g.handleLogout(w, r)
		return
	case sub == "/auth/me":
		g.handleAuthMe(w, r)
		return
	}

	// Enforce BFF authentication (when required) and CSRF / same-origin guards on mutating methods.
	if g.authRequired && !g.isAuthenticated(r) {
		writeJSONErr(w, http.StatusUnauthorized, "BFF_UNAUTHORIZED", "Hub BFF authentication required")
		return
	}
	if isMutatingMethod(r.Method) {
		if err := g.verifyMutationOriginAndCSRF(r); err != nil {
			writeJSONErr(w, http.StatusForbidden, "CSRF_FORBIDDEN", err.Error())
			return
		}
	}

	switch {
	case sub == "/examples":
		examplesapi.HandleList(w, r)
	case strings.HasPrefix(sub, "/examples/"):
		examplesapi.HandleFile(w, r)
	case sub == "/pki/inspect":
		pkiapi.HandleInspect(w, r)
	case sub == "/local/status":
		g.handleLocalStatus(w, r)
	case sub == "/local/metrics":
		g.handleLocalMetrics(w, r)
	case sub == "/local/setup":
		g.handleLocalSetup(w, r)
	case sub == "/local/stop":
		g.handleLocalStop(w, r)
	case sub == "/local/probe-port":
		g.handleLocalProbePort(w, r)
	case sub == "/local/certs":
		g.handleLocalCerts(w, r)
	case sub == "/local/keygen":
		g.handleLocalKeygen(w, r)
	case sub == "/profiles/probe-tls":
		g.handleProbeTLS(w, r)
	case sub == "/direct-session":
		g.handleDirectSessionCreate(w, r)
	case strings.HasPrefix(sub, "/direct-session/"):
		g.handleDirectSessionDelete(w, r, strings.TrimPrefix(sub, "/direct-session/"))
	case sub == "/profiles":
		g.handleProfilesRoot(w, r)
	case strings.HasPrefix(sub, "/profiles/"):
		g.handleProfileByID(w, r, strings.TrimPrefix(sub, "/profiles/"))
	case strings.HasPrefix(sub, "/ops/"):
		g.handleOps(w, r, strings.TrimPrefix(sub, "/ops"))
	case sub == "/geo/cache":
		g.handleGeoCacheList(w, r)
	case sub == "/geo/cache/update":
		g.handleGeoCacheUpdate(w, r)
	case sub == "/geo/cache/upload":
		g.handleGeoCacheUpload(w, r)
	case strings.HasPrefix(sub, "/geo/cache/"):
		g.handleGeoCacheDelete(w, r, strings.TrimPrefix(sub, "/geo/cache/"))
	case sub == "/geo/push":
		g.handleGeoPush(w, r)
	case strings.HasPrefix(sub, "/targets/"):
		g.handleTargetProxy(w, r, strings.TrimPrefix(sub, "/targets/"))
	default:
		writeJSONErr(w, http.StatusNotFound, "NOT_FOUND", "unknown BFF endpoint")
	}
}

func (g *Gateway) handleMeta(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
		return
	}
	// Ensure CSRF cookie exists on first visit for loopback or authenticated sessions.
	if _, err := r.Cookie(csrfCookieName); err != nil {
		g.issueCSRFCookie(w, r)
	}
	authed := !g.authRequired || g.isAuthenticated(r)
	var localStatus *hostnode.Status
	embeddedRunning := false
	if authed {
		embeddedRunning = g.cfg.EmbeddedNode
		if g.cfg.HostNode != nil {
			st := g.cfg.HostNode.Status()
			localStatus = &st
			embeddedRunning = st.Running
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"name":             "Nexxara-W",
		"version":          g.cfg.Version,
		"mode":             g.cfg.Mode,
		"embeddedNode":     embeddedRunning,
		"localNodeCapable": g.cfg.HostNode != nil,
		"localNode":        localStatus,
		"listenLoopback":   IsLoopbackListen(g.cfg.ListenAddr) || g.cfg.AllowInsecureNoAuth,
		"hubEnabled":       g.cfg.Vault != nil,
		"bffAuthRequired":  g.authRequired,
		"bffAuthenticated": authed,
	})
}

func (g *Gateway) lookupTargetProfile(id string) (profiles.TargetProfile, bool) {
	if strings.HasPrefix(id, ephemeralPrefix) {
		g.mu.Lock()
		p, ok := g.ephemeral[id]
		g.mu.Unlock()
		return p, ok
	}
	if g.cfg.Vault == nil {
		return profiles.TargetProfile{}, false
	}
	return g.cfg.Vault.Get(id)
}

func (g *Gateway) handleTargetProxy(w http.ResponseWriter, r *http.Request, rest string) {
	slash := strings.IndexByte(rest, '/')
	if slash <= 0 {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_TARGET_PATH", "expected /_bff/targets/{id}/api/v1/... or /metrics")
		return
	}
	profileID := rest[:slash]
	forwardPath := rest[slash:]
	if !profiles.ValidID(profileID) {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_PROFILE_ID", "invalid target profile id")
		return
	}
	// Strict path allowlist: only /api/v1/* and /metrics may be proxied.
	if !strings.HasPrefix(forwardPath, "/api/v1/") && forwardPath != "/metrics" {
		writeJSONErr(w, http.StatusForbidden, "PROXY_PATH_FORBIDDEN", "only /api/v1/* and /metrics may be proxied")
		return
	}

	prof, ok := g.lookupTargetProfile(profileID)
	if !ok {
		writeJSONErr(w, http.StatusNotFound, "TARGET_NOT_FOUND", "target profile is not registered")
		return
	}

	targetURL, err := url.Parse(prof.BaseURL)
	var transport http.RoundTripper
	if err == nil {
		transport, err = g.getHTTPTransport(prof)
	}
	if err != nil || targetURL == nil {
		writeJSONErr(w, http.StatusBadGateway, "TARGET_TRANSPORT_ERROR", fmt.Sprintf("prepare target transport: %v", err))
		return
	}

	proxy := &httputil.ReverseProxy{
		Transport:     transport,
		FlushInterval: -1, // Immediate flush for SSE (/api/v1/events) and streaming logs.
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(targetURL)
			pr.Out.URL.Path = forwardPath
			pr.Out.URL.RawPath = ""
			pr.Out.URL.RawQuery = r.URL.RawQuery
			pr.Out.Host = targetURL.Host
			// Strip BFF cookies & CSRF headers before forwarding upstream.
			pr.Out.Header.Del("Cookie")
			pr.Out.Header.Del(csrfHeaderName)
			pr.Out.Header.Del("Origin")
			if pr.Out.Header.Get("Authorization") == "" && prof.AuthSecret != "" {
				pr.Out.Header.Set("Authorization", "Bearer "+prof.AuthSecret)
			}
		},
		ModifyResponse: func(resp *http.Response) error {
			if prof.TLS.InsecureSkipVerify && prof.TLS.PinnedCertSHA256 == "" && prof.TLS.CACertPEM == "" {
				resp.Header.Set("X-Nexxara-TLS-Warning", "insecure-skip-verify")
			}
			return nil
		},
		ErrorHandler: func(rw http.ResponseWriter, _ *http.Request, perr error) {
			writeJSONErr(rw, http.StatusBadGateway, "UPSTREAM_UNREACHABLE", perr.Error())
		},
	}
	proxy.ServeHTTP(w, r)
}

func (g *Gateway) getHTTPTransport(prof profiles.TargetProfile) (*http.Transport, error) {
	g.mu.Lock()
	if tr, ok := g.transports[prof.ID]; ok {
		g.mu.Unlock()
		return tr, nil
	}
	g.mu.Unlock()

	tr, err := buildHTTPTransport(prof.TLS)
	if err != nil {
		return nil, err
	}
	g.mu.Lock()
	g.transports[prof.ID] = tr
	g.mu.Unlock()
	return tr, nil
}

func (g *Gateway) evictTarget(id string) {
	g.mu.Lock()
	if tr, ok := g.transports[id]; ok {
		tr.CloseIdleConnections()
		delete(g.transports, id)
	}
	g.mu.Unlock()
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeJSONErr(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{
		"code":    code,
		"message": message,
	})
}
