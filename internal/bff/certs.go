package bff

import (
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

var safeCertNameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

// ManagedCertMeta describes a workspace-managed certificate pair without EVER exposing private key material.
type ManagedCertMeta struct {
	Name      string   `json:"name"`
	CertFile  string   `json:"certFile"`
	KeyFile   string   `json:"keyFile"`
	Subject   string   `json:"subject"`
	DNSNames  []string `json:"dnsNames,omitempty"`
	NotBefore string   `json:"notBefore"`
	NotAfter  string   `json:"notAfter"`
	SHA256    string   `json:"sha256"`
	HasKey    bool     `json:"hasKey"`
}

func (g *Gateway) localCertsDir() (string, error) {
	if g.cfg.HostNode == nil {
		return "", errors.New("local node manager is unavailable")
	}
	st := g.cfg.HostNode.Status()
	workDir := strings.TrimSpace(st.WorkDir)
	if workDir == "" {
		return "", errors.New("local workspace directory is not initialized")
	}
	absWork, err := filepath.Abs(workDir)
	if err != nil {
		return "", err
	}
	certsDir := filepath.Join(absWork, "certs")
	if err := os.MkdirAll(certsDir, 0o750); err != nil {
		return "", err
	}
	return certsDir, nil
}

func (g *Gateway) handleLocalCerts(w http.ResponseWriter, r *http.Request) {
	certsDir, err := g.localCertsDir()
	if err != nil {
		writeJSONErr(w, http.StatusServiceUnavailable, "LOCAL_CERTS_UNAVAILABLE", err.Error())
		return
	}

	switch r.Method {
	case http.MethodGet:
		items, err := listManagedCerts(certsDir)
		if err != nil {
			writeJSONErr(w, http.StatusInternalServerError, "CERT_LIST_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, items)

	case http.MethodPost:
		var req struct {
			Name    string `json:"name"`
			CertPEM string `json:"certPem"`
			KeyPEM  string `json:"keyPem"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		meta, err := saveManagedCert(certsDir, req.Name, req.CertPEM, req.KeyPEM)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "CERT_SAVE_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, meta)

	default:
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET or POST")
	}
}

func (g *Gateway) handleLocalKeygen(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	var req struct {
		Type        string `json:"type"` // "reality_x25519" | "wireguard" | "self_signed_tls"
		Domain      string `json:"domain"`
		Name        string `json:"name"`
		ValidDays   int    `json:"validDays"`
		SaveToLocal bool   `json:"saveToLocal"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 32<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}

	switch strings.ToLower(strings.TrimSpace(req.Type)) {
	case "reality_x25519":
		priv, err := ecdh.X25519().GenerateKey(rand.Reader)
		if err != nil {
			writeJSONErr(w, http.StatusInternalServerError, "KEYGEN_FAILED", err.Error())
			return
		}
		shortBytes := make([]byte, 4)
		_, _ = rand.Read(shortBytes)
		writeJSON(w, http.StatusOK, map[string]any{
			"type":       "reality_x25519",
			"privateKey": base64.RawURLEncoding.EncodeToString(priv.Bytes()),
			"publicKey":  base64.RawURLEncoding.EncodeToString(priv.PublicKey().Bytes()),
			"shortId":    hex.EncodeToString(shortBytes),
		})

	case "wireguard":
		priv, err := ecdh.X25519().GenerateKey(rand.Reader)
		if err != nil {
			writeJSONErr(w, http.StatusInternalServerError, "KEYGEN_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"type":       "wireguard",
			"privateKey": base64.StdEncoding.EncodeToString(priv.Bytes()),
			"publicKey":  base64.StdEncoding.EncodeToString(priv.PublicKey().Bytes()),
		})

	case "self_signed_tls":
		domain := strings.TrimSpace(req.Domain)
		if domain == "" {
			domain = "localhost"
		}
		days := req.ValidDays
		if days <= 0 || days > 3650 {
			days = 365
		}
		certPEM, keyPEM, err := generateSelfSignedTLS(domain, days)
		if err != nil {
			writeJSONErr(w, http.StatusInternalServerError, "KEYGEN_FAILED", err.Error())
			return
		}
		if req.SaveToLocal {
			certsDir, err := g.localCertsDir()
			if err != nil {
				writeJSONErr(w, http.StatusServiceUnavailable, "LOCAL_CERTS_UNAVAILABLE", err.Error())
				return
			}
			name := strings.TrimSpace(req.Name)
			if name == "" {
				name = sanitizeCertName(domain)
			}
			meta, err := saveManagedCert(certsDir, name, certPEM, keyPEM)
			if err != nil {
				writeJSONErr(w, http.StatusBadRequest, "CERT_SAVE_FAILED", err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"type":    "self_signed_tls",
				"saved":   true,
				"managed": meta,
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"type":    "self_signed_tls",
			"saved":   false,
			"certPem": certPEM,
			"keyPem":  keyPEM,
		})

	default:
		writeJSONErr(w, http.StatusBadRequest, "UNSUPPORTED_KEYGEN_TYPE", "supported types: reality_x25519, wireguard, self_signed_tls")
	}
}

func sanitizeCertName(raw string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	s := strings.Trim(b.String(), ".-_")
	if s == "" {
		return fmt.Sprintf("cert-%d", time.Now().Unix())
	}
	if len(s) > 48 {
		s = s[:48]
	}
	return s
}

func saveManagedCert(certsDir, rawName, certPEM, keyPEM string) (ManagedCertMeta, error) {
	name := strings.TrimSpace(rawName)
	if !safeCertNameRe.MatchString(name) || strings.Contains(name, "..") {
		return ManagedCertMeta{}, errors.New("invalid certificate name (use letters, digits, '.', '-', '_')")
	}
	certBytes := []byte(strings.TrimSpace(certPEM) + "\n")
	keyBytes := []byte(strings.TrimSpace(keyPEM) + "\n")
	if len(certBytes) < 32 || len(keyBytes) < 32 {
		return ManagedCertMeta{}, errors.New("both certificate PEM and private key PEM are required")
	}

	// Strictly validate that cert and private key form a valid matching TLS keypair.
	pair, err := tls.X509KeyPair(certBytes, keyBytes)
	if err != nil {
		return ManagedCertMeta{}, fmt.Errorf("invalid certificate/key pair: %w", err)
	}
	leaf, err := x509.ParseCertificate(pair.Certificate[0])
	if err != nil {
		return ManagedCertMeta{}, fmt.Errorf("parse leaf certificate: %w", err)
	}

	root, err := os.OpenRoot(certsDir)
	if err != nil {
		return ManagedCertMeta{}, err
	}
	defer root.Close()

	crtRel := name + ".crt"
	keyRel := name + ".key"

	writeFileRoot := func(rel string, data []byte, perm os.FileMode) error {
		f, err := root.OpenFile(rel, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, perm)
		if err != nil {
			return err
		}
		_, werr := f.Write(data)
		cerr := f.Close()
		if werr != nil {
			return werr
		}
		return cerr
	}

	if err := writeFileRoot(crtRel, certBytes, 0o644); err != nil {
		return ManagedCertMeta{}, err
	}
	if err := writeFileRoot(keyRel, keyBytes, 0o600); err != nil {
		return ManagedCertMeta{}, err
	}

	sum := sha256.Sum256(leaf.Raw)
	return ManagedCertMeta{
		Name:      name,
		CertFile:  filepath.Join(certsDir, crtRel),
		KeyFile:   filepath.Join(certsDir, keyRel),
		Subject:   leaf.Subject.String(),
		DNSNames:  leaf.DNSNames,
		NotBefore: leaf.NotBefore.UTC().Format(time.RFC3339),
		NotAfter:  leaf.NotAfter.UTC().Format(time.RFC3339),
		SHA256:    hex.EncodeToString(sum[:]),
		HasKey:    true,
	}, nil
}

func listManagedCerts(certsDir string) ([]ManagedCertMeta, error) {
	entries, err := os.ReadDir(certsDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []ManagedCertMeta{}, nil
		}
		return nil, err
	}
	root, err := os.OpenRoot(certsDir)
	if err != nil {
		return nil, err
	}
	defer root.Close()

	var out []ManagedCertMeta
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".crt") {
			continue
		}
		name := strings.TrimSuffix(e.Name(), ".crt")
		if !safeCertNameRe.MatchString(name) {
			continue
		}
		f, err := root.Open(e.Name())
		if err != nil {
			continue
		}
		raw, err := io.ReadAll(io.LimitReader(f, 512<<10))
		_ = f.Close()
		if err != nil {
			continue
		}
		blk, _ := pem.Decode(raw)
		if blk == nil {
			continue
		}
		leaf, err := x509.ParseCertificate(blk.Bytes)
		if err != nil {
			continue
		}
		_, keyErr := root.Stat(name + ".key")
		sum := sha256.Sum256(leaf.Raw)
		out = append(out, ManagedCertMeta{
			Name:      name,
			CertFile:  filepath.Join(certsDir, name+".crt"),
			KeyFile:   filepath.Join(certsDir, name+".key"),
			Subject:   leaf.Subject.String(),
			DNSNames:  leaf.DNSNames,
			NotBefore: leaf.NotBefore.UTC().Format(time.RFC3339),
			NotAfter:  leaf.NotAfter.UTC().Format(time.RFC3339),
			SHA256:    hex.EncodeToString(sum[:]),
			HasKey:    keyErr == nil,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

func generateSelfSignedTLS(domain string, validDays int) (string, string, error) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return "", "", err
	}
	serialLimit := new(big.Int).Lsh(big.NewInt(1), 128)
	serial, err := rand.Int(rand.Reader, serialLimit)
	if err != nil {
		return "", "", err
	}
	now := time.Now().UTC()
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: domain},
		NotBefore:    now.Add(-5 * time.Minute),
		NotAfter:     now.Add(time.Duration(validDays) * 24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	if ip := net.ParseIP(domain); ip != nil {
		tmpl.IPAddresses = []net.IP{ip}
	} else {
		tmpl.DNSNames = []string{domain}
	}

	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		return "", "", err
	}
	keyDER, err := x509.MarshalECPrivateKey(priv)
	if err != nil {
		return "", "", err
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})
	return string(certPEM), string(keyPEM), nil
}
