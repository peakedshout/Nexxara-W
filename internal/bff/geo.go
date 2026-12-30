package bff

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/peakedshout/Nexxara-core/pkg/misc/geodata"
	"github.com/peakedshout/Nexxara-core/pkg/model"
)

const (
	geoManifestFileName = "manifest.json"
	geoPushChunkBytes   = 1536 * 1024 // 1.5 MiB (well below cluster/proxy 4 MiB cap)
)

// GeoSourcePreset describes a built-in upstream release source for Geo .dat files.
type GeoSourcePreset struct {
	ID         string `json:"id"`
	Label      string `json:"label"`
	GeoIPURL   string `json:"geoipUrl"`
	GeoSiteURL string `json:"geositeUrl"`
}

// GeoCacheEntry describes a validated .dat file cached locally in the Nexxara-W control plane.
type GeoCacheEntry struct {
	Name      string    `json:"name"`
	Kind      string    `json:"kind"` // "geoip" | "geosite" | "custom"
	Source    string    `json:"source"`
	SizeBytes int64     `json:"sizeBytes"`
	SHA256    string    `json:"sha256"`
	CodeCount int       `json:"codeCount"`
	FetchedAt time.Time `json:"fetchedAt"`
	ETag      string    `json:"etag,omitempty"`
	URL       string    `json:"url,omitempty"`
}

// GeoProvenance remembers the origin metadata for a SHA-256 digest ever fetched/imported by W.
type GeoProvenance struct {
	Source    string    `json:"source"`
	URL       string    `json:"url,omitempty"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type geoCacheManifest struct {
	Entries    map[string]GeoCacheEntry `json:"entries"`
	Provenance map[string]GeoProvenance `json:"provenance,omitempty"`
}

type geoCacheListResponse struct {
	CacheDir   string                   `json:"cacheDir"`
	Entries    []GeoCacheEntry          `json:"entries"`
	Provenance map[string]GeoProvenance `json:"provenance,omitempty"`
	Presets    []GeoSourcePreset        `json:"presets"`
}

type geoCacheUpdateRequest struct {
	Source       string   `json:"source"`       // "loyalsoldier_cdn" | "loyalsoldier" | "v2fly" | "custom"
	MirrorPrefix string   `json:"mirrorPrefix"` // optional prefix e.g. https://gh-proxy.com/
	ProxyURL     string   `json:"proxyUrl"`     // optional http(s):// or socks5(h):// proxy for upstream fetch
	GeoIPURL     string   `json:"geoipUrl"`
	GeoSiteURL   string   `json:"geositeUrl"`
	Files        []string `json:"files"` // optional subset e.g. ["geoip.dat", "geosite.dat"]
}

type geoCacheUpdateResponse struct {
	Updated []GeoCacheEntry `json:"updated"`
	Skipped []string        `json:"skipped,omitempty"`
}

type geoPushRequest struct {
	Mode             string   `json:"mode"` // "embedded" | "hub"
	ProfileID        string   `json:"profileId,omitempty"`
	Token            string   `json:"token,omitempty"`
	PeerID           string   `json:"peerId,omitempty"`
	TargetAuthHeader string   `json:"targetAuthHeader,omitempty"`
	Files            []string `json:"files,omitempty"`
	Reload           *bool    `json:"reload,omitempty"`
}

type geoPushItemResult struct {
	Name            string `json:"name"`
	Status          string `json:"status"` // "pushed" | "up_to_date" | "failed"
	SHA256          string `json:"sha256,omitempty"`
	SizeBytes       int64  `json:"sizeBytes,omitempty"`
	CompressedBytes int64  `json:"compressedBytes,omitempty"`
	Parts           int    `json:"parts,omitempty"`
	Error           string `json:"error,omitempty"`
}

type geoPushResponse struct {
	Results  []geoPushItemResult `json:"results"`
	Reloaded bool                `json:"reloaded"`
}

func defaultGeoPresets() []GeoSourcePreset {
	return []GeoSourcePreset{
		{
			ID:         "loyalsoldier_cdn",
			Label:      "Loyalsoldier (jsDelivr CDN)",
			GeoIPURL:   "https://cdn.jsdelivr.net/gh/Loyalsoldier/v2ray-rules-dat@release/geoip.dat",
			GeoSiteURL: "https://cdn.jsdelivr.net/gh/Loyalsoldier/v2ray-rules-dat@release/geosite.dat",
		},
		{
			ID:         "loyalsoldier",
			Label:      "Loyalsoldier (GitHub Releases)",
			GeoIPURL:   "https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geoip.dat",
			GeoSiteURL: "https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geosite.dat",
		},
		{
			ID:         "v2fly",
			Label:      "v2fly (GitHub Releases)",
			GeoIPURL:   "https://github.com/v2fly/geoip/releases/latest/download/geoip.dat",
			GeoSiteURL: "https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat",
		},
	}
}

func (g *Gateway) geoCacheDir() string {
	if strings.TrimSpace(g.cfg.GeoCacheDir) != "" {
		return g.cfg.GeoCacheDir
	}
	return filepath.Join(os.TempDir(), "nexxara-w-geo-cache")
}

func (g *Gateway) upstreamGeoHTTPClient(proxyURL string) (*http.Client, func(), error) {
	p := strings.TrimSpace(proxyURL)
	if p != "" {
		u, err := url.Parse(p)
		if err != nil {
			return nil, nil, fmt.Errorf("invalid proxyUrl %q: %w", p, err)
		}
		switch strings.ToLower(u.Scheme) {
		case "http", "https", "socks5", "socks5h":
		default:
			return nil, nil, fmt.Errorf("proxyUrl %q must use http, https, socks5, or socks5h", p)
		}
		if u.Host == "" {
			return nil, nil, fmt.Errorf("proxyUrl %q missing host", p)
		}
		tr := &http.Transport{
			Proxy:               http.ProxyURL(u),
			TLSHandshakeTimeout: 15 * time.Second,
			IdleConnTimeout:     30 * time.Second,
		}
		return &http.Client{Transport: tr, Timeout: 120 * time.Second}, tr.CloseIdleConnections, nil
	}
	if g.geoHTTPClient != nil {
		return g.geoHTTPClient, func() {}, nil
	}
	return &http.Client{Timeout: 120 * time.Second}, func() {}, nil
}

func (g *Gateway) loadGeoManifestLocked() (geoCacheManifest, error) {
	dir := g.geoCacheDir()
	out := geoCacheManifest{
		Entries:    make(map[string]GeoCacheEntry),
		Provenance: make(map[string]GeoProvenance),
	}
	bs, err := os.ReadFile(filepath.Join(dir, geoManifestFileName))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return out, nil
		}
		return out, err
	}
	if err := json.Unmarshal(bs, &out); err != nil {
		return geoCacheManifest{
			Entries:    make(map[string]GeoCacheEntry),
			Provenance: make(map[string]GeoProvenance),
		}, nil
	}
	if out.Entries == nil {
		out.Entries = make(map[string]GeoCacheEntry)
	}
	if out.Provenance == nil {
		out.Provenance = make(map[string]GeoProvenance)
	}
	for _, ent := range out.Entries {
		sha := strings.ToLower(strings.TrimSpace(ent.SHA256))
		if sha != "" {
			if _, ok := out.Provenance[sha]; !ok {
				out.Provenance[sha] = GeoProvenance{
					Source:    ent.Source,
					URL:       ent.URL,
					UpdatedAt: ent.FetchedAt,
				}
			}
		}
	}
	return out, nil
}

func (g *Gateway) saveGeoManifestLocked(m geoCacheManifest) error {
	dir := g.geoCacheDir()
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	tmp := filepath.Join(dir, geoManifestFileName+".tmp")
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, geoManifestFileName))
}

func (g *Gateway) listGeoCacheEntriesLocked() ([]GeoCacheEntry, error) {
	dir := g.geoCacheDir()
	manifest, err := g.loadGeoManifestLocked()
	if err != nil {
		return nil, err
	}
	dirEntries, err := os.ReadDir(dir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []GeoCacheEntry{}, nil
		}
		return nil, err
	}
	onDisk := make(map[string]os.FileInfo)
	for _, de := range dirEntries {
		if de.IsDir() || strings.HasPrefix(de.Name(), ".") {
			continue
		}
		if geodata.ValidateAssetName(de.Name()) != nil {
			continue
		}
		if info, serr := de.Info(); serr == nil && info.Mode().IsRegular() {
			onDisk[de.Name()] = info
		}
	}

	dirty := false
	for name := range manifest.Entries {
		if _, ok := onDisk[name]; !ok {
			delete(manifest.Entries, name)
			dirty = true
		}
	}
	for name, info := range onDisk {
		if ent, ok := manifest.Entries[name]; ok && ent.SizeBytes == info.Size() && ent.SHA256 != "" {
			continue
		}
		// Discover manually placed .dat files in cache directory.
		data, rerr := os.ReadFile(filepath.Join(dir, name))
		if rerr != nil || len(data) > geodata.MaxAssetSizeBytes {
			continue
		}
		insp, ierr := geodata.InspectBytes(data, name)
		if ierr != nil {
			continue
		}
		sum := sha256.Sum256(data)
		manifest.Entries[name] = GeoCacheEntry{
			Name:      name,
			Kind:      insp.Kind,
			Source:    "local",
			SizeBytes: int64(len(data)),
			SHA256:    hex.EncodeToString(sum[:]),
			CodeCount: insp.CodeCount,
			FetchedAt: info.ModTime().UTC(),
		}
		dirty = true
	}
	if dirty {
		_ = g.saveGeoManifestLocked(manifest)
	}

	list := make([]GeoCacheEntry, 0, len(manifest.Entries))
	for _, ent := range manifest.Entries {
		list = append(list, ent)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	return list, nil
}

func (g *Gateway) writeGeoCacheFileLocked(name string, data []byte, source, etag, srcURL string) (GeoCacheEntry, error) {
	if err := geodata.ValidateAssetName(name); err != nil {
		return GeoCacheEntry{}, err
	}
	if len(data) == 0 || len(data) > geodata.MaxAssetSizeBytes {
		return GeoCacheEntry{}, fmt.Errorf("geo asset size must be in (0, %d] bytes", geodata.MaxAssetSizeBytes)
	}
	insp, err := geodata.InspectBytes(data, name)
	if err != nil {
		return GeoCacheEntry{}, err
	}
	sum := sha256.Sum256(data)
	hexSum := hex.EncodeToString(sum[:])

	dir := g.geoCacheDir()
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return GeoCacheEntry{}, err
	}
	tmp := filepath.Join(dir, fmt.Sprintf(".%s.%d.tmp", name, time.Now().UnixNano()))
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return GeoCacheEntry{}, err
	}
	if err := os.Rename(tmp, filepath.Join(dir, name)); err != nil {
		_ = os.Remove(tmp)
		return GeoCacheEntry{}, err
	}

	entry := GeoCacheEntry{
		Name:      name,
		Kind:      insp.Kind,
		Source:    source,
		SizeBytes: int64(len(data)),
		SHA256:    hexSum,
		CodeCount: insp.CodeCount,
		FetchedAt: time.Now().UTC(),
		ETag:      strings.TrimSpace(etag),
		URL:       strings.TrimSpace(srcURL),
	}
	manifest, err := g.loadGeoManifestLocked()
	if err != nil {
		return GeoCacheEntry{}, err
	}
	manifest.Entries[name] = entry
	manifest.Provenance[hexSum] = GeoProvenance{
		Source:    source,
		URL:       strings.TrimSpace(srcURL),
		UpdatedAt: entry.FetchedAt,
	}
	if err := g.saveGeoManifestLocked(manifest); err != nil {
		return GeoCacheEntry{}, err
	}
	return entry, nil
}

func (g *Gateway) handleGeoCacheList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
		return
	}
	g.geoMu.Lock()
	entries, err := g.listGeoCacheEntriesLocked()
	manifest, _ := g.loadGeoManifestLocked()
	g.geoMu.Unlock()
	if err != nil {
		writeJSONErr(w, http.StatusInternalServerError, "GEO_CACHE_LIST_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, geoCacheListResponse{
		CacheDir:   g.geoCacheDir(),
		Entries:    entries,
		Provenance: manifest.Provenance,
		Presets:    defaultGeoPresets(),
	})
}

func applyMirrorPrefix(rawURL, mirrorPrefix string) string {
	mp := strings.TrimSpace(mirrorPrefix)
	if mp == "" {
		return rawURL
	}
	if !strings.HasSuffix(mp, "/") {
		mp += "/"
	}
	return mp + rawURL
}

func validateUpstreamHTTPURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return fmt.Errorf("invalid URL %q: %w", raw, err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("URL %q must use http or https", raw)
	}
	if u.Host == "" {
		return fmt.Errorf("URL %q missing host", raw)
	}
	return nil
}

func parseSHA256SumText(raw string) string {
	for _, field := range strings.Fields(raw) {
		cand := strings.ToLower(strings.TrimSpace(field))
		if len(cand) == 64 {
			if _, err := hex.DecodeString(cand); err == nil {
				return cand
			}
		}
	}
	return ""
}

func (g *Gateway) fetchUpstreamGeoFile(ctx context.Context, cli *http.Client, rawURL, prevETag string) (data []byte, etag string, notModified bool, err error) {
	if err := validateUpstreamHTTPURL(rawURL); err != nil {
		return nil, "", false, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, "", false, err
	}
	req.Header.Set("User-Agent", "Nexxara-W/"+g.cfg.Version)
	if prevETag != "" {
		req.Header.Set("If-None-Match", prevETag)
	}
	resp, err := cli.Do(req)
	if err != nil {
		return nil, "", false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified {
		return nil, prevETag, true, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", false, fmt.Errorf("upstream returned HTTP %d for %s", resp.StatusCode, rawURL)
	}
	payload, err := io.ReadAll(io.LimitReader(resp.Body, geodata.MaxAssetSizeBytes+1))
	if err != nil {
		return nil, "", false, err
	}
	if len(payload) > geodata.MaxAssetSizeBytes {
		return nil, "", false, fmt.Errorf("upstream file exceeds %d bytes limit", geodata.MaxAssetSizeBytes)
	}

	// Best-effort companion .sha256sum verification (Loyalsoldier & v2fly releases publish <file>.sha256sum).
	sumReq, serr := http.NewRequestWithContext(ctx, http.MethodGet, rawURL+".sha256sum", nil)
	if serr == nil {
		sumReq.Header.Set("User-Agent", "Nexxara-W/"+g.cfg.Version)
		if sumResp, doErr := cli.Do(sumReq); doErr == nil {
			defer sumResp.Body.Close()
			if sumResp.StatusCode == http.StatusOK {
				sumBody, _ := io.ReadAll(io.LimitReader(sumResp.Body, 4096))
				if expected := parseSHA256SumText(string(sumBody)); expected != "" {
					actualSum := sha256.Sum256(payload)
					actualHex := hex.EncodeToString(actualSum[:])
					if actualHex != expected {
						return nil, "", false, fmt.Errorf("sha256sum mismatch for %s (expected %s, got %s)", rawURL, expected, actualHex)
					}
				}
			}
		}
	}

	return payload, resp.Header.Get("ETag"), false, nil
}

func (g *Gateway) handleGeoCacheUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	var req geoCacheUpdateRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	srcID := strings.ToLower(strings.TrimSpace(req.Source))
	if srcID == "" {
		srcID = "loyalsoldier_cdn"
	}

	httpCli, cleanupCli, perr := g.upstreamGeoHTTPClient(req.ProxyURL)
	if perr != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_PROXY_URL", perr.Error())
		return
	}
	defer cleanupCli()

	urlMap := make(map[string]string)
	switch srcID {
	case "loyalsoldier_cdn":
		for _, p := range defaultGeoPresets() {
			if p.ID == srcID {
				urlMap[geodata.DefaultGeoIPFile] = p.GeoIPURL
				urlMap[geodata.DefaultGeoSiteFile] = p.GeoSiteURL
			}
		}
	case "loyalsoldier", "v2fly":
		for _, p := range defaultGeoPresets() {
			if p.ID == srcID {
				urlMap[geodata.DefaultGeoIPFile] = applyMirrorPrefix(p.GeoIPURL, req.MirrorPrefix)
				urlMap[geodata.DefaultGeoSiteFile] = applyMirrorPrefix(p.GeoSiteURL, req.MirrorPrefix)
			}
		}
	case "custom":
		if u := strings.TrimSpace(req.GeoIPURL); u != "" {
			urlMap[geodata.DefaultGeoIPFile] = u
		}
		if u := strings.TrimSpace(req.GeoSiteURL); u != "" {
			urlMap[geodata.DefaultGeoSiteFile] = u
		}
		if len(urlMap) == 0 {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_REQUEST", "custom source requires geoipUrl and/or geositeUrl")
			return
		}
	default:
		writeJSONErr(w, http.StatusBadRequest, "INVALID_SOURCE", "source must be loyalsoldier_cdn, loyalsoldier, v2fly, or custom")
		return
	}

	wantFiles := req.Files
	if len(wantFiles) == 0 {
		for k := range urlMap {
			wantFiles = append(wantFiles, k)
		}
		sort.Strings(wantFiles)
	}

	g.geoMu.Lock()
	manifest, _ := g.loadGeoManifestLocked()
	g.geoMu.Unlock()

	var updated []GeoCacheEntry
	var skipped []string
	for _, name := range wantFiles {
		name = strings.TrimSpace(name)
		targetURL, ok := urlMap[name]
		if !ok {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_REQUEST", fmt.Sprintf("no upstream URL configured for %q", name))
			return
		}
		prevETag := ""
		if prev, exists := manifest.Entries[name]; exists && prev.URL == targetURL {
			if _, statErr := os.Stat(filepath.Join(g.geoCacheDir(), name)); statErr == nil {
				prevETag = prev.ETag
			}
		}
		payload, etag, notMod, err := g.fetchUpstreamGeoFile(r.Context(), httpCli, targetURL, prevETag)
		if err != nil {
			writeJSONErr(w, http.StatusBadGateway, "GEO_UPSTREAM_FETCH_FAILED", fmt.Sprintf("fetch %s: %v", name, err))
			return
		}
		if notMod {
			skipped = append(skipped, name)
			continue
		}
		g.geoMu.Lock()
		ent, werr := g.writeGeoCacheFileLocked(name, payload, srcID, etag, targetURL)
		g.geoMu.Unlock()
		if werr != nil {
			writeJSONErr(w, http.StatusBadRequest, "GEO_INVALID_FORMAT", fmt.Sprintf("validate %s: %v", name, werr))
			return
		}
		updated = append(updated, ent)
	}
	if updated == nil {
		updated = []GeoCacheEntry{}
	}
	writeJSON(w, http.StatusOK, geoCacheUpdateResponse{
		Updated: updated,
		Skipped: skipped,
	})
}

func (g *Gateway) handleGeoCacheUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if err := geodata.ValidateAssetName(name); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_GEO_NAME", err.Error())
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, geodata.MaxAssetSizeBytes+1))
	if err != nil {
		writeJSONErr(w, http.StatusBadRequest, "READ_BODY_FAILED", err.Error())
		return
	}
	if len(data) == 0 {
		writeJSONErr(w, http.StatusBadRequest, "GEO_INVALID_FORMAT", "empty upload body")
		return
	}
	if len(data) > geodata.MaxAssetSizeBytes {
		writeJSONErr(w, http.StatusRequestEntityTooLarge, "GEO_TOO_LARGE", fmt.Sprintf("file exceeds %d bytes limit", geodata.MaxAssetSizeBytes))
		return
	}
	g.geoMu.Lock()
	ent, err := g.writeGeoCacheFileLocked(name, data, "upload", "", "")
	g.geoMu.Unlock()
	if err != nil {
		writeJSONErr(w, http.StatusBadRequest, "GEO_INVALID_FORMAT", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ent)
}

func (g *Gateway) handleGeoCacheDelete(w http.ResponseWriter, r *http.Request, name string) {
	if r.Method != http.MethodDelete {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected DELETE")
		return
	}
	name = strings.TrimSpace(name)
	if err := geodata.ValidateAssetName(name); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_GEO_NAME", err.Error())
		return
	}
	g.geoMu.Lock()
	defer g.geoMu.Unlock()
	target := filepath.Join(g.geoCacheDir(), name)
	if err := os.Remove(target); err != nil && !errors.Is(err, os.ErrNotExist) {
		writeJSONErr(w, http.StatusInternalServerError, "GEO_CACHE_DELETE_FAILED", err.Error())
		return
	}
	if manifest, err := g.loadGeoManifestLocked(); err == nil {
		delete(manifest.Entries, name)
		_ = g.saveGeoManifestLocked(manifest)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "deleted": name})
}

type targetAPICaller func(ctx context.Context, method, apiSubpath string, contentType string, body []byte) (int, []byte, error)

func (g *Gateway) buildGeoTargetCaller(req geoPushRequest) (targetAPICaller, error) {
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" {
		mode = "embedded"
	}
	peerID := strings.TrimSpace(req.PeerID)
	targetAuth := strings.TrimSpace(req.TargetAuthHeader)

	resolvePath := func(apiSubpath string) string {
		if peerID != "" {
			return "/api/v1/cluster/nodes/" + url.PathEscape(peerID) + "/proxy" + strings.TrimPrefix(apiSubpath, "/api/v1")
		}
		return apiSubpath
	}

	switch mode {
	case "embedded":
		if g.cfg.HostNode == nil || !g.cfg.HostNode.Status().Running {
			return nil, errors.New("embedded local node is not running")
		}
		handler := g.cfg.HostNode.Handler()
		tok := strings.TrimSpace(req.Token)
		return func(ctx context.Context, method, apiSubpath, contentType string, body []byte) (int, []byte, error) {
			httpReq, err := http.NewRequestWithContext(ctx, method, "http://127.0.0.1"+resolvePath(apiSubpath), bytes.NewReader(body))
			if err != nil {
				return 0, nil, err
			}
			httpReq.RemoteAddr = "127.0.0.1:0"
			if contentType != "" {
				httpReq.Header.Set("Content-Type", contentType)
			}
			if tok != "" {
				httpReq.Header.Set("Authorization", "Bearer "+tok)
			}
			if peerID != "" && targetAuth != "" {
				httpReq.Header.Set("X-Target-Authorization", targetAuth)
			}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httpReq)
			return rec.Code, rec.Body.Bytes(), nil
		}, nil

	case "hub":
		prof, ok := g.lookupTargetProfile(strings.TrimSpace(req.ProfileID))
		if !ok {
			return nil, errors.New("target profile not found")
		}
		baseURL, err := url.Parse(prof.BaseURL)
		if err != nil {
			return nil, fmt.Errorf("invalid target baseUrl: %w", err)
		}
		tr, err := g.getHTTPTransport(prof)
		if err != nil {
			return nil, fmt.Errorf("prepare target transport: %w", err)
		}
		cli := &http.Client{Transport: tr, Timeout: 60 * time.Second}
		authTok := strings.TrimSpace(req.Token)
		if authTok == "" {
			authTok = strings.TrimSpace(prof.AuthSecret)
		}
		return func(ctx context.Context, method, apiSubpath, contentType string, body []byte) (int, []byte, error) {
			fullPath := resolvePath(apiSubpath)
			u := *baseURL
			if idx := strings.IndexByte(fullPath, '?'); idx >= 0 {
				u.Path = fullPath[:idx]
				u.RawQuery = fullPath[idx+1:]
			} else {
				u.Path = fullPath
				u.RawQuery = ""
			}
			httpReq, err := http.NewRequestWithContext(ctx, method, u.String(), bytes.NewReader(body))
			if err != nil {
				return 0, nil, err
			}
			if contentType != "" {
				httpReq.Header.Set("Content-Type", contentType)
			}
			if authTok != "" {
				httpReq.Header.Set("Authorization", "Bearer "+authTok)
			}
			if peerID != "" && targetAuth != "" {
				httpReq.Header.Set("X-Target-Authorization", targetAuth)
			}
			resp, err := cli.Do(httpReq)
			if err != nil {
				return 0, nil, err
			}
			defer resp.Body.Close()
			respBody, rerr := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
			return resp.StatusCode, respBody, rerr
		}, nil

	default:
		return nil, fmt.Errorf("unsupported push mode %q (expected embedded or hub)", mode)
	}
}

func compressGzipBytes(raw []byte) ([]byte, error) {
	var buf bytes.Buffer
	gw, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
	if err != nil {
		return nil, err
	}
	if _, err := gw.Write(raw); err != nil {
		_ = gw.Close()
		return nil, err
	}
	if err := gw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func extractAPIErrorMsg(status int, body []byte) string {
	var apiErr struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	if json.Unmarshal(body, &apiErr) == nil && (apiErr.Code != "" || apiErr.Message != "") {
		if apiErr.Code != "" && apiErr.Message != "" {
			return fmt.Sprintf("HTTP %d %s: %s", status, apiErr.Code, apiErr.Message)
		}
		return fmt.Sprintf("HTTP %d: %s%s", status, apiErr.Code, apiErr.Message)
	}
	s := strings.TrimSpace(string(body))
	if len(s) > 240 {
		s = s[:240]
	}
	if s == "" {
		return fmt.Sprintf("HTTP %d", status)
	}
	return fmt.Sprintf("HTTP %d: %s", status, s)
}

func pushGeoSourceForEntry(ent GeoCacheEntry) string {
	src := strings.TrimSpace(ent.Source)
	if src == "custom" {
		if u := strings.TrimSpace(ent.URL); u != "" && len(u) <= geodata.MaxSourceLen {
			if norm, err := geodata.NormalizeSource(u); err == nil && norm != "" {
				return norm
			}
		}
	}
	if norm, err := geodata.NormalizeSource(src); err == nil {
		return norm
	}
	return ""
}

func pushOneGeoAssetChunked(ctx context.Context, call targetAPICaller, name string, raw []byte, expectedSHA, source string, tags []string, reload bool) (compressedBytes int64, parts int, err error) {
	gz, err := compressGzipBytes(raw)
	if err != nil {
		return 0, 0, fmt.Errorf("gzip %s: %w", name, err)
	}

	initBody, _ := json.Marshal(model.GeoUploadInitRequest{
		TotalBytes: int64(len(gz)),
		SHA256:     expectedSHA,
		Gzip:       true,
		Source:     source,
		Tags:       tags,
	})
	st, respBody, err := call(ctx, http.MethodPost, "/api/v1/assets/geo/"+url.PathEscape(name)+"/uploads", "application/json", initBody)
	if err != nil {
		return 0, 0, fmt.Errorf("init upload: %w", err)
	}
	if st < 200 || st >= 300 {
		return 0, 0, fmt.Errorf("init upload failed: %s", extractAPIErrorMsg(st, respBody))
	}
	var initResp model.GeoUploadInitResponse
	if err := json.Unmarshal(respBody, &initResp); err != nil || initResp.UploadID == "" {
		return 0, 0, fmt.Errorf("invalid init upload response")
	}

	chunkSize := geoPushChunkBytes
	if initResp.ChunkBytes > 0 && initResp.ChunkBytes < chunkSize {
		chunkSize = initResp.ChunkBytes
	}

	partIdx := 0
	for off := 0; off < len(gz); off += chunkSize {
		end := off + chunkSize
		if end > len(gz) {
			end = len(gz)
		}
		partPath := fmt.Sprintf("/api/v1/assets/geo/%s/uploads/%s?part=%d",
			url.PathEscape(name), url.PathEscape(initResp.UploadID), partIdx)
		pst, pbody, perr := call(ctx, http.MethodPut, partPath, "application/octet-stream", gz[off:end])
		if perr != nil {
			return 0, partIdx, fmt.Errorf("upload part %d: %w", partIdx, perr)
		}
		if pst < 200 || pst >= 300 {
			return 0, partIdx, fmt.Errorf("upload part %d failed: %s", partIdx, extractAPIErrorMsg(pst, pbody))
		}
		partIdx++
	}

	commitPath := fmt.Sprintf("/api/v1/assets/geo/%s/uploads/%s/commit",
		url.PathEscape(name), url.PathEscape(initResp.UploadID))
	if reload {
		commitPath += "?reload=true"
	}
	cst, cbody, cerr := call(ctx, http.MethodPost, commitPath, "application/json", nil)
	if cerr != nil {
		return int64(len(gz)), partIdx, fmt.Errorf("commit upload: %w", cerr)
	}
	if cst < 200 || cst >= 300 {
		return int64(len(gz)), partIdx, fmt.Errorf("commit upload failed: %s", extractAPIErrorMsg(cst, cbody))
	}
	return int64(len(gz)), partIdx, nil
}

func (g *Gateway) handleGeoPush(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
		return
	}
	var req geoPushRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&req); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	reload := true
	if req.Reload != nil {
		reload = *req.Reload
	}

	caller, err := g.buildGeoTargetCaller(req)
	if err != nil {
		writeJSONErr(w, http.StatusBadRequest, "GEO_PUSH_TARGET_INVALID", err.Error())
		return
	}

	g.geoMu.Lock()
	cachedList, err := g.listGeoCacheEntriesLocked()
	g.geoMu.Unlock()
	if err != nil {
		writeJSONErr(w, http.StatusInternalServerError, "GEO_CACHE_READ_FAILED", err.Error())
		return
	}
	cachedByName := make(map[string]GeoCacheEntry, len(cachedList))
	for _, ent := range cachedList {
		cachedByName[ent.Name] = ent
	}

	targetFiles := req.Files
	if len(targetFiles) == 0 {
		for _, ent := range cachedList {
			targetFiles = append(targetFiles, ent.Name)
		}
	}
	if len(targetFiles) == 0 {
		writeJSONErr(w, http.StatusBadRequest, "GEO_CACHE_EMPTY", "no cached Geo .dat files available; pull from upstream or upload first")
		return
	}

	// Query target's current Geo assets for idempotent SHA-256 skip.
	remoteMeta := make(map[string]model.GeoAssetMeta)
	lstSt, lstBody, lerr := caller(r.Context(), http.MethodGet, "/api/v1/assets/geo", "", nil)
	if lerr != nil {
		writeJSONErr(w, http.StatusBadGateway, "GEO_TARGET_UNREACHABLE", lerr.Error())
		return
	}
	if lstSt == http.StatusUnauthorized || lstSt == http.StatusForbidden {
		writeJSONErr(w, lstSt, "GEO_TARGET_UNAUTHORIZED", extractAPIErrorMsg(lstSt, lstBody))
		return
	}
	if lstSt == http.StatusNotFound {
		writeJSONErr(w, http.StatusNotImplemented, "GEO_TARGET_UNSUPPORTED",
			"target node does not expose /api/v1/assets/geo (upgrade target Nexxara-core binary or compile with proxy/xray extension)")
		return
	}
	if lstSt >= 200 && lstSt < 300 {
		var metas []model.GeoAssetMeta
		if json.Unmarshal(lstBody, &metas) == nil {
			for _, m := range metas {
				remoteMeta[m.Name] = m
			}
		}
	}

	results := make([]geoPushItemResult, 0, len(targetFiles))
	anyPushed := false
	for _, name := range targetFiles {
		name = strings.TrimSpace(name)
		ent, ok := cachedByName[name]
		if !ok {
			results = append(results, geoPushItemResult{
				Name:   name,
				Status: "failed",
				Error:  "not found in control-plane cache",
			})
			continue
		}
		pushSource := pushGeoSourceForEntry(ent)
		if rm, exists := remoteMeta[name]; exists && strings.ToLower(strings.TrimSpace(rm.SHA256)) == strings.ToLower(ent.SHA256) {
			// Best-effort backfill of Core-side provenance if the node asset predates .meta.json.
			if strings.TrimSpace(rm.Source) == "" && pushSource != "" {
				patchBody, _ := json.Marshal(model.GeoAssetMetaPatchRequest{Source: &pushSource})
				_, _, _ = caller(r.Context(), http.MethodPatch, "/api/v1/assets/geo/"+url.PathEscape(name), "application/json", patchBody)
			}
			results = append(results, geoPushItemResult{
				Name:      name,
				Status:    "up_to_date",
				SHA256:    ent.SHA256,
				SizeBytes: ent.SizeBytes,
			})
			continue
		}
		raw, rerr := os.ReadFile(filepath.Join(g.geoCacheDir(), name))
		if rerr != nil {
			results = append(results, geoPushItemResult{
				Name:   name,
				Status: "failed",
				Error:  rerr.Error(),
			})
			continue
		}
		compBytes, parts, perr := pushOneGeoAssetChunked(r.Context(), caller, name, raw, ent.SHA256, pushSource, nil, reload)
		if perr != nil {
			results = append(results, geoPushItemResult{
				Name:   name,
				Status: "failed",
				Error:  perr.Error(),
			})
			continue
		}
		anyPushed = true
		results = append(results, geoPushItemResult{
			Name:            name,
			Status:          "pushed",
			SHA256:          ent.SHA256,
			SizeBytes:       int64(len(raw)),
			CompressedBytes: compBytes,
			Parts:           parts,
		})
	}

	writeJSON(w, http.StatusOK, geoPushResponse{
		Results:  results,
		Reloaded: anyPushed && reload,
	})
}
