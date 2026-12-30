// Command sim boots an isolated, 4-node real mTLS Nexxara-core cluster
// (seed-coord + outbound_only entry-gw + public exit-hk + leaf-c1)
// behind Nexxara-W's embedded BFF for interactive multi-node testing and
// headless browser E2E verification. Never modifies ./workspace or ports 10808/10809.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	_ "github.com/peakedshout/Nexxara-core/pkg/ext/admission"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/cluster"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/forward"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/graph"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/nxrpc"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/proxy"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/ssh"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/xray"
	"github.com/peakedshout/Nexxara-core/pkg/model"
	"github.com/peakedshout/Nexxara-core/pkg/transport/identity"
	"github.com/peakedshout/Nexxara-core/sdk"

	"github.com/peakedshout/Nexxara-W/internal/bff"
	"github.com/peakedshout/Nexxara-W/internal/embedweb"
	"github.com/peakedshout/Nexxara-W/internal/hostnode"
	"github.com/peakedshout/Nexxara-W/internal/profiles"
)

func freeTCPAddr() string {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("freeTCPAddr: %v", err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()
	return addr
}

func freeUDPAddr() string {
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("freeUDPAddr: %v", err)
	}
	addr := pc.LocalAddr().String()
	_ = pc.Close()
	return addr
}

func portOf(addr string) string {
	_, p, err := net.SplitHostPort(addr)
	if err != nil {
		log.Fatalf("split %q: %v", addr, err)
	}
	return p
}

func main() {
	listenAddr := flag.String("listen", "127.0.0.1:18080", "Nexxara-W BFF listen address")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	root, err := os.MkdirTemp("", "nexxara-multinode-sim-*")
	if err != nil {
		log.Fatalf("mkdirtemp: %v", err)
	}
	defer func() { _ = os.RemoveAll(root) }()

	// Local deterministic echo server for real data-plane HTTP proxy traffic tests.
	echoLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("echo listen: %v", err)
	}
	echoSrv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/plain")
			_, _ = w.Write([]byte("NEXXARA_ECHO_OK:" + strings.Repeat("X", 2048)))
		}),
	}
	go func() { _ = echoSrv.Serve(echoLn) }()
	defer func() { _ = echoSrv.Close() }()
	echoURL := "http://" + echoLn.Addr().String() + "/ping"

	// Generate Ed25519 Cluster CA
	ca, err := identity.GenerateCAWithAlgorithm("sim-mesh", "ed25519", 24*time.Hour)
	if err != nil {
		log.Fatalf("generate CA: %v", err)
	}
	caCertPath := filepath.Join(root, "ca.crt")
	caKeyPath := filepath.Join(root, "ca.key")
	if err := ca.SaveCA(caCertPath, caKeyPath); err != nil {
		log.Fatalf("save CA: %v", err)
	}
	caCertBytes, _ := os.ReadFile(caCertPath)

	seedClusterAddr := freeTCPAddr()
	exitClusterAddr := freeTCPAddr()

	seedSocksAddr := freeTCPAddr()
	seedHTTPAddr := freeTCPAddr()
	seedEdgeAddr := freeTCPAddr()
	entrySocksAddr := freeTCPAddr()
	exitRelayAddr := freeTCPAddr()

	const exitHkToken = "hk123"
	const entryGwToken = "gw123"

	type nodeSpec struct {
		name         string
		tier         string
		infra        []string
		tags         []string
		reachability string
		visibility   string
		bearerToken  string
		clusterAddr  string
		signalOn     bool
		exportsYAML  string
		aclsYAML     string
		services     map[string]string
	}

	specs := []nodeSpec{
		{
			name:         "seed-coord",
			tier:         identity.TierSeed,
			infra:        []string{identity.InfraSignal, identity.InfraRelay, identity.InfraHop},
			tags:         []string{"core", "local"},
			reachability: "public",
			visibility:   "instances",
			clusterAddr:  seedClusterAddr,
			signalOn:     true,
			exportsYAML:  "exports:\n  - kind: egress\n    name: seed-local\n    tags: [core]\n",
			aclsYAML:     "acls:\n  - id: dev-clients\n    subjectTags: [dev]\n    allowExports: [egress:hk-main, service:hk-gateway, egress:seed-local]\n    allowHops: [tag:hk]\n    quota: std-100m\n",
			services: map[string]string{
				"seed-split.yaml": fmt.Sprintf(`_nexxara: service
enable: true
instanceId: seed-split
engine: xray
inbounds:
  - tag: socks-in
    listen: 127.0.0.1
    port: %s
    protocol: socks
    settings:
      udp: true
  - tag: http-in
    listen: 127.0.0.1
    port: %s
    protocol: http
outbounds:
  - tag: direct
    protocol: freedom
  - tag: block
    protocol: blackhole
routing:
  domainStrategy: AsIs
  rules:
    - type: field
      ip: ["198.51.100.0/24"]
      outboundTag: block
`, portOf(seedSocksAddr), portOf(seedHTTPAddr)),
				"seed-edge.yaml": fmt.Sprintf(`_nexxara: service
enable: true
instanceId: seed-edge
engine: xray
inbounds:
  - tag: vless-edge
    listen: 127.0.0.1
    port: %s
    protocol: vless
    settings:
      clients:
        - id: 11111111-2222-4333-8444-555555555555
      decryption: none
outbounds:
  - tag: direct
    protocol: freedom
`, portOf(seedEdgeAddr)),
			},
		},
		{
			name:         "entry-gw",
			tier:         identity.TierMember,
			tags:         []string{"office", "entry"},
			reachability: "outbound_only",
			visibility:   "instances",
			bearerToken:  entryGwToken,
			services: map[string]string{
				"entry-socks.yaml": fmt.Sprintf(`_nexxara: service
enable: true
instanceId: entry-socks
engine: xray
inbounds:
  - tag: office-socks
    listen: 127.0.0.1
    port: %s
    protocol: socks
outbounds:
  - tag: direct
    protocol: freedom
`, portOf(entrySocksAddr)),
			},
		},
		{
			name:         "exit-hk",
			tier:         identity.TierMember,
			infra:        []string{identity.InfraHop},
			tags:         []string{"hk", "premium"},
			reachability: "public",
			visibility:   "instances",
			bearerToken:  exitHkToken,
			clusterAddr:  exitClusterAddr,
			exportsYAML:  "exports:\n  - kind: egress\n    name: hk-main\n    tags: [hk]\n  - kind: service\n    name: hk-gateway\n    protocol: tcp\n    address: 127.0.0.1\n    port: 18443\n",
			services: map[string]string{
				"exit-hk-relay.yaml": fmt.Sprintf(`_nexxara: service
enable: true
instanceId: exit-hk-relay
engine: xray
inbounds:
  - tag: hk-vless-in
    listen: 127.0.0.1
    port: %s
    protocol: vless
    settings:
      clients:
        - id: 22222222-3333-4444-8555-666666666666
      decryption: none
outbounds:
  - tag: direct
    protocol: freedom
`, portOf(exitRelayAddr)),
			},
		},
		{
			name:         "leaf-c1",
			tier:         identity.TierLeaf,
			tags:         []string{"dev"},
			reachability: "outbound_only",
			visibility:   "summary",
		},
	}

	peerIDs := make(map[string]string)
	var seedWorkDir, seedCfgPath string
	type bgNode struct {
		name    string
		cfgPath string
	}
	var others []bgNode

	for _, sp := range specs {
		dir := filepath.Join(root, sp.name)
		pkiDir := filepath.Join(dir, "pki")
		svcDir := filepath.Join(dir, "service")
		if err := os.MkdirAll(svcDir, 0o750); err != nil {
			log.Fatalf("mkdir %s: %v", sp.name, err)
		}
		if err := os.MkdirAll(pkiDir, 0o750); err != nil {
			log.Fatalf("mkdir pki %s: %v", sp.name, err)
		}
		_ = os.WriteFile(filepath.Join(pkiDir, "ca.crt"), caCertBytes, 0o644)

		keyPath := filepath.Join(pkiDir, "node.key")
		nodeID, err := identity.LoadOrCreate(keyPath)
		if err != nil {
			log.Fatalf("node key %s: %v", sp.name, err)
		}
		certPEM, _, err := ca.SignNodeCert(nodeID.PublicKey, sp.name, sp.tier, sp.infra, 24*time.Hour)
		if err != nil {
			log.Fatalf("sign cert %s: %v", sp.name, err)
		}
		_ = os.WriteFile(filepath.Join(pkiDir, "node.crt"), certPEM, 0o644)
		peerIDs[sp.name] = nodeID.PeerID

		for fname, content := range sp.services {
			if err := os.WriteFile(filepath.Join(svcDir, fname), []byte(content), 0o640); err != nil {
				log.Fatalf("write service %s/%s: %v", sp.name, fname, err)
			}
		}

		var b strings.Builder
		fmt.Fprintf(&b, "_nexxara: manager\nlocalDir: %s\naddr: 127.0.0.1:0\nlinkMode: 0\ntimeout: 3000\nidentity:\n  keyPath: pki/node.key\n  certPath: pki/node.crt\n  caCertPath: pki/ca.crt\n", dir)
		if sp.bearerToken != "" {
			fmt.Fprintf(&b, "api:\n  bearerToken: %s\n", sp.bearerToken)
		}
		fmt.Fprintf(&b, "cluster:\n  enable: true\n  driver: federation\n  clusterName: sim-mesh\n  nodeName: %s\n  tier: %s\n",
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

		// Write mutable runtime/cluster.yaml
		var rt strings.Builder
		fmt.Fprintf(&rt, "reachability: %s\nvisibility: %s\nsyncIntervalSec: 1\n", sp.reachability, sp.visibility)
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
			log.Fatalf("mkdir runtime %s: %v", sp.name, err)
		}
		if err := os.WriteFile(filepath.Join(rtDir, "cluster.yaml"), []byte(rt.String()), 0o600); err != nil {
			log.Fatalf("write runtime/cluster.yaml %s: %v", sp.name, err)
		}

		cfgPath := filepath.Join(dir, "manager.yaml")
		if err := os.WriteFile(cfgPath, []byte(b.String()), 0o640); err != nil {
			log.Fatalf("write manager.yaml %s: %v", sp.name, err)
		}

		if sp.name == "seed-coord" {
			seedWorkDir = dir
			seedCfgPath = cfgPath
		} else {
			others = append(others, bgNode{name: sp.name, cfgPath: cfgPath})
		}
	}

	// Boot seed-coord inside Nexxara-W HostNode + BFF (with embedded frontend!)
	mgr := hostnode.NewManager(seedWorkDir, true)
	if err := mgr.StartWithConfig(ctx, seedCfgPath); err != nil {
		log.Fatalf("start seed-coord: %v", err)
	}
	defer func() { _ = mgr.Stop() }()

	vault, err := profiles.Open(filepath.Join(root, "vault"))
	if err != nil {
		log.Fatalf("open vault: %v", err)
	}

	gw, err := bff.New(bff.Config{
		Version:             "0.1.0-sim",
		Mode:                "unified",
		ListenAddr:          *listenAddr,
		AllowInsecureNoAuth: true,
		HostNode:            mgr,
		Vault:               vault,
		RunCtx:              ctx,
	})
	if err != nil {
		log.Fatalf("init bff: %v", err)
	}
	defer gw.Close()

	webFS, err := embedweb.DistFS()
	if err != nil {
		log.Fatalf("embedweb dist: %v", err)
	}
	mux := http.NewServeMux()
	mux.Handle("/api/v1/", mgr.Handler())
	mux.Handle("/metrics", mgr.Handler())
	gw.Register(mux)
	mux.Handle("/", embedweb.SPAHandler(webFS, bff.ApplySecurityHeaders))

	ln, err := net.Listen("tcp", *listenAddr)
	if err != nil {
		log.Fatalf("listen %s: %v", *listenAddr, err)
	}
	httpSrv := &http.Server{Handler: mux}
	go func() {
		if err := httpSrv.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Printf("http server error: %v", err)
		}
	}()
	defer func() { _ = httpSrv.Close() }()

	// Boot entry-gw, exit-hk, and leaf-c1 in-process
	var startedNodes []*sdk.Node
	defer func() {
		for i := len(startedNodes) - 1; i >= 0; i-- {
			_ = startedNodes[i].Stop()
		}
	}()
	for _, o := range others {
		n, err := sdk.NewNode(sdk.NodeOptions{
			ConfigPath:   o.cfgPath,
			ForceBuiltin: true,
		})
		if err != nil {
			log.Fatalf("new node %s: %v", o.name, err)
		}
		if err := n.Start(ctx); err != nil {
			log.Fatalf("start node %s: %v", o.name, err)
		}
		startedNodes = append(startedNodes, n)
	}

	baseURL := "http://" + ln.Addr().String()
	httpClient := &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			Proxy: nil, // never route local simulator checks through host http_proxy
		},
	}

	// Wait until all 3 backbone peers + 1 leaf peer converge
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		r1, err1 := httpClient.Get(baseURL + "/api/v1/cluster/nodes")
		r2, err2 := httpClient.Get(baseURL + "/api/v1/cluster/leaves")
		var cNodes []model.ClusterNodeView
		var cLeaves []model.ClusterLeafSessionView
		if err1 == nil {
			b1, _ := io.ReadAll(r1.Body)
			_ = r1.Body.Close()
			_ = json.Unmarshal(b1, &cNodes)
		}
		if err2 == nil {
			b2, _ := io.ReadAll(r2.Body)
			_ = r2.Body.Close()
			_ = json.Unmarshal(b2, &cLeaves)
		}
		if len(cNodes) >= 3 && len(cLeaves) >= 1 {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}

	readyPayload := map[string]any{
		"url":            baseURL,
		"echoUrl":        echoURL,
		"httpProxyAddr":  seedHTTPAddr,
		"socksProxyAddr": seedSocksAddr,
		"exitHkToken":    exitHkToken,
		"entryGwToken":   entryGwToken,
		"peers":          peerIDs,
	}
	raw, _ := json.Marshal(readyPayload)
	fmt.Printf("SIM_READY %s\n", string(raw))

	<-ctx.Done()
}
