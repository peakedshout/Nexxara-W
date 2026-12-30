package sshops

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"github.com/peakedshout/Nexxara-W/internal/profiles"
)

// ConnectConfig holds all runtime parameters for establishing an SSH ops session.
type ConnectConfig struct {
	Host                string                   `json:"host"`
	Port                int                      `json:"port,omitempty"`
	Username            string                   `json:"username"`
	AuthType            string                   `json:"authType"` // key | password | agent
	Password            string                   `json:"password,omitempty"`
	PrivateKeyPEM       string                   `json:"privateKeyPem,omitempty"`
	PrivateKeyPath      string                   `json:"privateKeyPath,omitempty"`
	Passphrase          string                   `json:"passphrase,omitempty"`
	UseSudo             bool                     `json:"useSudo,omitempty"`
	SudoPassword        string                   `json:"sudoPassword,omitempty"`
	PinnedHostKey       string                   `json:"pinnedHostKey,omitempty"`
	InsecureSkipHostKey bool                     `json:"insecureSkipHostKey,omitempty"`
	ConnectTimeoutSec   int                      `json:"connectTimeoutSec,omitempty"`
	KeepAliveSec        int                      `json:"keepAliveSec,omitempty"`
	JumpHost            *profiles.SSHJumpConfig  `json:"jumpHost,omitempty"`
	Proxy               *profiles.SSHProxyConfig `json:"proxy,omitempty"`
	ServiceName         string                   `json:"serviceName,omitempty"`
	ConfigPath          string                   `json:"configPath,omitempty"`
	TunnelRemoteAddr    string                   `json:"tunnelRemoteAddr,omitempty"`
}

// HostKeyProbeResult reports the SSH host public key fingerprint for TOFU confirmation.
type HostKeyProbeResult struct {
	Address     string `json:"address"`
	KeyType     string `json:"keyType"`
	Fingerprint string `json:"fingerprint"` // SHA256:...
}

// HostKeyMismatchError is returned when a server's SSH host key is unpinned or does not match PinnedHostKey.
type HostKeyMismatchError struct {
	Target      string // "target" | "jump"
	Address     string
	KeyType     string
	Fingerprint string
	Expected    string
}

func (e *HostKeyMismatchError) Error() string {
	if e.Expected == "" {
		return fmt.Sprintf("untrusted SSH host key (%s %s) for %s (%s): pin fingerprint to continue", e.KeyType, e.Fingerprint, e.Address, e.Target)
	}
	return fmt.Sprintf("SSH host key mismatch for %s (%s): got %s (%s), expected %s", e.Address, e.Target, e.Fingerprint, e.KeyType, e.Expected)
}

func normalizeConnectConfig(cfg ConnectConfig) ConnectConfig {
	cfg.Host = strings.TrimSpace(cfg.Host)
	if cfg.Port <= 0 {
		cfg.Port = 22
	}
	cfg.Username = strings.TrimSpace(cfg.Username)
	if cfg.Username == "" {
		cfg.Username = "root"
	}
	cfg.AuthType = strings.ToLower(strings.TrimSpace(cfg.AuthType))
	if cfg.AuthType == "" {
		cfg.AuthType = "key"
	}
	if cfg.ConnectTimeoutSec <= 0 {
		cfg.ConnectTimeoutSec = 10
	}
	if cfg.KeepAliveSec < 0 {
		cfg.KeepAliveSec = 0
	}
	cfg.ServiceName = strings.TrimSpace(cfg.ServiceName)
	if cfg.ServiceName == "" {
		cfg.ServiceName = "nexxara"
	}
	cfg.ConfigPath = strings.TrimSpace(cfg.ConfigPath)
	cfg.PinnedHostKey = strings.TrimSpace(cfg.PinnedHostKey)
	return cfg
}

// ProbeHostKey performs an unauthenticated SSH key exchange (through any configured proxy/jump)
// solely to inspect the remote SSH server's public key fingerprint for TOFU pinning.
func ProbeHostKey(ctx context.Context, cfg ConnectConfig, probeJump bool) (HostKeyProbeResult, error) {
	cfg = normalizeConnectConfig(cfg)
	timeout := time.Duration(cfg.ConnectTimeoutSec) * time.Second
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var targetAddr string
	var rawConn net.Conn
	var jumpClient *ssh.Client
	var err error

	if probeJump {
		if cfg.JumpHost == nil || strings.TrimSpace(cfg.JumpHost.Host) == "" {
			return HostKeyProbeResult{}, errors.New("jump host is not configured")
		}
		jPort := cfg.JumpHost.Port
		if jPort <= 0 {
			jPort = 22
		}
		targetAddr = net.JoinHostPort(strings.TrimSpace(cfg.JumpHost.Host), strconv.Itoa(jPort))
		rawConn, err = dialTCPWithProxy(ctx, targetAddr, cfg.Proxy, timeout)
		if err != nil {
			return HostKeyProbeResult{}, err
		}
	} else {
		if cfg.Host == "" {
			return HostKeyProbeResult{}, errors.New("host is required")
		}
		targetAddr = net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port))
		if cfg.JumpHost != nil && cfg.JumpHost.Enable && strings.TrimSpace(cfg.JumpHost.Host) != "" {
			jumpClient, err = dialJumpClient(ctx, cfg, timeout)
			if err != nil {
				return HostKeyProbeResult{}, fmt.Errorf("jump host failed: %w", err)
			}
			defer func() { _ = jumpClient.Close() }()
			rawConn, err = jumpClient.Dial("tcp", targetAddr)
			if err != nil {
				return HostKeyProbeResult{}, fmt.Errorf("dial %s via jump host: %w", targetAddr, err)
			}
		} else {
			rawConn, err = dialTCPWithProxy(ctx, targetAddr, cfg.Proxy, timeout)
			if err != nil {
				return HostKeyProbeResult{}, err
			}
		}
	}
	defer func() { _ = rawConn.Close() }()
	_ = rawConn.SetDeadline(time.Now().Add(timeout))

	var captured HostKeyProbeResult
	sentinel := errors.New("hostkey-probe-done")
	sshCfg := &ssh.ClientConfig{
		User:    cfg.Username,
		Timeout: timeout,
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			captured = HostKeyProbeResult{
				Address:     targetAddr,
				KeyType:     key.Type(),
				Fingerprint: ssh.FingerprintSHA256(key),
			}
			return sentinel
		},
	}
	c, _, _, cerr := ssh.NewClientConn(rawConn, targetAddr, sshCfg)
	if c != nil {
		_ = c.Close()
	}
	if captured.Fingerprint != "" {
		return captured, nil
	}
	if cerr != nil {
		return HostKeyProbeResult{}, cerr
	}
	return HostKeyProbeResult{}, errors.New("failed to obtain SSH host key")
}

func dialSSHChain(ctx context.Context, cfg ConnectConfig) (*ssh.Client, *ssh.Client, string, error) {
	cfg = normalizeConnectConfig(cfg)
	if cfg.Host == "" {
		return nil, nil, "", errors.New("ssh host is required")
	}
	timeout := time.Duration(cfg.ConnectTimeoutSec) * time.Second
	authMethods, closeAgent, err := buildAuthMethods(cfg.AuthType, cfg.Password, cfg.PrivateKeyPEM, cfg.PrivateKeyPath, cfg.Passphrase)
	if err != nil {
		return nil, nil, "", err
	}
	if closeAgent != nil {
		defer closeAgent()
	}

	var jumpClient *ssh.Client
	targetAddr := net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port))
	var rawConn net.Conn
	if cfg.JumpHost != nil && cfg.JumpHost.Enable && strings.TrimSpace(cfg.JumpHost.Host) != "" {
		jumpClient, err = dialJumpClient(ctx, cfg, timeout)
		if err != nil {
			return nil, nil, "", err
		}
		rawConn, err = jumpClient.Dial("tcp", targetAddr)
		if err != nil {
			_ = jumpClient.Close()
			return nil, nil, "", fmt.Errorf("dial target %s via jump host: %w", targetAddr, err)
		}
	} else {
		rawConn, err = dialTCPWithProxy(ctx, targetAddr, cfg.Proxy, timeout)
		if err != nil {
			return nil, nil, "", err
		}
	}

	var negotiatedFP string
	clientCfg := &ssh.ClientConfig{
		User:    cfg.Username,
		Auth:    authMethods,
		Timeout: timeout,
		HostKeyCallback: makeHostKeyCallback("target", targetAddr, cfg.PinnedHostKey, cfg.InsecureSkipHostKey, func(fp string) {
			negotiatedFP = fp
		}),
	}

	_ = rawConn.SetDeadline(time.Now().Add(timeout))
	ncc, chans, reqs, err := ssh.NewClientConn(rawConn, targetAddr, clientCfg)
	if err != nil {
		_ = rawConn.Close()
		if jumpClient != nil {
			_ = jumpClient.Close()
		}
		return nil, nil, "", err
	}
	_ = rawConn.SetDeadline(time.Time{})
	return ssh.NewClient(ncc, chans, reqs), jumpClient, negotiatedFP, nil
}

func dialJumpClient(ctx context.Context, cfg ConnectConfig, timeout time.Duration) (*ssh.Client, error) {
	j := cfg.JumpHost
	jHost := strings.TrimSpace(j.Host)
	jPort := j.Port
	if jPort <= 0 {
		jPort = 22
	}
	jUser := strings.TrimSpace(j.Username)
	if jUser == "" {
		jUser = cfg.Username
	}
	jAuthType := strings.ToLower(strings.TrimSpace(j.AuthType))
	jPass, jKeyPEM, jKeyPath, jPassphrase := j.Password, j.PrivateKeyPEM, j.PrivateKeyPath, j.Passphrase
	if jAuthType == "" || jAuthType == "inherit" {
		jAuthType = cfg.AuthType
		jPass = cfg.Password
		jKeyPEM = cfg.PrivateKeyPEM
		jKeyPath = cfg.PrivateKeyPath
		jPassphrase = cfg.Passphrase
	}
	authMethods, closeAgent, err := buildAuthMethods(jAuthType, jPass, jKeyPEM, jKeyPath, jPassphrase)
	if err != nil {
		return nil, fmt.Errorf("jump host auth: %w", err)
	}
	if closeAgent != nil {
		defer closeAgent()
	}

	jAddr := net.JoinHostPort(jHost, strconv.Itoa(jPort))
	rawConn, err := dialTCPWithProxy(ctx, jAddr, cfg.Proxy, timeout)
	if err != nil {
		return nil, fmt.Errorf("dial jump host %s: %w", jAddr, err)
	}
	jCfg := &ssh.ClientConfig{
		User:            jUser,
		Auth:            authMethods,
		Timeout:         timeout,
		HostKeyCallback: makeHostKeyCallback("jump", jAddr, strings.TrimSpace(j.PinnedHostKey), cfg.InsecureSkipHostKey, nil),
	}
	_ = rawConn.SetDeadline(time.Now().Add(timeout))
	ncc, chans, reqs, err := ssh.NewClientConn(rawConn, jAddr, jCfg)
	if err != nil {
		_ = rawConn.Close()
		return nil, err
	}
	_ = rawConn.SetDeadline(time.Time{})
	return ssh.NewClient(ncc, chans, reqs), nil
}

func makeHostKeyCallback(targetRole, addr, pinned string, insecureSkip bool, onAccept func(fp string)) ssh.HostKeyCallback {
	return func(_ string, _ net.Addr, key ssh.PublicKey) error {
		fp := ssh.FingerprintSHA256(key)
		if insecureSkip {
			if onAccept != nil {
				onAccept(fp)
			}
			return nil
		}
		if pinned == "" {
			return &HostKeyMismatchError{
				Target:      targetRole,
				Address:     addr,
				KeyType:     key.Type(),
				Fingerprint: fp,
			}
		}
		if strings.TrimSpace(pinned) != fp {
			return &HostKeyMismatchError{
				Target:      targetRole,
				Address:     addr,
				KeyType:     key.Type(),
				Fingerprint: fp,
				Expected:    pinned,
			}
		}
		if onAccept != nil {
			onAccept(fp)
		}
		return nil
	}
}

func buildAuthMethods(authType, password, keyPEM, keyPath, passphrase string) ([]ssh.AuthMethod, func(), error) {
	switch strings.ToLower(strings.TrimSpace(authType)) {
	case "password":
		if password == "" {
			return nil, nil, errors.New("SSH password is required")
		}
		return []ssh.AuthMethod{
			ssh.Password(password),
			ssh.KeyboardInteractive(func(_ string, _ string, questions []string, _ []bool) ([]string, error) {
				ans := make([]string, len(questions))
				for i := range questions {
					ans[i] = password
				}
				return ans, nil
			}),
		}, nil, nil

	case "key":
		var rawKey []byte
		if strings.TrimSpace(keyPEM) != "" {
			rawKey = []byte(keyPEM)
		} else if strings.TrimSpace(keyPath) != "" {
			cleanPath := strings.TrimSpace(keyPath)
			expanded := expandUserHome(cleanPath)
			bs, err := os.ReadFile(expanded)
			if err != nil {
				if errors.Is(err, os.ErrNotExist) {
					return nil, nil, fmt.Errorf("SSH private key file %q not found on server host (verify path, paste PEM, or switch to password auth)", cleanPath)
				}
				return nil, nil, fmt.Errorf("cannot read SSH private key file %q on server host (check permissions)", cleanPath)
			}
			rawKey = bs
		} else {
			return nil, nil, errors.New("private key PEM or key file path is required")
		}
		var signer ssh.Signer
		var err error
		if passphrase != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase(rawKey, []byte(passphrase))
		} else {
			signer, err = ssh.ParsePrivateKey(rawKey)
		}
		if err != nil {
			return nil, nil, fmt.Errorf("parse SSH private key: %w", err)
		}
		return []ssh.AuthMethod{ssh.PublicKeys(signer)}, nil, nil

	case "agent":
		sock := strings.TrimSpace(os.Getenv("SSH_AUTH_SOCK"))
		if sock == "" {
			return nil, nil, errors.New("SSH_AUTH_SOCK is not set in Nexxara-W environment")
		}
		conn, err := net.DialTimeout("unix", sock, 5*time.Second)
		if err != nil {
			return nil, nil, fmt.Errorf("connect SSH agent: %w", err)
		}
		ag := agent.NewClient(conn)
		return []ssh.AuthMethod{ssh.PublicKeysCallback(ag.Signers)}, func() { _ = conn.Close() }, nil

	default:
		return nil, nil, fmt.Errorf("unsupported SSH authType %q", authType)
	}
}

func expandUserHome(p string) string {
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if p == "~" {
				return home
			}
			return filepath.Join(home, p[2:])
		}
	}
	return p
}

func dialTCPWithProxy(ctx context.Context, targetAddr string, proxyCfg *profiles.SSHProxyConfig, timeout time.Duration) (net.Conn, error) {
	dialer := &net.Dialer{Timeout: timeout, KeepAlive: 30 * time.Second}
	if proxyCfg == nil || proxyCfg.Type == "" || strings.EqualFold(proxyCfg.Type, "none") || strings.TrimSpace(proxyCfg.Address) == "" {
		return dialer.DialContext(ctx, "tcp", targetAddr)
	}
	proxyAddr := strings.TrimSpace(proxyCfg.Address)
	switch strings.ToLower(strings.TrimSpace(proxyCfg.Type)) {
	case "socks5":
		return dialViaSOCKS5(ctx, dialer, proxyAddr, targetAddr, proxyCfg.Username, proxyCfg.Password, timeout)
	case "http":
		return dialViaHTTPConnect(ctx, dialer, proxyAddr, targetAddr, proxyCfg.Username, proxyCfg.Password, timeout)
	default:
		return nil, fmt.Errorf("unsupported proxy type %q", proxyCfg.Type)
	}
}

// dialViaHTTPConnect opens an HTTP CONNECT tunnel to targetAddr via proxyAddr.
func dialViaHTTPConnect(ctx context.Context, dialer *net.Dialer, proxyAddr, targetAddr, user, pass string, timeout time.Duration) (net.Conn, error) {
	conn, err := dialer.DialContext(ctx, "tcp", proxyAddr)
	if err != nil {
		return nil, fmt.Errorf("dial HTTP proxy %s: %w", proxyAddr, err)
	}
	_ = conn.SetDeadline(time.Now().Add(timeout))
	reqLine := fmt.Sprintf("CONNECT %s HTTP/1.1\r\nHost: %s\r\n", targetAddr, targetAddr)
	if user != "" || pass != "" {
		cred := base64.StdEncoding.EncodeToString([]byte(user + ":" + pass))
		reqLine += "Proxy-Authorization: Basic " + cred + "\r\n"
	}
	reqLine += "\r\n"
	if _, err := io.WriteString(conn, reqLine); err != nil {
		_ = conn.Close()
		return nil, err
	}
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodConnect})
	if err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("HTTP proxy response: %w", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_ = conn.Close()
		return nil, fmt.Errorf("HTTP proxy rejected CONNECT: %s", resp.Status)
	}
	_ = conn.SetDeadline(time.Time{})
	if br.Buffered() > 0 {
		return &bufferedConn{Conn: conn, r: br}, nil
	}
	return conn, nil
}

type bufferedConn struct {
	net.Conn
	r io.Reader
}

func (b *bufferedConn) Read(p []byte) (int, error) {
	return b.r.Read(p)
}

// dialViaSOCKS5 performs RFC 1928 SOCKS5 CONNECT (with optional RFC 1929 user/pass auth).
func dialViaSOCKS5(ctx context.Context, dialer *net.Dialer, proxyAddr, targetAddr, user, pass string, timeout time.Duration) (net.Conn, error) {
	host, portStr, err := net.SplitHostPort(targetAddr)
	if err != nil {
		return nil, err
	}
	portNum, err := strconv.Atoi(portStr)
	if err != nil || portNum <= 0 || portNum > 65535 {
		return nil, fmt.Errorf("invalid target port %q", portStr)
	}
	conn, err := dialer.DialContext(ctx, "tcp", proxyAddr)
	if err != nil {
		return nil, fmt.Errorf("dial SOCKS5 proxy %s: %w", proxyAddr, err)
	}
	_ = conn.SetDeadline(time.Now().Add(timeout))

	var methods []byte
	if user != "" || pass != "" {
		methods = []byte{0x05, 0x02, 0x00, 0x02}
	} else {
		methods = []byte{0x05, 0x01, 0x00}
	}
	if _, err := conn.Write(methods); err != nil {
		_ = conn.Close()
		return nil, err
	}
	var sel [2]byte
	if _, err := io.ReadFull(conn, sel[:]); err != nil || sel[0] != 0x05 {
		_ = conn.Close()
		return nil, fmt.Errorf("SOCKS5 handshake failed: %v", err)
	}
	if sel[1] == 0x02 {
		if len(user) > 255 || len(pass) > 255 {
			_ = conn.Close()
			return nil, errors.New("SOCKS5 credentials too long")
		}
		buf := make([]byte, 0, 3+len(user)+len(pass))
		buf = append(buf, 0x01, byte(len(user)))
		buf = append(buf, user...)
		buf = append(buf, byte(len(pass)))
		buf = append(buf, pass...)
		if _, err := conn.Write(buf); err != nil {
			_ = conn.Close()
			return nil, err
		}
		var aResp [2]byte
		if _, err := io.ReadFull(conn, aResp[:]); err != nil || aResp[1] != 0x00 {
			_ = conn.Close()
			return nil, errors.New("SOCKS5 authentication rejected")
		}
	} else if sel[1] != 0x00 {
		_ = conn.Close()
		return nil, fmt.Errorf("SOCKS5 unsupported auth method 0x%02x", sel[1])
	}

	req := make([]byte, 0, 7+len(host))
	req = append(req, 0x05, 0x01, 0x00)
	if ip := net.ParseIP(host); ip != nil {
		if ip4 := ip.To4(); ip4 != nil {
			req = append(req, 0x01)
			req = append(req, ip4...)
		} else {
			req = append(req, 0x04)
			req = append(req, ip.To16()...)
		}
	} else {
		if len(host) > 255 {
			_ = conn.Close()
			return nil, errors.New("SOCKS5 domain too long")
		}
		req = append(req, 0x03, byte(len(host)))
		req = append(req, host...)
	}
	var pbuf [2]byte
	binary.BigEndian.PutUint16(pbuf[:], uint16(portNum))
	req = append(req, pbuf[:]...)
	if _, err := conn.Write(req); err != nil {
		_ = conn.Close()
		return nil, err
	}

	var hdr [4]byte
	if _, err := io.ReadFull(conn, hdr[:]); err != nil || hdr[0] != 0x05 || hdr[1] != 0x00 {
		_ = conn.Close()
		return nil, fmt.Errorf("SOCKS5 CONNECT failed (code=0x%02x err=%v)", hdr[1], err)
	}
	var skipLen int
	switch hdr[3] {
	case 0x01:
		skipLen = 4 + 2
	case 0x04:
		skipLen = 16 + 2
	case 0x03:
		var l [1]byte
		if _, err := io.ReadFull(conn, l[:]); err != nil {
			_ = conn.Close()
			return nil, err
		}
		skipLen = int(l[0]) + 2
	default:
		_ = conn.Close()
		return nil, errors.New("SOCKS5 invalid atyp")
	}
	if _, err := io.CopyN(io.Discard, conn, int64(skipLen)); err != nil {
		_ = conn.Close()
		return nil, err
	}
	_ = conn.SetDeadline(time.Time{})
	return conn, nil
}
