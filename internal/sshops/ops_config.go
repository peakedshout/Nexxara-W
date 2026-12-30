package sshops

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"path"
	"sort"
	"strings"
	"time"

	"go.yaml.in/yaml/v4"

	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
	"github.com/peakedshout/Nexxara-core/pkg/model"
)

func (s *Session) inspectConfigPath(ctx context.Context, cfgPath string) (bool, string, []string) {
	q := shellQuote(cfgPath)
	script := fmt.Sprintf(`
if [ -f %s ]; then
  printf 'EXISTS=1\n'
  printf 'PERM=%%s\n' "$(ls -ld %s 2>/dev/null | awk '{print $1, $3, $4}')"
else
  printf 'EXISTS=0\n'
fi
for f in %s.bak.*; do
  if [ -f "$f" ]; then
    printf 'BAK=%%s\n' "$f"
  fi
done
`, q, q, q)
	out, _, _, err := s.Run(ctx, script, nil, s.cfg.UseSudo)
	if err != nil {
		return false, "", nil
	}
	var exists bool
	var perms string
	var backups []string
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if strings.HasPrefix(line, "EXISTS=") {
			exists = strings.TrimPrefix(line, "EXISTS=") == "1"
		} else if strings.HasPrefix(line, "PERM=") {
			perms = strings.TrimSpace(strings.TrimPrefix(line, "PERM="))
		} else if strings.HasPrefix(line, "BAK=") {
			if p := strings.TrimSpace(strings.TrimPrefix(line, "BAK=")); p != "" {
				backups = append(backups, p)
			}
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(backups)))
	return exists, perms, backups
}

// ReadManagerConfig reads and parses remote manager.yaml (or returns a canonical starter template if absent).
func (s *Session) ReadManagerConfig(ctx context.Context, configPath string) (ManagerConfigResponse, error) {
	cfgPath, err := validateRemoteConfigPath(configPath)
	if err != nil {
		return ManagerConfigResponse{}, err
	}
	exists, _, backups := s.inspectConfigPath(ctx, cfgPath)
	if !exists {
		starter := defaultManagerConfig(path.Dir(cfgPath))
		rawBytes, _ := yaml.Marshal(starter)
		return ManagerConfigResponse{
			ConfigPath: cfgPath,
			Exists:     false,
			ETag:       "",
			RawYAML:    string(rawBytes),
			Config:     starter,
			Backups:    backups,
		}, nil
	}

	out, stderr, code, err := s.Run(ctx, "cat -- "+shellQuote(cfgPath), nil, s.cfg.UseSudo)
	if err != nil {
		return ManagerConfigResponse{}, fmt.Errorf("read %s: %w", cfgPath, err)
	}
	if code != 0 {
		return ManagerConfigResponse{}, fmt.Errorf("read %s failed (exit %d): %s", cfgPath, code, strings.TrimSpace(stderr))
	}
	if len(out) > maxConfigBytes {
		return ManagerConfigResponse{}, errors.New("remote manager.yaml exceeds 4 MiB limit")
	}

	var parsed model.ManagerConfig
	if uerr := yaml.Unmarshal([]byte(out), &parsed); uerr != nil {
		// Still return raw YAML so the user can fix syntax errors in Ops Mode!
		return ManagerConfigResponse{
			ConfigPath: cfgPath,
			Exists:     true,
			ETag:       computeETag([]byte(out)),
			RawYAML:    out,
			Config:     nil,
			Backups:    backups,
		}, nil
	}
	var clusterRT *model.ClusterRuntimeConfig
	if parsed.Cluster != nil && parsed.Cluster.Enable {
		baseDir := resolveRemoteBaseDir(cfgPath, parsed.LocalDir)
		rtFull := path.Clean(path.Join(baseDir, model.RuntimeRelPath("cluster.yaml")))
		if rawRT, _, rcode, rerr := s.Run(ctx, fmt.Sprintf("if [ -f %s ]; then cat -- %s; fi", shellQuote(rtFull), shellQuote(rtFull)), nil, s.cfg.UseSudo); rerr == nil && rcode == 0 && strings.TrimSpace(rawRT) != "" {
			var parsedRT model.ClusterRuntimeConfig
			if yerr := yaml.Unmarshal([]byte(rawRT), &parsedRT); yerr == nil {
				clusterRT = &parsedRT
			}
		}
	}
	return ManagerConfigResponse{
		ConfigPath:     cfgPath,
		Exists:         true,
		ETag:           computeETag([]byte(out)),
		RawYAML:        out,
		Config:         &parsed,
		ClusterRuntime: clusterRT,
		Backups:        backups,
	}, nil
}

// ValidateManagerConfig performs strict local model.ManagerConfig + secret format validation,
// plus remote `nexxara config check -c <tmp>` when the nexxara binary is present.
func (s *Session) ValidateManagerConfig(ctx context.Context, rawYAML, configPath string) (ValidationResult, error) {
	res := ValidationResult{Issues: []ValidationIssue{}}
	if len(rawYAML) > maxConfigBytes {
		res.Issues = append(res.Issues, ValidationIssue{Severity: "error", Message: "config exceeds 4 MiB maximum size"})
		return res, nil
	}

	localIssues := ValidateManagerConfigLocal([]byte(rawYAML))
	res.Issues = append(res.Issues, localIssues...)
	res.LocalOK = true
	for _, iss := range localIssues {
		if iss.Severity == "error" {
			res.LocalOK = false
			break
		}
	}

	// Run remote `nexxara config check` against a temp file if nexxara binary is available.
	b64 := base64.StdEncoding.EncodeToString([]byte(rawYAML))
	cfgDir := "/tmp"
	cfgClean := ""
	if cp, err := validateRemoteConfigPath(configPath); err == nil {
		cfgClean = cp
		cfgDir = path.Dir(cp)
	}

	// Pre-flight remote certificate & runtime/cluster.yaml CA authorization check:
	// catches missing cert/key files, wrong key format, expired certs, or missing
	// signal/relay/hop CA cert authorization BEFORE saving or restarting systemd.
	if res.LocalOK && cfgClean != "" {
		var mc model.ManagerConfig
		if yerr := yaml.Unmarshal([]byte(rawYAML), &mc); yerr == nil {
			baseDir := resolveRemoteBaseDir(cfgClean, mc.LocalDir)
			var clusterRT *model.ClusterRuntimeConfig
			if mc.Cluster != nil && mc.Cluster.Enable {
				rtFull := path.Clean(path.Join(baseDir, model.RuntimeRelPath("cluster.yaml")))
				if rawRT, _, rcode, rerr := s.Run(ctx, fmt.Sprintf("if [ -f %s ]; then cat -- %s; fi", shellQuote(rtFull), shellQuote(rtFull)), nil, s.cfg.UseSudo); rerr == nil && rcode == 0 && strings.TrimSpace(rawRT) != "" {
					var parsedRT model.ClusterRuntimeConfig
					if rErr := yaml.Unmarshal([]byte(rawRT), &parsedRT); rErr == nil {
						clusterRT = &parsedRT
					}
				}
			}
			var nodeCertInfo *RemoteCertInfo
			for _, ref := range collectReferencedCertPaths(&mc) {
				full := ref.Path
				if !strings.HasPrefix(full, "/") {
					full = path.Clean(path.Join(baseDir, full))
				}
				chk, info := s.verifyRemoteCertPath(ctx, ref.Field, full, ref.IsKey)
				if chk.Status == "fail" {
					res.LocalOK = false
					msg := chk.Summary
					if chk.Detail != "" {
						msg = fmt.Sprintf("%s (%s)", chk.Summary, chk.Detail)
					}
					res.Issues = append(res.Issues, ValidationIssue{Severity: "error", Field: ref.Field, Message: msg})
				} else if chk.Status == "warn" {
					msg := chk.Summary
					if chk.Detail != "" {
						msg = fmt.Sprintf("%s (%s)", chk.Summary, chk.Detail)
					}
					res.Issues = append(res.Issues, ValidationIssue{Severity: "warn", Field: ref.Field, Message: msg})
				}
				if ref.Field == "identity.certPath" && info != nil {
					nodeCertInfo = info
				}
			}
			if mc.Cluster != nil && mc.Cluster.Enable && nodeCertInfo != nil && nodeCertInfo.ClusterClaims != nil {
				authChk := verifyClusterCertAuthorization(mc.Cluster, clusterRT, nodeCertInfo.ClusterClaims)
				if authChk.Status == "fail" {
					res.LocalOK = false
					msg := authChk.Summary
					if authChk.Detail != "" {
						msg = fmt.Sprintf("%s — %s", authChk.Summary, authChk.Detail)
					}
					res.Issues = append(res.Issues, ValidationIssue{Severity: "error", Field: "identity.certPath", Message: msg})
				} else if authChk.Status == "warn" {
					msg := authChk.Summary
					if authChk.Detail != "" {
						msg = fmt.Sprintf("%s — %s", authChk.Summary, authChk.Detail)
					}
					res.Issues = append(res.Issues, ValidationIssue{Severity: "warn", Field: "identity.certPath", Message: msg})
				}
			}
		}
	}
	checkScript := fmt.Sprintf(`
BIN="$(command -v nexxara 2>/dev/null || true)"
if [ -z "$BIN" ]; then
  for cand in /usr/local/bin/nexxara /usr/bin/nexxara "$HOME/bin/nexxara"; do
    if [ -x "$cand" ]; then BIN="$cand"; break; fi
  done
fi
if [ -z "$BIN" ]; then
  echo "__NO_NEXXARA_BIN__"
  exit 0
fi
CFG_DIR=%s
TMP="$(mktemp "$CFG_DIR/.nexxara-check-XXXXXX.yaml" 2>/dev/null || mktemp /tmp/nexxara-check-XXXXXX.yaml)"
trap 'rm -f "$TMP"' EXIT
base64 -d > "$TMP"
chmod 600 "$TMP"
"$BIN" config check -c "$TMP" 2>&1
`, shellQuote(cfgDir))

	out, stderr, code, err := s.Run(ctx, checkScript, []byte(b64), s.cfg.UseSudo)
	if err == nil {
		trimmed := strings.TrimSpace(out)
		if trimmed != "__NO_NEXXARA_BIN__" {
			res.RemoteRan = true
			res.RemoteOK = code == 0
			combined := strings.TrimSpace(out + "\n" + stderr)
			res.RemoteOutput = combined
			if code != 0 {
				res.Issues = append(res.Issues, ValidationIssue{
					Severity: "error",
					Field:    "remote",
					Message:  fmt.Sprintf("nexxara config check failed (exit %d)", code),
				})
			}
		}
	}

	res.OK = res.LocalOK && (!res.RemoteRan || res.RemoteOK)
	return res, nil
}

// ValidateManagerConfigLocal validates YAML bytes strictly against Core's model.ManagerConfig schema & secret rules.
func ValidateManagerConfigLocal(raw []byte) []ValidationIssue {
	var issues []ValidationIssue
	if len(bytes.TrimSpace(raw)) == 0 {
		return []ValidationIssue{{Severity: "error", Message: "manager.yaml is empty"}}
	}
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	dec.KnownFields(true)
	var mc model.ManagerConfig
	if err := dec.Decode(&mc); err != nil && !errors.Is(err, io.EOF) {
		return []ValidationIssue{{Severity: "error", Field: "yaml", Message: err.Error()}}
	}
	if mc.ConfigTag != "" && mc.ConfigTag != model.ConfigTagManager {
		issues = append(issues, ValidationIssue{
			Severity: "error",
			Field:    "_nexxara",
			Message:  fmt.Sprintf("expected _nexxara: %q, got %q", model.ConfigTagManager, mc.ConfigTag),
		})
	}
	if mc.LinkMode > 1 {
		issues = append(issues, ValidationIssue{
			Severity: "error",
			Field:    "linkMode",
			Message:  "linkMode must be 0 (in-process) or 1 (subprocess)",
		})
	}
	if mc.API != nil {
		u := strings.TrimSpace(mc.API.Username)
		p := strings.TrimSpace(mc.API.Password)
		if (u != "" && p == "") || (u == "" && p != "") {
			issues = append(issues, ValidationIssue{
				Severity: "error",
				Field:    "api.username/password",
				Message:  "api.username and api.password must both be set together",
			})
		}
		if p != "" {
			if _, err := pcrypto.ValidateSecretFormat(p); err != nil {
				issues = append(issues, ValidationIssue{Severity: "error", Field: "api.password", Message: err.Error()})
			} else if !strings.HasPrefix(p, "argon2id:") && !strings.HasPrefix(p, "bcrypt:") {
				issues = append(issues, ValidationIssue{Severity: "warn", Field: "api.password", Message: "recommend hashing api.password with argon2id instead of plaintext/weak hash"})
			}
		}
		if bt := strings.TrimSpace(mc.API.BearerToken); bt != "" {
			if _, err := pcrypto.ValidateSecretFormat(bt); err != nil {
				issues = append(issues, ValidationIssue{Severity: "error", Field: "api.bearerToken", Message: err.Error()})
			}
		}
		if mc.API.TLS && (strings.TrimSpace(mc.API.CertFile) == "" || strings.TrimSpace(mc.API.KeyFile) == "") {
			issues = append(issues, ValidationIssue{Severity: "error", Field: "api.tls", Message: "api.certFile and api.keyFile are required when api.tls is true"})
		}
	}
	if mc.Cluster != nil && mc.Cluster.Enable {
		tier := mc.Cluster.Tier
		if tier != "" && tier != model.ClusterTierSeed && tier != model.ClusterTierMember && tier != model.ClusterTierLeaf {
			issues = append(issues, ValidationIssue{Severity: "error", Field: "cluster.tier", Message: fmt.Sprintf("invalid cluster.tier %q (must be seed|member|leaf)", tier)})
		}
		if tier == model.ClusterTierLeaf {
			if caps := mc.Cluster.Capabilities; caps != nil &&
				((caps.Signal != nil && caps.Signal.Enable) || (caps.Relay != nil && caps.Relay.Enable)) {
				issues = append(issues, ValidationIssue{Severity: "error", Field: "cluster.capabilities", Message: "leaf peers cannot enable signal/relay capabilities"})
			}
		}
		if _, lastHost, rerr := mc.Cluster.ResolvedListenEndpoints(); rerr != nil {
			issues = append(issues, ValidationIssue{Severity: "error", Field: "cluster.listen", Message: rerr.Error()})
		} else if caps := mc.Cluster.Capabilities; caps != nil {
			if caps.Signal != nil && len(caps.Signal.AuxProbe) > 0 {
				if _, _, aerr := model.ResolveListenEndpoints(caps.Signal.AuxProbe, lastHost); aerr != nil {
					issues = append(issues, ValidationIssue{Severity: "error", Field: "cluster.capabilities.signal.auxProbe", Message: aerr.Error()})
				}
			}
			if caps.Relay != nil && len(caps.Relay.Listen) > 0 {
				if _, _, aerr := model.ResolveListenEndpoints(caps.Relay.Listen, lastHost); aerr != nil {
					issues = append(issues, ValidationIssue{Severity: "error", Field: "cluster.capabilities.relay.listen", Message: aerr.Error()})
				}
			}
		}
	}
	if mc.Admission != nil && mc.Admission.Enable {
		if mc.Admission.Mode != "" && mc.Admission.Mode != model.AdmissionModeDenylist && mc.Admission.Mode != model.AdmissionModeAllowlist {
			issues = append(issues, ValidationIssue{Severity: "error", Field: "admission.mode", Message: fmt.Sprintf("invalid admission.mode %q (must be denylist|allowlist)", mc.Admission.Mode)})
		}
	}
	if mc.Logger != nil {
		if mc.Logger.MaxSizeMB < 0 || mc.Logger.MaxSizeMB > 1024 {
			issues = append(issues, ValidationIssue{Severity: "error", Field: "logger.maxSizeMb", Message: "logger.maxSizeMb must be between 0 and 1024"})
		}
		if mc.Logger.MaxBackups < 0 || mc.Logger.MaxBackups > 50 {
			issues = append(issues, ValidationIssue{Severity: "error", Field: "logger.maxBackups", Message: "logger.maxBackups must be between 0 and 50"})
		}
		if mc.Logger.BufferLines < 0 {
			issues = append(issues, ValidationIssue{Severity: "error", Field: "logger.bufferLines", Message: "logger.bufferLines must be >= 0"})
		}
	}
	return issues
}

// SaveManagerConfig validates, backs up, and atomically writes manager.yaml on the remote host.
func (s *Session) SaveManagerConfig(ctx context.Context, rawYAML, configPath, expectedETag string, createBackup bool) (SaveResult, error) {
	cfgPath, err := validateRemoteConfigPath(configPath)
	if err != nil {
		return SaveResult{}, err
	}
	if len(rawYAML) > maxConfigBytes {
		return SaveResult{}, errors.New("manager.yaml exceeds 4 MiB limit")
	}
	for _, iss := range ValidateManagerConfigLocal([]byte(rawYAML)) {
		if iss.Severity == "error" {
			return SaveResult{}, fmt.Errorf("validation error (%s): %s", iss.Field, iss.Message)
		}
	}

	if strings.TrimSpace(expectedETag) != "" {
		cur, rerr := s.ReadManagerConfig(ctx, cfgPath)
		if rerr == nil && cur.Exists && cur.ETag != expectedETag {
			return SaveResult{}, fmt.Errorf("remote manager.yaml changed on disk (expected %s, current %s); reload before saving", expectedETag, cur.ETag)
		}
	}

	var backupPath string
	if createBackup {
		backupPath = fmt.Sprintf("%s.bak.%s", cfgPath, time.Now().UTC().Format("20060102-150405"))
	}

	b64 := base64.StdEncoding.EncodeToString([]byte(rawYAML))
	dir := path.Dir(cfgPath)
	var rb [4]byte
	_, _ = rand.Read(rb[:])
	tmpPath := fmt.Sprintf("%s/.manager.yaml.tmp.%s", dir, hex.EncodeToString(rb[:]))

	var script strings.Builder
	fmt.Fprintf(&script, "set -e\nmkdir -p %s\n", shellQuote(dir))
	fmt.Fprintf(&script, "base64 -d > %s\nchmod 600 %s\n", shellQuote(tmpPath), shellQuote(tmpPath))
	fmt.Fprintf(&script, "if [ -f %s ]; then\n", shellQuote(cfgPath))
	if backupPath != "" {
		fmt.Fprintf(&script, "  cp -p %s %s\n", shellQuote(cfgPath), shellQuote(backupPath))
	}
	fmt.Fprintf(&script, "  chown --reference=%s %s 2>/dev/null || true\n", shellQuote(cfgPath), shellQuote(tmpPath))
	fmt.Fprintf(&script, "  chmod --reference=%s %s 2>/dev/null || true\n", shellQuote(cfgPath), shellQuote(tmpPath))
	fmt.Fprintf(&script, "fi\n")
	fmt.Fprintf(&script, "mv -f %s %s\n", shellQuote(tmpPath), shellQuote(cfgPath))

	_, stderr, code, err := s.Run(ctx, script.String(), []byte(b64), s.cfg.UseSudo)
	if err != nil {
		return SaveResult{}, fmt.Errorf("save %s: %w", cfgPath, err)
	}
	if code != 0 {
		return SaveResult{}, fmt.Errorf("save %s failed (exit %d): %s", cfgPath, code, strings.TrimSpace(stderr))
	}

	_, _, backups := s.inspectConfigPath(ctx, cfgPath)
	actualBackup := ""
	for _, b := range backups {
		if b == backupPath {
			actualBackup = b
			break
		}
	}
	return SaveResult{
		OK:         true,
		ConfigPath: cfgPath,
		ETag:       computeETag([]byte(rawYAML)),
		BackupPath: actualBackup,
		Backups:    backups,
	}, nil
}

// RestoreBackup atomically restores a previously created `<configPath>.bak.<ts>` file.
func (s *Session) RestoreBackup(ctx context.Context, configPath, backupPath string) (ManagerConfigResponse, error) {
	cfgPath, err := validateRemoteConfigPath(configPath)
	if err != nil {
		return ManagerConfigResponse{}, err
	}
	bak := strings.TrimSpace(backupPath)
	if !strings.HasPrefix(bak, cfgPath+".bak.") || strings.Contains(bak, "..") || strings.ContainsAny(bak, "\r\n\x00") {
		return ManagerConfigResponse{}, errors.New("invalid backup path")
	}
	script := fmt.Sprintf("set -e\ntest -f %s\ncp -p %s %s\n", shellQuote(bak), shellQuote(bak), shellQuote(cfgPath))
	_, stderr, code, err := s.Run(ctx, script, nil, s.cfg.UseSudo)
	if err != nil {
		return ManagerConfigResponse{}, err
	}
	if code != 0 {
		return ManagerConfigResponse{}, fmt.Errorf("restore backup failed (exit %d): %s", code, strings.TrimSpace(stderr))
	}
	return s.ReadManagerConfig(ctx, cfgPath)
}

// ServiceAction runs systemctl status|start|stop|restart and returns the resulting active state and recent logs.

func defaultManagerConfig(localDir string) *model.ManagerConfig {
	if localDir == "" {
		localDir = "/etc/nexxara"
	}
	return &model.ManagerConfig{
		ConfigTag: model.ConfigTagManager,
		LocalDir:  localDir,
		LinkMode:  0,
		Timeout:   3000,
		API: &model.APIConfig{
			ListenAddr: model.DefaultAPIListenAddr,
		},
		Logger: &model.LoggerConfig{
			LogLevel: "INFO",
			Format:   "text",
		},
	}
}

func validateRemoteConfigPath(p string) (string, error) {
	clean := strings.TrimSpace(p)
	if clean == "" {
		return "", errors.New("configPath is required")
	}
	if strings.ContainsAny(clean, "\r\n\x00") || strings.Contains(clean, "..") {
		return "", errors.New("invalid configPath")
	}
	if !strings.HasPrefix(clean, "/") {
		return "", errors.New("configPath must be an absolute path (e.g. /etc/nexxara/manager.yaml)")
	}
	return path.Clean(clean), nil
}

func computeETag(bs []byte) string {
	sum := sha256.Sum256(bs)
	return `"sha256-` + hex.EncodeToString(sum[:16]) + `"`
}
