package sshops

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"

	"github.com/peakedshout/Nexxara-core/pkg/model"
)

const (
	maxActiveSessions = 16
	maxConfigBytes    = 4 << 20
)

var (
	ErrSessionNotFound = errors.New("ssh ops session not found")
	serviceNameRe      = regexp.MustCompile(`^[a-zA-Z0-9_.@-]{1,64}$`)
	execConfigFlagRe   = regexp.MustCompile(`(?:^|\s)(?:-c|--config)(?:=|\s+)("[^"]+"|'[^']+'|\S+)`)
)

// SessionSummary is the sanitized metadata returned to browsers for an active SSH ops session.
type SessionSummary struct {
	ID               string    `json:"id"`
	ProfileID        string    `json:"profileId,omitempty"`
	Name             string    `json:"name"`
	Host             string    `json:"host"`
	Port             int       `json:"port"`
	Username         string    `json:"username"`
	UseSudo          bool      `json:"useSudo"`
	HostKeyFP        string    `json:"hostKeyFingerprint"`
	ServiceName      string    `json:"serviceName"`
	ConfigPath       string    `json:"configPath,omitempty"`
	TunnelRemoteAddr string    `json:"tunnelRemoteAddr,omitempty"`
	ConnectedAt      time.Time `json:"connectedAt"`
}

// ProbeInfo captures remote host OS, nexxara binary, systemd service, and manager.yaml discovery.
type ProbeInfo struct {
	Hostname          string   `json:"hostname"`
	User              string   `json:"user"`
	IsRoot            bool     `json:"isRoot"`
	OSArch            string   `json:"osArch"`
	NexxaraBin        string   `json:"nexxaraBin"`
	NexxaraVersion    string   `json:"nexxaraVersion"`
	ServiceName       string   `json:"serviceName"`
	ServiceActive     string   `json:"serviceActive"` // active | inactive | failed | unknown
	HasSystemd        bool     `json:"hasSystemd"`
	DetectedConfig    string   `json:"detectedConfig"`
	ConfigExists      bool     `json:"configExists"`
	ConfigPermissions string   `json:"configPermissions,omitempty"`
	Backups           []string `json:"backups"`
}

// ManagerConfigResponse returns both raw YAML, parsed model.ManagerConfig, and optional runtime/cluster.yaml.
type ManagerConfigResponse struct {
	ConfigPath     string                      `json:"configPath"`
	Exists         bool                        `json:"exists"`
	ETag           string                      `json:"etag"`
	RawYAML        string                      `json:"rawYaml"`
	Config         *model.ManagerConfig        `json:"config"`
	ClusterRuntime *model.ClusterRuntimeConfig `json:"clusterRuntime,omitempty"`
	Backups        []string                    `json:"backups"`
}

// ValidationIssue describes one local or remote validation finding.
type ValidationIssue struct {
	Severity string `json:"severity"` // error | warn
	Field    string `json:"field,omitempty"`
	Message  string `json:"message"`
}

// ValidationResult reports combined local schema + remote `nexxara config check` results.
type ValidationResult struct {
	OK           bool              `json:"ok"`
	LocalOK      bool              `json:"localOk"`
	RemoteRan    bool              `json:"remoteRan"`
	RemoteOK     bool              `json:"remoteOk"`
	RemoteOutput string            `json:"remoteOutput,omitempty"`
	Issues       []ValidationIssue `json:"issues"`
}

// SaveResult reports the outcome of an atomic remote manager.yaml write.
type SaveResult struct {
	OK         bool     `json:"ok"`
	ConfigPath string   `json:"configPath"`
	ETag       string   `json:"etag"`
	BackupPath string   `json:"backupPath,omitempty"`
	Backups    []string `json:"backups"`
}

// ServiceResult reports the outcome of a systemd control command plus live status and recent logs.
type ServiceResult struct {
	OK            bool   `json:"ok"`
	Action        string `json:"action"`
	ServiceName   string `json:"serviceName"`
	ServiceActive string `json:"serviceActive"`
	Output        string `json:"output,omitempty"`
	Logs          string `json:"logs,omitempty"`
}

// Session represents one live RAM-only SSH ops connection.
type Session struct {
	id         string
	profileID  string
	name       string
	cfg        ConnectConfig
	hostKeyFP  string
	connected  time.Time
	client     *ssh.Client
	jumpClient *ssh.Client
	stopKA     chan struct{}
	closeOnce  sync.Once
}

// Manager owns active SSH ops sessions in memory.
type Manager struct {
	mu       sync.RWMutex
	sessions map[string]*Session
	order    []string
}

// NewManager creates an empty in-memory SSH ops session manager.
func NewManager() *Manager {
	return &Manager{
		sessions: make(map[string]*Session),
	}
}

// Close terminates all active SSH sessions cleanly.
func (m *Manager) Close() {
	m.mu.Lock()
	all := make([]*Session, 0, len(m.sessions))
	for _, s := range m.sessions {
		all = append(all, s)
	}
	m.sessions = make(map[string]*Session)
	m.order = nil
	m.mu.Unlock()
	for _, s := range all {
		s.Close()
	}
}

// Connect opens a new SSH ops session (optionally via proxy + jump host) and registers it in memory.
func (m *Manager) Connect(ctx context.Context, profileID, name string, cfg ConnectConfig) (SessionSummary, error) {
	cfg = normalizeConnectConfig(cfg)
	client, jumpClient, fp, err := dialSSHChain(ctx, cfg)
	if err != nil {
		return SessionSummary{}, err
	}
	var rb [6]byte
	_, _ = rand.Read(rb[:])
	id := "ops-" + strings.ToLower(base64.RawURLEncoding.EncodeToString(rb[:]))
	if strings.TrimSpace(name) == "" {
		name = fmt.Sprintf("%s@%s", cfg.Username, cfg.Host)
	}
	sess := &Session{
		id:         id,
		profileID:  strings.TrimSpace(profileID),
		name:       strings.TrimSpace(name),
		cfg:        cfg,
		hostKeyFP:  fp,
		connected:  time.Now().UTC(),
		client:     client,
		jumpClient: jumpClient,
		stopKA:     make(chan struct{}),
	}
	if cfg.KeepAliveSec > 0 {
		go sess.keepAliveLoop(time.Duration(cfg.KeepAliveSec) * time.Second)
	}

	m.mu.Lock()
	var evicted *Session
	if len(m.order) >= maxActiveSessions {
		oldest := m.order[0]
		m.order = m.order[1:]
		evicted = m.sessions[oldest]
		delete(m.sessions, oldest)
	}
	m.sessions[id] = sess
	m.order = append(m.order, id)
	m.mu.Unlock()
	if evicted != nil {
		evicted.Close()
	}
	return sess.Summary(), nil
}

// Get returns a live SSH ops session by ID.
func (m *Manager) Get(id string) (*Session, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	s, ok := m.sessions[id]
	return s, ok
}

// List returns sanitized summaries of all active SSH ops sessions.
func (m *Manager) List() []SessionSummary {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]SessionSummary, 0, len(m.order))
	for _, id := range m.order {
		if s, ok := m.sessions[id]; ok {
			out = append(out, s.Summary())
		}
	}
	return out
}

// Disconnect closes and removes an active SSH ops session.
func (m *Manager) Disconnect(id string) bool {
	m.mu.Lock()
	s, ok := m.sessions[id]
	if ok {
		delete(m.sessions, id)
		filtered := m.order[:0]
		for _, oid := range m.order {
			if oid != id {
				filtered = append(filtered, oid)
			}
		}
		m.order = filtered
	}
	m.mu.Unlock()
	if ok {
		s.Close()
	}
	return ok
}

// Summary returns the sanitized metadata for this session.
func (s *Session) Summary() SessionSummary {
	return SessionSummary{
		ID:               s.id,
		ProfileID:        s.profileID,
		Name:             s.name,
		Host:             s.cfg.Host,
		Port:             s.cfg.Port,
		Username:         s.cfg.Username,
		UseSudo:          s.cfg.UseSudo,
		HostKeyFP:        s.hostKeyFP,
		ServiceName:      s.cfg.ServiceName,
		ConfigPath:       s.cfg.ConfigPath,
		TunnelRemoteAddr: s.cfg.TunnelRemoteAddr,
		ConnectedAt:      s.connected,
	}
}

// Close closes the underlying SSH client (and jump host client if any).
func (s *Session) Close() {
	s.closeOnce.Do(func() {
		close(s.stopKA)
		if s.client != nil {
			_ = s.client.Close()
		}
		if s.jumpClient != nil {
			_ = s.jumpClient.Close()
		}
	})
}

func (s *Session) keepAliveLoop(interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-s.stopKA:
			return
		case <-ticker.C:
			_, _, err := s.client.SendRequest("keepalive@openssh.com", true, nil)
			if err != nil {
				return
			}
		}
	}
}

// DialContext opens a TCP connection from the remote SSH host to addr (in-process SSH Tunnel).
func (s *Session) DialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	if s.client == nil {
		return nil, errors.New("ssh session closed")
	}
	type dialRes struct {
		c   net.Conn
		err error
	}
	ch := make(chan dialRes, 1)
	go func() {
		c, err := s.client.Dial(network, addr)
		ch <- dialRes{c: c, err: err}
	}()
	select {
	case <-ctx.Done():
		go func() {
			if r := <-ch; r.c != nil {
				_ = r.c.Close()
			}
		}()
		return nil, ctx.Err()
	case r := <-ch:
		return r.c, r.err
	}
}

// Run executes a remote command with optional stdin and sudo elevation.
func (s *Session) Run(ctx context.Context, cmd string, stdinData []byte, privileged bool) (stdout, stderr string, exitCode int, err error) {
	if s.client == nil {
		return "", "", -1, errors.New("ssh session is closed")
	}
	sess, err := s.client.NewSession()
	if err != nil {
		return "", "", -1, fmt.Errorf("new ssh session: %w", err)
	}
	defer func() { _ = sess.Close() }()

	execCmd := cmd
	var inBuf bytes.Buffer
	if privileged && s.cfg.UseSudo && s.cfg.Username != "root" {
		if s.cfg.SudoPassword != "" {
			execCmd = "sudo -S -p '' -- sh -c " + shellQuote(cmd)
			inBuf.WriteString(s.cfg.SudoPassword)
			inBuf.WriteByte('\n')
		} else {
			execCmd = "sudo -n -- sh -c " + shellQuote(cmd)
		}
	}
	if len(stdinData) > 0 {
		inBuf.Write(stdinData)
	}
	if inBuf.Len() > 0 {
		sess.Stdin = &inBuf
	}
	var outBuf, errBuf bytes.Buffer
	sess.Stdout = &outBuf
	sess.Stderr = &errBuf

	done := make(chan error, 1)
	go func() {
		done <- sess.Run(execCmd)
	}()

	select {
	case <-ctx.Done():
		_ = sess.Signal(ssh.SIGKILL)
		_ = sess.Close()
		return outBuf.String(), errBuf.String(), -1, ctx.Err()
	case rerr := <-done:
		if rerr != nil {
			var exitErr *ssh.ExitError
			if errors.As(rerr, &exitErr) {
				return outBuf.String(), errBuf.String(), exitErr.ExitStatus(), nil
			}
			return outBuf.String(), errBuf.String(), -1, rerr
		}
		return outBuf.String(), errBuf.String(), 0, nil
	}
}

// Probe discovers remote host info, nexxara binary/version, systemd service status,
// active manager.yaml path (from ExecStart -c or default), and existing backups.

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func parseKVLines(out string) map[string]string {
	m := make(map[string]string)
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if idx := strings.IndexByte(line, '='); idx > 0 {
			m[line[:idx]] = strings.TrimSpace(line[idx+1:])
		}
	}
	return m
}
