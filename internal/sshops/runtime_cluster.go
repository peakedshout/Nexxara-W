package sshops

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"
	"time"

	"go.yaml.in/yaml/v4"

	"github.com/peakedshout/Nexxara-core/pkg/model"
)

// ClusterRuntimeResponse returns raw YAML and parsed model.ClusterRuntimeConfig from remote <localDir>/runtime/cluster.yaml.
type ClusterRuntimeResponse struct {
	RuntimePath string                      `json:"runtimePath"`
	Exists      bool                        `json:"exists"`
	ETag        string                      `json:"etag"`
	RawYAML     string                      `json:"rawYaml"`
	Config      *model.ClusterRuntimeConfig `json:"config"`
	Backups     []string                    `json:"backups"`
}

func (s *Session) resolveRemoteClusterRuntimeTarget(ctx context.Context, managerConfigPath string) (string, string, *model.ManagerConfig, error) {
	cfgPath, err := validateRemoteConfigPath(managerConfigPath)
	if err != nil {
		return "", "", nil, err
	}
	baseDir := path.Dir(cfgPath)
	var mc *model.ManagerConfig
	if rawMgr, _, code, rerr := s.Run(ctx, fmt.Sprintf("if [ -f %s ]; then cat -- %s; fi", shellQuote(cfgPath), shellQuote(cfgPath)), nil, s.cfg.UseSudo); rerr == nil && code == 0 && strings.TrimSpace(rawMgr) != "" {
		var parsed model.ManagerConfig
		if yerr := yaml.Unmarshal([]byte(rawMgr), &parsed); yerr == nil {
			mc = &parsed
			baseDir = resolveRemoteBaseDir(cfgPath, parsed.LocalDir)
		}
	}
	rtPath := path.Clean(path.Join(baseDir, model.RuntimeRelPath("cluster.yaml")))
	return rtPath, baseDir, mc, nil
}

// ReadClusterRuntimeConfig reads remote <localDir>/runtime/cluster.yaml directly over SSH (even when nexxara is stopped).
func (s *Session) ReadClusterRuntimeConfig(ctx context.Context, managerConfigPath string) (ClusterRuntimeResponse, error) {
	rtPath, _, _, err := s.resolveRemoteClusterRuntimeTarget(ctx, managerConfigPath)
	if err != nil {
		return ClusterRuntimeResponse{}, err
	}
	exists, _, backups := s.inspectConfigPath(ctx, rtPath)
	if !exists {
		return ClusterRuntimeResponse{
			RuntimePath: rtPath,
			Exists:      false,
			ETag:        "",
			RawYAML:     "",
			Config:      &model.ClusterRuntimeConfig{},
			Backups:     backups,
		}, nil
	}

	out, stderr, code, err := s.Run(ctx, "cat -- "+shellQuote(rtPath), nil, s.cfg.UseSudo)
	if err != nil {
		return ClusterRuntimeResponse{}, fmt.Errorf("read %s: %w", rtPath, err)
	}
	if code != 0 {
		return ClusterRuntimeResponse{}, fmt.Errorf("read %s failed (exit %d): %s", rtPath, code, strings.TrimSpace(stderr))
	}
	if len(out) > maxConfigBytes {
		return ClusterRuntimeResponse{}, errors.New("remote runtime/cluster.yaml exceeds 4 MiB limit")
	}

	var parsed model.ClusterRuntimeConfig
	if uerr := yaml.Unmarshal([]byte(out), &parsed); uerr != nil {
		return ClusterRuntimeResponse{
			RuntimePath: rtPath,
			Exists:      true,
			ETag:        computeETag([]byte(out)),
			RawYAML:     out,
			Config:      nil,
			Backups:     backups,
		}, nil
	}
	return ClusterRuntimeResponse{
		RuntimePath: rtPath,
		Exists:      true,
		ETag:        computeETag([]byte(out)),
		RawYAML:     out,
		Config:      &parsed,
		Backups:     backups,
	}, nil
}

// ValidateClusterRuntimeConfigLocal validates runtime/cluster.yaml strictly against model.ClusterRuntimeConfig.
func ValidateClusterRuntimeConfigLocal(raw []byte, mc *model.ManagerConfig) []ValidationIssue {
	var issues []ValidationIssue
	if len(bytes.TrimSpace(raw)) == 0 {
		return issues
	}
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	dec.KnownFields(true)
	var rt model.ClusterRuntimeConfig
	if err := dec.Decode(&rt); err != nil && !errors.Is(err, io.EOF) {
		return []ValidationIssue{{Severity: "error", Field: "yaml", Message: err.Error()}}
	}

	reach := strings.ToLower(strings.TrimSpace(rt.Reachability))
	if reach != "" && reach != "public" && reach != "nat" && reach != "outbound_only" {
		issues = append(issues, ValidationIssue{
			Severity: "error",
			Field:    "reachability",
			Message:  fmt.Sprintf("invalid reachability %q (expected public, nat, or outbound_only)", rt.Reachability),
		})
	}
	vis := strings.ToLower(strings.TrimSpace(rt.Visibility))
	if vis != "" && vis != "none" && vis != "summary" && vis != "instances" {
		issues = append(issues, ValidationIssue{
			Severity: "error",
			Field:    "visibility",
			Message:  fmt.Sprintf("invalid visibility %q (expected none, summary, or instances)", rt.Visibility),
		})
	}
	checkMuxProfile := func(field string, m *model.ClusterMuxConfig) {
		if m == nil {
			return
		}
		p := strings.ToLower(strings.TrimSpace(m.Profile))
		if p != "" && p != "low" && p != "balanced" && p != "high" && p != "disabled" {
			issues = append(issues, ValidationIssue{
				Severity: "error",
				Field:    field,
				Message:  fmt.Sprintf("invalid mux profile %q (expected low, balanced, high, or disabled)", m.Profile),
			})
		}
	}
	checkMuxProfile("mux.profile", rt.Mux)
	if rt.TransportPolicy != nil {
		if err := rt.TransportPolicy.Validate(); err != nil {
			issues = append(issues, ValidationIssue{
				Severity: "error",
				Field:    "transportPolicy",
				Message:  err.Error(),
			})
		}
	}
	if rt.ReverseLink != nil {
		if _, err := rt.ReverseLink.Normalize(); err != nil {
			issues = append(issues, ValidationIssue{
				Severity: "error",
				Field:    "reverseLink",
				Message:  err.Error(),
			})
		}
	}
	if rt.ControlLink != nil {
		if _, err := rt.ControlLink.Normalize(); err != nil {
			issues = append(issues, ValidationIssue{
				Severity: "error",
				Field:    "controlLink",
				Message:  err.Error(),
			})
		} else {
			effCL := model.EffectiveControlLinkPolicy(rt.ControlLink)
			if (effCL.Transport == "tcp_only" || effCL.Transport == "udp_only") && len(rt.Seeds) > 0 {
				totalAddrs := 0
				matchedAddrs := 0
				wantScheme := "tcp"
				if effCL.Transport == "udp_only" {
					wantScheme = "udp"
				}
				for _, s := range rt.Seeds {
					for _, raw := range s.EffectiveAddrs() {
						u, uerr := model.NormalizeEndpointURL(raw, "tcp")
						if uerr != nil {
							continue
						}
						totalAddrs++
						if strings.EqualFold(u.Scheme, wantScheme) {
							matchedAddrs++
						}
					}
				}
				if totalAddrs > 0 && matchedAddrs == 0 {
					issues = append(issues, ValidationIssue{
						Severity: "warn",
						Field:    "controlLink.transport",
						Message:  fmt.Sprintf("controlLink.transport=%q filters out all %d configured seeds[] address(es); add a matching seed URL or relax controlLink.transport", effCL.Transport, totalAddrs),
					})
				}
			}
		}
	}
	for i := range rt.Exports {
		if rt.Exports[i].TransportPolicy != nil {
			if err := rt.Exports[i].TransportPolicy.Validate(); err != nil {
				issues = append(issues, ValidationIssue{
					Severity: "error",
					Field:    fmt.Sprintf("exports[%d].transportPolicy", i),
					Message:  err.Error(),
				})
			}
		}
	}
	if rt.Relay != nil {
		checkMuxProfile("relay.mux.profile", rt.Relay.Mux)
		if rt.Relay.TransportPolicy != "" {
			if _, err := model.NormalizeTransportRule(rt.Relay.TransportPolicy); err != nil {
				issues = append(issues, ValidationIssue{
					Severity: "error",
					Field:    "relay.transportPolicy",
					Message:  err.Error(),
				})
			}
		}
	}
	if mc != nil && mc.Cluster != nil && mc.Cluster.Tier == model.ClusterTierLeaf {
		if rt.Hop != nil && rt.Hop.Enable {
			issues = append(issues, ValidationIssue{
				Severity: "error",
				Field:    "hop.enable",
				Message:  "leaf tier peers cannot enable hop forwarding",
			})
		}
		if len(rt.ACLs) > 0 {
			issues = append(issues, ValidationIssue{
				Severity: "error",
				Field:    "acls",
				Message:  "leaf tier peers cannot author cluster ACL rules",
			})
		}
	}
	return issues
}

// ValidateClusterRuntimeConfig runs strict local validation plus remote CA cert authorization checks for hop.enable.
func (s *Session) ValidateClusterRuntimeConfig(ctx context.Context, rawYAML, managerConfigPath string) (ValidationResult, error) {
	res := ValidationResult{Issues: []ValidationIssue{}}
	if len(rawYAML) > maxConfigBytes {
		res.Issues = append(res.Issues, ValidationIssue{Severity: "error", Message: "runtime/cluster.yaml exceeds 4 MiB maximum size"})
		return res, nil
	}
	_, baseDir, mc, err := s.resolveRemoteClusterRuntimeTarget(ctx, managerConfigPath)
	if err != nil {
		return ValidationResult{}, err
	}

	localIssues := ValidateClusterRuntimeConfigLocal([]byte(rawYAML), mc)
	res.Issues = append(res.Issues, localIssues...)
	res.LocalOK = true
	for _, iss := range localIssues {
		if iss.Severity == "error" {
			res.LocalOK = false
			break
		}
	}

	// Cross-check CA certificate authorization against manager.yaml + candidate runtime/cluster.yaml.
	if res.LocalOK && mc != nil && mc.Cluster != nil && mc.Cluster.Enable {
		var rt model.ClusterRuntimeConfig
		if len(bytes.TrimSpace([]byte(rawYAML))) > 0 {
			_ = yaml.Unmarshal([]byte(rawYAML), &rt)
		}
		if mc.Identity != nil && strings.TrimSpace(mc.Identity.CertPath) != "" {
			certFull := strings.TrimSpace(mc.Identity.CertPath)
			if !strings.HasPrefix(certFull, "/") {
				certFull = path.Clean(path.Join(baseDir, certFull))
			}
			_, info := s.verifyRemoteCertPath(ctx, "identity.certPath", certFull, false)
			if info != nil && info.ClusterClaims != nil {
				authChk := verifyClusterCertAuthorization(mc.Cluster, &rt, info.ClusterClaims)
				if authChk.Status == "fail" {
					res.LocalOK = false
					msg := authChk.Summary
					if authChk.Detail != "" {
						msg = fmt.Sprintf("%s — %s", authChk.Summary, authChk.Detail)
					}
					res.Issues = append(res.Issues, ValidationIssue{Severity: "error", Field: "hop.enable", Message: msg})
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

	res.OK = res.LocalOK
	return res, nil
}

// SaveClusterRuntimeConfig validates, backs up, and atomically writes <localDir>/runtime/cluster.yaml over SSH.
func (s *Session) SaveClusterRuntimeConfig(ctx context.Context, rawYAML, managerConfigPath, expectedETag string, createBackup bool) (SaveResult, error) {
	rtPath, baseDir, mc, err := s.resolveRemoteClusterRuntimeTarget(ctx, managerConfigPath)
	if err != nil {
		return SaveResult{}, err
	}
	if len(rawYAML) > maxConfigBytes {
		return SaveResult{}, errors.New("runtime/cluster.yaml exceeds 4 MiB limit")
	}
	for _, iss := range ValidateClusterRuntimeConfigLocal([]byte(rawYAML), mc) {
		if iss.Severity == "error" {
			return SaveResult{}, fmt.Errorf("validation error (%s): %s", iss.Field, iss.Message)
		}
	}

	if strings.TrimSpace(expectedETag) != "" {
		cur, rerr := s.ReadClusterRuntimeConfig(ctx, managerConfigPath)
		if rerr == nil && cur.Exists && cur.ETag != expectedETag {
			return SaveResult{}, fmt.Errorf("remote runtime/cluster.yaml changed on disk (expected %s, current %s); reload before saving", expectedETag, cur.ETag)
		}
	}

	var backupPath string
	if createBackup {
		backupPath = fmt.Sprintf("%s.bak.%s", rtPath, time.Now().UTC().Format("20060102-150405"))
	}

	b64 := base64.StdEncoding.EncodeToString([]byte(rawYAML))
	rtDir := path.Dir(rtPath)
	var rb [4]byte
	_, _ = rand.Read(rb[:])
	tmpPath := fmt.Sprintf("%s/.cluster.yaml.tmp.%s", rtDir, hex.EncodeToString(rb[:]))

	var script strings.Builder
	fmt.Fprintf(&script, "set -e\nmkdir -p %s\n", shellQuote(rtDir))
	fmt.Fprintf(&script, "chown --reference=%s %s 2>/dev/null || true\n", shellQuote(baseDir), shellQuote(rtDir))
	fmt.Fprintf(&script, "base64 -d > %s\nchmod 600 %s\n", shellQuote(tmpPath), shellQuote(tmpPath))
	fmt.Fprintf(&script, "if [ -f %s ]; then\n", shellQuote(rtPath))
	if backupPath != "" {
		fmt.Fprintf(&script, "  cp -p %s %s\n", shellQuote(rtPath), shellQuote(backupPath))
	}
	fmt.Fprintf(&script, "  chown --reference=%s %s 2>/dev/null || true\n", shellQuote(rtPath), shellQuote(tmpPath))
	fmt.Fprintf(&script, "else\n  chown --reference=%s %s 2>/dev/null || true\nfi\n", shellQuote(baseDir), shellQuote(tmpPath))
	fmt.Fprintf(&script, "mv -f %s %s\n", shellQuote(tmpPath), shellQuote(rtPath))

	_, stderr, code, err := s.Run(ctx, script.String(), []byte(b64), s.cfg.UseSudo)
	if err != nil {
		return SaveResult{}, fmt.Errorf("write %s: %w", rtPath, err)
	}
	if code != 0 {
		return SaveResult{}, fmt.Errorf("write %s failed (exit %d): %s", rtPath, code, strings.TrimSpace(stderr))
	}

	_, _, backups := s.inspectConfigPath(ctx, rtPath)
	return SaveResult{
		OK:         true,
		ConfigPath: rtPath,
		ETag:       computeETag([]byte(rawYAML)),
		BackupPath: backupPath,
		Backups:    backups,
	}, nil
}
