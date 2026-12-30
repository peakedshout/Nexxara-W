package bff

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/peakedshout/Nexxara-W/internal/profiles"
)

// TLSProbeResult describes the leaf certificate presented by a remote HTTPS/TLS host (for TOFU pinning).
type TLSProbeResult struct {
	Host              string    `json:"host"`
	ServerName        string    `json:"serverName,omitempty"`
	Subject           string    `json:"subject"`
	Issuer            string    `json:"issuer"`
	NotBefore         time.Time `json:"notBefore"`
	NotAfter          time.Time `json:"notAfter"`
	DNSNames          []string  `json:"dnsNames,omitempty"`
	SHA256Fingerprint string    `json:"sha256Fingerprint"`
	ChainSHA256       []string  `json:"chainSha256,omitempty"`
	SelfSigned        bool      `json:"selfSigned"`
}

func buildHTTPTransport(tlsCfg profiles.TLSConfig) (*http.Transport, error) {
	cfg := &tls.Config{
		MinVersion: tls.VersionTLS12,
	}

	if fp := strings.TrimSpace(tlsCfg.PinnedCertSHA256); fp != "" {
		wantBytes, err := hex.DecodeString(fp)
		if err != nil || len(wantBytes) != sha256.Size {
			return nil, fmt.Errorf("invalid pinnedCertSha256 fingerprint")
		}
		// Standard CA chain verification is replaced by exact leaf SHA-256 pinning (TOFU).
		cfg.InsecureSkipVerify = true
		cfg.VerifyPeerCertificate = func(rawCerts [][]byte, _ [][]*x509.Certificate) error {
			if len(rawCerts) == 0 {
				return errors.New("peer presented no TLS certificate")
			}
			got := sha256.Sum256(rawCerts[0])
			if subtle.ConstantTimeCompare(got[:], wantBytes) != 1 {
				return fmt.Errorf("TLS certificate fingerprint mismatch: got %s", hex.EncodeToString(got[:]))
			}
			return nil
		}
	} else if caPEM := strings.TrimSpace(tlsCfg.CACertPEM); caPEM != "" {
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM([]byte(caPEM)) {
			return nil, errors.New("failed to parse custom caCertPem")
		}
		cfg.RootCAs = pool
	} else if tlsCfg.InsecureSkipVerify {
		cfg.InsecureSkipVerify = true
	}

	return &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   10 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		TLSClientConfig:       cfg,
		ForceAttemptHTTP2:     false,
		MaxIdleConns:          32,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
	}, nil
}

// ProbeTLS connects to an https:// URL and inspects its leaf certificate for TOFU pinning.
func ProbeTLS(ctx context.Context, rawURL string) (*TLSProbeResult, error) {
	return ProbeTLSWithSNI(ctx, rawURL, "")
}

// ProbeTLSWithSNI connects to a remote TLS endpoint (https://host[:port] or host:port) using an
// optional SNI override and returns its leaf certificate metadata and SHA-256 fingerprints.
func ProbeTLSWithSNI(ctx context.Context, rawTarget, serverName string) (*TLSProbeResult, error) {
	raw := strings.TrimSpace(rawTarget)
	if raw == "" {
		return nil, errors.New("probe requires a target URL or host:port")
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "tls") || u.Host == "" {
		return nil, errors.New("probe requires a valid https:// URL or host:port")
	}
	hostPort := u.Host
	if _, _, err := net.SplitHostPort(hostPort); err != nil {
		hostPort = net.JoinHostPort(u.Hostname(), "443")
	}
	sni := strings.TrimSpace(serverName)
	if sni == "" {
		sni = u.Hostname()
	}
	dialer := &tls.Dialer{
		NetDialer: &net.Dialer{Timeout: 5 * time.Second},
		Config: &tls.Config{
			ServerName:         sni,
			InsecureSkipVerify: true, // Intentionally inspecting untrusted cert for TOFU display.
		},
	}
	conn, err := dialer.DialContext(ctx, "tcp", hostPort)
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	tconn, ok := conn.(*tls.Conn)
	if !ok {
		return nil, errors.New("unexpected non-TLS connection")
	}
	state := tconn.ConnectionState()
	if len(state.PeerCertificates) == 0 {
		return nil, errors.New("remote host presented no TLS certificate")
	}
	leaf := state.PeerCertificates[0]
	sum := sha256.Sum256(leaf.Raw)
	chain := make([]string, 0, len(state.PeerCertificates))
	for _, c := range state.PeerCertificates {
		cs := sha256.Sum256(c.Raw)
		chain = append(chain, hex.EncodeToString(cs[:]))
	}
	return &TLSProbeResult{
		Host:              hostPort,
		ServerName:        sni,
		Subject:           leaf.Subject.String(),
		Issuer:            leaf.Issuer.String(),
		NotBefore:         leaf.NotBefore.UTC(),
		NotAfter:          leaf.NotAfter.UTC(),
		DNSNames:          leaf.DNSNames,
		SHA256Fingerprint: hex.EncodeToString(sum[:]),
		ChainSHA256:       chain,
		SelfSigned:        leaf.Subject.String() == leaf.Issuer.String(),
	}, nil
}
