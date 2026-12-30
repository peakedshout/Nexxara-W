package bff

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/peakedshout/Nexxara-W/internal/profiles"
	"github.com/peakedshout/Nexxara-core/pkg/misc/geodata"
	"github.com/peakedshout/Nexxara-core/pkg/model"
)

func sampleGeoIPBytes() []byte {
	return geodata.EncodeGeoIPList([]geodata.GeoIPEntry{
		{
			Code: "CN",
			Prefixes: []netip.Prefix{
				netip.MustParsePrefix("1.2.4.0/24"),
				netip.MustParsePrefix("223.5.5.0/24"),
			},
		},
		{
			Code: "PRIVATE",
			Prefixes: []netip.Prefix{
				netip.MustParsePrefix("10.0.0.0/8"),
				netip.MustParsePrefix("192.168.0.0/16"),
			},
		},
	})
}

func sampleGeoSiteBytes() []byte {
	return geodata.EncodeGeoSiteList([]geodata.GeoSiteEntry{
		{
			Code: "CN",
			Domains: []geodata.DomainEntry{
				{Type: geodata.DomainRoot, Value: "baidu.com"},
				{Type: geodata.DomainFull, Value: "www.qq.com"},
			},
		},
		{
			Code: "CATEGORY-ADS-ALL",
			Domains: []geodata.DomainEntry{
				{Type: geodata.DomainRoot, Value: "doubleclick.net"},
			},
		},
	})
}

func doBFFReq(t *testing.T, gw *Gateway, method, path string, body []byte, contentType string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, bytes.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if isMutatingMethod(method) {
		req.AddCookie(&http.Cookie{Name: csrfCookieName, Value: "test-csrf"})
		req.Header.Set(csrfHeaderName, "test-csrf")
	}
	rec := httptest.NewRecorder()
	gw.ServeHTTP(rec, req)
	return rec
}

func TestGeoCacheUploadListUpdateAndChunkedPush(t *testing.T) {
	ipBytes := sampleGeoIPBytes()
	siteBytes := sampleGeoSiteBytes()
	ipSum := sha256.Sum256(ipBytes)
	ipHex := hex.EncodeToString(ipSum[:])
	siteSum := sha256.Sum256(siteBytes)
	siteHex := hex.EncodeToString(siteSum[:])

	// 1. Mock upstream release server with .sha256sum and ETag
	upstreamSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/geoip.dat":
			if r.Header.Get("If-None-Match") == `"v1-ip"` {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("ETag", `"v1-ip"`)
			_, _ = w.Write(ipBytes)
		case "/geoip.dat.sha256sum":
			_, _ = w.Write([]byte(ipHex + "  geoip.dat\n"))
		case "/geosite.dat":
			w.Header().Set("ETag", `"v1-site"`)
			_, _ = w.Write(siteBytes)
		case "/geosite.dat.sha256sum":
			_, _ = w.Write([]byte(siteHex + "  geosite.dat\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstreamSrv.Close()

	// 2. Mock remote Core node implementing /api/v1/assets/geo + chunked upload (also via cluster proxy path)
	stored := make(map[string]model.GeoAssetMeta)
	sessions := make(map[string]struct {
		name   string
		sha    string
		gzip   bool
		source string
		tags   []string
		parts  map[string][]byte
	})
	sawProxyAuth := false
	sawPatchBackfill := false
	targetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if strings.HasPrefix(p, "/api/v1/cluster/nodes/peer-abc/proxy/") {
			if r.Header.Get("X-Target-Authorization") != "Bearer stepup-tok" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			sawProxyAuth = true
			p = "/api/v1/" + strings.TrimPrefix(p, "/api/v1/cluster/nodes/peer-abc/proxy/")
		}
		switch {
		case p == "/api/v1/assets/geo" && r.Method == http.MethodGet:
			list := make([]model.GeoAssetMeta, 0, len(stored))
			for _, m := range stored {
				list = append(list, m)
			}
			writeJSON(w, http.StatusOK, list)
		case strings.HasPrefix(p, "/api/v1/assets/geo/") && !strings.Contains(strings.TrimPrefix(p, "/api/v1/assets/geo/"), "/") && r.Method == http.MethodPatch:
			name := strings.TrimPrefix(p, "/api/v1/assets/geo/")
			var patchReq model.GeoAssetMetaPatchRequest
			_ = json.NewDecoder(r.Body).Decode(&patchReq)
			m, ok := stored[name]
			if !ok {
				writeJSONErr(w, http.StatusNotFound, "GEO_ASSET_NOT_FOUND", "not found")
				return
			}
			if patchReq.Source != nil {
				m.Source = *patchReq.Source
			}
			if patchReq.Tags != nil {
				m.Tags = *patchReq.Tags
			}
			stored[name] = m
			sawPatchBackfill = true
			writeJSON(w, http.StatusOK, m)
		case strings.HasPrefix(p, "/api/v1/assets/geo/") && strings.HasSuffix(p, "/uploads") && r.Method == http.MethodPost:
			name := strings.TrimSuffix(strings.TrimPrefix(p, "/api/v1/assets/geo/"), "/uploads")
			var initReq model.GeoUploadInitRequest
			_ = json.NewDecoder(r.Body).Decode(&initReq)
			id := "up-" + name
			sessions[id] = struct {
				name   string
				sha    string
				gzip   bool
				source string
				tags   []string
				parts  map[string][]byte
			}{name: name, sha: initReq.SHA256, gzip: initReq.Gzip, source: initReq.Source, tags: initReq.Tags, parts: make(map[string][]byte)}
			writeJSON(w, http.StatusOK, model.GeoUploadInitResponse{
				UploadID:   id,
				ChunkBytes: 64, // force multiple chunks in test!
				ExpiresAt:  time.Now().Add(time.Minute),
			})
		case strings.Contains(p, "/uploads/") && strings.HasSuffix(p, "/commit") && r.Method == http.MethodPost:
			rest := strings.TrimPrefix(p, "/api/v1/assets/geo/")
			seg := strings.Split(rest, "/")
			id := seg[2]
			sess := sessions[id]
			var assembled bytes.Buffer
			for i := 0; i < len(sess.parts); i++ {
				assembled.Write(sess.parts[string(rune('0'+i))])
			}
			raw := assembled.Bytes()
			if sess.gzip {
				gr, err := gzip.NewReader(bytes.NewReader(raw))
				if err != nil {
					writeJSONErr(w, http.StatusBadRequest, "GEO_INVALID_FORMAT", err.Error())
					return
				}
				raw, _ = io.ReadAll(gr)
				_ = gr.Close()
			}
			sum := sha256.Sum256(raw)
			got := hex.EncodeToString(sum[:])
			if got != sess.sha {
				writeJSONErr(w, http.StatusBadRequest, "GEO_CHECKSUM_MISMATCH", got+" != "+sess.sha)
				return
			}
			insp, err := geodata.InspectBytes(raw, sess.name)
			if err != nil {
				writeJSONErr(w, http.StatusBadRequest, "GEO_INVALID_FORMAT", err.Error())
				return
			}
			meta := model.GeoAssetMeta{
				Name:      sess.name,
				File:      "geodata/" + sess.name,
				Kind:      insp.Kind,
				SizeBytes: int64(len(raw)),
				SHA256:    got,
				CodeCount: insp.CodeCount,
				Source:    sess.source,
				Tags:      sess.tags,
			}
			stored[sess.name] = meta
			writeJSON(w, http.StatusOK, meta)
		case strings.Contains(p, "/uploads/") && r.Method == http.MethodPut:
			rest := strings.TrimPrefix(p, "/api/v1/assets/geo/")
			seg := strings.Split(rest, "/")
			id := seg[2]
			part := r.URL.Query().Get("part")
			chunk, _ := io.ReadAll(r.Body)
			sessions[id].parts[part] = chunk
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		default:
			http.NotFound(w, r)
		}
	}))
	defer targetSrv.Close()

	vault, err := profiles.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open vault: %v", err)
	}
	prof, err := vault.Upsert(profiles.UpsertInput{
		Name:    "test-node",
		Kind:    profiles.KindNodeHTTP,
		BaseURL: targetSrv.URL,
	})
	if err != nil {
		t.Fatalf("create profile: %v", err)
	}

	gw, err := New(Config{
		Version:     "0.1.0-test",
		Mode:        "unified",
		ListenAddr:  "127.0.0.1:8080",
		GeoCacheDir: t.TempDir(),
		Vault:       vault,
	})
	if err != nil {
		t.Fatalf("new gateway: %v", err)
	}
	defer gw.Close()
	gw.geoHTTPClient = upstreamSrv.Client()

	// Pull custom upstream URLs into cache
	updReq, _ := json.Marshal(geoCacheUpdateRequest{
		Source:     "custom",
		GeoIPURL:   upstreamSrv.URL + "/geoip.dat",
		GeoSiteURL: upstreamSrv.URL + "/geosite.dat",
	})
	rec := doBFFReq(t, gw, http.MethodPost, "/_bff/geo/cache/update", updReq, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("update status=%d body=%s", rec.Code, rec.Body.String())
	}
	var updResp geoCacheUpdateResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &updResp); err != nil || len(updResp.Updated) != 2 {
		t.Fatalf("unexpected update resp: %s", rec.Body.String())
	}

	// Second update should see 304 Not Modified for geoip.dat
	updReq2, _ := json.Marshal(geoCacheUpdateRequest{
		Source:   "custom",
		GeoIPURL: upstreamSrv.URL + "/geoip.dat",
		Files:    []string{"geoip.dat"},
	})
	rec = doBFFReq(t, gw, http.MethodPost, "/_bff/geo/cache/update", updReq2, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("second update status=%d body=%s", rec.Code, rec.Body.String())
	}
	var updResp2 geoCacheUpdateResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &updResp2)
	if len(updResp2.Skipped) != 1 || updResp2.Skipped[0] != "geoip.dat" {
		t.Fatalf("expected geoip.dat skipped via ETag 304, got %+v", updResp2)
	}

	// Offline upload of a custom .dat file
	rec = doBFFReq(t, gw, http.MethodPost, "/_bff/geo/cache/upload?name=custom.dat", ipBytes, "application/octet-stream")
	if rec.Code != http.StatusOK {
		t.Fatalf("offline upload status=%d body=%s", rec.Code, rec.Body.String())
	}
	// Reject invalid protobuf offline upload
	rec = doBFFReq(t, gw, http.MethodPost, "/_bff/geo/cache/upload?name=bad.dat", []byte("not-protobuf"), "application/octet-stream")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for bad protobuf, got %d", rec.Code)
	}

	// List cache should show 3 files
	rec = doBFFReq(t, gw, http.MethodGet, "/_bff/geo/cache", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list cache status=%d", rec.Code)
	}
	var listResp geoCacheListResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &listResp)
	if len(listResp.Entries) != 3 {
		t.Fatalf("expected 3 cached entries, got %d", len(listResp.Entries))
	}

	// Push to remote target via cluster Step-Up proxy path
	pushReq, _ := json.Marshal(geoPushRequest{
		Mode:             "hub",
		ProfileID:        prof.ID,
		PeerID:           "peer-abc",
		TargetAuthHeader: "Bearer stepup-tok",
		Files:            []string{"geoip.dat", "geosite.dat"},
	})
	rec = doBFFReq(t, gw, http.MethodPost, "/_bff/geo/push", pushReq, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("push status=%d body=%s", rec.Code, rec.Body.String())
	}
	var pushResp geoPushResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &pushResp)
	if !sawProxyAuth || !pushResp.Reloaded || len(pushResp.Results) != 2 {
		t.Fatalf("unexpected pushResp=%+v sawProxyAuth=%v", pushResp, sawProxyAuth)
	}
	for _, r := range pushResp.Results {
		if r.Status != "pushed" || r.Parts < 1 {
			t.Fatalf("expected pushed with >=1 part, got %+v", r)
		}
	}
	if stored["geoip.dat"].Source != upstreamSrv.URL+"/geoip.dat" {
		t.Fatalf("expected pushed geoip.dat source to persist on node, got %q", stored["geoip.dat"].Source)
	}

	// Simulate an older node asset without sidecar source and verify idempotent push backfills source via PATCH.
	m := stored["geoip.dat"]
	m.Source = ""
	stored["geoip.dat"] = m

	// Second push must be idempotent (up_to_date) and backfill missing source via PATCH
	rec = doBFFReq(t, gw, http.MethodPost, "/_bff/geo/push", pushReq, "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("second push status=%d body=%s", rec.Code, rec.Body.String())
	}
	var pushResp2 geoPushResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &pushResp2)
	if pushResp2.Reloaded {
		t.Fatalf("expected Reloaded=false when all up_to_date")
	}
	for _, r := range pushResp2.Results {
		if r.Status != "up_to_date" {
			t.Fatalf("expected up_to_date, got %+v", r)
		}
	}
	if !sawPatchBackfill || stored["geoip.dat"].Source != upstreamSrv.URL+"/geoip.dat" {
		t.Fatalf("expected PATCH backfill for missing source, sawPatch=%v source=%q", sawPatchBackfill, stored["geoip.dat"].Source)
	}

	// Reject invalid proxyUrl scheme
	badProxyReq, _ := json.Marshal(geoCacheUpdateRequest{
		Source:   "custom",
		GeoIPURL: upstreamSrv.URL + "/geoip.dat",
		ProxyURL: "ftp://127.0.0.1:21",
	})
	rec = doBFFReq(t, gw, http.MethodPost, "/_bff/geo/cache/update", badProxyReq, "application/json")
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "INVALID_PROXY_URL") {
		t.Fatalf("expected 400 INVALID_PROXY_URL, got %d %s", rec.Code, rec.Body.String())
	}

	// Verify presets include loyalsoldier_cdn
	rec = doBFFReq(t, gw, http.MethodGet, "/_bff/geo/cache", nil, "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"loyalsoldier_cdn"`) {
		t.Fatalf("expected loyalsoldier_cdn preset in /_bff/geo/cache, got %d %s", rec.Code, rec.Body.String())
	}

	// Delete custom.dat from cache
	rec = doBFFReq(t, gw, http.MethodDelete, "/_bff/geo/cache/custom.dat", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete cache status=%d body=%s", rec.Code, rec.Body.String())
	}
}
