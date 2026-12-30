package profiles

import (
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"sort"
	"strings"
	"time"
)

// SSHProxyConfig configures an optional outbound SOCKS5 or HTTP CONNECT proxy for SSH dialing.
type SSHProxyConfig struct {
	Type     string `json:"type,omitempty"` // none | socks5 | http
	Address  string `json:"address,omitempty"`
	Username string `json:"username,omitempty"`
	Password string `json:"password,omitempty"`
}

// PublicSSHProxyConfig is the sanitized view of SSHProxyConfig (password stripped).
type PublicSSHProxyConfig struct {
	Type        string `json:"type,omitempty"`
	Address     string `json:"address,omitempty"`
	Username    string `json:"username,omitempty"`
	HasPassword bool   `json:"hasPassword,omitempty"`
}

// SSHJumpConfig configures an optional bastion / ProxyJump host.
type SSHJumpConfig struct {
	Enable         bool   `json:"enable,omitempty"`
	Host           string `json:"host,omitempty"`
	Port           int    `json:"port,omitempty"`
	Username       string `json:"username,omitempty"`
	AuthType       string `json:"authType,omitempty"` // inherit | password | key | agent
	Password       string `json:"password,omitempty"`
	PrivateKeyPEM  string `json:"privateKeyPem,omitempty"`
	PrivateKeyPath string `json:"privateKeyPath,omitempty"`
	Passphrase     string `json:"passphrase,omitempty"`
	PinnedHostKey  string `json:"pinnedHostKey,omitempty"`
}

// PublicSSHJumpConfig is the sanitized view of SSHJumpConfig (secrets stripped).
type PublicSSHJumpConfig struct {
	Enable         bool   `json:"enable,omitempty"`
	Host           string `json:"host,omitempty"`
	Port           int    `json:"port,omitempty"`
	Username       string `json:"username,omitempty"`
	AuthType       string `json:"authType,omitempty"`
	PrivateKeyPath string `json:"privateKeyPath,omitempty"`
	PinnedHostKey  string `json:"pinnedHostKey,omitempty"`
	HasPassword    bool   `json:"hasPassword,omitempty"`
	HasPrivateKey  bool   `json:"hasPrivateKey,omitempty"`
	HasPassphrase  bool   `json:"hasPassphrase,omitempty"`
}

// SSHHostProfile persists one remote Linux host's SSH ops & tunnel settings in the encrypted Vault.
type SSHHostProfile struct {
	ID                string          `json:"id"`
	Name              string          `json:"name"`
	Host              string          `json:"host"`
	Port              int             `json:"port"`
	Username          string          `json:"username"`
	AuthType          string          `json:"authType"` // key | password | agent
	Password          string          `json:"password,omitempty"`
	PrivateKeyPEM     string          `json:"privateKeyPem,omitempty"`
	PrivateKeyPath    string          `json:"privateKeyPath,omitempty"`
	Passphrase        string          `json:"passphrase,omitempty"`
	UseSudo           bool            `json:"useSudo,omitempty"`
	SudoPassword      string          `json:"sudoPassword,omitempty"`
	PinnedHostKey     string          `json:"pinnedHostKey,omitempty"`
	ConnectTimeoutSec int             `json:"connectTimeoutSec,omitempty"`
	KeepAliveSec      int             `json:"keepAliveSec,omitempty"`
	JumpHost          *SSHJumpConfig  `json:"jumpHost,omitempty"`
	Proxy             *SSHProxyConfig `json:"proxy,omitempty"`
	ServiceName       string          `json:"serviceName,omitempty"`
	ConfigPath        string          `json:"configPath,omitempty"`
	TunnelRemoteAddr  string          `json:"tunnelRemoteAddr,omitempty"`
	Tags              []string        `json:"tags,omitempty"`
	CreatedAt         time.Time       `json:"createdAt"`
	UpdatedAt         time.Time       `json:"updatedAt"`
}

// PublicSSHHostProfile is the sanitized API response returned to browsers.
type PublicSSHHostProfile struct {
	ID                string                `json:"id"`
	Name              string                `json:"name"`
	Host              string                `json:"host"`
	Port              int                   `json:"port"`
	Username          string                `json:"username"`
	AuthType          string                `json:"authType"`
	PrivateKeyPath    string                `json:"privateKeyPath,omitempty"`
	HasPassword       bool                  `json:"hasPassword"`
	HasPrivateKey     bool                  `json:"hasPrivateKey"`
	HasPassphrase     bool                  `json:"hasPassphrase"`
	UseSudo           bool                  `json:"useSudo"`
	HasSudoPassword   bool                  `json:"hasSudoPassword"`
	PinnedHostKey     string                `json:"pinnedHostKey,omitempty"`
	ConnectTimeoutSec int                   `json:"connectTimeoutSec,omitempty"`
	KeepAliveSec      int                   `json:"keepAliveSec,omitempty"`
	JumpHost          *PublicSSHJumpConfig  `json:"jumpHost,omitempty"`
	Proxy             *PublicSSHProxyConfig `json:"proxy,omitempty"`
	ServiceName       string                `json:"serviceName,omitempty"`
	ConfigPath        string                `json:"configPath,omitempty"`
	TunnelRemoteAddr  string                `json:"tunnelRemoteAddr,omitempty"`
	Tags              []string              `json:"tags,omitempty"`
	CreatedAt         time.Time             `json:"createdAt"`
	UpdatedAt         time.Time             `json:"updatedAt"`
}

// SSHHostUpsertInput creates or updates an SSHHostProfile while safely preserving existing secrets when omitted.
type SSHHostUpsertInput struct {
	ID                string          `json:"id,omitempty"`
	Name              string          `json:"name"`
	Host              string          `json:"host"`
	Port              int             `json:"port,omitempty"`
	Username          string          `json:"username"`
	AuthType          string          `json:"authType,omitempty"`
	Password          string          `json:"password,omitempty"`
	ClearPassword     bool            `json:"clearPassword,omitempty"`
	PrivateKeyPEM     string          `json:"privateKeyPem,omitempty"`
	ClearPrivateKey   bool            `json:"clearPrivateKey,omitempty"`
	PrivateKeyPath    string          `json:"privateKeyPath,omitempty"`
	Passphrase        string          `json:"passphrase,omitempty"`
	ClearPassphrase   bool            `json:"clearPassphrase,omitempty"`
	UseSudo           bool            `json:"useSudo,omitempty"`
	SudoPassword      string          `json:"sudoPassword,omitempty"`
	ClearSudoPassword bool            `json:"clearSudoPassword,omitempty"`
	PinnedHostKey     string          `json:"pinnedHostKey,omitempty"`
	ConnectTimeoutSec int             `json:"connectTimeoutSec,omitempty"`
	KeepAliveSec      int             `json:"keepAliveSec,omitempty"`
	JumpHost          *SSHJumpConfig  `json:"jumpHost,omitempty"`
	Proxy             *SSHProxyConfig `json:"proxy,omitempty"`
	ServiceName       string          `json:"serviceName,omitempty"`
	ConfigPath        string          `json:"configPath,omitempty"`
	TunnelRemoteAddr  string          `json:"tunnelRemoteAddr,omitempty"`
	Tags              []string        `json:"tags,omitempty"`
}

// Sanitize strips all secret material before returning to browsers.
func (h SSHHostProfile) Sanitize() PublicSSHHostProfile {
	pub := PublicSSHHostProfile{
		ID:                h.ID,
		Name:              h.Name,
		Host:              h.Host,
		Port:              h.Port,
		Username:          h.Username,
		AuthType:          h.AuthType,
		PrivateKeyPath:    h.PrivateKeyPath,
		HasPassword:       h.Password != "",
		HasPrivateKey:     strings.TrimSpace(h.PrivateKeyPEM) != "",
		HasPassphrase:     h.Passphrase != "",
		UseSudo:           h.UseSudo,
		HasSudoPassword:   h.SudoPassword != "",
		PinnedHostKey:     h.PinnedHostKey,
		ConnectTimeoutSec: h.ConnectTimeoutSec,
		KeepAliveSec:      h.KeepAliveSec,
		ServiceName:       h.ServiceName,
		ConfigPath:        h.ConfigPath,
		TunnelRemoteAddr:  h.TunnelRemoteAddr,
		Tags:              append([]string(nil), h.Tags...),
		CreatedAt:         h.CreatedAt,
		UpdatedAt:         h.UpdatedAt,
	}
	if h.JumpHost != nil {
		pub.JumpHost = &PublicSSHJumpConfig{
			Enable:         h.JumpHost.Enable,
			Host:           h.JumpHost.Host,
			Port:           h.JumpHost.Port,
			Username:       h.JumpHost.Username,
			AuthType:       h.JumpHost.AuthType,
			PrivateKeyPath: h.JumpHost.PrivateKeyPath,
			PinnedHostKey:  h.JumpHost.PinnedHostKey,
			HasPassword:    h.JumpHost.Password != "",
			HasPrivateKey:  strings.TrimSpace(h.JumpHost.PrivateKeyPEM) != "",
			HasPassphrase:  h.JumpHost.Passphrase != "",
		}
	}
	if h.Proxy != nil {
		pub.Proxy = &PublicSSHProxyConfig{
			Type:        h.Proxy.Type,
			Address:     h.Proxy.Address,
			Username:    h.Proxy.Username,
			HasPassword: h.Proxy.Password != "",
		}
	}
	return pub
}

// ListSSHHosts returns all sanitized SSH host profiles sorted by Name then ID.
func (v *Vault) ListSSHHosts() []PublicSSHHostProfile {
	v.mu.RLock()
	defer v.mu.RUnlock()
	out := make([]PublicSSHHostProfile, 0, len(v.sshHosts))
	for _, h := range v.sshHosts {
		out = append(out, h.Sanitize())
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Name != out[j].Name {
			return out[i].Name < out[j].Name
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// GetSSHHost returns the full SSHHostProfile (including secrets for BFF SSH dialing).
func (v *Vault) GetSSHHost(id string) (SSHHostProfile, bool) {
	if !ValidID(id) {
		return SSHHostProfile{}, false
	}
	v.mu.RLock()
	defer v.mu.RUnlock()
	h, ok := v.sshHosts[id]
	return h, ok
}

// UpsertSSHHost validates, safely merges secrets, and persists an SSHHostProfile.
func (v *Vault) UpsertSSHHost(in SSHHostUpsertInput) (PublicSSHHostProfile, error) {
	v.mu.Lock()
	defer v.mu.Unlock()

	id := strings.TrimSpace(in.ID)
	if id == "" {
		var b [6]byte
		_, _ = rand.Read(b[:])
		id = "ssh-" + strings.ToLower(base64.RawURLEncoding.EncodeToString(b[:]))
	}
	if !ValidID(id) {
		return PublicSSHHostProfile{}, fmt.Errorf("%w: invalid ssh profile id %q", ErrInvalidInput, id)
	}
	name := strings.TrimSpace(in.Name)
	host := strings.TrimSpace(in.Host)
	if host == "" {
		return PublicSSHHostProfile{}, fmt.Errorf("%w: host is required", ErrInvalidInput)
	}
	if name == "" {
		name = host
	}
	port := in.Port
	if port <= 0 {
		port = 22
	}
	if port > 65535 {
		return PublicSSHHostProfile{}, fmt.Errorf("%w: invalid port %d", ErrInvalidInput, port)
	}
	username := strings.TrimSpace(in.Username)
	if username == "" {
		username = "root"
	}
	authType := strings.ToLower(strings.TrimSpace(in.AuthType))
	if authType == "" {
		authType = "key"
	}
	if authType != "key" && authType != "password" && authType != "agent" {
		return PublicSSHHostProfile{}, fmt.Errorf("%w: unsupported ssh authType %q", ErrInvalidInput, authType)
	}

	existing, hasExisting := v.sshHosts[id]
	now := time.Now().UTC()
	created := now
	if hasExisting {
		created = existing.CreatedAt
	}

	mergeSecret := func(next, prev string, clear bool) string {
		if clear {
			return ""
		}
		if next != "" {
			return next
		}
		if hasExisting {
			return prev
		}
		return ""
	}

	var jump *SSHJumpConfig
	if in.JumpHost != nil && (in.JumpHost.Enable || strings.TrimSpace(in.JumpHost.Host) != "") {
		cp := *in.JumpHost
		cp.Host = strings.TrimSpace(cp.Host)
		cp.Username = strings.TrimSpace(cp.Username)
		cp.PrivateKeyPath = strings.TrimSpace(cp.PrivateKeyPath)
		cp.PinnedHostKey = strings.TrimSpace(cp.PinnedHostKey)
		if cp.Port <= 0 {
			cp.Port = 22
		}
		if cp.AuthType == "" {
			cp.AuthType = "inherit"
		}
		if hasExisting && existing.JumpHost != nil {
			if cp.Password == "" {
				cp.Password = existing.JumpHost.Password
			}
			if cp.PrivateKeyPEM == "" {
				cp.PrivateKeyPEM = existing.JumpHost.PrivateKeyPEM
			}
			if cp.Passphrase == "" {
				cp.Passphrase = existing.JumpHost.Passphrase
			}
		}
		jump = &cp
	}

	var proxyCfg *SSHProxyConfig
	if in.Proxy != nil && strings.TrimSpace(in.Proxy.Type) != "" && !strings.EqualFold(strings.TrimSpace(in.Proxy.Type), "none") {
		cp := *in.Proxy
		cp.Type = strings.ToLower(strings.TrimSpace(cp.Type))
		if cp.Type != "socks5" && cp.Type != "http" {
			return PublicSSHHostProfile{}, fmt.Errorf("%w: unsupported proxy type %q", ErrInvalidInput, cp.Type)
		}
		cp.Address = strings.TrimSpace(cp.Address)
		cp.Username = strings.TrimSpace(cp.Username)
		if cp.Password == "" && hasExisting && existing.Proxy != nil {
			cp.Password = existing.Proxy.Password
		}
		proxyCfg = &cp
	}

	timeoutSec := in.ConnectTimeoutSec
	if timeoutSec <= 0 {
		timeoutSec = 10
	}
	keepAliveSec := in.KeepAliveSec
	if keepAliveSec < 0 {
		keepAliveSec = 0
	}
	if keepAliveSec == 0 && !hasExisting {
		keepAliveSec = 30
	}

	svcName := strings.TrimSpace(in.ServiceName)
	if svcName == "" {
		svcName = "nexxara"
	}

	item := SSHHostProfile{
		ID:                id,
		Name:              name,
		Host:              host,
		Port:              port,
		Username:          username,
		AuthType:          authType,
		Password:          mergeSecret(in.Password, existing.Password, in.ClearPassword),
		PrivateKeyPEM:     mergeSecret(strings.TrimSpace(in.PrivateKeyPEM), existing.PrivateKeyPEM, in.ClearPrivateKey),
		PrivateKeyPath:    strings.TrimSpace(in.PrivateKeyPath),
		Passphrase:        mergeSecret(in.Passphrase, existing.Passphrase, in.ClearPassphrase),
		UseSudo:           in.UseSudo,
		SudoPassword:      mergeSecret(in.SudoPassword, existing.SudoPassword, in.ClearSudoPassword),
		PinnedHostKey:     strings.TrimSpace(in.PinnedHostKey),
		ConnectTimeoutSec: timeoutSec,
		KeepAliveSec:      keepAliveSec,
		JumpHost:          jump,
		Proxy:             proxyCfg,
		ServiceName:       svcName,
		ConfigPath:        strings.TrimSpace(in.ConfigPath),
		TunnelRemoteAddr:  strings.TrimSpace(in.TunnelRemoteAddr),
		Tags:              cleanTags(in.Tags),
		CreatedAt:         created,
		UpdatedAt:         now,
	}

	prev := v.sshHosts[id]
	v.sshHosts[id] = item
	if err := v.saveLocked(); err != nil {
		if hasExisting {
			v.sshHosts[id] = prev
		} else {
			delete(v.sshHosts, id)
		}
		return PublicSSHHostProfile{}, err
	}
	return item.Sanitize(), nil
}

// DeleteSSHHost removes an SSH host profile by ID.
func (v *Vault) DeleteSSHHost(id string) error {
	if !ValidID(id) {
		return ErrNotFound
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	prev, ok := v.sshHosts[id]
	if !ok {
		return ErrNotFound
	}
	delete(v.sshHosts, id)
	if err := v.saveLocked(); err != nil {
		v.sshHosts[id] = prev
		return err
	}
	return nil
}
