package sshops

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/peakedshout/Nexxara-core/pkg/transport/identity"
)

var safeCertFileRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$`)

// RemoteCertInfo describes one certificate/key/CRL file inside the remote node's certs/ directory.
type RemoteCertInfo struct {
	Name          string                   `json:"name"`
	RelPath       string                   `json:"relPath"`
	FullPath      string                   `json:"fullPath"`
	Kind          string                   `json:"kind"` // cert | key | crl | other
	Size          int64                    `json:"size"`
	Mode          string                   `json:"mode,omitempty"`
	Subject       string                   `json:"subject,omitempty"`
	Issuer        string                   `json:"issuer,omitempty"`
	DNSNames      []string                 `json:"dnsNames,omitempty"`
	IPAddresses   []string                 `json:"ipAddresses,omitempty"`
	NotBefore     string                   `json:"notBefore,omitempty"`
	NotAfter      string                   `json:"notAfter,omitempty"`
	DaysLeft      int                      `json:"daysLeft,omitempty"`
	Expired       bool                     `json:"expired,omitempty"`
	SHA256        string                   `json:"sha256,omitempty"`
	IsCA          bool                     `json:"isCa,omitempty"`
	ClusterClaims *identity.NodeCertClaims `json:"clusterClaims,omitempty"`
}

// CertUploadFile is one in-memory file payload uploaded directly to the remote node (never touching local disk).
type CertUploadFile struct {
	Name    string `json:"name"`
	Content string `json:"content"`
	IsKey   bool   `json:"isKey,omitempty"`
}

// CertUploadResult returns paths & parsed metadata after direct-to-remote upload.
type CertUploadResult struct {
	OK    bool             `json:"ok"`
	Files []RemoteCertInfo `json:"files"`
}

// GenerateTLSRequest configures in-memory generation of a self-signed HTTPS TLS cert/key directly onto the remote host.
type GenerateTLSRequest struct {
	ConfigPath string   `json:"configPath"`
	Name       string   `json:"name,omitempty"` // default "api"
	Hosts      []string `json:"hosts,omitempty"`
	ValidDays  int      `json:"validDays,omitempty"`
}

// GenerateTLSResult returns remote relative paths and parsed certificate info.
type GenerateTLSResult struct {
	OK          bool           `json:"ok"`
	CertRelPath string         `json:"certRelPath"`
	KeyRelPath  string         `json:"keyRelPath"`
	Cert        RemoteCertInfo `json:"cert"`
}

// GenerateClusterPKIRequest configures in-memory generation of a Nexxara Cluster CA + signed node identity cert/key,
// OR signing a new node certificate using an existing Cluster CA (caCertPem + caKeyPem provided in memory).
type GenerateClusterPKIRequest struct {
	ConfigPath string   `json:"configPath"`
	ClusterID  string   `json:"clusterId,omitempty"`
	NodeName   string   `json:"nodeName,omitempty"`
	Tier       string   `json:"tier,omitempty"` // seed | member | leaf
	Infra      []string `json:"infra,omitempty"`
	ValidDays  int      `json:"validDays,omitempty"`
	SaveCAKey  bool     `json:"saveCaKey,omitempty"` // default false: keep CA private key offline
	CACertPEM  string   `json:"caCertPem,omitempty"` // optional: existing CA public certificate PEM
	CAKeyPEM   string   `json:"caKeyPem,omitempty"`  // optional: existing CA private key PEM (never written to remote unless SaveCAKey=true)
}

// GenerateClusterPKIResult returns the remote paths written plus CA cert/key PEM for offline backup & future node signing.
type GenerateClusterPKIResult struct {
	OK             bool           `json:"ok"`
	UsedExistingCA bool           `json:"usedExistingCa"`
	ClusterID      string         `json:"clusterId"`
	CACertPath     string         `json:"caCertPath"`
	CertRelPath    string         `json:"certRelPath"`
	KeyRelPath     string         `json:"keyRelPath"`
	CAKeyRel       string         `json:"caKeyRelPath,omitempty"`
	CACertPEM      string         `json:"caCertPem,omitempty"`
	CAKeyPEM       string         `json:"caKeyPem,omitempty"`
	NodeCert       RemoteCertInfo `json:"nodeCert"`
	PeerID         string         `json:"peerId"`
}

// ListRemoteCerts inspects `<configDir>/certs/` on the remote host without writing anything locally.
func (s *Session) ListRemoteCerts(ctx context.Context, configPath string) ([]RemoteCertInfo, error) {
	cfgPath, err := validateRemoteConfigPath(configPath)
	if err != nil {
		return nil, err
	}
	certsDir := path.Join(path.Dir(cfgPath), "certs")
	script := fmt.Sprintf(`
DIR=%s
if [ ! -d "$DIR" ]; then exit 0; fi
for f in "$DIR"/*; do
  [ -f "$f" ] || continue
  NAME="$(basename "$f")"
  SIZE="$(wc -c < "$f" 2>/dev/null | tr -d ' ')"
  MODE="$(stat -c '%%a' "$f" 2>/dev/null || ls -ld "$f" | awk '{print $1}')"
  printf 'FILE\t%%s\t%%s\t%%s\n' "$NAME" "$SIZE" "$MODE"
done
`, shellQuote(certsDir))
	out, stderr, code, err := s.Run(ctx, script, nil, s.cfg.UseSudo)
	if err != nil {
		return nil, err
	}
	if code != 0 {
		return nil, fmt.Errorf("list remote certs failed (exit %d): %s", code, strings.TrimSpace(stderr))
	}

	var items []RemoteCertInfo
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if !strings.HasPrefix(line, "FILE\t") {
			continue
		}
		parts := strings.Split(line, "\t")
		if len(parts) < 4 {
			continue
		}
		name := strings.TrimSpace(parts[1])
		if !safeCertFileRe.MatchString(name) {
			continue
		}
		sz, _ := strconv.ParseInt(strings.TrimSpace(parts[2]), 10, 64)
		mode := strings.TrimSpace(parts[3])
		full := path.Join(certsDir, name)
		item := RemoteCertInfo{
			Name:     name,
			RelPath:  "certs/" + name,
			FullPath: full,
			Kind:     classifyCertFilename(name),
			Size:     sz,
			Mode:     mode,
		}
		if item.Kind == "cert" && sz > 0 && sz <= 128<<10 {
			if raw, _, rcode, rerr := s.Run(ctx, "cat -- "+shellQuote(full), nil, s.cfg.UseSudo); rerr == nil && rcode == 0 {
				populateCertMetadata(&item, []byte(raw))
			}
		}
		items = append(items, item)
	}
	sort.Slice(items, func(i, j int) bool { return items[i].Name < items[j].Name })
	return items, nil
}

// UploadRemoteCerts writes in-memory PEM/JSON cert material directly to `<configDir>/certs/` on the remote host.
// Zero bytes are ever persisted on the local Nexxara-W disk.
func (s *Session) UploadRemoteCerts(ctx context.Context, configPath string, files []CertUploadFile) (CertUploadResult, error) {
	cfgPath, err := validateRemoteConfigPath(configPath)
	if err != nil {
		return CertUploadResult{}, err
	}
	if len(files) == 0 {
		return CertUploadResult{}, errors.New("at least one certificate or key file is required")
	}
	if len(files) > 8 {
		return CertUploadResult{}, errors.New("too many files in a single upload (max 8)")
	}
	cfgDir := path.Dir(cfgPath)
	certsDir := path.Join(cfgDir, "certs")

	var out []RemoteCertInfo
	for _, f := range files {
		name := strings.TrimSpace(f.Name)
		if !safeCertFileRe.MatchString(name) {
			return CertUploadResult{}, fmt.Errorf("invalid filename %q (use letters, digits, ., _, -)", name)
		}
		raw := []byte(strings.TrimSpace(f.Content) + "\n")
		if len(raw) <= 1 || len(raw) > 256<<10 {
			return CertUploadResult{}, fmt.Errorf("file %q is empty or exceeds 256 KiB", name)
		}
		isKey := f.IsKey || classifyCertFilename(name) == "key" || strings.Contains(f.Content, "PRIVATE KEY")
		mode := "644"
		if isKey {
			mode = "600"
		}
		if err := s.writeRemoteCertFile(ctx, cfgDir, certsDir, name, raw, mode); err != nil {
			return CertUploadResult{}, err
		}
		info := RemoteCertInfo{
			Name:     name,
			RelPath:  "certs/" + name,
			FullPath: path.Join(certsDir, name),
			Kind:     classifyCertFilename(name),
			Size:     int64(len(raw)),
			Mode:     mode,
		}
		if isKey {
			info.Kind = "key"
		} else {
			populateCertMetadata(&info, raw)
		}
		out = append(out, info)
	}
	return CertUploadResult{OK: true, Files: out}, nil
}

// GenerateRemoteTLS generates an ECDSA P-256 self-signed TLS cert/key in RAM and writes it directly to remote certs/.
func (s *Session) GenerateRemoteTLS(ctx context.Context, req GenerateTLSRequest) (GenerateTLSResult, error) {
	cfgPath, err := validateRemoteConfigPath(req.ConfigPath)
	if err != nil {
		return GenerateTLSResult{}, err
	}
	baseName := strings.TrimSpace(req.Name)
	if baseName == "" {
		baseName = "api"
	}
	baseName = strings.TrimSuffix(strings.TrimSuffix(baseName, ".crt"), ".pem")
	if !safeCertFileRe.MatchString(baseName + ".crt") {
		return GenerateTLSResult{}, fmt.Errorf("invalid cert base name %q", baseName)
	}
	validDays := req.ValidDays
	if validDays <= 0 {
		validDays = 365
	}
	if validDays > 3650 {
		validDays = 3650
	}

	hosts := make([]string, 0, len(req.Hosts)+3)
	seen := make(map[string]bool)
	addHost := func(h string) {
		h = strings.TrimSpace(h)
		if h == "" || seen[h] {
			return
		}
		seen[h] = true
		hosts = append(hosts, h)
	}
	for _, h := range req.Hosts {
		addHost(h)
	}
	if len(hosts) == 0 {
		addHost(s.cfg.Host)
		addHost("127.0.0.1")
		addHost("localhost")
	}

	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return GenerateTLSResult{}, err
	}
	serialLimit := new(big.Int).Lsh(big.NewInt(1), 128)
	serial, err := rand.Int(rand.Reader, serialLimit)
	if err != nil {
		return GenerateTLSResult{}, err
	}
	now := time.Now().UTC()
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject: pkix.Name{
			CommonName:   hosts[0],
			Organization: []string{"Nexxara Node"},
		},
		NotBefore:             now.Add(-5 * time.Minute),
		NotAfter:              now.Add(time.Duration(validDays) * 24 * time.Hour),
		KeyUsage:              x509.KeyUsageKeyEncipherment | x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
	}
	for _, h := range hosts {
		if ip := net.ParseIP(h); ip != nil {
			tmpl.IPAddresses = append(tmpl.IPAddresses, ip)
		} else {
			tmpl.DNSNames = append(tmpl.DNSNames, h)
		}
	}

	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		return GenerateTLSResult{}, err
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyDER, err := x509.MarshalPKCS8PrivateKey(priv)
	if err != nil {
		return GenerateTLSResult{}, err
	}
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER})

	cfgDir := path.Dir(cfgPath)
	certsDir := path.Join(cfgDir, "certs")
	certName := baseName + ".crt"
	keyName := baseName + ".key"
	if err := s.writeRemoteCertFile(ctx, cfgDir, certsDir, certName, certPEM, "644"); err != nil {
		return GenerateTLSResult{}, err
	}
	if err := s.writeRemoteCertFile(ctx, cfgDir, certsDir, keyName, keyPEM, "600"); err != nil {
		return GenerateTLSResult{}, err
	}

	info := RemoteCertInfo{
		Name:     certName,
		RelPath:  "certs/" + certName,
		FullPath: path.Join(certsDir, certName),
		Kind:     "cert",
		Size:     int64(len(certPEM)),
		Mode:     "644",
	}
	populateCertMetadata(&info, certPEM)
	return GenerateTLSResult{
		OK:          true,
		CertRelPath: "certs/" + certName,
		KeyRelPath:  "certs/" + keyName,
		Cert:        info,
	}, nil
}

// GenerateRemoteClusterPKI generates a new Nexxara Cluster Root CA (or loads an existing CA PEM pair in RAM),
// signs a fresh Ed25519 node cert/key using Core's official identity PKI signer, and writes them directly to remote certs/.
func (s *Session) GenerateRemoteClusterPKI(ctx context.Context, req GenerateClusterPKIRequest) (GenerateClusterPKIResult, error) {
	cfgPath, err := validateRemoteConfigPath(req.ConfigPath)
	if err != nil {
		return GenerateClusterPKIResult{}, err
	}
	nodeName := strings.TrimSpace(req.NodeName)
	if nodeName == "" {
		nodeName = "node-01"
	}
	safeNode := sanitizeSlug(nodeName)
	if safeNode == "" {
		safeNode = "peer"
	}
	tier, err := identity.NormalizeTier(req.Tier)
	if err != nil {
		return GenerateClusterPKIResult{}, err
	}
	infra, err := identity.NormalizeInfra(tier, req.Infra)
	if err != nil {
		return GenerateClusterPKIResult{}, err
	}
	validDays := req.ValidDays
	if validDays <= 0 {
		validDays = 365
	}
	if validDays > 3650 {
		validDays = 3650
	}

	var (
		ca             *identity.ClusterCA
		caKeyPEM       []byte
		usedExistingCA bool
	)
	inCACert := strings.TrimSpace(req.CACertPEM)
	inCAKey := strings.TrimSpace(req.CAKeyPEM)
	if inCACert != "" || inCAKey != "" {
		if inCACert == "" || inCAKey == "" {
			return GenerateClusterPKIResult{}, errors.New("both caCertPem (public CA cert) and caKeyPem (CA private key) are required when signing with an existing CA")
		}
		loadedCA, lerr := parseExistingClusterCA([]byte(inCACert), []byte(inCAKey), strings.TrimSpace(req.ClusterID))
		if lerr != nil {
			return GenerateClusterPKIResult{}, lerr
		}
		ca = loadedCA
		caKeyPEM = []byte(inCAKey + "\n")
		usedExistingCA = true
	} else {
		clusterID := strings.TrimSpace(req.ClusterID)
		if clusterID == "" {
			clusterID = "nexxara-mesh"
		}
		genCA, gerr := identity.GenerateCA(clusterID, time.Duration(validDays*2)*24*time.Hour)
		if gerr != nil {
			return GenerateClusterPKIResult{}, fmt.Errorf("generate cluster CA: %w", gerr)
		}
		ca = genCA
		caKeyDER, kerr := x509.MarshalPKCS8PrivateKey(ca.PrivateKey)
		if kerr != nil {
			return GenerateClusterPKIResult{}, kerr
		}
		caKeyPEM = pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: caKeyDER})
	}

	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return GenerateClusterPKIResult{}, err
	}
	nodeCertPEM, _, err := ca.SignNodeCert(pub, nodeName, tier, infra, time.Duration(validDays)*24*time.Hour)
	if err != nil {
		return GenerateClusterPKIResult{}, fmt.Errorf("sign node cert: %w", err)
	}
	// Core's identity.Load (identity.keyPath) stores the 32-byte Ed25519 seed as 64-char hex (NOT PEM).
	nodeKeyHex := []byte(hex.EncodeToString(priv.Seed()) + "\n")

	cfgDir := path.Dir(cfgPath)
	certsDir := path.Join(cfgDir, "certs")
	caCertName := "ca.crt"
	nodeCertName := safeNode + ".crt"
	nodeKeyName := safeNode + ".key"

	if err := s.writeRemoteCertFile(ctx, cfgDir, certsDir, caCertName, ca.CertPEM, "644"); err != nil {
		return GenerateClusterPKIResult{}, err
	}
	if err := s.writeRemoteCertFile(ctx, cfgDir, certsDir, nodeCertName, nodeCertPEM, "644"); err != nil {
		return GenerateClusterPKIResult{}, err
	}
	if err := s.writeRemoteCertFile(ctx, cfgDir, certsDir, nodeKeyName, nodeKeyHex, "600"); err != nil {
		return GenerateClusterPKIResult{}, err
	}
	var caKeyRel string
	if req.SaveCAKey {
		if err := s.writeRemoteCertFile(ctx, cfgDir, certsDir, "ca.key", caKeyPEM, "600"); err != nil {
			return GenerateClusterPKIResult{}, err
		}
		caKeyRel = "certs/ca.key"
	}

	info := RemoteCertInfo{
		Name:     nodeCertName,
		RelPath:  "certs/" + nodeCertName,
		FullPath: path.Join(certsDir, nodeCertName),
		Kind:     "cert",
		Size:     int64(len(nodeCertPEM)),
		Mode:     "644",
	}
	populateCertMetadata(&info, nodeCertPEM)
	peerID := ""
	if info.ClusterClaims != nil {
		peerID = info.ClusterClaims.PeerID
	}

	out := GenerateClusterPKIResult{
		OK:             true,
		UsedExistingCA: usedExistingCA,
		ClusterID:      ca.ClusterID,
		CACertPath:     "certs/" + caCertName,
		CertRelPath:    "certs/" + nodeCertName,
		KeyRelPath:     "certs/" + nodeKeyName,
		CAKeyRel:       caKeyRel,
		CACertPEM:      string(ca.CertPEM),
		NodeCert:       info,
		PeerID:         peerID,
	}
	// Only echo back CA private key when freshly generated (caller already holds it when using existing CA).
	if !usedExistingCA {
		out.CAKeyPEM = string(caKeyPEM)
	}
	return out, nil
}

// ReadRemotePublicCert reads a public certificate file (never private keys) from remote certs/ for easy export/copy.
func (s *Session) ReadRemotePublicCert(ctx context.Context, configPath, name string) (string, error) {
	cfgPath, err := validateRemoteConfigPath(configPath)
	if err != nil {
		return "", err
	}
	cleanName := strings.TrimSpace(name)
	if !safeCertFileRe.MatchString(cleanName) {
		return "", fmt.Errorf("invalid cert filename %q", name)
	}
	if classifyCertFilename(cleanName) == "key" {
		return "", errors.New("refusing to read private key file over API")
	}
	full := path.Join(path.Dir(cfgPath), "certs", cleanName)
	out, stderr, code, err := s.Run(ctx, "cat -- "+shellQuote(full), nil, s.cfg.UseSudo)
	if err != nil {
		return "", err
	}
	if code != 0 {
		return "", fmt.Errorf("read %s failed: %s", cleanName, strings.TrimSpace(stderr))
	}
	if strings.Contains(out, "PRIVATE KEY") {
		return "", errors.New("refusing to export file containing a PRIVATE KEY block")
	}
	return out, nil
}

// DeleteRemoteCert removes a file strictly inside `<configDir>/certs/`.
// Unless force is true, it refuses deleting a file currently referenced by manager.yaml.
func (s *Session) DeleteRemoteCert(ctx context.Context, configPath, name string, force bool) error {
	cfgPath, err := validateRemoteConfigPath(configPath)
	if err != nil {
		return err
	}
	cleanName := strings.TrimSpace(name)
	if !safeCertFileRe.MatchString(cleanName) {
		return fmt.Errorf("invalid cert filename %q", name)
	}
	cfgDir := path.Dir(cfgPath)
	rel := "certs/" + cleanName
	full := path.Join(cfgDir, rel)

	if !force {
		if cfgResp, rerr := s.ReadManagerConfig(ctx, cfgPath); rerr == nil && cfgResp.Config != nil {
			baseDir := resolveRemoteBaseDir(cfgPath, cfgResp.Config.LocalDir)
			var usedBy []string
			for _, ref := range collectReferencedCertPaths(cfgResp.Config) {
				refClean := path.Clean(ref.Path)
				refFull := refClean
				if !strings.HasPrefix(refFull, "/") {
					refFull = path.Clean(path.Join(baseDir, refClean))
				}
				if refClean == rel || refFull == full {
					usedBy = append(usedBy, ref.Field)
				}
			}
			if len(usedBy) > 0 {
				return fmt.Errorf("CERT_IN_USE: %s is referenced by manager.yaml (%s); pass force=true to delete anyway", rel, strings.Join(usedBy, ", "))
			}
		}
	}

	_, stderr, code, err := s.Run(ctx, "rm -f -- "+shellQuote(full), nil, s.cfg.UseSudo)
	if err != nil {
		return fmt.Errorf("delete %s: %w", rel, err)
	}
	if code != 0 {
		return fmt.Errorf("delete %s failed (exit %d): %s", rel, code, strings.TrimSpace(stderr))
	}
	return nil
}

func parseExistingClusterCA(certPEM, keyPEM []byte, fallbackClusterID string) (*identity.ClusterCA, error) {
	cert, err := identity.ParseCertPEM(certPEM)
	if err != nil {
		return nil, fmt.Errorf("invalid CA certificate PEM: %w", err)
	}
	if !cert.IsCA {
		return nil, errors.New("provided certificate is not a CA certificate (IsCA=false)")
	}
	block, _ := pem.Decode(keyPEM)
	if block == nil {
		return nil, errors.New("invalid CA private key PEM")
	}
	var parsed any
	if parsed, err = x509.ParsePKCS8PrivateKey(block.Bytes); err != nil {
		if rk, rerr := x509.ParsePKCS1PrivateKey(block.Bytes); rerr == nil {
			parsed = rk
		} else if ek, eerr := x509.ParseECPrivateKey(block.Bytes); eerr == nil {
			parsed = ek
		} else {
			return nil, fmt.Errorf("parse CA private key (PKCS#8/PKCS#1/EC): %w", err)
		}
	}
	var (
		signer crypto.Signer
		alg    string
	)
	switch k := parsed.(type) {
	case ed25519.PrivateKey:
		signer, alg = k, "ed25519"
	case *ecdsa.PrivateKey:
		switch k.Curve {
		case elliptic.P256():
			signer, alg = k, "ecdsa-p256"
		case elliptic.P384():
			signer, alg = k, "ecdsa-p384"
		default:
			return nil, errors.New("unsupported CA ECDSA curve (require P-256 or P-384)")
		}
	case *rsa.PrivateKey:
		if k.N.BitLen() < 2048 {
			return nil, fmt.Errorf("CA RSA key too weak (%d bits < 2048)", k.N.BitLen())
		}
		signer, alg = k, fmt.Sprintf("rsa-%d", k.N.BitLen())
	default:
		return nil, errors.New("unsupported CA private key type")
	}

	// Verify the private key matches the CA certificate's public key!
	type equalPub interface{ Equal(crypto.PublicKey) bool }
	if eq, ok := signer.Public().(equalPub); ok && !eq.Equal(cert.PublicKey) {
		return nil, errors.New("CA private key does not match CA certificate public key")
	}

	clusterID := fallbackClusterID
	for _, u := range cert.URIs {
		if strings.HasPrefix(u.String(), "urn:nexxara:cluster:") {
			if cid := strings.TrimSpace(strings.TrimPrefix(u.String(), "urn:nexxara:cluster:")); cid != "" {
				clusterID = cid
				break
			}
		}
	}
	if clusterID == "" {
		clusterID = strings.TrimSpace(cert.Subject.CommonName)
	}
	return &identity.ClusterCA{
		ClusterID:  clusterID,
		Algorithm:  alg,
		Cert:       cert,
		CertPEM:    append([]byte(nil), certPEM...),
		PrivateKey: signer,
	}, nil
}

func (s *Session) writeRemoteCertFile(ctx context.Context, cfgDir, certsDir, name string, data []byte, mode string) error {
	target := path.Join(certsDir, name)
	var rb [4]byte
	_, _ = rand.Read(rb[:])
	tmpPath := path.Join(certsDir, ".tmp-"+hex.EncodeToString(rb[:]))
	b64 := base64.StdEncoding.EncodeToString(data)

	script := fmt.Sprintf(`set -e
mkdir -p %s
chmod 750 %s 2>/dev/null || true
base64 -d > %s
chmod %s %s
chown --reference=%s %s 2>/dev/null || true
chown --reference=%s %s 2>/dev/null || true
mv -f %s %s
`,
		shellQuote(certsDir),
		shellQuote(certsDir),
		shellQuote(tmpPath),
		mode, shellQuote(tmpPath),
		shellQuote(cfgDir), shellQuote(certsDir),
		shellQuote(cfgDir), shellQuote(tmpPath),
		shellQuote(tmpPath), shellQuote(target),
	)
	_, stderr, code, err := s.Run(ctx, script, []byte(b64), s.cfg.UseSudo)
	if err != nil {
		return fmt.Errorf("write remote cert %s: %w", name, err)
	}
	if code != 0 {
		return fmt.Errorf("write remote cert %s failed (exit %d): %s", name, code, strings.TrimSpace(stderr))
	}
	return nil
}

func classifyCertFilename(name string) string {
	lower := strings.ToLower(name)
	switch {
	case strings.HasSuffix(lower, ".key") || strings.Contains(lower, "key.pem"):
		return "key"
	case strings.HasSuffix(lower, ".crt") || strings.HasSuffix(lower, ".cer") || strings.HasSuffix(lower, ".pem"):
		return "cert"
	case strings.HasSuffix(lower, ".crl") || strings.Contains(lower, "crl"):
		return "crl"
	default:
		return "other"
	}
}

func populateCertMetadata(info *RemoteCertInfo, raw []byte) {
	cert, err := identity.ParseCertPEM(raw)
	if err != nil || cert == nil {
		return
	}
	sum := sha256.Sum256(cert.Raw)
	info.Kind = "cert"
	info.Subject = cert.Subject.String()
	info.Issuer = cert.Issuer.String()
	info.DNSNames = append([]string(nil), cert.DNSNames...)
	for _, ip := range cert.IPAddresses {
		info.IPAddresses = append(info.IPAddresses, ip.String())
	}
	info.NotBefore = cert.NotBefore.UTC().Format(time.RFC3339)
	info.NotAfter = cert.NotAfter.UTC().Format(time.RFC3339)
	now := time.Now().UTC()
	info.Expired = now.After(cert.NotAfter)
	info.DaysLeft = int(cert.NotAfter.Sub(now).Hours() / 24)
	info.SHA256 = hex.EncodeToString(sum[:])
	info.IsCA = cert.IsCA
	if claims, cerr := identity.ParseNodeCertClaims(cert); cerr == nil && claims != nil {
		info.ClusterClaims = claims
	}
}

func sanitizeSlug(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(s)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else if r == ' ' || r == '.' {
			b.WriteByte('-')
		}
	}
	return strings.Trim(b.String(), "-_")
}
