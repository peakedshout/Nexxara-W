package bff

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestManagedCertsSaveAndListSecurity(t *testing.T) {
	dir := t.TempDir()
	certPEM, keyPEM, err := generateSelfSignedTLS("demo.example.com", 30)
	if err != nil {
		t.Fatalf("generateSelfSignedTLS: %v", err)
	}

	// Reject path traversal names
	if _, err := saveManagedCert(dir, "../escape", certPEM, keyPEM); err == nil {
		t.Fatalf("expected traversal cert name to be rejected")
	}

	// Reject mismatched/broken keypair
	if _, err := saveManagedCert(dir, "bad", certPEM, "not-a-key"); err == nil {
		t.Fatalf("expected invalid keypair to be rejected")
	}

	meta, err := saveManagedCert(dir, "demo.example.com", certPEM, keyPEM)
	if err != nil {
		t.Fatalf("saveManagedCert: %v", err)
	}
	if !meta.HasKey || !strings.HasSuffix(meta.CertFile, "demo.example.com.crt") || !strings.HasSuffix(meta.KeyFile, "demo.example.com.key") {
		t.Fatalf("unexpected meta: %+v", meta)
	}

	// Verify 0600 permissions on private key file
	fi, err := os.Stat(filepath.Join(dir, "demo.example.com.key"))
	if err != nil {
		t.Fatalf("stat key: %v", err)
	}
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("key file perm = %o, want 0600", fi.Mode().Perm())
	}

	list, err := listManagedCerts(dir)
	if err != nil || len(list) != 1 || list[0].Name != "demo.example.com" {
		t.Fatalf("listManagedCerts = %+v, err=%v", list, err)
	}
}
