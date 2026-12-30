package hostnode

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
	"github.com/peakedshout/Nexxara-core/pkg/model"
	"github.com/peakedshout/Nexxara-core/sdk"
)

// Status describes the current state of the optional in-process Nexxara-core node.
type Status struct {
	Initialized bool   `json:"initialized"`
	Running     bool   `json:"running"`
	ConfigPath  string `json:"configPath,omitempty"`
	WorkDir     string `json:"workDir,omitempty"`
	PeerID      string `json:"peerId,omitempty"`
}

// SetupRequest defines user-driven Web initialization parameters for the local embedded node.
type SetupRequest struct {
	WorkDir    string `json:"workDir,omitempty"`
	ConfigPath string `json:"configPath,omitempty"` // If provided, mounts an existing manager.yaml directly
	Preset     string `json:"preset,omitempty"`     // "client_proxy" | "empty"
	SocksPort  int    `json:"socksPort,omitempty"`
	HTTPPort   int    `json:"httpPort,omitempty"`
	EnableAuth bool   `json:"enableAuth,omitempty"`
	Username   string `json:"username,omitempty"`
	Password   string `json:"password,omitempty"`
}

// Manager controls the lifecycle of one optional in-process Nexxara-core sdk.Node.
// On fresh startup, nothing is written to disk and no node is started until requested.
type Manager struct {
	mu             sync.RWMutex
	defaultWorkDir string
	listenLoopback bool
	configPath     string
	workDir        string
	node           *sdk.Node
}

// NewManager constructs an idle Manager. Call TryAutoStart only if a config already exists.
func NewManager(defaultWorkDir string, listenLoopback bool) *Manager {
	return &Manager{
		defaultWorkDir: defaultWorkDir,
		listenLoopback: listenLoopback,
	}
}

// TryAutoStart starts the embedded node ONLY if explicitConfig is set or defaultWorkDir/manager.yaml already exists.
// It NEVER creates files or generates secrets automatically.
func (m *Manager) TryAutoStart(ctx context.Context, explicitConfig string) (bool, error) {
	cfgPath := strings.TrimSpace(explicitConfig)
	if cfgPath == "" {
		candidate := filepath.Join(m.defaultWorkDir, "manager.yaml")
		if _, err := os.Stat(candidate); err != nil {
			return false, nil
		}
		cfgPath = candidate
	}
	if err := m.StartWithConfig(ctx, cfgPath); err != nil {
		return false, err
	}
	return true, nil
}

// Status returns the current local embedded node state.
func (m *Manager) Status() Status {
	m.mu.RLock()
	defer m.mu.RUnlock()
	st := Status{
		Initialized: m.configPath != "",
		Running:     m.node != nil,
		ConfigPath:  m.configPath,
		WorkDir:     m.workDir,
	}
	if st.WorkDir == "" {
		st.WorkDir = m.defaultWorkDir
	}
	if m.node != nil {
		st.PeerID = m.node.Info().PeerID
	}
	return st
}

// Handler dynamically delegates /api/v1/* and /metrics to the active in-process node.
func (m *Manager) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m.mu.RLock()
		n := m.node
		m.mu.RUnlock()
		if n == nil {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusServiceUnavailable)
			_ = json.NewEncoder(w).Encode(map[string]string{
				"code":    "LOCAL_NODE_NOT_RUNNING",
				"message": "Local embedded Nexxara node is not initialized or started yet. Complete setup in Web UI or connect to a remote node.",
			})
			return
		}
		n.Handler().ServeHTTP(w, r)
	})
}

// StartWithConfig starts the embedded node from an existing manager.yaml on disk.
func (m *Manager) StartWithConfig(ctx context.Context, configPath string) error {
	absCfg, err := filepath.Abs(strings.TrimSpace(configPath))
	if err != nil {
		return err
	}
	if _, err := os.Stat(absCfg); err != nil {
		return fmt.Errorf("config file not found: %s", absCfg)
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.node != nil {
		_ = m.node.Stop()
		m.node = nil
	}

	node, err := sdk.NewNode(sdk.NodeOptions{
		ConfigPath:   absCfg,
		ForceBuiltin: true,
	})
	if err != nil {
		return err
	}
	if err := node.Start(ctx); err != nil {
		return err
	}
	m.node = node
	m.configPath = absCfg
	m.workDir = filepath.Dir(absCfg)
	return nil
}

// SetupAndStart initializes a workspace strictly according to user Web form choices and starts the node in-process.
func (m *Manager) SetupAndStart(ctx context.Context, req SetupRequest) (Status, error) {
	// Case 1: Mount an existing manager.yaml directly.
	if strings.TrimSpace(req.ConfigPath) != "" {
		if err := m.StartWithConfig(ctx, req.ConfigPath); err != nil {
			return m.Status(), err
		}
		return m.Status(), nil
	}

	// Case 2: Initialize a new workspace with user-chosen auth and preset.
	workDir := strings.TrimSpace(req.WorkDir)
	if workDir == "" {
		workDir = m.defaultWorkDir
	}
	absDir, err := filepath.Abs(workDir)
	if err != nil {
		return m.Status(), err
	}

	if req.EnableAuth {
		if strings.TrimSpace(req.Username) == "" || len(strings.TrimSpace(req.Password)) < 4 {
			return m.Status(), errors.New("when authentication is enabled, username and password (>= 4 chars) are required")
		}
	} else if !m.listenLoopback {
		return m.Status(), errors.New("authentication is mandatory when Nexxara-W listens on a non-loopback address")
	}

	svcDir := filepath.Join(absDir, "service")
	if err := os.MkdirAll(svcDir, 0o750); err != nil {
		return m.Status(), err
	}

	var apiBlock string
	if req.EnableAuth {
		hashedPass, err := pcrypto.HashSecret(pcrypto.SecretAlgoArgon2id, strings.TrimSpace(req.Password))
		if err != nil {
			return m.Status(), fmt.Errorf("hash password: %w", err)
		}
		apiBlock = fmt.Sprintf(`api:
  username: %q
  password: %q
  corsOrigins:
    - http://localhost:5173
    - http://127.0.0.1:5173
`, strings.TrimSpace(req.Username), hashedPass)
	} else {
		apiBlock = `api:
  corsOrigins:
    - http://localhost:5173
    - http://127.0.0.1:5173
`
	}

	mgrPath := filepath.Join(absDir, "manager.yaml")
	mgrYAML := fmt.Sprintf(`_nexxara: %s
localDir: %q
# Internal Manager <-> Servant nxrpc bind address (only used when linkMode: 1)
addr: 127.0.0.1:0
linkMode: 0
timeout: 3000
logger:
  logLevel: INFO
  format: text
%s`, model.ConfigTagManager, absDir, apiBlock)

	if err := os.WriteFile(mgrPath, []byte(mgrYAML), 0o600); err != nil {
		return m.Status(), err
	}

	preset := strings.ToLower(strings.TrimSpace(req.Preset))
	if preset == "" {
		preset = "client_proxy"
	}
	if preset == "client_proxy" {
		socksPort := req.SocksPort
		if socksPort <= 0 {
			socksPort = model.DefaultProxySocksPort
		}
		httpPort := req.HTTPPort
		if httpPort <= 0 {
			httpPort = model.DefaultProxyHTTPPort
		}
		demoSvcPath := filepath.Join(svcDir, "local-client.yaml")
		if _, err := os.Stat(demoSvcPath); os.IsNotExist(err) {
			demoYAML := fmt.Sprintf(`# Local client ingress service
_nexxara: service
enable: true
instanceId: local-client-proxy
engine: xray
inbounds:
  - tag: socks-in
    protocol: socks
    listen: 127.0.0.1
    port: %d
    settings:
      udp: true
  - tag: http-in
    protocol: http
    listen: 127.0.0.1
    port: %d
outbounds:
  - tag: direct
    protocol: freedom
  - tag: block
    protocol: blackhole
routing:
  domainStrategy: AsIs
  rules:
    - type: field
      ip:
        - "10.0.0.0/8"
        - "172.16.0.0/12"
        - "192.168.0.0/16"
      outboundTag: block
xray:
  log:
    loglevel: warning
`, socksPort, httpPort)
			if err := os.WriteFile(demoSvcPath, []byte(demoYAML), 0o600); err != nil {
				return m.Status(), err
			}
		}
	}

	if err := m.StartWithConfig(ctx, mgrPath); err != nil {
		return m.Status(), err
	}
	return m.Status(), nil
}

// Stop gracefully stops the in-process node (if running).
func (m *Manager) Stop() error {
	m.mu.Lock()
	n := m.node
	m.node = nil
	m.mu.Unlock()
	if n != nil {
		return n.Stop()
	}
	return nil
}
