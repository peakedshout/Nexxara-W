package e2e

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/peakedshout/Nexxara-W/internal/bff"
	"github.com/peakedshout/Nexxara-W/internal/hostnode"
	"github.com/peakedshout/Nexxara-W/internal/profiles"
	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
	"github.com/peakedshout/Nexxara-core/pkg/model"
	"github.com/peakedshout/Nexxara-core/pkg/transport/identity"
	"github.com/peakedshout/Nexxara-core/sdk"

	_ "github.com/peakedshout/Nexxara-core/pkg/ext/admission"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/cluster"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/forward"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/graph"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/nxrpc"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/proxy"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/ssh"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/xray"
)

func freeTCPAddr(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("allocate free TCP port: %v", err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()
	return addr
}

func freeUDPAddr(t *testing.T) string {
	t.Helper()
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("allocate free UDP port: %v", err)
	}
	addr := pc.LocalAddr().String()
	_ = pc.Close()
	return addr
}

func doReq(t *testing.T, client *http.Client, method, url string, body any, headers map[string]string) (int, []byte, http.Header) {
	t.Helper()
	var r io.Reader
	ct := ""
	switch v := body.(type) {
	case nil:
	case string:
		r = strings.NewReader(v)
		ct = "text/plain; charset=utf-8"
	case []byte:
		r = bytes.NewReader(v)
		ct = "text/plain; charset=utf-8"
	default:
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatalf("marshal request: %v", err)
		}
		r = bytes.NewReader(b)
		ct = "application/json"
	}
	req, err := http.NewRequest(method, url, r)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if ct != "" {
		req.Header.Set("Content-Type", ct)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s failed: %v", method, url, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, raw, resp.Header
}

// TestE2E_MultiNodeClusterFederation boots 3 genuine PKI-authenticated Nexxara nodes
// (seed-coord + outbound_only entry-gw + exit-hk) behind Nexxara-W's BFF and verifies
// real mTLS federation convergence, ReverseRpc summaries, role/tag route resolution,
// and cluster-scale topology graphs.
func TestE2E_MultiNodeClusterFederation(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	root := t.TempDir()
	ca, err := identity.GenerateCAWithAlgorithm("e2e-mesh", "ed25519", 24*time.Hour)
	if err != nil {
		t.Fatalf("generate CA: %v", err)
	}
	caCertPath := filepath.Join(root, "ca.crt")
	caKeyPath := filepath.Join(root, "ca.key")
	if err := ca.SaveCA(caCertPath, caKeyPath); err != nil {
		t.Fatalf("save CA: %v", err)
	}
	caCertBytes, _ := os.ReadFile(caCertPath)

	type nodeSpec struct {
		name         string
		tier         string
		infra        []string
		tags         []string
		reachability string
		clusterAddr  string
		signalOn     bool
		exportsYAML  string
		aclsYAML     string
	}

	seedClusterAddr := freeTCPAddr(t)
	exitClusterAddr := freeTCPAddr(t)

	specs := []nodeSpec{
		{
			name: "seed-coord", tier: identity.TierSeed, infra: []string{identity.InfraSignal, identity.InfraRelay}, tags: []string{"core"},
			reachability: "public", clusterAddr: seedClusterAddr, signalOn: true,
			aclsYAML: "acls:\n  - id: dev-clients\n    subjectTags: [dev]\n    allowExports: [egress:hk-main, service:hk-gateway]\n    allowHops: [tag:hk]\n    quota: std-100m\n",
		},
		{
			name: "entry-gw", tier: identity.TierMember, tags: []string{"office", "entry"},
			reachability: "outbound_only",
		},
		{
			name: "exit-hk", tier: identity.TierMember, infra: []string{identity.InfraHop}, tags: []string{"hk", "premium"},
			reachability: "public", clusterAddr: exitClusterAddr,
			exportsYAML: "exports:\n  - kind: egress\n    name: hk-main\n    tags: [hk]\n  - kind: service\n    name: hk-gateway\n    protocol: tcp\n    address: 127.0.0.1\n    port: 18443\n",
		},
		{
			name: "leaf-c1", tier: identity.TierLeaf, tags: []string{"dev"},
			reachability: "outbound_only",
		},
	}

	peerIDs := make(map[string]string)
	var nodes []*sdk.Node
	var leafNode *sdk.Node
	var seedWorkDir, seedCfgPath string

	for _, sp := range specs {
		dir := filepath.Join(root, sp.name)
		pkiDir := filepath.Join(dir, "pki")
		if err := os.MkdirAll(filepath.Join(dir, "service"), 0o750); err != nil {
			t.Fatalf("mkdir %s: %v", sp.name, err)
		}
		if err := os.MkdirAll(pkiDir, 0o750); err != nil {
			t.Fatalf("mkdir pki: %v", err)
		}
		_ = os.WriteFile(filepath.Join(pkiDir, "ca.crt"), caCertBytes, 0o644)

		keyPath := filepath.Join(pkiDir, "node.key")
		nodeID, err := identity.LoadOrCreate(keyPath)
		if err != nil {
			t.Fatalf("node key %s: %v", sp.name, err)
		}
		certPEM, _, err := ca.SignNodeCert(nodeID.PublicKey, sp.name, sp.tier, sp.infra, 24*time.Hour)
		if err != nil {
			t.Fatalf("sign cert %s: %v", sp.name, err)
		}
		_ = os.WriteFile(filepath.Join(pkiDir, "node.crt"), certPEM, 0o644)
		peerIDs[sp.name] = nodeID.PeerID

		var b strings.Builder
		fmt.Fprintf(&b, "_nexxara: manager\nlocalDir: %s\naddr: 127.0.0.1:0\nlinkMode: 0\ntimeout: 3000\nidentity:\n  keyPath: pki/node.key\n  certPath: pki/node.crt\n  caCertPath: pki/ca.crt\n", dir)
		fmt.Fprintf(&b, "cluster:\n  enable: true\n  driver: federation\n  clusterName: e2e-mesh\n  nodeName: %s\n  tier: %s\n",
			sp.name, sp.tier)
		if sp.clusterAddr != "" {
			fmt.Fprintf(&b, "  listen:\n    - addr: tcp://%s\n      advertise: tcp://%s\n", sp.clusterAddr, sp.clusterAddr)
		}
		if sp.signalOn {
			b.WriteString("  capabilities:\n    signal:\n      enable: true\n    relay:\n      enable: true\n")
		}
		if sp.name == "seed-coord" {
			b.WriteString("admission:\n  enable: true\n  mode: denylist\n  filePath: runtime/admission.json\n")
		}

		cfgPath := filepath.Join(dir, "manager.yaml")
		if err := os.WriteFile(cfgPath, []byte(b.String()), 0o640); err != nil {
			t.Fatalf("write manager.yaml %s: %v", sp.name, err)
		}

		// Write mutable runtime/cluster.yaml per Core 9d0c84d strict boot/runtime separation.
		var rt strings.Builder
		fmt.Fprintf(&rt, "reachability: %s\nvisibility: summary\n", sp.reachability)
		if len(sp.tags) > 0 {
			fmt.Fprintf(&rt, "tags: [%s]\n", strings.Join(sp.tags, ", "))
		}
		for _, capName := range sp.infra {
			if capName == identity.InfraHop {
				rt.WriteString("hop:\n  enable: true\n")
				break
			}
		}
		fmt.Fprintf(&rt, "seeds:\n  - name: seed-coord\n    addrs: [tcp://%s]\n", seedClusterAddr)
		if sp.exportsYAML != "" {
			rt.WriteString(sp.exportsYAML)
		}
		if sp.aclsYAML != "" {
			rt.WriteString(sp.aclsYAML)
		}
		rtDir := filepath.Join(dir, "runtime")
		if err := os.MkdirAll(rtDir, 0o750); err != nil {
			t.Fatalf("mkdir runtime %s: %v", sp.name, err)
		}
		if err := os.WriteFile(filepath.Join(rtDir, "cluster.yaml"), []byte(rt.String()), 0o600); err != nil {
			t.Fatalf("write runtime/cluster.yaml %s: %v", sp.name, err)
		}

		if sp.name == "seed-coord" {
			seedWorkDir = dir
			seedCfgPath = cfgPath
			continue
		}
	}

	// 1. Mount seed-coord inside Nexxara-W hostnode.Manager + BFF Gateway
	mgr := hostnode.NewManager(seedWorkDir, true)
	if err := mgr.StartWithConfig(ctx, seedCfgPath); err != nil {
		t.Fatalf("start seed-coord via hostnode.Manager: %v", err)
	}
	defer func() { _ = mgr.Stop() }()

	vault, err := profiles.Open(filepath.Join(root, "vault"))
	if err != nil {
		t.Fatalf("open vault: %v", err)
	}
	gw, err := bff.New(bff.Config{
		Version:    "e2e-test",
		Mode:       "unified",
		ListenAddr: "127.0.0.1:0",
		HostNode:   mgr,
		Vault:      vault,
		RunCtx:     ctx,
	})
	if err != nil {
		t.Fatalf("create BFF gateway: %v", err)
	}
	defer gw.Close()
	mux := http.NewServeMux()
	mux.Handle("/api/v1/", mgr.Handler())
	mux.Handle("/metrics", mgr.Handler())
	gw.Register(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	// 2. Boot entry-gw (outbound_only member), exit-hk (member+hop+exports), and leaf-c1 (untrusted leaf)
	for _, name := range []string{"entry-gw", "exit-hk", "leaf-c1"} {
		cfgPath := filepath.Join(root, name, "manager.yaml")
		n, err := sdk.NewNode(sdk.NodeOptions{
			ConfigPath:   cfgPath,
			ForceBuiltin: true,
		})
		if err != nil {
			t.Fatalf("new peer %s: %v", name, err)
		}
		if err := n.Start(ctx); err != nil {
			t.Fatalf("start peer %s: %v", name, err)
		}
		if name == "leaf-c1" {
			leafNode = n
		}
		nodes = append(nodes, n)
	}
	defer func() {
		for _, n := range nodes {
			_ = n.Stop()
		}
	}()

	httpClient := srv.Client()

	// 3. Wait for all 3 backbone peers (seed + 2 members) and 1 leaf peer to converge
	deadline := time.Now().Add(15 * time.Second)
	var cStatus model.ClusterStatusView
	for time.Now().Before(deadline) {
		code, raw, _ := doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/cluster/status", nil, nil)
		if code == http.StatusOK && json.Unmarshal(raw, &cStatus) == nil && cStatus.OnlineNodes >= 3 && cStatus.ReversePeers >= 1 && cStatus.LeafPeers >= 1 {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if cStatus.OnlineNodes < 3 || cStatus.TotalNodes < 3 {
		t.Fatalf("expected 3 online backbone peers (seed + 2 members), got %+v", cStatus)
	}
	if cStatus.Tier != model.ClusterTierSeed {
		t.Fatalf("expected seed-coord tier=seed, got %+v", cStatus)
	}
	if cStatus.ReversePeers < 1 {
		t.Fatalf("expected outbound_only entry-gw via ReverseRpc (reversePeers>=1), got %+v", cStatus)
	}
	if cStatus.LeafPeers < 1 {
		t.Fatalf("expected leaf-c1 attached to seed (leafPeers>=1), got %+v", cStatus)
	}

	// 4. Verify backbone directory excludes leaf-c1 and canonical 5D selectors resolve accurately
	code, raw, _ := doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/cluster/nodes", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("GET /cluster/nodes -> %d %s", code, raw)
	}
	var cNodes []model.ClusterNodeView
	if err := json.Unmarshal(raw, &cNodes); err != nil || len(cNodes) != 3 {
		t.Fatalf("expected 3 backbone peers in global CRDT (leaf excluded), got len=%d err=%v", len(cNodes), err)
	}

	for _, tc := range []struct {
		target   string
		wantNode string
	}{
		{"egress:*", "exit-hk"},
		{"egress:hk-main", "exit-hk"},
		{"service:hk-gateway", "exit-hk"},
		{"hop:*", "exit-hk"},
		{"signal:*", "seed-coord"},
		{"tag:hk", "exit-hk"},
	} {
		code, raw, _ = doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/cluster/resolve?target="+tc.target+"&selector=lowest_rtt", nil, nil)
		if code != http.StatusOK {
			t.Fatalf("resolve %s -> %d %s", tc.target, code, raw)
		}
		var resolved model.ClusterRouteRecord
		if err := json.Unmarshal(raw, &resolved); err != nil || resolved.NodeName != tc.wantNode {
			t.Fatalf("expected %s to resolve to %s, got %+v", tc.target, tc.wantNode, resolved)
		}
	}

	// 4b. Verify GET/PUT /api/v1/cluster/policy + resolve?detail=true
	code, raw, _ = doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/cluster/policy", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("GET /cluster/policy -> %d %s", code, raw)
	}
	var polView model.ClusterPolicyView
	if err := json.Unmarshal(raw, &polView); err != nil || len(polView.ACLs) != 1 || polView.ACLs[0].ID != "dev-clients" {
		t.Fatalf("expected initial dev-clients ACL from GET /cluster/policy, got %+v", polView)
	}

	prevPolicyVer := cStatus.PolicyVersion
	code, raw, _ = doReq(t, httpClient, http.MethodPut, srv.URL+"/api/v1/cluster/policy", map[string]any{
		"acls": []model.ClusterACLRule{
			{
				ID:           "dev-clients-v2",
				SubjectTags:  []string{"dev"},
				AllowExports: []string{"egress:hk-main", "service:hk-gateway"},
				AllowHops:    []string{"tag:hk"},
				Quota:        "pro-200m",
			},
		},
	}, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"ok":true`) {
		t.Fatalf("PUT /cluster/policy -> %d %s", code, raw)
	}
	code, raw, _ = doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/cluster/policy", nil, nil)
	if code != http.StatusOK || json.Unmarshal(raw, &polView) != nil || polView.Version <= prevPolicyVer || polView.ACLs[0].ID != "dev-clients-v2" {
		t.Fatalf("expected updated policy from GET /cluster/policy, got %+v", polView)
	}

	code, raw, _ = doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/cluster/resolve?target=egress:hk-main&detail=true", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("resolve?detail=true -> %d %s", code, raw)
	}
	var resDetail model.ClusterResolveDetail
	if err := json.Unmarshal(raw, &resDetail); err != nil || resDetail.MatchedExport == nil || resDetail.MatchedExport.Name != "hk-main" || len(resDetail.Candidates) == 0 {
		t.Fatalf("unexpected ClusterResolveDetail: %+v", resDetail)
	}

	// 4c. Verify leaf-c1 holds a valid Seed-signed short-lived capability grant via GET /api/v1/cluster/grant
	leafSrv := httptest.NewServer(leafNode.Handler())
	defer leafSrv.Close()
	var leafGrant model.ClusterCapabilityGrant
	grantDeadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(grantDeadline) {
		code, raw, _ = doReq(t, leafSrv.Client(), http.MethodGet, leafSrv.URL+"/api/v1/cluster/grant", nil, nil)
		if code == http.StatusOK && json.Unmarshal(raw, &leafGrant) == nil && len(leafGrant.AllowExports) >= 1 {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if leafGrant.SubPeerID != peerIDs["leaf-c1"] || leafGrant.IssuerPeerID != peerIDs["seed-coord"] || len(leafGrant.AllowExports) == 0 {
		t.Fatalf("expected valid seed-signed capability grant on leaf-c1, got %+v", leafGrant)
	}

	// 4d. Verify GET /api/v1/cluster/leaves + ?includeLeaves=true + ext/admission blacklist kick
	code, raw, _ = doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/cluster/leaves", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("GET /cluster/leaves -> %d %s", code, raw)
	}
	var leafSessions []model.ClusterLeafSessionView
	if err := json.Unmarshal(raw, &leafSessions); err != nil || len(leafSessions) != 1 || leafSessions[0].PeerID != peerIDs["leaf-c1"] {
		t.Fatalf("expected leaf-c1 in GET /cluster/leaves, got %+v", leafSessions)
	}

	code, raw, _ = doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/graph/cluster?includeLeaves=true", nil, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"cluster_leaf"`) || !strings.Contains(string(raw), `"leaf_attach"`) {
		t.Fatalf("GET /graph/cluster?includeLeaves=true missing leaf node/edge: %d %s", code, raw)
	}

	code, raw, _ = doReq(t, httpClient, http.MethodPost, srv.URL+"/api/v1/admission/blacklist", map[string]any{
		"peerId":     peerIDs["leaf-c1"],
		"reason":     "e2e-quarantine",
		"ttlSeconds": 60,
	}, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"kicked":true`) {
		t.Fatalf("POST /admission/blacklist expected kicked=true: %d %s", code, raw)
	}
	code, raw, _ = doReq(t, httpClient, http.MethodDelete, srv.URL+"/api/v1/admission/blacklist/"+peerIDs["leaf-c1"], nil, nil)
	if code != http.StatusOK {
		t.Fatalf("DELETE /admission/blacklist -> %d %s", code, raw)
	}

	// 5. Verify on-demand ReverseRpc node summary of outbound_only entry-gw
	code, raw, _ = doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/cluster/nodes/"+peerIDs["entry-gw"]+"/summary", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("summary of outbound_only entry-gw -> %d %s", code, raw)
	}
	var summary model.ClusterNodeSummary
	if err := json.Unmarshal(raw, &summary); err != nil || summary.NodeName != "entry-gw" || summary.Tier != model.ClusterTierMember {
		t.Fatalf("unexpected entry-gw summary: %+v", summary)
	}

	// 6. Verify cluster-scale topology graph returns all 3 backbone peers with 5D specs
	code, raw, _ = doReq(t, httpClient, http.MethodGet, srv.URL+"/api/v1/graph/cluster", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("GET /graph/cluster -> %d %s", code, raw)
	}
	var gDoc model.GraphDocument
	if err := json.Unmarshal(raw, &gDoc); err != nil || gDoc.Scope != "cluster" || len(gDoc.Nodes) < 3 {
		t.Fatalf("expected >=3 nodes in cluster graph, got scope=%s len=%d", gDoc.Scope, len(gDoc.Nodes))
	}
}

// TestE2E_FullWorkbenchGraphCertsAndBFF exercises the complete single-node Nexxara-W
// control plane lifecycle: config CRUD, validation, ETag 412 conflict, instance lifecycle,
// multi-scale graph & scoped layouts, atomic paired instance linking, mesh compile,
// sandboxed certs (0600 + zero key disclosure + 409 CERT_IN_USE), keygen, and BFF APIs.
func TestE2E_FullWorkbenchGraphCertsAndBFF(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	root := t.TempDir()
	workDir := filepath.Join(root, "workspace")
	if err := os.MkdirAll(filepath.Join(workDir, "service"), 0o750); err != nil {
		t.Fatalf("mkdir workspace: %v", err)
	}
	cfgPath := filepath.Join(workDir, "manager.yaml")
	if err := os.WriteFile(cfgPath, []byte(fmt.Sprintf("_nexxara: manager\nlocalDir: %s\naddr: 127.0.0.1:0\nlinkMode: 0\ntimeout: 3000\n", workDir)), 0o640); err != nil {
		t.Fatalf("write manager.yaml: %v", err)
	}

	mgr := hostnode.NewManager(workDir, true)
	if err := mgr.StartWithConfig(ctx, cfgPath); err != nil {
		t.Fatalf("start hostnode: %v", err)
	}
	defer func() { _ = mgr.Stop() }()

	vault, err := profiles.Open(filepath.Join(root, "vault"))
	if err != nil {
		t.Fatalf("open vault: %v", err)
	}
	gw, err := bff.New(bff.Config{
		Version:    "e2e-test",
		Mode:       "unified",
		ListenAddr: "127.0.0.1:0",
		HostNode:   mgr,
		Vault:      vault,
		RunCtx:     ctx,
	})
	if err != nil {
		t.Fatalf("create BFF gateway: %v", err)
	}
	defer gw.Close()
	mux := http.NewServeMux()
	mux.Handle("/api/v1/", mgr.Handler())
	mux.Handle("/metrics", mgr.Handler())
	gw.Register(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()
	c := srv.Client()

	// --- 1. BFF Meta & Local Process Metrics ---
	code, raw, _ := doReq(t, c, http.MethodGet, srv.URL+"/_bff/meta", nil, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"embeddedNode":true`) {
		t.Fatalf("GET /_bff/meta unexpected: %d %s", code, raw)
	}
	code, raw, _ = doReq(t, c, http.MethodGet, srv.URL+"/_bff/local/metrics", nil, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"goroutines"`) {
		t.Fatalf("GET /_bff/local/metrics unexpected: %d %s", code, raw)
	}

	// --- 2. Config Validation (invalid rejected, valid accepted) + CRUD + ETag 412 ---
	badYAML := "_nexxara: service\nenable: true\nengine: xray\ninbounds:\n  - tag: bad\n    protocol: nonexistent_proto\noutbounds:\n  - tag: direct\n    protocol: freedom\n"
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/configs/validate", map[string]string{
		"path": "service/bad.yaml", "content": badYAML,
	}, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"ok":false`) {
		t.Fatalf("expected invalid config validation ok:false, got %d %s", code, raw)
	}

	socksAddr := freeTCPAddr(t)
	_, socksPort, _ := net.SplitHostPort(socksAddr)
	edgeYAML := fmt.Sprintf(`_nexxara: service
enable: true
instanceId: e2e-edge
engine: xray
inbounds:
  - tag: socks-in
    listen: 127.0.0.1
    port: %s
    protocol: socks
    settings:
      udp: true
outbounds:
  - tag: direct
    protocol: freedom
  - tag: block
    protocol: blackhole
`, socksPort)

	agentYAML := `_nexxara: service
enable: true
instanceId: e2e-agent
engine: xray
inbounds:
  - tag: agent-socks
    listen: 127.0.0.1
    port: 0
    protocol: socks
outbounds:
  - tag: direct
    protocol: freedom
`
	agentAddr := freeTCPAddr(t)
	_, agentPort, _ := net.SplitHostPort(agentAddr)
	agentYAML = strings.Replace(agentYAML, "port: 0", "port: "+agentPort, 1)

	code, raw, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/configs/item?path=service/e2e-edge.yaml", edgeYAML, nil)
	if code != http.StatusOK {
		t.Fatalf("save e2e-edge.yaml -> %d %s", code, raw)
	}
	code, raw, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/configs/item?path=service/e2e-agent.yaml", agentYAML, nil)
	if code != http.StatusOK {
		t.Fatalf("save e2e-agent.yaml -> %d %s", code, raw)
	}
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/node/reload", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("node reload -> %d %s", code, raw)
	}

	// Verify real TCP port probe succeeds on live socks port (wait briefly for async Xray listener bind)
	var portNum int
	_, _ = fmt.Sscanf(socksPort, "%d", &portNum)
	probeOK := false
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); {
		code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/_bff/local/probe-port", map[string]any{"host": "127.0.0.1", "port": portNum}, nil)
		if code == http.StatusOK && strings.Contains(string(raw), `"reachable":true`) {
			probeOK = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !probeOK {
		t.Fatalf("expected live port probe reachable:true on :%d, last=%d %s", portNum, code, raw)
	}

	// Verify ETag 412 optimistic locking conflict
	code, _, hdrs := doReq(t, c, http.MethodGet, srv.URL+"/api/v1/configs/item?path=service/e2e-edge.yaml&raw=true", nil, nil)
	if code != http.StatusOK || hdrs.Get("ETag") == "" {
		t.Fatalf("expected ETag header on raw config read, got %d etag=%q", code, hdrs.Get("ETag"))
	}
	code, _, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/configs/item?path=service/e2e-edge.yaml", edgeYAML, map[string]string{
		"If-Match": `"stale-etag-value"`,
	})
	if code != http.StatusPreconditionFailed {
		t.Fatalf("expected 412 on stale If-Match, got %d", code)
	}

	// --- 3. Atomic Paired Cross-Instance Linker (dryRun -> apply) + Multi-Scale Graph ---
	revAddr := freeTCPAddr(t)
	linkReq := map[string]any{
		"fromPath":   "service/e2e-edge.yaml",
		"toPath":     "service/e2e-agent.yaml",
		"linkType":   "nxrpc_reverse",
		"network":    "tcp",
		"listenAddr": revAddr,
		"nodeName":   "e2e-intranet",
		"dryRun":     true,
	}
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/graph/instances/link", linkReq, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"valid":true`) || !strings.Contains(string(raw), `"applied":false`) {
		t.Fatalf("paired link dryRun failed: %d %s", code, raw)
	}
	linkReq["dryRun"] = false
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/graph/instances/link", linkReq, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"applied":true`) {
		t.Fatalf("paired link apply failed: %d %s", code, raw)
	}

	// Verify GET /api/v1/graph/instances automatically detects the new nxrpc_reverse instance_link edge
	code, raw, _ = doReq(t, c, http.MethodGet, srv.URL+"/api/v1/graph/instances", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("GET /graph/instances -> %d %s", code, raw)
	}
	var instGraph model.GraphDocument
	if err := json.Unmarshal(raw, &instGraph); err != nil {
		t.Fatalf("parse graph/instances: %v", err)
	}
	foundLink := false
	for _, e := range instGraph.Edges {
		if e.Kind == "instance_link" && strings.Contains(e.Label, "nxrpc_reverse") {
			foundLink = true
		}
	}
	if !foundLink {
		t.Fatalf("expected derived instance_link edge in /graph/instances, got edges=%+v", instGraph.Edges)
	}

	// --- 4. Scoped Layout Isolation ---
	code, _, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/graph/layout?scope=instances", model.GraphLayout{
		Positions: map[string]model.GraphPosition{"inst:service/e2e-edge.yaml": {X: 120, Y: 240}},
	}, nil)
	if code != http.StatusOK {
		t.Fatalf("PUT scoped layout instances -> %d", code)
	}
	code, _, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/graph/layout?scope=cluster", model.GraphLayout{
		Positions: map[string]model.GraphPosition{"node:local": {X: 500, Y: 600}},
	}, nil)
	if code != http.StatusOK {
		t.Fatalf("PUT scoped layout cluster -> %d", code)
	}
	code, raw, _ = doReq(t, c, http.MethodGet, srv.URL+"/api/v1/graph/layout?scope=instances", nil, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"x":120`) || strings.Contains(string(raw), `"node:local"`) {
		t.Fatalf("scoped layout isolation broken: %d %s", code, raw)
	}

	// --- 5. Keygen (no-store) & Sandboxed Certs (zero key leak + 409 CERT_IN_USE guard) ---
	for _, kgType := range []string{"reality_x25519", "wireguard"} {
		code, raw, hdrs := doReq(t, c, http.MethodPost, srv.URL+"/api/v1/tools/keygen", map[string]any{"type": kgType}, nil)
		if code != http.StatusOK || !strings.Contains(hdrs.Get("Cache-Control"), "no-store") || !strings.Contains(string(raw), `"publicKey"`) {
			t.Fatalf("keygen %s unexpected: %d cc=%q %s", kgType, code, hdrs.Get("Cache-Control"), raw)
		}
	}
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/tools/keygen", map[string]any{
		"type":     "self_signed_tls",
		"dnsNames": []string{"e2e.example.com"},
		"ttlDays":  30,
		"saveAs":   "e2e-tls",
	}, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"savedCert"`) {
		t.Fatalf("self_signed_tls saveAs failed: %d %s", code, raw)
	}
	code, raw, _ = doReq(t, c, http.MethodGet, srv.URL+"/api/v1/assets/certs", nil, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"e2e-tls"`) || strings.Contains(string(raw), "PRIVATE KEY") {
		t.Fatalf("GET /assets/certs security check failed: %d %s", code, raw)
	}

	// Reference cert from a service, verify 409 CERT_IN_USE, then delete service and verify 200 delete
	tlsPortAddr := freeTCPAddr(t)
	_, tlsPort, _ := net.SplitHostPort(tlsPortAddr)
	tlsSvc := fmt.Sprintf(`_nexxara: service
enable: true
instanceId: e2e-tls-svc
engine: xray
inbounds:
  - tag: tls-in
    listen: 127.0.0.1
    port: %s
    protocol: vless
    settings:
      clients:
        - id: 11111111-2222-4333-8444-555555555555
      decryption: none
    streamSettings:
      network: tcp
      security: tls
      tlsSettings:
        certificates:
          - certificateFile: %s
            keyFile: %s
outbounds:
  - tag: direct
    protocol: freedom
`, tlsPort, "certs/e2e-tls.crt", "certs/e2e-tls.key")
	code, raw, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/configs/item?path=service/e2e-tls-svc.yaml", tlsSvc, nil)
	if code != http.StatusOK {
		t.Fatalf("save tls service -> %d %s", code, raw)
	}
	code, raw, _ = doReq(t, c, http.MethodDelete, srv.URL+"/api/v1/assets/certs/e2e-tls", nil, nil)
	if code != http.StatusConflict || !strings.Contains(string(raw), "CERT_IN_USE") {
		t.Fatalf("expected 409 CERT_IN_USE on referenced cert, got %d %s", code, raw)
	}
	code, _, _ = doReq(t, c, http.MethodDelete, srv.URL+"/api/v1/configs/item?path=service/e2e-tls-svc.yaml", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("delete tls service -> %d", code)
	}
	code, raw, _ = doReq(t, c, http.MethodDelete, srv.URL+"/api/v1/assets/certs/e2e-tls", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("delete unreferenced cert -> %d %s", code, raw)
	}

	// --- 6. Profile Vault Security (Zero Plaintext Secret Leakage) ---
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/_bff/profiles", map[string]any{
		"name":       "e2e-remote",
		"kind":       "node_http",
		"baseUrl":    "https://127.0.0.1:8443",
		"authType":   "bearer",
		"authSecret": "super-secret-token-never-echo",
	}, nil)
	if (code != http.StatusOK && code != http.StatusCreated) || strings.Contains(string(raw), "super-secret-token-never-echo") || !strings.Contains(string(raw), `"hasAuthSecret":true`) {
		t.Fatalf("profile create security check failed: %d %s", code, raw)
	}
	var createdProf struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(raw, &createdProf)
	code, raw, _ = doReq(t, c, http.MethodGet, srv.URL+"/_bff/profiles", nil, nil)
	if code != http.StatusOK || strings.Contains(string(raw), "super-secret-token-never-echo") {
		t.Fatalf("profile list leaked secret: %d %s", code, raw)
	}
	if createdProf.ID != "" {
		code, _, _ = doReq(t, c, http.MethodDelete, srv.URL+"/_bff/profiles/"+createdProf.ID, nil, nil)
		if code != http.StatusOK {
			t.Fatalf("profile delete -> %d", code)
		}
	}

	// --- 7. Instance Lifecycle (Stop/Start/Restart under -race) & Compiler Hardening ---
	for _, action := range []string{"stop", "start", "restart"} {
		code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/instances/service/e2e-edge.yaml/"+action, nil, nil)
		if code != http.StatusOK {
			t.Fatalf("instance %s failed: %d %s", action, code, raw)
		}
	}
	compileDoc := model.GraphDocument{
		Version:      "1",
		Scope:        "instance",
		InstancePath: "service/compile-edge-test.yaml",
		Nodes: []model.GraphNode{
			{ID: "in1", Kind: "inbound", Label: "in1", Spec: map[string]any{"tag": "in1", "protocol": "vless", "settings": map[string]any{"clients": []any{map[string]any{"id": "11111111-2222-4333-8444-555555555555"}}, "decryption": "none"}}},
			{ID: "tr1", Kind: "transport", Label: "rev-cli", Spec: map[string]any{"name": "rev-cli", "type": "nxrpc_reverse_client", "nodeName": "agent-1", "networks": []any{map[string]any{"network": "tcp", "address": "127.0.0.1:19443"}}, "cryptos": []any{map[string]any{"crypto": "aes-256-gcm", "keyRaws": []any{"0123456789abcdef0123456789abcdef"}}}}},
			{ID: "out1", Kind: "outbound", Label: "direct", Spec: map[string]any{"tag": "direct", "protocol": "freedom"}},
		},
		Edges: []model.GraphEdge{
			// Reversed bind direction (inbound -> transport) + empty-spec direct route (inbound -> outbound)
			{ID: "e-bind", Source: "in1", Target: "tr1", Kind: "bind"},
			{ID: "e-route", Source: "in1", Target: "out1", Kind: "route"},
		},
	}
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/graph/compile", compileDoc, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"valid":true`) || !strings.Contains(string(raw), `endpoint: rev-cli`) || !strings.Contains(string(raw), `inboundTag`) {
		t.Fatalf("reversed bind / empty-spec route compile failed: %d %s", code, raw)
	}
}

func TestE2E_DirectConnectHashedPassword(t *testing.T) {
	for _, algo := range []string{pcrypto.SecretAlgoArgon2id, pcrypto.SecretAlgoBcrypt, pcrypto.SecretAlgoPlain} {
		t.Run(algo, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()

			const rawPass = "ResetPass!@#2026"
			stored, err := pcrypto.HashSecret(algo, rawPass)
			if err != nil {
				t.Fatalf("hash secret (%s): %v", algo, err)
			}

			nodeDir := t.TempDir()
			if err := os.MkdirAll(filepath.Join(nodeDir, "service"), 0o750); err != nil {
				t.Fatal(err)
			}
			mgrYAML := fmt.Sprintf("_nexxara: manager\nlocalDir: %q\naddr: 127.0.0.1:0\nlinkMode: 0\ntimeout: 3000\napi:\n  username: \"admin\"\n  password: %q\n", nodeDir, stored)
			mgrPath := filepath.Join(nodeDir, "manager.yaml")
			if err := os.WriteFile(mgrPath, []byte(mgrYAML), 0o600); err != nil {
				t.Fatal(err)
			}

			remoteNode, err := sdk.NewNode(sdk.NodeOptions{ConfigPath: mgrPath, ForceBuiltin: true})
			if err != nil {
				t.Fatalf("sdk.NewNode: %v", err)
			}
			if err := remoteNode.Start(ctx); err != nil {
				t.Fatalf("remoteNode.Start: %v", err)
			}
			defer func() { _ = remoteNode.Stop() }()

			remoteSrv := httptest.NewServer(remoteNode.Handler())
			defer remoteSrv.Close()

			vault, err := profiles.Open(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			gw, err := bff.New(bff.Config{
				Version:    "e2e",
				Mode:       "unified",
				ListenAddr: "127.0.0.1:8080",
				Vault:      vault,
				RunCtx:     ctx,
			})
			if err != nil {
				t.Fatal(err)
			}
			defer gw.Close()
			mux := http.NewServeMux()
			gw.Register(mux)
			bffSrv := httptest.NewServer(mux)
			defer bffSrv.Close()

			c := bffSrv.Client()
			// Create ephemeral direct session (just like ConnectPage Direct Connect)
			code, raw, _ := doReq(t, c, http.MethodPost, bffSrv.URL+"/_bff/direct-session", map[string]any{
				"baseUrl":  remoteSrv.URL,
				"authType": "session",
			}, nil)
			if code != http.StatusCreated {
				t.Fatalf("create direct-session -> %d %s", code, raw)
			}
			var eph struct {
				ID string `json:"id"`
			}
			_ = json.Unmarshal(raw, &eph)

			// Login through ephemeral proxy with username + raw password
			code, raw, _ = doReq(t, c, http.MethodPost, bffSrv.URL+"/_bff/targets/"+eph.ID+"/api/v1/auth/login", map[string]any{
				"username": "admin",
				"password": rawPass,
			}, nil)
			if code != http.StatusOK {
				t.Fatalf("direct login (%s) -> %d %s", algo, code, raw)
			}
			var loginResp struct {
				Token string `json:"token"`
			}
			if err := json.Unmarshal(raw, &loginResp); err != nil || loginResp.Token == "" {
				t.Fatalf("expected non-empty session token, got %s", raw)
			}

			// Verify session token works against /api/v1/info & /api/v1/auth/me
			hdr := map[string]string{"Authorization": "Bearer " + loginResp.Token}
			code, raw, _ = doReq(t, c, http.MethodGet, bffSrv.URL+"/_bff/targets/"+eph.ID+"/api/v1/info", nil, hdr)
			if code != http.StatusOK {
				t.Fatalf("GET /api/v1/info via ephemeral session -> %d %s", code, raw)
			}
			code, raw, _ = doReq(t, c, http.MethodGet, bffSrv.URL+"/_bff/targets/"+eph.ID+"/api/v1/auth/me", nil, hdr)
			if code != http.StatusOK || !strings.Contains(string(raw), `"admin"`) {
				t.Fatalf("GET /api/v1/auth/me via ephemeral session -> %d %s", code, raw)
			}
		})
	}
}

func TestE2E_UnifiedNativePipelineGraphAndRename(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "service"), 0o750); err != nil {
		t.Fatal(err)
	}
	mgrYAML := fmt.Sprintf("_nexxara: manager\nlocalDir: %q\naddr: 127.0.0.1:0\nlinkMode: 0\ntimeout: 3000\n", dir)
	mgrPath := filepath.Join(dir, "manager.yaml")
	if err := os.WriteFile(mgrPath, []byte(mgrYAML), 0o600); err != nil {
		t.Fatal(err)
	}

	node, err := sdk.NewNode(sdk.NodeOptions{ConfigPath: mgrPath, ForceBuiltin: true})
	if err != nil {
		t.Fatalf("sdk.NewNode: %v", err)
	}
	if err := node.Start(ctx); err != nil {
		t.Fatalf("node.Start: %v", err)
	}
	defer func() { _ = node.Stop() }()

	srv := httptest.NewServer(node.Handler())
	defer srv.Close()
	c := srv.Client()

	proxyAddr := freeTCPAddr(t)
	fwdAddr := freeTCPAddr(t)

	proxyYAML := fmt.Sprintf(`_nexxara: service
enable: true
instanceId: native-proxy-1
engine: proxy
inbounds:
  - tag: local-mixed
    protocol: mixed
    listen: %s
    udp: true
outbounds:
  - tag: direct
    protocol: direct
  - tag: block
    protocol: block
routing:
  defaultOutbound: direct
  rules:
    - inbounds: [local-mixed]
      domains: ["suffix:ads.example"]
      outbound: block
`, proxyAddr)

	fwdYAML := fmt.Sprintf(`_nexxara: service
enable: true
instanceId: native-fwd-1
engine: forward
inbounds:
  - tag: tcp-in
    protocol: listen
    listen: %s
    networks: [tcp]
    defaultOutbound: direct-dst
outbounds:
  - tag: direct-dst
    protocol: direct
    target: 127.0.0.1:1
`, fwdAddr)

	// 1. Save unified top-level proxy & forward configs
	code, raw, _ := doReq(t, c, http.MethodPut, srv.URL+"/api/v1/configs/item?path=service/native-proxy.yaml", proxyYAML, nil)
	if code != http.StatusOK {
		t.Fatalf("PUT native-proxy.yaml -> %d %s", code, raw)
	}
	code, raw, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/configs/item?path=service/native-forward.yaml", fwdYAML, nil)
	if code != http.StatusOK {
		t.Fatalf("PUT native-forward.yaml -> %d %s", code, raw)
	}
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/node/reload", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("POST /node/reload -> %d %s", code, raw)
	}

	// 2. Duplicate instanceId across another file must be rejected
	dupYAML := strings.Replace(fwdYAML, "native-fwd-1", "native-proxy-1", 1)
	code, raw, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/configs/item?path=service/dup-id.yaml", dupYAML, nil)
	if code == http.StatusOK {
		t.Fatalf("expected duplicate instanceId save to fail, got 200 %s", raw)
	}

	// 3. Render L2 Graph & round-trip CompileInstanceGraph for both native proxy and native forward
	for _, tc := range []struct {
		path   string
		engine string
	}{
		{"service/native-proxy.yaml", "proxy"},
		{"service/native-forward.yaml", "forward"},
	} {
		code, raw, _ = doReq(t, c, http.MethodGet, srv.URL+"/api/v1/graph/instances/"+tc.path, nil, nil)
		if code != http.StatusOK {
			t.Fatalf("GET graph/instance (%s) -> %d %s", tc.path, code, raw)
		}
		var doc model.GraphDocument
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatalf("unmarshal graph doc (%s): %v", tc.path, err)
		}
		foundPort := false
		for _, n := range doc.Nodes {
			if n.Kind == "inbound" {
				if p, ok := n.Spec["port"].(float64); ok && p > 0 {
					foundPort = true
				}
			}
		}
		if !foundPort {
			t.Fatalf("expected parsed numeric spec.port on %s inbound node, got %s", tc.path, raw)
		}
		code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/graph/compile", doc, nil)
		if code != http.StatusOK || !strings.Contains(string(raw), `"valid":true`) || !strings.Contains(string(raw), "engine: "+tc.engine) {
			t.Fatalf("POST graph/compile (%s) failed: %d %s", tc.path, code, raw)
		}
	}

	// 3b. ProxyConfig.Validate rejects unknown routing.rules[].inbounds tag
	badProxyRuleYAML := strings.Replace(proxyYAML, "inbounds: [local-mixed]", "inbounds: [nonexistent-in]", 1)
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/configs/validate", map[string]string{
		"path": "service/bad-proxy-rule.yaml", "content": badProxyRuleYAML,
	}, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"ok":false`) {
		t.Fatalf("expected unknown proxy rule inbound validation ok:false, got %d %s", code, raw)
	}

	// 3c. Xray L2 graph compile & PUT preserves xray.dns and top-level logger
	xrayAddr := freeTCPAddr(t)
	_, xrayPort, _ := net.SplitHostPort(xrayAddr)
	xrayMetaYAML := fmt.Sprintf(`_nexxara: service
enable: true
instanceId: xray-meta-1
engine: xray
logger:
  logLevel: DEBUG
  bufferLines: 256
xray:
  log:
    loglevel: info
  dns:
    servers:
      - 1.1.1.1
inbounds:
  - tag: socks-in
    listen: 127.0.0.1
    port: %s
    protocol: socks
outbounds:
  - tag: direct
    protocol: freedom
`, xrayPort)
	code, raw, _ = doReq(t, c, http.MethodPut, srv.URL+"/api/v1/configs/item?path=service/xray-meta.yaml", xrayMetaYAML, nil)
	if code != http.StatusOK {
		t.Fatalf("PUT xray-meta.yaml -> %d %s", code, raw)
	}
	code, raw, _ = doReq(t, c, http.MethodGet, srv.URL+"/api/v1/graph/instances/service/xray-meta.yaml", nil, nil)
	if code != http.StatusOK {
		t.Fatalf("GET graph/instances/service/xray-meta.yaml -> %d %s", code, raw)
	}
	var xrayDoc model.GraphDocument
	if err := json.Unmarshal(raw, &xrayDoc); err != nil {
		t.Fatalf("unmarshal xray graph doc: %v", err)
	}
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/graph/compile", xrayDoc, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"valid":true`) || !strings.Contains(string(raw), "1.1.1.1") || !strings.Contains(string(raw), "bufferLines: 256") {
		t.Fatalf("expected xray L2 graph compile to preserve dns & logger, got %d %s", code, raw)
	}

	// 4. POST /api/v1/configs/rename + verify old path is gone and new path is active
	code, raw, _ = doReq(t, c, http.MethodPost, srv.URL+"/api/v1/configs/rename", map[string]any{
		"from":   "service/native-forward.yaml",
		"to":     "service/native-forward-renamed.yaml",
		"reload": true,
	}, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"ok":true`) {
		t.Fatalf("POST /configs/rename -> %d %s", code, raw)
	}
	code, _, _ = doReq(t, c, http.MethodGet, srv.URL+"/api/v1/configs/item?path=service/native-forward.yaml&raw=true", nil, nil)
	if code != http.StatusNotFound {
		t.Fatalf("expected old config path 404 after rename, got %d", code)
	}
	code, raw, _ = doReq(t, c, http.MethodGet, srv.URL+"/api/v1/configs/item?path=service/native-forward-renamed.yaml&raw=true", nil, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), "native-fwd-1") {
		t.Fatalf("expected renamed config path 200, got %d %s", code, raw)
	}
}
