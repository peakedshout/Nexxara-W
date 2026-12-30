package pkiapi

import (
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/peakedshout/Nexxara-core/pkg/transport/identity"
)

const maxInspectBodyBytes = 512 << 10 // 512 KB

// InspectRequest is the payload accepted by POST /_bff/pki/inspect.
// Private key material is strictly forbidden and rejected before any parsing.
type InspectRequest struct {
	CertPEM   string `json:"certPem,omitempty"`
	CACertPEM string `json:"caCertPem,omitempty"`
	CRLJSON   string `json:"crlJson,omitempty"`
}

// CertSummary describes a parsed X.509 certificate in read-only detail.
type CertSummary struct {
	Subject            string                   `json:"subject"`
	Issuer             string                   `json:"issuer"`
	SerialNumber       string                   `json:"serialNumber"`
	IsCA               bool                     `json:"isCa"`
	PublicKeyAlgorithm string                   `json:"publicKeyAlgorithm"`
	SignatureAlgorithm string                   `json:"signatureAlgorithm"`
	NotBefore          time.Time                `json:"notBefore"`
	NotAfter           time.Time                `json:"notAfter"`
	Expired            bool                     `json:"expired"`
	SHA256Fingerprint  string                   `json:"sha256Fingerprint"`
	DNSNames           []string                 `json:"dnsNames,omitempty"`
	URIs               []string                 `json:"uris,omitempty"`
	Claims             *identity.NodeCertClaims `json:"claims,omitempty"`
}

// CRLSummary describes a parsed Nexxara SignedCRL.
type CRLSummary struct {
	Version      uint64    `json:"version"`
	ClusterID    string    `json:"clusterId,omitempty"`
	IssuedAt     time.Time `json:"issuedAt"`
	SigAlg       string    `json:"sigAlg,omitempty"`
	RevokedCount int       `json:"revokedCount"`
	RevokedPeers []string  `json:"revokedPeers"`
	VerifiedByCA *bool     `json:"verifiedByCa,omitempty"`
	VerifyError  string    `json:"verifyError,omitempty"`
}

// InspectResponse is returned by POST /_bff/pki/inspect.
type InspectResponse struct {
	Cert        *CertSummary `json:"cert,omitempty"`
	CACert      *CertSummary `json:"caCert,omitempty"`
	CRL         *CRLSummary  `json:"crl,omitempty"`
	CertValid   *bool        `json:"certValid,omitempty"`
	CertRevoked *bool        `json:"certRevoked,omitempty"`
	VerifyError string       `json:"verifyError,omitempty"`
}

// HandleInspect performs stateless, purely in-memory read-only verification of X.509 certs and Signed CRLs.
func HandleInspect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	rawBody, err := io.ReadAll(io.LimitReader(r.Body, maxInspectBodyBytes+1))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "READ_BODY_FAILED", err.Error())
		return
	}
	if len(rawBody) > maxInspectBodyBytes {
		writeErr(w, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "inspect payload exceeds 512KB limit")
		return
	}
	if containsPrivateKeyMaterial(string(rawBody)) {
		writeErr(w, http.StatusBadRequest, "PRIVATE_KEY_FORBIDDEN", "private key material is strictly forbidden in Web PKI inspection; keep ca.key offline")
		return
	}

	var req InspectRequest
	if err := json.Unmarshal(rawBody, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	if containsPrivateKeyMaterial(req.CertPEM) || containsPrivateKeyMaterial(req.CACertPEM) || containsPrivateKeyMaterial(req.CRLJSON) {
		writeErr(w, http.StatusBadRequest, "PRIVATE_KEY_FORBIDDEN", "private key material is strictly forbidden in Web PKI inspection; keep ca.key offline")
		return
	}
	if strings.TrimSpace(req.CertPEM) == "" && strings.TrimSpace(req.CACertPEM) == "" && strings.TrimSpace(req.CRLJSON) == "" {
		writeErr(w, http.StatusBadRequest, "EMPTY_INPUT", "provide at least one of certPem, caCertPem, or crlJson")
		return
	}

	var (
		res    InspectResponse
		caCert *x509.Certificate
		crl    *identity.SignedCRL
	)

	if strings.TrimSpace(req.CACertPEM) != "" {
		parsedCA, err := identity.ParseCertPEM([]byte(req.CACertPEM))
		if err != nil {
			writeErr(w, http.StatusBadRequest, "INVALID_CA_CERT", err.Error())
			return
		}
		caCert = parsedCA
		res.CACert = summarizeCert(parsedCA)
	}

	if strings.TrimSpace(req.CRLJSON) != "" {
		var parsedCRL identity.SignedCRL
		if err := json.Unmarshal([]byte(req.CRLJSON), &parsedCRL); err != nil {
			writeErr(w, http.StatusBadRequest, "INVALID_CRL_JSON", err.Error())
			return
		}
		crl = &parsedCRL
		summary := &CRLSummary{
			Version:      parsedCRL.Version,
			ClusterID:    parsedCRL.ClusterID,
			IssuedAt:     parsedCRL.IssuedAt,
			SigAlg:       parsedCRL.SigAlg,
			RevokedCount: len(parsedCRL.RevokedPeers),
			RevokedPeers: parsedCRL.RevokedPeers,
		}
		if summary.RevokedPeers == nil {
			summary.RevokedPeers = []string{}
		}
		if caCert != nil {
			err := parsedCRL.Verify(caCert)
			ok := err == nil
			summary.VerifiedByCA = &ok
			if err != nil {
				summary.VerifyError = err.Error()
			}
		}
		res.CRL = summary
	}

	if strings.TrimSpace(req.CertPEM) != "" {
		parsedCert, err := identity.ParseCertPEM([]byte(req.CertPEM))
		if err != nil {
			writeErr(w, http.StatusBadRequest, "INVALID_CERT", err.Error())
			return
		}
		res.Cert = summarizeCert(parsedCert)

		if caCert != nil {
			_, verr := identity.VerifyNodeCert([]byte(req.CertPEM), caCert, crl)
			valid := verr == nil
			res.CertValid = &valid
			if verr != nil {
				res.VerifyError = verr.Error()
			}
			if crl != nil && res.Cert.Claims != nil && res.Cert.Claims.PeerID != "" {
				revoked := crl.IsRevoked(res.Cert.Claims.PeerID)
				res.CertRevoked = &revoked
			}
		} else if crl != nil && res.Cert.Claims != nil && res.Cert.Claims.PeerID != "" {
			revoked := crl.IsRevoked(res.Cert.Claims.PeerID)
			res.CertRevoked = &revoked
		}
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(res)
}

func summarizeCert(cert *x509.Certificate) *CertSummary {
	sum := sha256.Sum256(cert.Raw)
	uris := make([]string, 0, len(cert.URIs))
	for _, u := range cert.URIs {
		uris = append(uris, u.String())
	}
	claims, _ := identity.ParseNodeCertClaims(cert)
	now := time.Now().UTC()
	return &CertSummary{
		Subject:            cert.Subject.String(),
		Issuer:             cert.Issuer.String(),
		SerialNumber:       cert.SerialNumber.Text(16),
		IsCA:               cert.IsCA,
		PublicKeyAlgorithm: cert.PublicKeyAlgorithm.String(),
		SignatureAlgorithm: cert.SignatureAlgorithm.String(),
		NotBefore:          cert.NotBefore.UTC(),
		NotAfter:           cert.NotAfter.UTC(),
		Expired:            now.After(cert.NotAfter) || now.Before(cert.NotBefore),
		SHA256Fingerprint:  hex.EncodeToString(sum[:]),
		DNSNames:           cert.DNSNames,
		URIs:               uris,
		Claims:             claims,
	}
}

func containsPrivateKeyMaterial(s string) bool {
	upper := strings.ToUpper(s)
	if strings.Contains(upper, "PRIVATE KEY") {
		return true
	}
	rest := []byte(s)
	for len(rest) > 0 {
		var block *pem.Block
		block, rest = pem.Decode(rest)
		if block == nil {
			break
		}
		if strings.Contains(strings.ToUpper(block.Type), "PRIVATE") {
			return true
		}
	}
	return false
}

func writeErr(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"code":    code,
		"message": message,
	})
}
