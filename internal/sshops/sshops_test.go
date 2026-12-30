package sshops

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"github.com/peakedshout/Nexxara-W/internal/profiles"
	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
	"github.com/peakedshout/Nexxara-core/pkg/model"
	"github.com/peakedshout/Nexxara-core/pkg/transport/identity"
)

type testSSHServer struct {
	addr        string
	host        string
	port        int
	fingerprint string
	listener    net.Listener
}

func startTestSSHServer(t *testing.T, wantUser, wantPass string, wantPubKey ssh.PublicKey) *testSSHServer {
	t.Helper()
	_, hostPriv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	hostSigner, err := ssh.NewSignerFromKey(hostPriv)
	if err != nil {
		t.Fatal(err)
	}
	cfg := &ssh.ServerConfig{
		PasswordCallback: func(c ssh.ConnMetadata, pass []byte) (*ssh.Permissions, error) {
			if wantPass != "" && c.User() == wantUser && string(pass) == wantPass {
				return &ssh.Permissions{}, nil
			}
			return nil, errors.New("invalid password")
		},
		PublicKeyCallback: func(c ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			if wantPubKey != nil && c.User() == wantUser && bytes.Equal(key.Marshal(), wantPubKey.Marshal()) {
				return &ssh.Permissions{}, nil
			}
			return nil, errors.New("invalid public key")
		},
	}
	cfg.AddHostKey(hostSigner)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })

	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go handleTestSSHConn(conn, cfg)
		}
	}()

	host, portStr, _ := net.SplitHostPort(ln.Addr().String())
	port, _ := strconv.Atoi(portStr)
	return &testSSHServer{
		addr:        ln.Addr().String(),
		host:        host,
		port:        port,
		fingerprint: ssh.FingerprintSHA256(hostSigner.PublicKey()),
		listener:    ln,
	}
}

func handleTestSSHConn(raw net.Conn, cfg *ssh.ServerConfig) {
	defer func() { _ = raw.Close() }()
	_, chans, reqs, err := ssh.NewServerConn(raw, cfg)
	if err != nil {
		return
	}
	go func() {
		for req := range reqs {
			if req.WantReply {
				_ = req.Reply(true, nil)
			}
		}
	}()

	for newChan := range chans {
		switch newChan.ChannelType() {
		case "session":
			ch, chReqs, err := newChan.Accept()
			if err != nil {
				continue
			}
			go handleTestSession(ch, chReqs)
		case "direct-tcpip":
			var d struct {
				DestAddr string
				DestPort uint32
				OrigAddr string
				OrigPort uint32
			}
			if err := ssh.Unmarshal(newChan.ExtraData(), &d); err != nil {
				_ = newChan.Reject(ssh.Prohibited, err.Error())
				continue
			}
			dst, err := net.DialTimeout("tcp", net.JoinHostPort(d.DestAddr, strconv.Itoa(int(d.DestPort))), 5*time.Second)
			if err != nil {
				_ = newChan.Reject(ssh.ConnectionFailed, err.Error())
				continue
			}
			ch, chReqs, err := newChan.Accept()
			if err != nil {
				_ = dst.Close()
				continue
			}
			go ssh.DiscardRequests(chReqs)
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
		default:
			_ = newChan.Reject(ssh.UnknownChannelType, "unsupported")
		}
	}
}

func handleTestSession(ch ssh.Channel, reqs <-chan *ssh.Request) {
	defer func() { _ = ch.Close() }()
	for req := range reqs {
		if req.Type != "exec" {
			if req.WantReply {
				_ = req.Reply(false, nil)
			}
			continue
		}
		var payload struct{ Command string }
		if err := ssh.Unmarshal(req.Payload, &payload); err != nil {
			_ = req.Reply(false, nil)
			return
		}
		_ = req.Reply(true, nil)

		cmd := exec.Command("sh", "-c", payload.Command)
		cmd.Stdin = ch
		cmd.Stdout = ch
		cmd.Stderr = ch.Stderr()
		exitCode := uint32(0)
		if err := cmd.Run(); err != nil {
			var ee *exec.ExitError
			if errors.As(err, &ee) {
				exitCode = uint32(ee.ExitCode())
			} else {
				exitCode = 1
			}
		}
		_, _ = ch.SendRequest("exit-status", false, ssh.Marshal(struct{ Status uint32 }{Status: exitCode}))
		return
	}
}

func TestSSHOps_TOFU_KeyAuth_JumpHost_ManagerConfig_And_Tunnel(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	// Generate encrypted Ed25519 client keypair
	pubRaw, privRaw, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	clientPub, err := ssh.NewPublicKey(pubRaw)
	if err != nil {
		t.Fatal(err)
	}
	pemBlock, err := ssh.MarshalPrivateKeyWithPassphrase(privRaw, "", []byte("key-pass-123"))
	if err != nil {
		t.Fatal(err)
	}
	clientKeyPEM := string(pem.EncodeToMemory(pemBlock))

	targetSSH := startTestSSHServer(t, "ops", "secret123", clientPub)
	bastionSSH := startTestSSHServer(t, "jump", "jump-pass", nil)

	// 1. ProbeHostKey returns exact fingerprint
	probeRes, err := ProbeHostKey(ctx, ConnectConfig{
		Host: targetSSH.host,
		Port: targetSSH.port,
	}, false)
	if err != nil {
		t.Fatalf("ProbeHostKey: %v", err)
	}
	if probeRes.Fingerprint != targetSSH.fingerprint {
		t.Fatalf("fingerprint mismatch: got %q want %q", probeRes.Fingerprint, targetSSH.fingerprint)
	}

	mgr := NewManager()
	defer mgr.Close()

	// 2. Unpinned connection must be rejected with HostKeyMismatchError (TOFU)
	_, err = mgr.Connect(ctx, "", "unpinned", ConnectConfig{
		Host:     targetSSH.host,
		Port:     targetSSH.port,
		Username: "ops",
		AuthType: "password",
		Password: "secret123",
	})
	var hkErr *HostKeyMismatchError
	if !errors.As(err, &hkErr) || hkErr.Fingerprint != targetSSH.fingerprint {
		t.Fatalf("expected HostKeyMismatchError with %q, got %v", targetSSH.fingerprint, err)
	}

	// 3. Connect through Jump Host + encrypted Ed25519 key + pinned HostKeys!
	summary, err := mgr.Connect(ctx, "", "via-jump", ConnectConfig{
		Host:          targetSSH.host,
		Port:          targetSSH.port,
		Username:      "ops",
		AuthType:      "key",
		PrivateKeyPEM: clientKeyPEM,
		Passphrase:    "key-pass-123",
		PinnedHostKey: targetSSH.fingerprint,
		KeepAliveSec:  5,
		JumpHost: &profiles.SSHJumpConfig{
			Enable:        true,
			Host:          bastionSSH.host,
			Port:          bastionSSH.port,
			Username:      "jump",
			AuthType:      "password",
			Password:      "jump-pass",
			PinnedHostKey: bastionSSH.fingerprint,
		},
	})
	if err != nil {
		t.Fatalf("Connect via jump host: %v", err)
	}
	sess, ok := mgr.Get(summary.ID)
	if !ok {
		t.Fatalf("expected session %s registered", summary.ID)
	}

	// 4. Full manager.yaml read -> validate -> save with backup -> ETag conflict -> restore
	tmpDir := t.TempDir()
	cfgPath := filepath.Join(tmpDir, "manager.yaml")
	hashedPass, err := pcrypto.HashSecret(pcrypto.SecretAlgoArgon2id, "AdminPass!2026")
	if err != nil {
		t.Fatal(err)
	}
	initialYAML := fmt.Sprintf(`_nexxara: manager
localDir: %q
linkMode: 0
timeout: 3000
api:
  listenAddr: 127.0.0.1:5202
  username: admin
  password: %q
  sessionTtlMinutes: 720
  sessionIdleMinutes: 60
  corsOrigins:
    - https://panel.example.com
cluster:
  enable: true
  driver: federation
  clusterName: prod-mesh
  nodeName: hk-seed-01
  tier: seed
  mptcp: true
  listen:
    - addr: tcp://0.0.0.0:5203
      advertise: hk.example.com
    - addr: udp://0.0.0.0:5203
  capabilities:
    signal:
      enable: true
      auxProbe:
        - addr: udp://0.0.0.0:5204
    relay:
      enable: false
admission:
  enable: true
  mode: denylist
  scopeTiers: [leaf]
logger:
  logLevel: INFO
  format: text
`, tmpDir, hashedPass)

	if err := os.WriteFile(cfgPath, []byte(initialYAML), 0o600); err != nil {
		t.Fatal(err)
	}

	readResp, err := sess.ReadManagerConfig(ctx, cfgPath)
	if err != nil {
		t.Fatalf("ReadManagerConfig: %v", err)
	}
	if !readResp.Exists || readResp.Config == nil || readResp.Config.Cluster == nil || readResp.Config.Cluster.NodeName != "hk-seed-01" {
		t.Fatalf("unexpected ReadManagerConfig response: %+v", readResp)
	}
	if readResp.Config.Admission == nil || readResp.Config.API == nil || readResp.Config.Logger == nil {
		t.Fatalf("expected all v1 manager.yaml sections parsed")
	}

	// Local validation must pass on complete immutable boot config and fail on invalid config
	if issues := ValidateManagerConfigLocal([]byte(initialYAML)); len(issues) != 0 {
		t.Fatalf("expected 0 issues for valid full manager.yaml, got %+v", issues)
	}
	if issues := ValidateManagerConfigLocal([]byte("_nexxara: manager\ncluster:\n  enable: true\n  tier: leaf\n  capabilities:\n    signal:\n      enable: true\n")); len(issues) == 0 {
		t.Fatalf("expected validation error for leaf with signal capability")
	}

	// Save updated config with automatic backup
	updatedYAML := strings.Replace(initialYAML, "logLevel: INFO", "logLevel: DEBUG", 1)
	saveRes, err := sess.SaveManagerConfig(ctx, updatedYAML, cfgPath, readResp.ETag, true)
	if err != nil {
		t.Fatalf("SaveManagerConfig: %v", err)
	}
	if !saveRes.OK || saveRes.BackupPath == "" {
		t.Fatalf("expected backup created, got %+v", saveRes)
	}

	// Stale ETag must be rejected
	if _, err := sess.SaveManagerConfig(ctx, updatedYAML, cfgPath, readResp.ETag, false); err == nil {
		t.Fatalf("expected conflict error when saving with stale ETag")
	}

	// Restore backup brings back logLevel: INFO
	restored, err := sess.RestoreBackup(ctx, cfgPath, saveRes.BackupPath)
	if err != nil {
		t.Fatalf("RestoreBackup: %v", err)
	}
	if !strings.Contains(restored.RawYAML, "logLevel: INFO") {
		t.Fatalf("expected restored YAML to contain logLevel: INFO")
	}

	// 5. Dial a real loopback HTTP server through the live SSH Tunnel!
	loopbackHTTP := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"tunneled":true}`))
	}))
	defer loopbackHTTP.Close()

	httpCli := &http.Client{
		Transport: &http.Transport{
			DialContext: sess.DialContext,
		},
		Timeout: 5 * time.Second,
	}
	resp, err := httpCli.Get(loopbackHTTP.URL + "/api/v1/info")
	if err != nil {
		t.Fatalf("HTTP over SSH tunnel: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), `"tunneled":true`) {
		t.Fatalf("unexpected tunneled response: %d %s", resp.StatusCode, string(body))
	}
}

func TestSSHOps_RemoteCerts_And_VerifyEffective(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	srv := startTestSSHServer(t, "ops", "secret123", nil)
	mgr := NewManager()
	defer mgr.Close()

	summary, err := mgr.Connect(ctx, "", "certs-test", ConnectConfig{
		Host:          srv.host,
		Port:          srv.port,
		Username:      "ops",
		AuthType:      "password",
		Password:      "secret123",
		PinnedHostKey: srv.fingerprint,
	})
	if err != nil {
		t.Fatalf("Connect: %v", err)
	}
	sess, _ := mgr.Get(summary.ID)

	tmpDir := t.TempDir()
	cfgPath := filepath.Join(tmpDir, "manager.yaml")

	// 1. Generate self-signed TLS cert/key directly on remote host
	tlsRes, err := sess.GenerateRemoteTLS(ctx, GenerateTLSRequest{
		ConfigPath: cfgPath,
		Name:       "api",
		Hosts:      []string{"127.0.0.1", "node.example.com"},
		ValidDays:  180,
	})
	if err != nil {
		t.Fatalf("GenerateRemoteTLS: %v", err)
	}
	if tlsRes.CertRelPath != "certs/api.crt" || tlsRes.KeyRelPath != "certs/api.key" || tlsRes.Cert.SHA256 == "" {
		t.Fatalf("unexpected TLS gen result: %+v", tlsRes)
	}
	// Verify private key mode on disk is 0600
	if st, err := os.Stat(filepath.Join(tmpDir, "certs", "api.key")); err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("expected api.key 0600 perm, got err=%v mode=%v", err, st.Mode().Perm())
	}

	// 2. Generate official Core Cluster CA + Ed25519 node cert/key directly on remote host
	pkiRes, err := sess.GenerateRemoteClusterPKI(ctx, GenerateClusterPKIRequest{
		ConfigPath: cfgPath,
		ClusterID:  "mesh-prod",
		NodeName:   "hk-seed-01",
		Tier:       "seed",
		Infra:      []string{"signal", "hop"},
		ValidDays:  365,
		SaveCAKey:  false,
	})
	if err != nil {
		t.Fatalf("GenerateRemoteClusterPKI: %v", err)
	}
	if pkiRes.PeerID == "" || pkiRes.CACertPEM == "" || pkiRes.CAKeyPEM == "" || pkiRes.CAKeyRel != "" || pkiRes.UsedExistingCA {
		t.Fatalf("unexpected Cluster PKI result: peerId=%q hasCACert=%v hasCAKey=%v caKeyRel=%q", pkiRes.PeerID, pkiRes.CACertPEM != "", pkiRes.CAKeyPEM != "", pkiRes.CAKeyRel)
	}
	if _, err := os.Stat(filepath.Join(tmpDir, "certs", "ca.key")); !os.IsNotExist(err) {
		t.Fatalf("expected ca.key NOT written to remote disk when SaveCAKey=false")
	}

	// 2b. Sign a SECOND node (member) using the exported ca.crt + ca.key from Node 1 (pure in-memory CA signing!)
	node2Dir := t.TempDir()
	node2Cfg := filepath.Join(node2Dir, "manager.yaml")
	node2Res, err := sess.GenerateRemoteClusterPKI(ctx, GenerateClusterPKIRequest{
		ConfigPath: node2Cfg,
		NodeName:   "jp-member-02",
		Tier:       "member",
		Infra:      []string{"hop"},
		ValidDays:  180,
		CACertPEM:  pkiRes.CACertPEM,
		CAKeyPEM:   pkiRes.CAKeyPEM,
	})
	if err != nil {
		t.Fatalf("GenerateRemoteClusterPKI (existing CA): %v", err)
	}
	if !node2Res.UsedExistingCA || node2Res.ClusterID != "mesh-prod" || node2Res.CAKeyPEM != "" {
		t.Fatalf("unexpected node2 PKI result: usedExisting=%v clusterId=%q echoedKey=%v", node2Res.UsedExistingCA, node2Res.ClusterID, node2Res.CAKeyPEM != "")
	}
	// Cryptographically verify Node 2's cert AND hex seed key using Core's actual runtime loader!
	node2ID, err := identity.Load(filepath.Join(node2Dir, "certs", "jp-member-02.key"))
	if err != nil {
		t.Fatalf("Core identity.Load failed on generated node key: %v", err)
	}
	if err := node2ID.AttachClusterCertFiles(
		filepath.Join(node2Dir, "certs", "jp-member-02.crt"),
		filepath.Join(node2Dir, "certs", "ca.crt"),
		"",
	); err != nil {
		t.Fatalf("Core AttachClusterCertFiles failed: %v", err)
	}
	if node2ID.PeerID != node2Res.PeerID {
		t.Fatalf("PeerID mismatch: identity.Load=%q result=%q", node2ID.PeerID, node2Res.PeerID)
	}
	caCertObj, err := identity.ParseCertPEM([]byte(pkiRes.CACertPEM))
	if err != nil {
		t.Fatal(err)
	}
	node2CertBytes, err := os.ReadFile(filepath.Join(node2Dir, "certs", "jp-member-02.crt"))
	if err != nil {
		t.Fatal(err)
	}
	claims, err := identity.VerifyNodeCert(node2CertBytes, caCertObj, nil)
	if err != nil || claims.Tier != "member" || claims.ClusterID != "mesh-prod" || !claims.HasInfra("hop") {
		t.Fatalf("Core VerifyNodeCert failed for Node 2 cert signed via existing CA: err=%v claims=%+v", err, claims)
	}
	// Verify ReadRemotePublicCert returns public ca.crt and REFUSES private key export
	if pubPEM, err := sess.ReadRemotePublicCert(ctx, node2Cfg, "ca.crt"); err != nil || !strings.Contains(pubPEM, "BEGIN CERTIFICATE") {
		t.Fatalf("ReadRemotePublicCert(ca.crt): %v", err)
	}
	if _, err := sess.ReadRemotePublicCert(ctx, node2Cfg, "jp-member-02.key"); err == nil {
		t.Fatalf("expected ReadRemotePublicCert to refuse private key file")
	}

	// 3. Direct PEM upload (in-memory -> remote)
	upRes, err := sess.UploadRemoteCerts(ctx, cfgPath, []CertUploadFile{
		{Name: "custom.key", Content: "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----", IsKey: true},
	})
	if err != nil || !upRes.OK || len(upRes.Files) != 1 {
		t.Fatalf("UploadRemoteCerts: %v %+v", err, upRes)
	}

	// 4. List remote certs sees all generated & uploaded files with parsed X.509 & Cluster claims
	certs, err := sess.ListRemoteCerts(ctx, cfgPath)
	if err != nil {
		t.Fatalf("ListRemoteCerts: %v", err)
	}
	var sawSeedClaim bool
	for _, c := range certs {
		if c.Name == "hk-seed-01.crt" && c.ClusterClaims != nil && c.ClusterClaims.Tier == "seed" {
			sawSeedClaim = true
		}
	}
	if !sawSeedClaim {
		t.Fatalf("expected parsed seed cluster claim in remote certs list, got %+v", certs)
	}

	// 5. VerifyEffective against a real live HTTP server + generated certs
	liveAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/info" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"version":"v0.1.0","peerId":"test-peer"}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer liveAPI.Close()
	apiAddr := strings.TrimPrefix(liveAPI.URL, "http://")

	mgrYAML := fmt.Sprintf(`_nexxara: manager
localDir: "."
linkMode: 0
identity:
  caCertPath: %q
  certPath: %q
  keyPath: %q
api:
  listenAddr: %q
cluster:
  enable: true
  tier: member
`, pkiRes.CACertPath, pkiRes.CertRelPath, pkiRes.KeyRelPath, apiAddr)
	if err := os.WriteFile(cfgPath, []byte(mgrYAML), 0o600); err != nil {
		t.Fatal(err)
	}

	rep, err := sess.VerifyEffective(ctx, "nexxara-nonexistent-unit", cfgPath)
	if err != nil {
		t.Fatalf("VerifyEffective: %v", err)
	}
	checkMap := make(map[string]VerifyCheck)
	for _, c := range rep.Checks {
		checkMap[c.ID] = c
	}
	if _, hasClusterPort := checkMap["port_cluster_0"]; hasClusterPort {
		t.Fatalf("expected port_cluster_0 NOT checked when cluster.listen is empty, got %+v", checkMap["port_cluster_0"])
	}
	if checkMap["port_api"].Status != "pass" {
		t.Fatalf("expected port_api pass, got %+v", checkMap["port_api"])
	}
	if checkMap["api_probe"].Status != "pass" {
		t.Fatalf("expected api_probe pass, got %+v", checkMap["api_probe"])
	}
	if checkMap["cert_identity.caCertPath"].Status != "pass" || checkMap["cert_identity.certPath"].Status != "pass" || checkMap["cert_identity.keyPath"].Status != "pass" {
		t.Fatalf("expected identity cert/key checks pass with localDir='.', got ca=%+v cert=%+v key=%+v", checkMap["cert_identity.caCertPath"], checkMap["cert_identity.certPath"], checkMap["cert_identity.keyPath"])
	}

	// 5b. ValidateManagerConfig pre-flight catches missing hop CA cert authorization from runtime/cluster.yaml
	node3Dir := t.TempDir()
	node3Cfg := filepath.Join(node3Dir, "manager.yaml")
	node3Res, err := sess.GenerateRemoteClusterPKI(ctx, GenerateClusterPKIRequest{
		ConfigPath: node3Cfg,
		NodeName:   "us-member-nohop",
		Tier:       "member",
		Infra:      nil,
		ValidDays:  180,
		CACertPEM:  pkiRes.CACertPEM,
		CAKeyPEM:   pkiRes.CAKeyPEM,
	})
	if err != nil {
		t.Fatalf("GenerateRemoteClusterPKI (node3 no-hop): %v", err)
	}
	if err := os.MkdirAll(filepath.Join(node3Dir, "runtime"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(node3Dir, "runtime", "cluster.yaml"), []byte("hop:\n  enable: true\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	node3YAML := fmt.Sprintf(`_nexxara: manager
localDir: "."
linkMode: 0
identity:
  caCertPath: %q
  certPath: %q
  keyPath: %q
cluster:
  enable: true
  tier: member
`, node3Res.CACertPath, node3Res.CertRelPath, node3Res.KeyRelPath)
	if err := os.WriteFile(node3Cfg, []byte(node3YAML), 0o600); err != nil {
		t.Fatal(err)
	}
	valRes, err := sess.ValidateManagerConfig(ctx, node3YAML, node3Cfg)
	if err != nil {
		t.Fatalf("ValidateManagerConfig: %v", err)
	}
	var sawHopAuthErr bool
	for _, iss := range valRes.Issues {
		if iss.Severity == "error" && iss.Field == "identity.certPath" && strings.Contains(iss.Message, "hop") {
			sawHopAuthErr = true
		}
	}
	if valRes.OK || valRes.LocalOK || !sawHopAuthErr {
		t.Fatalf("expected ValidateManagerConfig to fail with missing hop cert authorization, got %+v", valRes)
	}

	// 5c. Direct SSH read / validate / save of runtime/cluster.yaml (works even when daemon is stopped)
	rtRead, err := sess.ReadClusterRuntimeConfig(ctx, node3Cfg)
	if err != nil {
		t.Fatalf("ReadClusterRuntimeConfig: %v", err)
	}
	if !rtRead.Exists || rtRead.Config == nil || rtRead.Config.Hop == nil || !rtRead.Config.Hop.Enable {
		t.Fatalf("expected ReadClusterRuntimeConfig to read hop.enable=true, got %+v", rtRead)
	}
	rtValFail, err := sess.ValidateClusterRuntimeConfig(ctx, rtRead.RawYAML, node3Cfg)
	if err != nil {
		t.Fatalf("ValidateClusterRuntimeConfig (unauthorized hop): %v", err)
	}
	if rtValFail.OK {
		t.Fatalf("expected ValidateClusterRuntimeConfig to reject unauthorized hop, got %+v", rtValFail)
	}
	if issues := ValidateClusterRuntimeConfigLocal([]byte("unknownField: 123\n"), nil); len(issues) == 0 {
		t.Fatalf("expected strict KnownFields validation error on unknown runtime/cluster.yaml field")
	}
	if issues := ValidateClusterRuntimeConfigLocal([]byte("transportPolicy:\n  p2p: invalid_rule\n"), nil); len(issues) == 0 {
		t.Fatalf("expected validation error on invalid transportPolicy.p2p")
	}
	if issues := ValidateClusterRuntimeConfigLocal([]byte("relay:\n  transportPolicy: invalid_rule\n"), nil); len(issues) == 0 {
		t.Fatalf("expected validation error on invalid relay.transportPolicy")
	}
	if issues := ValidateClusterRuntimeConfigLocal([]byte("reverseLink:\n  mode: invalid_mode\n"), nil); len(issues) == 0 {
		t.Fatalf("expected validation error on invalid reverseLink.mode")
	}
	if issues := ValidateClusterRuntimeConfigLocal([]byte("controlLink:\n  transport: invalid_proto\n"), nil); len(issues) == 0 {
		t.Fatalf("expected validation error on invalid controlLink.transport")
	}
	if issues := ValidateClusterRuntimeConfigLocal([]byte("controlLink:\n  discoverAddrs: invalid_mode\n"), nil); len(issues) == 0 {
		t.Fatalf("expected validation error on invalid controlLink.discoverAddrs")
	}
	if issues := ValidateClusterRuntimeConfigLocal([]byte("controlLink:\n  transport: udp_only\nseeds:\n  - addrs:\n      - tcp://127.0.0.1:5203\n"), nil); len(issues) != 1 || issues[0].Severity != "warn" || issues[0].Field != "controlLink.transport" {
		t.Fatalf("expected warn issue when controlLink.transport filters out all seeds, got %+v", issues)
	}
	if issues := ValidateClusterRuntimeConfigLocal([]byte("reverseLink:\n  mode: cross_anchor\n  preferTransport: tcp\ncontrolLink:\n  transport: prefer_tcp\n  discoverAddrs: all\n  failback: false\ntransportPolicy:\n  direct: auto\n  p2p: prefer_tcp\n  relay: deny\nrelay:\n  transportPolicy: only_tcp\nexports:\n  - kind: egress\n    name: default\n    transportPolicy:\n      relay: deny\n"), nil); len(issues) != 0 {
		t.Fatalf("expected valid transportPolicy, reverseLink & controlLink to pass, got %+v", issues)
	}
	fixedRTYAML := "reachability: outbound_only\nvisibility: summary\nhop:\n  enable: false\n"
	rtValOK, err := sess.ValidateClusterRuntimeConfig(ctx, fixedRTYAML, node3Cfg)
	if err != nil || !rtValOK.OK {
		t.Fatalf("expected ValidateClusterRuntimeConfig to pass when hop disabled, err=%v res=%+v", err, rtValOK)
	}
	rtSave, err := sess.SaveClusterRuntimeConfig(ctx, fixedRTYAML, node3Cfg, rtRead.ETag, true)
	if err != nil || !rtSave.OK || rtSave.BackupPath == "" {
		t.Fatalf("SaveClusterRuntimeConfig: err=%v res=%+v", err, rtSave)
	}
	if _, err := sess.SaveClusterRuntimeConfig(ctx, fixedRTYAML, node3Cfg, rtRead.ETag, false); err == nil {
		t.Fatalf("expected stale ETag conflict saving runtime/cluster.yaml")
	}

	// 6. DeleteRemoteCert refuses in-use cert unless force=true, and removes unused files cleanly
	if err := sess.DeleteRemoteCert(ctx, cfgPath, "hk-seed-01.crt", false); err == nil || !strings.Contains(err.Error(), "CERT_IN_USE") {
		t.Fatalf("expected CERT_IN_USE deleting referenced cert, got %v", err)
	}
	if err := sess.DeleteRemoteCert(ctx, cfgPath, "custom.key", false); err != nil {
		t.Fatalf("DeleteRemoteCert(custom.key): %v", err)
	}
	if _, err := os.Stat(filepath.Join(tmpDir, "certs", "custom.key")); !os.IsNotExist(err) {
		t.Fatalf("expected custom.key deleted on disk")
	}
	if err := sess.DeleteRemoteCert(ctx, cfgPath, "hk-seed-01.crt", true); err != nil {
		t.Fatalf("DeleteRemoteCert(force=true): %v", err)
	}
}

func TestVerifyClusterCertAuthorization(t *testing.T) {
	// 1. Authorized seed cert with signal+relay+hop passes
	chk := verifyClusterCertAuthorization(
		&model.ClusterConfig{
			Enable: true,
			Tier:   model.ClusterTierSeed,
			Capabilities: &model.ClusterCapabilitiesConfig{
				Signal: &model.ClusterSignalCapabilityConfig{Enable: true},
				Relay:  &model.ClusterRelayCapabilityConfig{Enable: true},
			},
		},
		&model.ClusterRuntimeConfig{
			Hop: &model.ClusterHopCapabilityConfig{Enable: true},
		},
		&identity.NodeCertClaims{
			PeerID: "peer-seed-1",
			Tier:   identity.TierSeed,
			Infra:  []string{"hop", "relay", "signal"},
		},
	)
	if chk.Status != "pass" {
		t.Fatalf("expected pass for authorized seed cert, got %+v", chk)
	}

	// 2. Missing CA-authorized infra fails (Core CRDT Merge rejects startup)
	chk = verifyClusterCertAuthorization(
		&model.ClusterConfig{
			Enable: true,
			Tier:   model.ClusterTierSeed,
			Capabilities: &model.ClusterCapabilitiesConfig{
				Signal: &model.ClusterSignalCapabilityConfig{Enable: true},
				Relay:  &model.ClusterRelayCapabilityConfig{Enable: true},
			},
		},
		nil,
		&identity.NodeCertClaims{
			PeerID: "peer-seed-2",
			Tier:   identity.TierSeed,
			Infra:  nil,
		},
	)
	if chk.Status != "fail" || !strings.Contains(chk.Summary, "relay") || !strings.Contains(chk.Summary, "signal") {
		t.Fatalf("expected fail listing missing relay/signal infra, got %+v", chk)
	}

	// 3. Config tier differs from cert tier warns
	chk = verifyClusterCertAuthorization(
		&model.ClusterConfig{
			Enable: true,
			Tier:   model.ClusterTierSeed,
		},
		nil,
		&identity.NodeCertClaims{
			PeerID: "peer-member-1",
			Tier:   identity.TierMember,
		},
	)
	if chk.Status != "warn" {
		t.Fatalf("expected warn for tier mismatch, got %+v", chk)
	}
}

func TestBuildAuthMethods_MissingKeySanitized(t *testing.T) {
	t.Setenv("HOME", "/tmp/secret-host-home-xyz")
	_, _, err := buildAuthMethods("key", "", "", "~/.ssh/definitely_missing_key_999", "")
	if err == nil {
		t.Fatal("expected error for missing private key")
	}
	msg := err.Error()
	if strings.Contains(msg, "/tmp/secret-host-home-xyz") {
		t.Fatalf("missing key error leaked expanded host path: %q", msg)
	}
	if !strings.Contains(msg, "~/.ssh/definitely_missing_key_999") {
		t.Fatalf("expected user-provided key path in error, got: %q", msg)
	}
}

func TestValidateManagerConfigLocal_LoggerRotationBounds(t *testing.T) {
	validYAML := []byte("_nexxara: manager\nlocalDir: /etc/nexxara\nlogger:\n  logLevel: INFO\n  logFile: logs/node.log\n  maxSizeMb: 50\n  maxBackups: 10\n  bufferLines: 2000\n")
	if issues := ValidateManagerConfigLocal(validYAML); len(issues) != 0 {
		t.Fatalf("expected valid logger config to pass, got %+v", issues)
	}

	invalidYAML := []byte("_nexxara: manager\nlocalDir: /etc/nexxara\nlogger:\n  maxSizeMb: 2048\n  maxBackups: 99\n  bufferLines: -1\n")
	issues := ValidateManagerConfigLocal(invalidYAML)
	if len(issues) != 3 {
		t.Fatalf("expected 3 validation errors for out-of-range logger fields, got %+v", issues)
	}
}
