package bff

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"github.com/peakedshout/Nexxara-W/internal/profiles"
	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
)

func startBFFTestSSH(t *testing.T) (string, int, string) {
	t.Helper()
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	scfg := &ssh.ServerConfig{
		PasswordCallback: func(c ssh.ConnMetadata, pass []byte) (*ssh.Permissions, error) {
			if c.User() == "root" && string(pass) == "ops-pass" {
				return &ssh.Permissions{}, nil
			}
			return nil, errors.New("denied")
		},
	}
	scfg.AddHostKey(signer)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func(raw net.Conn) {
				defer func() { _ = raw.Close() }()
				_, chans, reqs, err := ssh.NewServerConn(raw, scfg)
				if err != nil {
					return
				}
				go ssh.DiscardRequests(reqs)
				for nc := range chans {
					if nc.ChannelType() != "direct-tcpip" {
						_ = nc.Reject(ssh.UnknownChannelType, "unsupported")
						continue
					}
					var d struct {
						DestAddr string
						DestPort uint32
						OrigAddr string
						OrigPort uint32
					}
					if err := ssh.Unmarshal(nc.ExtraData(), &d); err != nil {
						_ = nc.Reject(ssh.Prohibited, err.Error())
						continue
					}
					dst, err := net.DialTimeout("tcp", net.JoinHostPort(d.DestAddr, strconv.Itoa(int(d.DestPort))), 5*time.Second)
					if err != nil {
						_ = nc.Reject(ssh.ConnectionFailed, err.Error())
						continue
					}
					ch, creqs, err := nc.Accept()
					if err != nil {
						_ = dst.Close()
						continue
					}
					go ssh.DiscardRequests(creqs)
					go func() {
						defer func() { _ = ch.Close(); _ = dst.Close() }()
						done := make(chan struct{})
						go func() {
							defer close(done)
							_, _ = io.Copy(dst, ch)
							if tc, ok := dst.(*net.TCPConn); ok {
								_ = tc.CloseWrite()
							}
						}()
						_, _ = io.Copy(ch, dst)
						_ = ch.CloseWrite()
						<-done
					}()
				}
			}(c)
		}
	}()
	h, pStr, _ := net.SplitHostPort(ln.Addr().String())
	p, _ := strconv.Atoi(pStr)
	return h, p, ssh.FingerprintSHA256(signer.PublicKey())
}

func TestGatewayOps_HashSecret_SSHProfiles_And_SSHTunnelProxy(t *testing.T) {
	vault, err := profiles.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	gw, err := New(Config{
		Version:    "test",
		Mode:       "unified",
		ListenAddr: "127.0.0.1:8080",
		Vault:      vault,
		RunCtx:     context.Background(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer gw.Close()

	mux := http.NewServeMux()
	gw.Register(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	// Grab CSRF cookie via GET /_bff/meta
	metaResp, err := http.Get(srv.URL + "/_bff/meta")
	if err != nil {
		t.Fatal(err)
	}
	var csrf string
	for _, c := range metaResp.Cookies() {
		if c.Name == csrfCookieName {
			csrf = c.Value
		}
	}
	_ = metaResp.Body.Close()

	doJSON := func(method, path string, body any) (int, []byte) {
		var rdr io.Reader
		if body != nil {
			bs, _ := json.Marshal(body)
			rdr = bytes.NewReader(bs)
		}
		req, _ := http.NewRequest(method, srv.URL+path, rdr)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		if method != http.MethodGet {
			req.AddCookie(&http.Cookie{Name: csrfCookieName, Value: csrf})
			req.Header.Set(csrfHeaderName, csrf)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = resp.Body.Close() }()
		out, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, out
	}

	// 1. Hash secret endpoint
	code, raw := doJSON(http.MethodPost, "/_bff/ops/hash-secret", map[string]string{"algo": "argon2id", "secret": "MyOpsPass#99"})
	if code != http.StatusOK {
		t.Fatalf("hash-secret -> %d %s", code, raw)
	}
	var hashRes struct {
		Hashed string `json:"hashed"`
	}
	_ = json.Unmarshal(raw, &hashRes)
	if !strings.HasPrefix(hashRes.Hashed, "argon2id:$argon2id$") || !pcrypto.VerifySecret(hashRes.Hashed, "MyOpsPass#99") {
		t.Fatalf("unexpected hash result: %s", raw)
	}

	// 2. Save SSH profile -> verify secrets are never leaked
	sshHost, sshPort, sshFP := startBFFTestSSH(t)
	code, raw = doJSON(http.MethodPost, "/_bff/ops/ssh/profiles", map[string]any{
		"name":     "edge-hk",
		"host":     sshHost,
		"port":     sshPort,
		"username": "root",
		"authType": "password",
		"password": "ops-pass",
	})
	if code != http.StatusCreated {
		t.Fatalf("create ssh profile -> %d %s", code, raw)
	}
	if strings.Contains(string(raw), "ops-pass") {
		t.Fatalf("SSH profile response leaked password: %s", raw)
	}
	var savedProf struct {
		ID          string `json:"id"`
		HasPassword bool   `json:"hasPassword"`
	}
	_ = json.Unmarshal(raw, &savedProf)
	if savedProf.ID == "" || !savedProf.HasPassword {
		t.Fatalf("unexpected saved profile: %s", raw)
	}

	// 3. Connect without pinned hostkey -> 409 SSH_HOSTKEY_UNTRUSTED
	code, raw = doJSON(http.MethodPost, "/_bff/ops/ssh/sessions", map[string]any{
		"profileId": savedProf.ID,
	})
	if code != http.StatusConflict || !strings.Contains(string(raw), sshFP) {
		t.Fatalf("expected 409 TOFU challenge with %s, got %d %s", sshFP, code, raw)
	}

	// 4. Connect with pinned hostkey -> 201 Created
	code, raw = doJSON(http.MethodPost, "/_bff/ops/ssh/sessions", map[string]any{
		"profileId":     savedProf.ID,
		"pinnedHostKey": sshFP,
	})
	if code != http.StatusCreated {
		t.Fatalf("connect ssh session -> %d %s", code, raw)
	}
	var sessRes struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(raw, &sessRes)

	// 5. Open SSH Tunnel to a loopback Core API mock -> proxy /api/v1/info through BFF!
	nodeAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/info" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"version":"core-via-ssh","extensions":["cluster"]}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer nodeAPI.Close()
	remoteAddr := strings.TrimPrefix(nodeAPI.URL, "http://")

	code, raw = doJSON(http.MethodPost, "/_bff/ops/ssh/sessions/"+sessRes.ID+"/tunnel", map[string]any{
		"remoteAddr": remoteAddr,
		"scheme":     "http",
		"authType":   "none",
	})
	if code != http.StatusCreated {
		t.Fatalf("create ssh tunnel -> %d %s", code, raw)
	}
	var tunProf struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(raw, &tunProf)

	code, raw = doJSON(http.MethodGet, "/_bff/targets/"+tunProf.ID+"/api/v1/info", nil)
	if code != http.StatusOK || !strings.Contains(string(raw), "core-via-ssh") {
		t.Fatalf("proxy over SSH tunnel -> %d %s", code, raw)
	}

	// 6. Disconnect SSH session also evicts the attached tunnel target
	code, raw = doJSON(http.MethodDelete, "/_bff/ops/ssh/sessions/"+sessRes.ID, nil)
	if code != http.StatusOK {
		t.Fatalf("disconnect ssh session -> %d %s", code, raw)
	}
	code, _ = doJSON(http.MethodGet, "/_bff/targets/"+tunProf.ID+"/api/v1/info", nil)
	if code != http.StatusNotFound {
		t.Fatalf("expected evicted SSH tunnel target to return 404, got %d", code)
	}
}
