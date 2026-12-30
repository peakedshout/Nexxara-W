package bff

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/peakedshout/Nexxara-W/internal/profiles"
	"github.com/peakedshout/Nexxara-W/internal/sshops"
	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
)

func (g *Gateway) handleOps(w http.ResponseWriter, r *http.Request, sub string) {
	switch {
	case sub == "/hash-secret":
		g.handleOpsHashSecret(w, r)
	case sub == "/ssh/probe-hostkey":
		g.handleOpsProbeHostKey(w, r)
	case sub == "/ssh/profiles":
		g.handleOpsSSHProfilesRoot(w, r)
	case strings.HasPrefix(sub, "/ssh/profiles/"):
		g.handleOpsSSHProfileByID(w, r, strings.TrimPrefix(sub, "/ssh/profiles/"))
	case sub == "/ssh/sessions":
		g.handleOpsSSHSessionsRoot(w, r)
	case strings.HasPrefix(sub, "/ssh/sessions/"):
		g.handleOpsSSHSessionAction(w, r, strings.TrimPrefix(sub, "/ssh/sessions/"))
	default:
		writeJSONErr(w, http.StatusNotFound, "NOT_FOUND", "unknown ops endpoint")
	}
}

func (g *Gateway) handleOpsHashSecret(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	var req struct {
		Algo   string `json:"algo"`
		Secret string `json:"secret"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	algo := strings.ToLower(strings.TrimSpace(req.Algo))
	if algo == "" {
		algo = pcrypto.SecretAlgoArgon2id
	}
	if req.Secret == "" {
		writeJSONErr(w, http.StatusBadRequest, "EMPTY_SECRET", "secret must not be empty")
		return
	}
	hashed, err := pcrypto.HashSecret(algo, req.Secret)
	if err != nil {
		writeJSONErr(w, http.StatusBadRequest, "HASH_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"algo": algo, "hashed": hashed})
}

func (g *Gateway) resolveSSHConnectConfig(profileID string, inline sshops.ConnectConfig) (sshops.ConnectConfig, string, error) {
	if strings.TrimSpace(profileID) == "" {
		return inline, "", nil
	}
	if g.cfg.Vault == nil {
		return sshops.ConnectConfig{}, "", errors.New("profile vault is unavailable")
	}
	saved, ok := g.cfg.Vault.GetSSHHost(strings.TrimSpace(profileID))
	if !ok {
		return sshops.ConnectConfig{}, "", profiles.ErrNotFound
	}
	cfg := sshops.ConnectConfig{
		Host:              saved.Host,
		Port:              saved.Port,
		Username:          saved.Username,
		AuthType:          saved.AuthType,
		Password:          saved.Password,
		PrivateKeyPEM:     saved.PrivateKeyPEM,
		PrivateKeyPath:    saved.PrivateKeyPath,
		Passphrase:        saved.Passphrase,
		UseSudo:           saved.UseSudo,
		SudoPassword:      saved.SudoPassword,
		PinnedHostKey:     saved.PinnedHostKey,
		ConnectTimeoutSec: saved.ConnectTimeoutSec,
		KeepAliveSec:      saved.KeepAliveSec,
		JumpHost:          saved.JumpHost,
		Proxy:             saved.Proxy,
		ServiceName:       saved.ServiceName,
		ConfigPath:        saved.ConfigPath,
		TunnelRemoteAddr:  saved.TunnelRemoteAddr,
	}
	// Allow runtime overrides (e.g. fresh TOFU fingerprint or one-time password/passphrase).
	if strings.TrimSpace(inline.Host) != "" {
		cfg.Host = inline.Host
	}
	if inline.Port > 0 {
		cfg.Port = inline.Port
	}
	if strings.TrimSpace(inline.Username) != "" {
		cfg.Username = inline.Username
	}
	if strings.TrimSpace(inline.AuthType) != "" {
		cfg.AuthType = inline.AuthType
	}
	if inline.Password != "" {
		cfg.Password = inline.Password
	}
	if strings.TrimSpace(inline.PrivateKeyPEM) != "" {
		cfg.PrivateKeyPEM = inline.PrivateKeyPEM
	}
	if strings.TrimSpace(inline.PrivateKeyPath) != "" {
		cfg.PrivateKeyPath = inline.PrivateKeyPath
	}
	if inline.Passphrase != "" {
		cfg.Passphrase = inline.Passphrase
	}
	if inline.SudoPassword != "" {
		cfg.SudoPassword = inline.SudoPassword
	}
	if strings.TrimSpace(inline.PinnedHostKey) != "" {
		cfg.PinnedHostKey = inline.PinnedHostKey
	}
	if inline.InsecureSkipHostKey {
		cfg.InsecureSkipHostKey = true
	}
	if inline.JumpHost != nil && inline.JumpHost.PinnedHostKey != "" && cfg.JumpHost != nil {
		cp := *cfg.JumpHost
		cp.PinnedHostKey = inline.JumpHost.PinnedHostKey
		cfg.JumpHost = &cp
	}
	if strings.TrimSpace(inline.ServiceName) != "" {
		cfg.ServiceName = inline.ServiceName
	}
	if strings.TrimSpace(inline.ConfigPath) != "" {
		cfg.ConfigPath = inline.ConfigPath
	}
	return cfg, saved.Name, nil
}

func (g *Gateway) handleOpsProbeHostKey(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	var req struct {
		ProfileID string `json:"profileId,omitempty"`
		ProbeJump bool   `json:"probeJump,omitempty"`
		sshops.ConnectConfig
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 128<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	cfg, _, err := g.resolveSSHConnectConfig(req.ProfileID, req.ConnectConfig)
	if err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_SSH_PROFILE", err.Error())
		return
	}
	res, err := sshops.ProbeHostKey(r.Context(), cfg, req.ProbeJump)
	if err != nil {
		var hkErr *sshops.HostKeyMismatchError
		if errors.As(err, &hkErr) {
			writeJSON(w, http.StatusConflict, map[string]any{
				"error": map[string]any{
					"code":        "SSH_HOSTKEY_UNTRUSTED",
					"message":     hkErr.Error(),
					"target":      hkErr.Target,
					"address":     hkErr.Address,
					"keyType":     hkErr.KeyType,
					"fingerprint": hkErr.Fingerprint,
					"expected":    hkErr.Expected,
				},
			})
			return
		}
		writeJSONErr(w, http.StatusBadGateway, "SSH_PROBE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (g *Gateway) handleOpsSSHProfilesRoot(w http.ResponseWriter, r *http.Request) {
	if g.cfg.Vault == nil {
		writeJSONErr(w, http.StatusNotFound, "VAULT_DISABLED", "profile vault is not configured")
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"profiles": g.cfg.Vault.ListSSHHosts()})
	case http.MethodPost:
		var in profiles.SSHHostUpsertInput
		if err := json.NewDecoder(io.LimitReader(r.Body, 128<<10)).Decode(&in); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		pub, err := g.cfg.Vault.UpsertSSHHost(in)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "SSH_PROFILE_INVALID", err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, pub)
	default:
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET or POST")
	}
}

func (g *Gateway) handleOpsSSHProfileByID(w http.ResponseWriter, r *http.Request, id string) {
	if g.cfg.Vault == nil {
		writeJSONErr(w, http.StatusNotFound, "VAULT_DISABLED", "profile vault is not configured")
		return
	}
	if !profiles.ValidID(id) {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_ID", "invalid ssh profile id")
		return
	}
	switch r.Method {
	case http.MethodGet:
		h, ok := g.cfg.Vault.GetSSHHost(id)
		if !ok {
			writeJSONErr(w, http.StatusNotFound, "NOT_FOUND", "ssh profile not found")
			return
		}
		writeJSON(w, http.StatusOK, h.Sanitize())
	case http.MethodPut:
		var in profiles.SSHHostUpsertInput
		if err := json.NewDecoder(io.LimitReader(r.Body, 128<<10)).Decode(&in); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		in.ID = id
		pub, err := g.cfg.Vault.UpsertSSHHost(in)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "SSH_PROFILE_INVALID", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, pub)
	case http.MethodDelete:
		if err := g.cfg.Vault.DeleteSSHHost(id); err != nil {
			writeJSONErr(w, http.StatusNotFound, "NOT_FOUND", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id})
	default:
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET, PUT, or DELETE")
	}
}

func (g *Gateway) handleOpsSSHSessionsRoot(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"sessions": g.opsManager.List()})
	case http.MethodPost:
		var req struct {
			ProfileID string `json:"profileId,omitempty"`
			Name      string `json:"name,omitempty"`
			sshops.ConnectConfig
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 128<<10)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		cfg, savedName, err := g.resolveSSHConnectConfig(req.ProfileID, req.ConnectConfig)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_SSH_PROFILE", err.Error())
			return
		}
		name := strings.TrimSpace(req.Name)
		if name == "" {
			name = savedName
		}
		summary, err := g.opsManager.Connect(r.Context(), req.ProfileID, name, cfg)
		if err != nil {
			var hkErr *sshops.HostKeyMismatchError
			if errors.As(err, &hkErr) {
				writeJSON(w, http.StatusConflict, map[string]any{
					"error": map[string]any{
						"code":        "SSH_HOSTKEY_UNTRUSTED",
						"message":     hkErr.Error(),
						"target":      hkErr.Target,
						"address":     hkErr.Address,
						"keyType":     hkErr.KeyType,
						"fingerprint": hkErr.Fingerprint,
						"expected":    hkErr.Expected,
					},
				})
				return
			}
			writeJSONErr(w, http.StatusBadGateway, "SSH_CONNECT_FAILED", err.Error())
			return
		}
		// Persist newly pinned TOFU fingerprint back to saved SSH profile if it had none yet.
		if req.ProfileID != "" && g.cfg.Vault != nil && summary.HostKeyFP != "" {
			if saved, ok := g.cfg.Vault.GetSSHHost(req.ProfileID); ok && saved.PinnedHostKey == "" {
				_, _ = g.cfg.Vault.UpsertSSHHost(profiles.SSHHostUpsertInput{
					ID:                saved.ID,
					Name:              saved.Name,
					Host:              saved.Host,
					Port:              saved.Port,
					Username:          saved.Username,
					AuthType:          saved.AuthType,
					PrivateKeyPath:    saved.PrivateKeyPath,
					UseSudo:           saved.UseSudo,
					PinnedHostKey:     summary.HostKeyFP,
					ConnectTimeoutSec: saved.ConnectTimeoutSec,
					KeepAliveSec:      saved.KeepAliveSec,
					JumpHost:          saved.JumpHost,
					Proxy:             saved.Proxy,
					ServiceName:       saved.ServiceName,
					ConfigPath:        saved.ConfigPath,
					TunnelRemoteAddr:  saved.TunnelRemoteAddr,
					Tags:              saved.Tags,
				})
			}
		}
		writeJSON(w, http.StatusCreated, summary)
	default:
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET or POST")
	}
}

func (g *Gateway) handleOpsCreateSSHTunnel(w http.ResponseWriter, r *http.Request, opsSessID string, sess *sshops.Session) {
	var req struct {
		RemoteAddr string             `json:"remoteAddr"` // e.g. 127.0.0.1:5202
		Scheme     string             `json:"scheme"`     // http | https
		AuthType   string             `json:"authType,omitempty"`
		AuthSecret string             `json:"authSecret,omitempty"`
		TLS        profiles.TLSConfig `json:"tls,omitempty"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 32<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	remoteAddr := strings.TrimSpace(req.RemoteAddr)
	if remoteAddr == "" {
		remoteAddr = "127.0.0.1:5202"
	}
	scheme := strings.ToLower(strings.TrimSpace(req.Scheme))
	if scheme == "" {
		scheme = "http"
	}
	if scheme != "http" && scheme != "https" {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_SCHEME", "scheme must be http or https")
		return
	}
	authType := strings.ToLower(strings.TrimSpace(req.AuthType))
	if authType == "" {
		authType = "none"
	}
	if authType != "none" && authType != "bearer" && authType != "session" {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_AUTH_TYPE", "authType must be none, bearer, or session")
		return
	}

	// Build an HTTP transport whose DialContext dials straight through the live SSH connection.
	tr, err := buildHTTPTransport(req.TLS)
	if err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_TLS", err.Error())
		return
	}
	tr.DialContext = sess.DialContext
	tr.Proxy = nil

	var rnd [8]byte
	if _, err := rand.Read(rnd[:]); err != nil {
		writeJSONErr(w, http.StatusInternalServerError, "RANDOM_FAILED", err.Error())
		return
	}
	targetID := ephemeralPrefix + "ssh-" + hex.EncodeToString(rnd[:])
	baseURL := fmt.Sprintf("%s://%s", scheme, remoteAddr)
	now := time.Now().UTC()
	prof := profiles.TargetProfile{
		ID:         targetID,
		Name:       fmt.Sprintf("SSH %s (%s)", sess.Summary().Host, remoteAddr),
		Kind:       profiles.KindNodeHTTP,
		BaseURL:    baseURL,
		TLS:        req.TLS,
		AuthType:   authType,
		AuthSecret: strings.TrimSpace(req.AuthSecret),
		CreatedAt:  now,
		UpdatedAt:  now,
	}

	g.mu.Lock()
	g.ephemeral[targetID] = prof
	g.transports[targetID] = tr
	g.sshTunnels[targetID] = opsSessID
	g.ephemeralOrder = append(g.ephemeralOrder, targetID)
	for len(g.ephemeralOrder) > maxEphemeralSessions {
		oldest := g.ephemeralOrder[0]
		g.ephemeralOrder = g.ephemeralOrder[1:]
		delete(g.ephemeral, oldest)
		delete(g.sshTunnels, oldest)
		if oldTr, ok := g.transports[oldest]; ok {
			oldTr.CloseIdleConnections()
			delete(g.transports, oldest)
		}
	}
	g.mu.Unlock()

	writeJSON(w, http.StatusCreated, prof.Sanitize())
}

func (g *Gateway) evictSSHTunnelsForSession(opsSessID string) {
	g.mu.Lock()
	var targets []string
	for tid, sid := range g.sshTunnels {
		if sid == opsSessID {
			targets = append(targets, tid)
			delete(g.sshTunnels, tid)
			delete(g.ephemeral, tid)
		}
	}
	if len(targets) > 0 {
		drop := make(map[string]bool, len(targets))
		for _, t := range targets {
			drop[t] = true
		}
		filtered := g.ephemeralOrder[:0]
		for _, eid := range g.ephemeralOrder {
			if !drop[eid] {
				filtered = append(filtered, eid)
			}
		}
		g.ephemeralOrder = filtered
	}
	g.mu.Unlock()
	for _, tid := range targets {
		g.evictTarget(tid)
	}
}
