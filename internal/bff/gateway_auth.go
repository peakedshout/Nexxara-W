package bff

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
)

func ApplySecurityHeaders(w http.ResponseWriter) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Security-Policy",
		"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' http: https: ws: wss:; frame-ancestors 'none'")
}

// IsLoopbackListen reports whether addr binds strictly to a loopback interface.
func IsLoopbackListen(addr string) bool {
	host, _, err := net.SplitHostPort(strings.TrimSpace(addr))
	if err != nil {
		host = strings.TrimSpace(addr)
	}
	if host == "" {
		return false
	}
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	return ip != nil && ip.IsLoopback()
}

// Register mounts all /_bff/* handlers onto mux.

// RequireAuth wraps an HTTP handler (such as the embedded node's /api/v1/* and /metrics
// endpoints) so that when BFF console authentication is active, unauthenticated requests
// cannot bypass the BFF login gate even if the mounted local manager.yaml has no Core auth.
func (g *Gateway) RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if g.authRequired && !g.isAuthenticated(r) {
			ApplySecurityHeaders(w)
			writeJSONErr(w, http.StatusUnauthorized, "BFF_UNAUTHORIZED", "Hub BFF authentication required")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (g *Gateway) handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	if !g.allowLogin(r.RemoteAddr) {
		writeJSONErr(w, http.StatusTooManyRequests, "RATE_LIMITED", "too many login attempts; try again later")
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	userOK := subtle.ConstantTimeCompare([]byte(req.Username), []byte(g.cfg.AuthUser)) == 1
	passOK := pcrypto.VerifySecret(strings.TrimSpace(g.cfg.AuthPass), req.Password)
	if !userOK || !passOK {
		writeJSONErr(w, http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid Hub BFF credentials")
		return
	}

	tok, exp := g.newSessionToken()
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    tok,
		Path:     "/",
		Expires:  exp,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil,
	})
	csrf := g.issueCSRFCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"username":  g.cfg.AuthUser,
		"expiresAt": exp.UTC(),
		"csrfToken": csrf,
	})
}

func (g *Gateway) handleLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	if c, err := r.Cookie(sessionCookieName); err == nil {
		g.mu.Lock()
		delete(g.sessions, c.Value)
		g.mu.Unlock()
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil,
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (g *Gateway) handleAuthMe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
		return
	}
	authed := !g.authRequired || g.isAuthenticated(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"authRequired":  g.authRequired,
		"authenticated": authed,
		"username":      g.cfg.AuthUser,
	})
}

func (g *Gateway) newSessionToken() (string, time.Time) {
	var nonce [16]byte
	_, _ = rand.Read(nonce[:])
	exp := time.Now().Add(12 * time.Hour)
	payload := base64.RawURLEncoding.EncodeToString(nonce[:])
	mac := hmac.New(sha256.New, g.sessionSecret)
	mac.Write([]byte(payload))
	sig := hex.EncodeToString(mac.Sum(nil))
	tok := payload + "." + sig
	g.mu.Lock()
	g.sessions[tok] = exp
	g.mu.Unlock()
	return tok, exp
}

func (g *Gateway) isAuthenticated(r *http.Request) bool {
	c, err := r.Cookie(sessionCookieName)
	if err != nil || c.Value == "" {
		return false
	}
	g.mu.Lock()
	exp, ok := g.sessions[c.Value]
	if ok && time.Now().After(exp) {
		delete(g.sessions, c.Value)
		ok = false
	}
	g.mu.Unlock()
	return ok
}

func (g *Gateway) issueCSRFCookie(w http.ResponseWriter, r *http.Request) string {
	var raw [16]byte
	_, _ = rand.Read(raw[:])
	val := hex.EncodeToString(raw[:])
	http.SetCookie(w, &http.Cookie{
		Name:     csrfCookieName,
		Value:    val,
		Path:     "/",
		HttpOnly: false,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil,
	})
	return val
}

func (g *Gateway) verifyMutationOriginAndCSRF(r *http.Request) error {
	// Verify Origin matches Host when Origin header is present (blocks cross-origin CSRF & DNS rebinding).
	if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || !strings.EqualFold(u.Host, r.Host) {
			return errors.New("cross-origin mutating request rejected")
		}
	}
	if g.authRequired {
		c, err := r.Cookie(csrfCookieName)
		hdr := strings.TrimSpace(r.Header.Get(csrfHeaderName))
		if err != nil || c.Value == "" || hdr == "" || subtle.ConstantTimeCompare([]byte(c.Value), []byte(hdr)) != 1 {
			return errors.New("missing or mismatched X-CSRF-Token")
		}
	}
	return nil
}

func (g *Gateway) allowLogin(remoteAddr string) bool {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	now := time.Now()
	cutoff := now.Add(-1 * time.Minute)
	g.mu.Lock()
	defer g.mu.Unlock()
	hits := g.loginHits[host]
	kept := hits[:0]
	for _, ts := range hits {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= 10 {
		g.loginHits[host] = kept
		return false
	}
	g.loginHits[host] = append(kept, now)
	return true
}

func isMutatingMethod(m string) bool {
	switch m {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}
