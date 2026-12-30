package sshops

import (
	"context"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/peakedshout/Nexxara-core/pkg/model"
	"github.com/peakedshout/Nexxara-core/pkg/transport/identity"
)

// VerifyCheck represents one live effectiveness check item on the remote node.
type VerifyCheck struct {
	ID       string `json:"id"`
	Category string `json:"category"` // service | config | port | api | cert
	Label    string `json:"label"`
	Status   string `json:"status"` // pass | warn | fail
	Summary  string `json:"summary"`
	Detail   string `json:"detail,omitempty"`
}

// VerifyReport aggregates live configuration effectiveness checks against the running remote node.
type VerifyReport struct {
	OK        bool          `json:"ok"`
	Passed    int           `json:"passed"`
	Warnings  int           `json:"warnings"`
	Failed    int           `json:"failed"`
	CheckedAt string        `json:"checkedAt"`
	Checks    []VerifyCheck `json:"checks"`
}

// VerifyEffective verifies whether the saved manager.yaml is actually in effect on the remote machine:
// 1) systemd service active & started AFTER manager.yaml's last mtime,
// 2) systemd ExecStart -c path matches the edited manager.yaml,
// 3) configured TCP/UDP ports are actually listening,
// 4) management API responds live over SSH loopback tunnel,
// 5) referenced certificate/key files exist, have safe key permissions, and are not expired.
func (s *Session) VerifyEffective(ctx context.Context, serviceName, configPath string) (VerifyReport, error) {
	cfgPath, err := validateRemoteConfigPath(configPath)
	if err != nil {
		return VerifyReport{}, err
	}
	svc := strings.TrimSpace(serviceName)
	if svc == "" {
		svc = s.cfg.ServiceName
	}
	if !serviceNameRe.MatchString(svc) {
		return VerifyReport{}, fmt.Errorf("invalid service name %q", svc)
	}

	report := VerifyReport{
		CheckedAt: time.Now().UTC().Format(time.RFC3339),
		Checks:    make([]VerifyCheck, 0, 8),
	}
	add := func(c VerifyCheck) {
		report.Checks = append(report.Checks, c)
		switch c.Status {
		case "pass":
			report.Passed++
		case "warn":
			report.Warnings++
		case "fail":
			report.Failed++
		}
	}

	// Read current manager.yaml from remote disk.
	cfgResp, err := s.ReadManagerConfig(ctx, cfgPath)
	if err != nil {
		add(VerifyCheck{
			ID:       "config_read",
			Category: "config",
			Label:    "manager.yaml",
			Status:   "fail",
			Summary:  "Failed to read remote manager.yaml",
			Detail:   err.Error(),
		})
		report.OK = false
		return report, nil
	}
	if !cfgResp.Exists || cfgResp.Config == nil {
		add(VerifyCheck{
			ID:       "config_read",
			Category: "config",
			Label:    "manager.yaml",
			Status:   "fail",
			Summary:  "Remote manager.yaml does not exist or failed YAML parse",
			Detail:   cfgPath,
		})
		report.OK = false
		return report, nil
	}
	mc := cfgResp.Config

	// 1 & 2: Gather systemd status, ActiveEnterTimestamp, ExecStart, config mtime, and listening sockets in one SSH round-trip.
	qSvc := shellQuote(svc)
	qCfg := shellQuote(cfgPath)
	sysScript := fmt.Sprintf(`
printf 'CFG_MTIME=%%s\n' "$(stat -c '%%Y' %s 2>/dev/null || echo 0)"
if command -v systemctl >/dev/null 2>&1; then
  printf 'HAS_SYSTEMD=1\n'
  printf 'SVC_ACTIVE=%%s\n' "$(systemctl is-active %s 2>/dev/null || true)"
  printf 'SVC_ENTER_US=%%s\n' "$(systemctl show -p ActiveEnterTimestampMonotonic --value %s 2>/dev/null || echo 0)"
  printf 'SVC_ENTER_EPOCH=%%s\n' "$(date -d "$(systemctl show -p ActiveEnterTimestamp --value %s 2>/dev/null)" +%%s 2>/dev/null || echo 0)"
  printf 'EXEC_START=%%s\n' "$(systemctl cat %s 2>/dev/null | grep -E '^[[:space:]]*ExecStart=' | head -n 1 || true)"
else
  printf 'HAS_SYSTEMD=0\n'
fi
printf '__TCP_LISTEN__\n'
ss -tlnH 2>/dev/null || netstat -tln 2>/dev/null || true
printf '__UDP_LISTEN__\n'
ss -ulnH 2>/dev/null || netstat -uln 2>/dev/null || true
`, qCfg, qSvc, qSvc, qSvc, qSvc)

	rawSys, _, _, _ := s.Run(ctx, sysScript, nil, s.cfg.UseSudo)
	sysPart, tcpPart, udpPart := splitVerifySections(rawSys)
	kv := parseKVLines(sysPart)

	// Check 1: Service status & mtime freshness
	if kv["HAS_SYSTEMD"] == "1" {
		active := kv["SVC_ACTIVE"]
		cfgMtime, _ := strconv.ParseInt(kv["CFG_MTIME"], 10, 64)
		svcEpoch, _ := strconv.ParseInt(kv["SVC_ENTER_EPOCH"], 10, 64)
		switch {
		case active != "active":
			add(VerifyCheck{
				ID:       "service_active",
				Category: "service",
				Label:    fmt.Sprintf("Systemd (%s)", svc),
				Status:   "fail",
				Summary:  fmt.Sprintf("Service state is %q (expected active)", active),
			})
		case cfgMtime > 0 && svcEpoch > 0 && cfgMtime > svcEpoch:
			add(VerifyCheck{
				ID:       "service_active",
				Category: "service",
				Label:    fmt.Sprintf("Systemd (%s)", svc),
				Status:   "warn",
				Summary:  "manager.yaml was modified after service last started — restart required",
				Detail:   fmt.Sprintf("config mtime=%s, service started=%s", time.Unix(cfgMtime, 0).UTC().Format(time.RFC3339), time.Unix(svcEpoch, 0).UTC().Format(time.RFC3339)),
			})
		default:
			add(VerifyCheck{
				ID:       "service_active",
				Category: "service",
				Label:    fmt.Sprintf("Systemd (%s)", svc),
				Status:   "pass",
				Summary:  "Service is active and loaded after latest config edit",
			})
		}

		// Check 2: ExecStart -c path consistency
		if m := execConfigFlagRe.FindStringSubmatch(kv["EXEC_START"]); len(m) == 2 {
			loaded := path.Clean(strings.Trim(m[1], `"'`))
			if loaded == cfgPath {
				add(VerifyCheck{
					ID:       "config_path_match",
					Category: "config",
					Label:    "Config Path",
					Status:   "pass",
					Summary:  fmt.Sprintf("Service loads %s", loaded),
				})
			} else {
				add(VerifyCheck{
					ID:       "config_path_match",
					Category: "config",
					Label:    "Config Path",
					Status:   "warn",
					Summary:  fmt.Sprintf("Service ExecStart uses %s, not %s", loaded, cfgPath),
					Detail:   kv["EXEC_START"],
				})
			}
		}
	}

	// Check 3: Expected TCP/UDP ports listening
	checkPort := func(id, label, proto, addr string) {
		port := extractPort(addr)
		if port == "" || port == "0" {
			return
		}
		haystack := tcpPart
		if proto == "udp" {
			haystack = udpPart
		}
		if portListeningInOutput(haystack, port) {
			add(VerifyCheck{
				ID:       id,
				Category: "port",
				Label:    label,
				Status:   "pass",
				Summary:  fmt.Sprintf("%s :%s is listening", strings.ToUpper(proto), port),
				Detail:   addr,
			})
		} else {
			add(VerifyCheck{
				ID:       id,
				Category: "port",
				Label:    label,
				Status:   "fail",
				Summary:  fmt.Sprintf("%s :%s is NOT listening", strings.ToUpper(proto), port),
				Detail:   addr,
			})
		}
	}

	apiAddr := model.DefaultAPIListenAddr
	if mc.API != nil && strings.TrimSpace(mc.API.ListenAddr) != "" {
		apiAddr = strings.TrimSpace(mc.API.ListenAddr)
	}
	checkPort("port_api", "API Port", "tcp", apiAddr)

	baseDir := resolveRemoteBaseDir(cfgPath, mc.LocalDir)
	clusterRT := cfgResp.ClusterRuntime

	isOutboundOnly := clusterRT != nil && strings.EqualFold(strings.TrimSpace(clusterRT.Reachability), "outbound_only")
	if mc.Cluster != nil && mc.Cluster.Enable && !isOutboundOnly && mc.Cluster.Tier != model.ClusterTierLeaf {
		eps, lastHost, rerr := mc.Cluster.ResolvedListenEndpoints()
		if rerr != nil {
			add(VerifyCheck{
				ID:       "cluster_listen_parse",
				Category: "config",
				Label:    "Cluster Listen",
				Status:   "fail",
				Summary:  "Invalid cluster.listen URL configuration",
				Detail:   rerr.Error(),
			})
		} else {
			for i, ep := range eps {
				proto := "tcp"
				if ep.Listen.Scheme == "udp" {
					proto = "udp"
				}
				label := "Cluster Port"
				if len(eps) > 1 {
					label = fmt.Sprintf("Cluster Port #%d (%s)", i+1, strings.ToUpper(ep.Listen.Scheme))
				}
				checkPort(fmt.Sprintf("port_cluster_%d", i), label, proto, ep.Listen.HostPort())
			}
			if mc.Cluster.Capabilities != nil {
				if sig := mc.Cluster.Capabilities.Signal; sig != nil && sig.Enable && len(sig.AuxProbe) > 0 {
					if auxEps, _, aerr := model.ResolveListenEndpoints(sig.AuxProbe, lastHost); aerr == nil {
						for i, ep := range auxEps {
							proto := "tcp"
							if ep.Listen.Scheme == "udp" {
								proto = "udp"
							}
							checkPort(fmt.Sprintf("port_aux_probe_%d", i), fmt.Sprintf("Aux Probe #%d", i+1), proto, ep.Listen.HostPort())
						}
					}
				}
				if rel := mc.Cluster.Capabilities.Relay; rel != nil && rel.Enable && len(rel.Listen) > 0 {
					if relEps, _, aerr := model.ResolveListenEndpoints(rel.Listen, lastHost); aerr == nil {
						for i, ep := range relEps {
							proto := "tcp"
							if ep.Listen.Scheme == "udp" {
								proto = "udp"
							}
							checkPort(fmt.Sprintf("port_relay_%d", i), fmt.Sprintf("Relay Port #%d", i+1), proto, ep.Listen.HostPort())
						}
					}
				}
			}
		}
	}

	// Check 4: Live HTTP/HTTPS probe of management API via SSH loopback tunnel
	dialAddr := normalizeLoopbackDialAddr(apiAddr)
	scheme := "http"
	if mc.API != nil && mc.API.TLS {
		scheme = "https"
	}
	add(s.probeRemoteAPI(ctx, scheme, dialAddr))

	// Check 5: Referenced cert/key files existence, permissions & expiry
	certRefs := collectReferencedCertPaths(mc)
	var nodeCertInfo *RemoteCertInfo
	for _, ref := range certRefs {
		full := ref.Path
		if !strings.HasPrefix(full, "/") {
			full = path.Clean(path.Join(baseDir, full))
		}
		chk, info := s.verifyRemoteCertPath(ctx, ref.Field, full, ref.IsKey)
		add(chk)
		if ref.Field == "identity.certPath" && info != nil {
			nodeCertInfo = info
		}
	}

	// Check 6: Cluster CA certificate authorization (Tier & Infra must authorize manager.yaml + runtime/cluster.yaml)
	if mc.Cluster != nil && mc.Cluster.Enable && nodeCertInfo != nil && nodeCertInfo.ClusterClaims != nil {
		add(verifyClusterCertAuthorization(mc.Cluster, clusterRT, nodeCertInfo.ClusterClaims))
	}

	report.OK = report.Failed == 0
	return report, nil
}

type certRef struct {
	Field string
	Path  string
	IsKey bool
}

func collectReferencedCertPaths(mc *model.ManagerConfig) []certRef {
	var refs []certRef
	add := func(field, p string, isKey bool) {
		p = strings.TrimSpace(p)
		if p != "" {
			refs = append(refs, certRef{Field: field, Path: p, IsKey: isKey})
		}
	}
	if mc.Identity != nil {
		add("identity.caCertPath", mc.Identity.CACertPath, false)
		add("identity.certPath", mc.Identity.CertPath, false)
		add("identity.keyPath", mc.Identity.KeyPath, true)
		add("identity.caKeyPath", mc.Identity.CAKeyPath, true)
	}
	if mc.API != nil && mc.API.TLS {
		add("api.certFile", mc.API.CertFile, false)
		add("api.keyFile", mc.API.KeyFile, true)
	}
	return refs
}

func (s *Session) verifyRemoteCertPath(ctx context.Context, field, fullPath string, isKey bool) (VerifyCheck, *RemoteCertInfo) {
	q := shellQuote(fullPath)
	out, _, code, err := s.Run(ctx, fmt.Sprintf("if [ -f %s ]; then stat -c '%%a' %s 2>/dev/null || echo 600; else exit 2; fi", q, q), nil, s.cfg.UseSudo)
	if err != nil || code != 0 {
		return VerifyCheck{
			ID:       "cert_" + field,
			Category: "cert",
			Label:    field,
			Status:   "fail",
			Summary:  "Referenced file does not exist on remote host",
			Detail:   fullPath,
		}, nil
	}
	mode := strings.TrimSpace(out)
	if isKey {
		// Validate node key format for identity.keyPath (Core expects 64-char hex Ed25519 seed, not PEM).
		if field == "identity.keyPath" {
			rawKey, _, rcode, rerr := s.Run(ctx, "cat -- "+q, nil, s.cfg.UseSudo)
			if rerr == nil && rcode == 0 {
				trimmed := strings.TrimSpace(rawKey)
				if strings.HasPrefix(trimmed, "-----BEGIN") {
					return VerifyCheck{
						ID:       "cert_" + field,
						Category: "cert",
						Label:    field,
						Status:   "fail",
						Summary:  "Key file is PEM, but Core expects 64-char hex Ed25519 seed (regenerate in Cluster PKI)",
						Detail:   fullPath,
					}, nil
				}
				if dec, derr := hex.DecodeString(trimmed); derr != nil || len(dec) != 32 {
					return VerifyCheck{
						ID:       "cert_" + field,
						Category: "cert",
						Label:    field,
						Status:   "fail",
						Summary:  "Invalid Ed25519 hex seed key file (expected 64 hex chars)",
						Detail:   fullPath,
					}, nil
				}
			}
		}
		if mode != "" && mode != "600" && mode != "400" && mode != "640" {
			return VerifyCheck{
				ID:       "cert_" + field,
				Category: "cert",
				Label:    field,
				Status:   "warn",
				Summary:  fmt.Sprintf("Private key exists but mode is %s (recommend 600)", mode),
				Detail:   fullPath,
			}, nil
		}
		return VerifyCheck{
			ID:       "cert_" + field,
			Category: "cert",
			Label:    field,
			Status:   "pass",
			Summary:  fmt.Sprintf("Private key present (mode %s)", mode),
			Detail:   fullPath,
		}, nil
	}

	raw, _, rcode, rerr := s.Run(ctx, "cat -- "+q, nil, s.cfg.UseSudo)
	if rerr != nil || rcode != 0 {
		return VerifyCheck{
			ID:       "cert_" + field,
			Category: "cert",
			Label:    field,
			Status:   "fail",
			Summary:  "Certificate file unreadable",
			Detail:   fullPath,
		}, nil
	}
	info := RemoteCertInfo{Name: path.Base(fullPath)}
	populateCertMetadata(&info, []byte(raw))
	if info.SHA256 == "" {
		return VerifyCheck{
			ID:       "cert_" + field,
			Category: "cert",
			Label:    field,
			Status:   "fail",
			Summary:  "File is not a valid PEM X.509 certificate",
			Detail:   fullPath,
		}, nil
	}
	if info.Expired {
		return VerifyCheck{
			ID:       "cert_" + field,
			Category: "cert",
			Label:    field,
			Status:   "fail",
			Summary:  fmt.Sprintf("Certificate EXPIRED on %s", info.NotAfter),
			Detail:   fullPath,
		}, &info
	}
	if info.DaysLeft <= 14 {
		return VerifyCheck{
			ID:       "cert_" + field,
			Category: "cert",
			Label:    field,
			Status:   "warn",
			Summary:  fmt.Sprintf("Certificate expires in %d days (%s)", info.DaysLeft, info.NotAfter),
			Detail:   fullPath,
		}, &info
	}
	return VerifyCheck{
		ID:       "cert_" + field,
		Category: "cert",
		Label:    field,
		Status:   "pass",
		Summary:  fmt.Sprintf("Valid certificate (%d days left)", info.DaysLeft),
		Detail:   fmt.Sprintf("%s · %s", fullPath, info.Subject),
	}, &info
}

// verifyClusterCertAuthorization checks that the CA-signed node certificate's Tier and Infra claims
// authorize the cluster.tier, cluster.capabilities.{signal,relay} in manager.yaml and hop.enable in
// runtime/cluster.yaml — matching Core's CRDT RouteTable.Merge CA enforcement.
func verifyClusterCertAuthorization(cl *model.ClusterConfig, rt *model.ClusterRuntimeConfig, claims *identity.NodeCertClaims) VerifyCheck {
	effectiveTier := claims.Tier
	if effectiveTier == "" {
		effectiveTier = string(cl.Tier)
	}
	normTier, err := identity.NormalizeTier(effectiveTier)
	if err != nil {
		normTier = identity.TierMember
	}

	var requiredInfra []string
	if normTier != identity.TierLeaf {
		if cl.Capabilities != nil {
			if cl.Capabilities.Signal != nil && cl.Capabilities.Signal.Enable {
				requiredInfra = append(requiredInfra, model.ClusterInfraSignal)
			}
			if cl.Capabilities.Relay != nil && cl.Capabilities.Relay.Enable {
				requiredInfra = append(requiredInfra, model.ClusterInfraRelay)
			}
		}
		if rt != nil && rt.Hop != nil && rt.Hop.Enable {
			requiredInfra = append(requiredInfra, model.ClusterInfraHop)
		}
	}
	normReq, nerr := identity.NormalizeInfra(normTier, requiredInfra)
	if nerr != nil {
		return VerifyCheck{
			ID:       "cert_cluster_authz",
			Category: "cert",
			Label:    "Cluster Cert Authz",
			Status:   "fail",
			Summary:  fmt.Sprintf("Invalid cluster infra for cert tier %q: %v", normTier, nerr),
			Detail:   fmt.Sprintf("cert tier=%s infra=%v", claims.Tier, claims.Infra),
		}
	}

	var missing []string
	for _, capName := range normReq {
		if !claims.HasInfra(capName) {
			missing = append(missing, capName)
		}
	}
	if len(missing) > 0 {
		return VerifyCheck{
			ID:       "cert_cluster_authz",
			Category: "cert",
			Label:    "Cluster Cert Authz",
			Status:   "fail",
			Summary:  fmt.Sprintf("Node cert missing CA-authorized infra [%s]; Core will reject RouteRecord on startup", strings.Join(missing, ", ")),
			Detail:   fmt.Sprintf("cert tier=%s infra=%v; manager.yaml requires %v — re-issue node cert with matching infra", claims.Tier, claims.Infra, normReq),
		}
	}

	cfgTier := strings.ToLower(strings.TrimSpace(string(cl.Tier)))
	if cfgTier != "" && !strings.EqualFold(claims.Tier, cfgTier) {
		return VerifyCheck{
			ID:       "cert_cluster_authz",
			Category: "cert",
			Label:    "Cluster Cert Authz",
			Status:   "warn",
			Summary:  fmt.Sprintf("manager.yaml tier=%q differs from cert tier=%q (Core enforces cert tier)", cfgTier, claims.Tier),
			Detail:   fmt.Sprintf("cert peerId=%s tier=%s infra=%v", claims.PeerID, claims.Tier, claims.Infra),
		}
	}

	return VerifyCheck{
		ID:       "cert_cluster_authz",
		Category: "cert",
		Label:    "Cluster Cert Authz",
		Status:   "pass",
		Summary:  fmt.Sprintf("Cert authorizes tier=%s, infra=%v", claims.Tier, claims.Infra),
		Detail:   fmt.Sprintf("peerId=%s", claims.PeerID),
	}
}

func (s *Session) probeRemoteAPI(ctx context.Context, scheme, dialAddr string) VerifyCheck {
	cli := &http.Client{
		Timeout: 4 * time.Second,
		Transport: &http.Transport{
			DialContext: s.DialContext,
			TLSClientConfig: &tls.Config{
				MinVersion:         tls.VersionTLS12,
				InsecureSkipVerify: true, // Loopback probe strictly over authenticated SSH tunnel
			},
		},
	}
	defer cli.CloseIdleConnections()

	target := fmt.Sprintf("%s://%s/api/v1/info", scheme, dialAddr)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return VerifyCheck{ID: "api_probe", Category: "api", Label: "API Probe", Status: "fail", Summary: err.Error()}
	}
	resp, err := cli.Do(req)
	if err != nil {
		return VerifyCheck{
			ID:       "api_probe",
			Category: "api",
			Label:    "API Probe",
			Status:   "fail",
			Summary:  fmt.Sprintf("Cannot reach %s over SSH loopback", target),
			Detail:   err.Error(),
		}
	}
	defer func() { _ = resp.Body.Close() }()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<10))

	if resp.StatusCode == http.StatusUnauthorized {
		return VerifyCheck{
			ID:       "api_probe",
			Category: "api",
			Label:    "API Probe",
			Status:   "pass",
			Summary:  fmt.Sprintf("%s reachable (401 auth enforced)", target),
		}
	}
	if resp.StatusCode == http.StatusOK {
		var info struct {
			Version string `json:"version"`
			PeerID  string `json:"peerId"`
		}
		_ = json.Unmarshal(body, &info)
		summary := fmt.Sprintf("%s reachable (200 OK)", target)
		if info.Version != "" {
			summary = fmt.Sprintf("%s OK (%s)", target, info.Version)
		}
		return VerifyCheck{
			ID:       "api_probe",
			Category: "api",
			Label:    "API Probe",
			Status:   "pass",
			Summary:  summary,
			Detail:   info.PeerID,
		}
	}
	return VerifyCheck{
		ID:       "api_probe",
		Category: "api",
		Label:    "API Probe",
		Status:   "warn",
		Summary:  fmt.Sprintf("%s returned HTTP %d", target, resp.StatusCode),
		Detail:   strings.TrimSpace(string(body)),
	}
}

func splitVerifySections(raw string) (sysPart, tcpPart, udpPart string) {
	p1 := strings.SplitN(raw, "__TCP_LISTEN__", 2)
	sysPart = p1[0]
	if len(p1) < 2 {
		return sysPart, "", ""
	}
	p2 := strings.SplitN(p1[1], "__UDP_LISTEN__", 2)
	tcpPart = p2[0]
	if len(p2) == 2 {
		udpPart = p2[1]
	}
	return sysPart, tcpPart, udpPart
}

func extractPort(addr string) string {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return ""
	}
	if strings.HasPrefix(addr, ":") {
		return strings.TrimPrefix(addr, ":")
	}
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return ""
	}
	return port
}

func normalizeLoopbackDialAddr(addr string) string {
	addr = strings.TrimSpace(addr)
	if strings.HasPrefix(addr, ":") {
		return "127.0.0.1" + addr
	}
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return addr
	}
	if host == "" || host == "0.0.0.0" || host == "::" {
		return net.JoinHostPort("127.0.0.1", port)
	}
	return addr
}

func resolveRemoteBaseDir(cfgPath, localDir string) string {
	cfgDir := path.Dir(cfgPath)
	ld := strings.TrimSpace(localDir)
	if ld == "" || ld == "." {
		return cfgDir
	}
	if !strings.HasPrefix(ld, "/") {
		return path.Clean(path.Join(cfgDir, ld))
	}
	return path.Clean(ld)
}

func portListeningInOutput(out, port string) bool {
	suffix := ":" + port
	for _, line := range strings.Split(out, "\n") {
		for _, tok := range strings.Fields(line) {
			if strings.HasSuffix(tok, suffix) {
				return true
			}
		}
	}
	return false
}
