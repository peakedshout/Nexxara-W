package profiles

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

var (
	ErrNotFound     = errors.New("profile not found")
	ErrInvalidInput = errors.New("invalid profile input")
	idPattern       = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
)

// ProfileKind classifies how the BFF reaches a target node.
type ProfileKind string

const (
	KindNodeHTTP ProfileKind = "node_http"
)

// TLSConfig governs how the Hub BFF validates HTTPS certificates for a target.
type TLSConfig struct {
	CACertPEM          string `json:"caCertPem,omitempty"`
	PinnedCertSHA256   string `json:"pinnedCertSha256,omitempty"`
	InsecureSkipVerify bool   `json:"insecureSkipVerify,omitempty"`
}

// TargetProfile stores connection metadata for one managed Nexxara node.
// Tier-2 step-up credentials (X-Target-Authorization) are NEVER persisted here.
type TargetProfile struct {
	ID         string      `json:"id"`
	Name       string      `json:"name"`
	Kind       ProfileKind `json:"kind"`
	BaseURL    string      `json:"baseUrl,omitempty"`
	TLS        TLSConfig   `json:"tls,omitempty"`
	AuthType   string      `json:"authType"` // none | bearer | session
	AuthSecret string      `json:"authSecret,omitempty"`
	Tags       []string    `json:"tags,omitempty"`
	CreatedAt  time.Time   `json:"createdAt"`
	UpdatedAt  time.Time   `json:"updatedAt"`
}

// PublicProfile is the sanitized API view returned to browsers (never leaks secrets).
type PublicProfile struct {
	ID            string      `json:"id"`
	Name          string      `json:"name"`
	Kind          ProfileKind `json:"kind"`
	BaseURL       string      `json:"baseUrl,omitempty"`
	TLS           TLSConfig   `json:"tls,omitempty"`
	AuthType      string      `json:"authType"`
	HasAuthSecret bool        `json:"hasAuthSecret"`
	Tags          []string    `json:"tags,omitempty"`
	CreatedAt     time.Time   `json:"createdAt"`
	UpdatedAt     time.Time   `json:"updatedAt"`
}

// Sanitize strips secret material for safe JSON responses.
func (p TargetProfile) Sanitize() PublicProfile {
	return PublicProfile{
		ID:            p.ID,
		Name:          p.Name,
		Kind:          p.Kind,
		BaseURL:       p.BaseURL,
		TLS:           p.TLS,
		AuthType:      p.AuthType,
		HasAuthSecret: strings.TrimSpace(p.AuthSecret) != "",
		Tags:          append([]string(nil), p.Tags...),
		CreatedAt:     p.CreatedAt,
		UpdatedAt:     p.UpdatedAt,
	}
}

// UpsertInput represents a create or update request from the Hub UI.
type UpsertInput struct {
	ID              string      `json:"id,omitempty"`
	Name            string      `json:"name"`
	Kind            ProfileKind `json:"kind"`
	BaseURL         string      `json:"baseUrl,omitempty"`
	TLS             TLSConfig   `json:"tls,omitempty"`
	AuthType        string      `json:"authType,omitempty"`
	AuthSecret      string      `json:"authSecret,omitempty"`
	ClearAuthSecret bool        `json:"clearAuthSecret,omitempty"`
	Tags            []string    `json:"tags,omitempty"`
}

type vaultPayload struct {
	Version  int                       `json:"version"`
	Profiles map[string]TargetProfile  `json:"profiles"`
	SSHHosts map[string]SSHHostProfile `json:"sshHosts,omitempty"`
}

// Vault persists TargetProfiles and SSHHostProfiles encrypted with AES-256-GCM using a 0600 key file.
type Vault struct {
	mu       sync.RWMutex
	dir      string
	key      []byte
	profiles map[string]TargetProfile
	sshHosts map[string]SSHHostProfile
}

// Open initializes or loads an encrypted Profile Vault inside dir (0700).
// Lazy by design: on a fresh directory with no existing vault, NO directory or key file
// is created on disk until the user explicitly saves their first remote profile.
func Open(dir string) (*Vault, error) {
	absDir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	v := &Vault{
		dir:      absDir,
		profiles: make(map[string]TargetProfile),
		sshHosts: make(map[string]SSHHostProfile),
	}
	encPath := filepath.Join(absDir, "profiles.enc")
	if _, err := os.Stat(encPath); err == nil {
		key, kerr := loadOrCreateKey(filepath.Join(absDir, "vault.key"))
		if kerr != nil {
			return nil, kerr
		}
		v.key = key
		if lerr := v.loadLocked(); lerr != nil {
			return nil, lerr
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	return v, nil
}

// List returns all sanitized profiles sorted by Name then ID.
func (v *Vault) List() []PublicProfile {
	v.mu.RLock()
	defer v.mu.RUnlock()
	out := make([]PublicProfile, 0, len(v.profiles))
	for _, p := range v.profiles {
		out = append(out, p.Sanitize())
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Name != out[j].Name {
			return out[i].Name < out[j].Name
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// Get returns a full TargetProfile (including secrets for BFF proxy injection).
func (v *Vault) Get(id string) (TargetProfile, bool) {
	if !ValidID(id) {
		return TargetProfile{}, false
	}
	v.mu.RLock()
	defer v.mu.RUnlock()
	p, ok := v.profiles[id]
	return p, ok
}

// Upsert validates, merges secrets safely, and atomically persists a TargetProfile.
func (v *Vault) Upsert(in UpsertInput) (PublicProfile, error) {
	v.mu.Lock()
	defer v.mu.Unlock()

	id := strings.TrimSpace(in.ID)
	if id == "" {
		var b [6]byte
		_, _ = rand.Read(b[:])
		id = "node-" + strings.ToLower(base64.RawURLEncoding.EncodeToString(b[:]))
	}
	if !ValidID(id) {
		return PublicProfile{}, fmt.Errorf("%w: invalid profile id %q", ErrInvalidInput, id)
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return PublicProfile{}, fmt.Errorf("%w: profile name is required", ErrInvalidInput)
	}

	existing, hasExisting := v.profiles[id]
	now := time.Now().UTC()
	created := now
	if hasExisting {
		created = existing.CreatedAt
	}

	kind := in.Kind
	if kind == "" {
		kind = KindNodeHTTP
	}
	switch kind {
	case KindNodeHTTP:
		u, err := url.Parse(strings.TrimSpace(in.BaseURL))
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return PublicProfile{}, fmt.Errorf("%w: baseUrl must be a valid http(s) URL", ErrInvalidInput)
		}
		in.BaseURL = strings.TrimRight(strings.TrimSpace(in.BaseURL), "/")
	default:
		return PublicProfile{}, fmt.Errorf("%w: unsupported profile kind %q", ErrInvalidInput, kind)
	}

	authType := strings.ToLower(strings.TrimSpace(in.AuthType))
	if authType == "" {
		authType = "none"
	}
	if authType != "none" && authType != "bearer" && authType != "session" {
		return PublicProfile{}, fmt.Errorf("%w: unsupported authType %q", ErrInvalidInput, authType)
	}

	secret := strings.TrimSpace(in.AuthSecret)
	if secret == "" && hasExisting && !in.ClearAuthSecret {
		secret = existing.AuthSecret
	}
	if in.ClearAuthSecret {
		secret = ""
	}

	tlsCfg := in.TLS
	tlsCfg.PinnedCertSHA256 = normalizeFingerprint(tlsCfg.PinnedCertSHA256)

	prof := TargetProfile{
		ID:         id,
		Name:       name,
		Kind:       kind,
		BaseURL:    in.BaseURL,
		TLS:        tlsCfg,
		AuthType:   authType,
		AuthSecret: secret,
		Tags:       cleanTags(in.Tags),
		CreatedAt:  created,
		UpdatedAt:  now,
	}
	v.profiles[id] = prof
	if err := v.saveLocked(); err != nil {
		return PublicProfile{}, err
	}
	return prof.Sanitize(), nil
}

// Delete removes a profile by ID and persists the vault.
func (v *Vault) Delete(id string) error {
	if !ValidID(id) {
		return ErrNotFound
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if _, ok := v.profiles[id]; !ok {
		return ErrNotFound
	}
	delete(v.profiles, id)
	return v.saveLocked()
}

// ValidID reports whether id matches the strict SSRF-safe profile identifier pattern.
func ValidID(id string) bool {
	return idPattern.MatchString(id)
}

func normalizeFingerprint(fp string) string {
	s := strings.ToLower(strings.TrimSpace(fp))
	s = strings.TrimPrefix(s, "sha256:")
	s = strings.ReplaceAll(s, ":", "")
	s = strings.ReplaceAll(s, " ", "")
	return s
}

func cleanTags(tags []string) []string {
	if len(tags) == 0 {
		return nil
	}
	seen := make(map[string]bool, len(tags))
	out := make([]string, 0, len(tags))
	for _, t := range tags {
		t = strings.TrimSpace(t)
		if t == "" || seen[t] {
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	return out
}

func loadOrCreateKey(path string) ([]byte, error) {
	if raw, err := os.ReadFile(path); err == nil {
		decoded, derr := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
		if derr != nil || len(decoded) != 32 {
			return nil, fmt.Errorf("profiles: corrupted vault key at %s", path)
		}
		return decoded, nil
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	encoded := base64.StdEncoding.EncodeToString(key) + "\n"
	if err := writeFileAtomic(path, []byte(encoded), 0o600); err != nil {
		return nil, err
	}
	return key, nil
}

func (v *Vault) loadLocked() error {
	encPath := filepath.Join(v.dir, "profiles.enc")
	raw, err := os.ReadFile(encPath)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(v.key)
	if err != nil {
		return err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}
	if len(raw) < gcm.NonceSize() {
		return errors.New("profiles: encrypted vault truncated")
	}
	nonce, ciphertext := raw[:gcm.NonceSize()], raw[gcm.NonceSize():]
	plain, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return fmt.Errorf("profiles: decrypt vault failed: %w", err)
	}
	var payload vaultPayload
	if err := json.Unmarshal(plain, &payload); err != nil {
		return err
	}
	if payload.Profiles != nil {
		v.profiles = payload.Profiles
	}
	if payload.SSHHosts != nil {
		v.sshHosts = payload.SSHHosts
	}
	return nil
}

func (v *Vault) saveLocked() error {
	if err := os.MkdirAll(v.dir, 0o700); err != nil {
		return fmt.Errorf("profiles: create data dir: %w", err)
	}
	if len(v.key) == 0 {
		key, err := loadOrCreateKey(filepath.Join(v.dir, "vault.key"))
		if err != nil {
			return err
		}
		v.key = key
	}
	plain, err := json.Marshal(vaultPayload{
		Version:  1,
		Profiles: v.profiles,
		SSHHosts: v.sshHosts,
	})
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(v.key)
	if err != nil {
		return err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	sealed := gcm.Seal(nonce, nonce, plain, nil)
	return writeFileAtomic(filepath.Join(v.dir, "profiles.enc"), sealed, 0o600)
}

func writeFileAtomic(target string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(target)
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, target)
}
