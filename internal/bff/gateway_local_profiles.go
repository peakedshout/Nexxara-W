package bff

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/peakedshout/Nexxara-W/internal/hostnode"
	"github.com/peakedshout/Nexxara-W/internal/profiles"
)

func (g *Gateway) handleLocalStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
		return
	}
	if g.cfg.HostNode == nil {
		writeJSONErr(w, http.StatusNotFound, "LOCAL_NODE_UNSUPPORTED", "local embedded node manager is not attached")
		return
	}
	writeJSON(w, http.StatusOK, g.cfg.HostNode.Status())
}

func (g *Gateway) handleLocalMetrics(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
		return
	}
	writeJSON(w, http.StatusOK, g.procSampler.Snapshot())
}

func (g *Gateway) handleLocalSetup(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	if g.cfg.HostNode == nil {
		writeJSONErr(w, http.StatusNotFound, "LOCAL_NODE_UNSUPPORTED", "local embedded node manager is not attached")
		return
	}
	var req hostnode.SetupRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	runCtx := g.cfg.RunCtx
	if runCtx == nil {
		runCtx = context.Background()
	}
	st, err := g.cfg.HostNode.SetupAndStart(runCtx, req)
	if err != nil {
		writeJSONErr(w, http.StatusBadRequest, "LOCAL_SETUP_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (g *Gateway) handleLocalStop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	if g.cfg.HostNode == nil {
		writeJSONErr(w, http.StatusNotFound, "LOCAL_NODE_UNSUPPORTED", "local embedded node manager is not attached")
		return
	}
	if err := g.cfg.HostNode.Stop(); err != nil {
		writeJSONErr(w, http.StatusInternalServerError, "LOCAL_STOP_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, g.cfg.HostNode.Status())
}

// handleLocalProbePort performs a loopback-only TCP dial test so users can verify local ingress ports.
func (g *Gateway) handleLocalProbePort(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	var req struct {
		Host string `json:"host"`
		Port int    `json:"port"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	if req.Port <= 0 || req.Port > 65535 {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_PORT", "invalid port")
		return
	}
	host := strings.TrimSpace(req.Host)
	if host == "" || host == "0.0.0.0" || host == "::" {
		host = "127.0.0.1"
	}
	// Anti-SSRF guard: strictly permit loopback addresses only.
	if !strings.EqualFold(host, "localhost") {
		ip := net.ParseIP(host)
		if ip == nil || !ip.IsLoopback() {
			writeJSONErr(w, http.StatusForbidden, "LOOPBACK_ONLY", "port probe is restricted to loopback addresses")
			return
		}
	}
	start := time.Now()
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, fmt.Sprintf("%d", req.Port)), 2*time.Second)
	latencyMs := float64(time.Since(start).Microseconds()) / 1000.0
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"reachable": false,
			"latencyMs": latencyMs,
			"error":     err.Error(),
		})
		return
	}
	_ = conn.Close()
	writeJSON(w, http.StatusOK, map[string]any{
		"reachable": true,
		"latencyMs": latencyMs,
	})
}

func (g *Gateway) handleProfilesRoot(w http.ResponseWriter, r *http.Request) {
	if g.cfg.Vault == nil {
		writeJSONErr(w, http.StatusServiceUnavailable, "VAULT_UNAVAILABLE", "profile vault is not initialized")
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, g.cfg.Vault.List())
	case http.MethodPost:
		var in profiles.UpsertInput
		if err := json.NewDecoder(io.LimitReader(r.Body, 256<<10)).Decode(&in); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		pub, err := g.cfg.Vault.Upsert(in)
		if err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, profiles.ErrInvalidInput) {
				status = http.StatusBadRequest
			}
			writeJSONErr(w, status, "PROFILE_SAVE_FAILED", err.Error())
			return
		}
		g.evictTarget(pub.ID)
		writeJSON(w, http.StatusCreated, pub)
	default:
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET or POST")
	}
}

func (g *Gateway) handleProfileByID(w http.ResponseWriter, r *http.Request, id string) {
	if g.cfg.Vault == nil {
		writeJSONErr(w, http.StatusServiceUnavailable, "VAULT_UNAVAILABLE", "profile vault is not initialized")
		return
	}
	if !profiles.ValidID(id) {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_PROFILE_ID", "invalid profile identifier")
		return
	}
	switch r.Method {
	case http.MethodGet:
		prof, ok := g.cfg.Vault.Get(id)
		if !ok {
			writeJSONErr(w, http.StatusNotFound, "PROFILE_NOT_FOUND", "profile not found")
			return
		}
		writeJSON(w, http.StatusOK, prof.Sanitize())
	case http.MethodPut:
		var in profiles.UpsertInput
		if err := json.NewDecoder(io.LimitReader(r.Body, 256<<10)).Decode(&in); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		in.ID = id
		pub, err := g.cfg.Vault.Upsert(in)
		if err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, profiles.ErrInvalidInput) {
				status = http.StatusBadRequest
			}
			writeJSONErr(w, status, "PROFILE_UPDATE_FAILED", err.Error())
			return
		}
		g.evictTarget(id)
		writeJSON(w, http.StatusOK, pub)
	case http.MethodDelete:
		if err := g.cfg.Vault.Delete(id); err != nil {
			if errors.Is(err, profiles.ErrNotFound) {
				writeJSONErr(w, http.StatusNotFound, "PROFILE_NOT_FOUND", "profile not found")
				return
			}
			writeJSONErr(w, http.StatusInternalServerError, "PROFILE_DELETE_FAILED", err.Error())
			return
		}
		g.evictTarget(id)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id})
	default:
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET, PUT, or DELETE")
	}
}

func (g *Gateway) handleProbeTLS(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	var req struct {
		URL        string `json:"url"`
		ServerName string `json:"serverName,omitempty"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	res, err := ProbeTLSWithSNI(r.Context(), req.URL, req.ServerName)
	if err != nil {
		writeJSONErr(w, http.StatusBadGateway, "TLS_PROBE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (g *Gateway) handleDirectSessionCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	var req struct {
		BaseURL    string             `json:"baseUrl"`
		AuthType   string             `json:"authType,omitempty"`
		AuthSecret string             `json:"authSecret,omitempty"`
		TLS        profiles.TLSConfig `json:"tls,omitempty"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 32<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	u, err := url.Parse(strings.TrimSpace(req.BaseURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_URL", "baseUrl must be a valid http(s) URL")
		return
	}
	authType := strings.ToLower(strings.TrimSpace(req.AuthType))
	if authType == "" {
		if strings.TrimSpace(req.AuthSecret) != "" {
			authType = "bearer"
		} else {
			authType = "none"
		}
	}
	if authType != "none" && authType != "bearer" && authType != "session" {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_AUTH_TYPE", "authType must be none, bearer, or session")
		return
	}

	var rnd [8]byte
	if _, err := rand.Read(rnd[:]); err != nil {
		writeJSONErr(w, http.StatusInternalServerError, "RANDOM_FAILED", err.Error())
		return
	}
	id := ephemeralPrefix + hex.EncodeToString(rnd[:])
	cleanURL := strings.TrimRight(strings.TrimSpace(req.BaseURL), "/")
	now := time.Now().UTC()
	prof := profiles.TargetProfile{
		ID:         id,
		Name:       u.Host,
		Kind:       profiles.KindNodeHTTP,
		BaseURL:    cleanURL,
		TLS:        req.TLS,
		AuthType:   authType,
		AuthSecret: strings.TrimSpace(req.AuthSecret),
		CreatedAt:  now,
		UpdatedAt:  now,
	}

	g.mu.Lock()
	g.ephemeral[id] = prof
	g.ephemeralOrder = append(g.ephemeralOrder, id)
	for len(g.ephemeralOrder) > maxEphemeralSessions {
		oldest := g.ephemeralOrder[0]
		g.ephemeralOrder = g.ephemeralOrder[1:]
		delete(g.ephemeral, oldest)
		if tr, ok := g.transports[oldest]; ok {
			tr.CloseIdleConnections()
			delete(g.transports, oldest)
		}
	}
	g.mu.Unlock()

	writeJSON(w, http.StatusCreated, prof.Sanitize())
}

func (g *Gateway) handleDirectSessionDelete(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != http.MethodDelete {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected DELETE")
		return
	}
	if !strings.HasPrefix(id, ephemeralPrefix) || !profiles.ValidID(id) {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_ID", "invalid direct session id")
		return
	}
	g.mu.Lock()
	delete(g.ephemeral, id)
	filtered := g.ephemeralOrder[:0]
	for _, eid := range g.ephemeralOrder {
		if eid != id {
			filtered = append(filtered, eid)
		}
	}
	g.ephemeralOrder = filtered
	g.mu.Unlock()
	g.evictTarget(id)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id})
}
