export interface GlossaryEntry {
  title: { zh: string; en: string }
  summary: { zh: string; en: string }
  example?: { zh: string; en: string }
}

export const GLOSSARY = {
  // ---- Cluster & Federation ----
  tier: {
    title: { zh: '三层节点角色（Tier）', en: '3-Tier Node Hierarchy' },
    summary: {
      zh: '集群节点分为三层：Seed（种子/路由权威与策略中枢）、Member（可互通的骨干节点）、Leaf（只连接上游的末端客户端节点，不参与骨干转发）。',
      en: 'Cluster nodes operate in 3 tiers: Seed (routing & policy authority), Member (mesh backbone node), and Leaf (edge client that only connects upstream).',
    },
    example: { zh: 'Seed ↔ Member ← Leaf', en: 'Seed ↔ Member ← Leaf' },
  },
  seed: {
    title: { zh: 'Seed 种子节点', en: 'Seed Node' },
    summary: {
      zh: '集群的引导与治理中枢，维护全局节点名录、ACL 策略版本与准入黑/白名单，并可兼任信令协调器。',
      en: 'Bootstrap & governance authority maintaining the cluster directory, ACL policy versions, and peer admission rules.',
    },
  },
  member: {
    title: { zh: 'Member 骨干节点', en: 'Member Node' },
    summary: {
      zh: '具备 mTLS 身份的集群骨干成员，可向外提供出口能力（Exports）或作为入口网关转发流量。',
      en: 'Authenticated mesh backbone peer capable of exporting egress capabilities or forwarding cluster traffic.',
    },
  },
  leaf: {
    title: { zh: 'Leaf 叶端节点', en: 'Leaf Node' },
    summary: {
      zh: '轻量末端接入节点（如个人电脑或内网客户端），仅主动连接上游 Seed/Member，不参与骨干网路由广播，可被随时踢出。',
      en: 'Lightweight edge node that dials upstream Seed/Member peers without joining backbone routing. Can be disconnected anytime.',
    },
  },
  outbound_only: {
    title: { zh: '仅外连模式（outbound_only / rev-rpc）', en: 'Outbound-Only Reachability' },
    summary: {
      zh: '该节点位于 NAT 或防火墙后方、无公网控制口，启动后主动向 Seed 建立长连接；控制面通过反向 RPC 隧道透明管理它。',
      en: 'Node sits behind NAT/firewall with no public control port; it dials upstream Seed and is managed over Reverse RPC.',
    },
  },
  step_up: {
    title: { zh: 'Step-Up 临时提权远程接管', en: 'Tier-2 Step-Up Remote Takeover' },
    summary: {
      zh: '通过当前节点代理访问远端节点控制面。远端凭证仅存于浏览器内存，刷新或退出即焚毁，不写入任何磁盘或 Vault。',
      en: 'Proxies management calls to a remote peer through the local cluster. Target credentials stay strictly in RAM and vanish on exit/reload.',
    },
  },
  exports: {
    title: { zh: '节点导出能力（Exports）', en: 'Node Exports' },
    summary: {
      zh: '节点向集群声明自己可提供的出口或内网服务标签，其他节点可通过选择器按标签将流量路由至此节点。',
      en: 'Capability tags a node advertises to the cluster so other peers can route traffic to it via selectors.',
    },
    example: { zh: 'egress:hk, service:nas', en: 'egress:hk, service:nas' },
  },
  infra: {
    title: { zh: '基础设施供给（Infra）', en: 'Infrastructure Supply' },
    summary: {
      zh: '骨干节点在集群协议内提供的三项基础能力：signal（打洞信令与 NAT 探测）、relay（独立中继数据转发）或 hop（多跳路由跳板）。叶端不可声明 infra。',
      en: 'Backbone infrastructure roles: signal (NAT probing & hole-punch signaling), relay (independent E2EE data relay), or hop (multi-hop transit). Leaves cannot declare infra.',
    },
    example: { zh: 'signal · relay · hop', en: 'signal · relay · hop' },
  },
  hop: {
    title: { zh: 'Hop 中继跳板节点', en: 'Hop Transit Node' },
    summary: {
      zh: '声明了 hop 能力的骨干节点，可作为中转节点承接多跳路由或为直连受阻的节点转发流量。',
      en: 'Backbone peer advertising hop capability to act as an intermediate transit relay in multi-hop routes.',
    },
  },
  selector: {
    title: { zh: '能力选择器与选路器（Selector）', en: 'Capability Target & Selector' },
    summary: {
      zh: '按标签通配符匹配目标出口，再依据选路器策略（如最低延迟 lowest_rtt、轮询等）自动选出最佳远端节点。',
      en: 'Matches target exports by wildcard and picks the best remote peer using a selection strategy (e.g. lowest_rtt).',
    },
    example: { zh: 'egress:* · service:nas · hop:sg', en: 'egress:* · service:nas · hop:sg' },
  },
  acl_policy: {
    title: { zh: '集群访问策略（ACL）', en: 'Cluster ACL Policy' },
    summary: {
      zh: '基于来源节点/标签与目标出口的授权规则，由 Seed 签名递增版本后全网同步；决定叶端可见路由与能力票据范围。',
      en: 'Authorization rules matching source peers/tags to allowed exports and hops, signed & versioned by Seed.',
    },
    example: { zh: 'subjectTags: dev → allowExports: egress:*', en: 'subjectTags: dev -> allowExports: egress:*' },
  },
  capability_grant: {
    title: { zh: '叶端短期能力票据（Capability Grant）', en: 'Leaf Capability Grant' },
    summary: {
      zh: '由 Seed 按 ACL 规则签发给叶端的短期加密凭证，限定该叶端可访问的出口、跳板与配额，过期自动续签或失效。',
      en: 'Short-lived Seed-signed credential issued to a leaf defining its allowed exports, hops, and quota.',
    },
  },
  allow_hops: {
    title: { zh: '允许跳板（allowHops）', en: 'Allowed Hops' },
    summary: {
      zh: '限制该规则命中的主体只能经由哪些中转节点（按 tag 或 PeerID 匹配）进行多跳转发，* 表示不限。',
      en: 'Restricts which transit hop nodes (by tag or PeerID) matched subjects may traverse; * allows any healthy hop.',
    },
    example: { zh: 'tag:sg, *', en: 'tag:sg, *' },
  },
  allow_temp_export: {
    title: { zh: '临时服务暴露（allowTempExport）', en: 'Temporary Leaf Export' },
    summary: {
      zh: '允许叶端通过上游代理背书临时发布内网服务（如临时共享本地开发端口），断开连接后自动回收。',
      en: 'Allows a leaf to publish temporary services via upstream proxy endorsement; revoked automatically on disconnect.',
    },
  },
  crl: {
    title: { zh: '策略版本与证书吊销列表（Policy / CRL）', en: 'Policy Version & CRL' },
    summary: {
      zh: 'Policy 版本记录 ACL 策略迭代次数；CRL 记录已被集群永久吊销身份证书的节点版本与数量，全网同步拒连。',
      en: 'Policy version tracks ACL revisions; CRL (Certificate Revocation List) tracks permanently revoked peer identities synced cluster-wide.',
    },
  },
  admission_mode: {
    title: { zh: '准入治理模式（Admission）', en: 'Peer Admission Mode' },
    summary: {
      zh: '控制哪些 PeerID 允许加入集群：Denylist（黑名单模式，默认放行并拦截黑名单）；Allowlist（白名单模式，仅放行白名单节点）。',
      en: 'Controls cluster enrollment: Denylist blocks listed peers (default allow); Allowlist only permits explicitly whitelisted peers.',
    },
  },
  admission_scope: {
    title: { zh: '准入作用域（Scope Tiers）', en: 'Admission Scope Tiers' },
    summary: {
      zh: '指定黑白名单规则对哪些层级的节点生效（如仅限制 leaf，或同时管控 member 与 leaf）；留空表示对全部席位生效。',
      en: 'Selects which node tiers are enforced by admission rules (e.g. leaf only, or member + leaf); empty enforces all tiers.',
    },
  },
  signal: {
    title: { zh: 'Signal 信令与 NAT 探测能力', en: 'Signal & NAT Probing Capability' },
    summary: {
      zh: '骨干节点通过集群原生 ALPN 提供的轻量化信令与辅助 UDP 探测能力，用于节点间 P2P 打洞协商与可达性探测。',
      en: 'Lightweight signaling & auxiliary UDP probing served over the cluster ALPN mux for P2P hole-punch negotiation.',
    },
  },
  relay: {
    title: { zh: 'Relay 独立数据中继能力', en: 'Independent Relay Capability' },
    summary: {
      zh: '骨干节点提供的端到端加密（E2EE）数据中继通道：当两端 NAT 严格无法直连时，数据流无缝切换至中继节点转发。',
      en: 'End-to-end encrypted data relay served by a backbone peer when strict NATs block direct P2P connections.',
    },
  },
  punch_relay: {
    title: { zh: '直连打洞（Punch）与中继回退（Relay）', en: 'NAT Hole-Punching & Relay Fallback' },
    summary: {
      zh: '节点间优先经 Signal 节点协商 UDP 打洞直连（低延迟）；若双方 NAT 严格无法直连，则无缝回退至 Relay 节点中继转发。',
      en: 'Peers first attempt direct UDP hole-punching via a Signal peer; when strict NATs block direct traffic, traffic falls back to a Relay peer.',
    },
  },
  peer_id: {
    title: { zh: 'PeerID 节点身份指纹', en: 'PeerID Identity Fingerprint' },
    summary: {
      zh: '由节点 Ed25519/mTLS 公钥派生的全局唯一身份标识，用于加密鉴权、集群路由与黑白名单精准匹配。',
      en: 'Cryptographic identity derived from the node public key, used for mTLS auth, routing, and admission matching.',
    },
  },
  tls_pinning: {
    title: { zh: 'TLS 证书指纹钉扎（SHA-256 Pinning）', en: 'TLS SHA-256 Certificate Pinning' },
    summary: {
      zh: '绑定远端节点自签名证书的 SHA-256 指纹，既无需公网 CA 也能彻底防中间人劫持。',
      en: 'Pins a remote node self-signed certificate SHA-256 fingerprint to prevent MITM attacks without needing a public CA.',
    },
  },

  // ---- Topology & Multi-Scale ----
  topo_l4: {
    title: { zh: 'L4 集群联邦视图', en: 'L4 Cluster Mesh View' },
    summary: {
      zh: '跨物理机/多节点视角：查看实时集群拓扑与流量，或编排多节点 Mesh 蓝图并一键编译出各节点 YAML 与部署命令。',
      en: 'Multi-node fleet view: inspect live cluster links or design a Mesh blueprint and compile per-node configs & CLI commands.',
    },
  },
  topo_l3: {
    title: { zh: 'L3 多实例互联视图', en: 'L3 Multi-Instance View' },
    summary: {
      zh: '单台主机内多个 Xray 实例的视角：支持直接启停实例、拖拽节点连线自动生成跨实例配对配置，双击可下钻到 L2。',
      en: 'Host-level view of local Xray instances: start/stop instances, drag handles to wire cross-instance links, or double-click to drill into L2.',
    },
  },
  topo_l2: {
    title: { zh: 'L2 单实例协议拓扑', en: 'L2 Single-Instance Graph' },
    summary: {
      zh: '深入单个实例内部的入站（Inbound）、路由分流（Router）与出站（Outbound）连接关系，改动后可一键应用并热重载。',
      en: 'Visualizes Inbound -> Router -> Outbound wiring inside a single instance. Changes compile cleanly and hot-reload.',
    },
  },
  mesh_mode: {
    title: { zh: '传输模式（Path Mode）', en: 'Transport Path Mode' },
    summary: {
      zh: 'auto / hybrid（优先直连与 P2P 打洞，失败自动回退 Relay）、p2p_only（强制直连不走中继）、relay_only（始终经 Relay 节点加密中继转发）。',
      en: 'auto / hybrid (direct/P2P first with Relay fallback), p2p_only (strict direct UDP only), or relay_only (always forward via Relay peers).',
    },
  },
  lineage: {
    title: { zh: '上下游链路高亮', en: 'Upstream / Downstream Lineage' },
    summary: {
      zh: '选中或悬停任意节点时自动淡化无关节点，仅高亮其上游来源与下游去向，方便在复杂拓扑中快速追踪流量路径。',
      en: 'Selecting or hovering a node dims unrelated items and highlights its connected upstream and downstream paths.',
    },
  },
  cross_link: {
    title: { zh: '跨实例互联配对', en: 'Cross-Instance Pairing' },
    summary: {
      zh: '在 L3 画布上从源实例拖线到目标实例时，Core 自动在两端生成匹配的传输协议、密钥与端口，免去手写对接配置。',
      en: 'Dragging from one local instance to another auto-generates matched outbound/inbound transport, keys, and ports on both sides.',
    },
  },

  // ---- Protocol & Xray ----
  reality: {
    title: { zh: 'REALITY 抗探测传输', en: 'REALITY Security' },
    summary: {
      zh: '无需自备域名和 TLS 证书，通过借用真实目标站点的 TLS 握手特征实现抗主动探测与高隐蔽传输。',
      en: 'Eliminates server-side TLS cert management by borrowing real destination TLS handshakes for probe resistance.',
    },
    example: { zh: 'dest: www.microsoft.com:443', en: 'dest: www.microsoft.com:443' },
  },
  short_id: {
    title: { zh: 'REALITY ShortID', en: 'REALITY ShortID' },
    summary: {
      zh: '1–16 位十六进制短标识，服务端与客户端必须一致，用于快速区分合法客户端与探测流量。',
      en: '1–16 hex character identifier that must match between server and client to authenticate REALITY handshakes.',
    },
    example: { zh: 'a1b2c3d4', en: 'a1b2c3d4' },
  },
  sni: {
    title: { zh: 'SNI / ServerName', en: 'SNI / ServerName' },
    summary: {
      zh: 'TLS 握手时发送的明文目标域名；在 TLS 模式下需匹配证书域名，在 REALITY 模式下需与伪装目标站一致。',
      en: 'Server Name Indication sent during TLS handshake; must match the certificate domain (TLS) or disguise target (REALITY).',
    },
    example: { zh: 'example.com', en: 'example.com' },
  },
  alpn: {
    title: { zh: 'ALPN 应用层协议协商', en: 'ALPN Protocol Negotiation' },
    summary: {
      zh: 'TLS 握手阶段声明支持的上层协议顺序（如 HTTP/2 与 HTTP/1.1），常用于与伪装站点或 CDN 保持一致。',
      en: 'Application-Layer Protocol Negotiation advertised during TLS handshake (e.g. h2, http/1.1) to match CDN or web servers.',
    },
    example: { zh: 'h2, http/1.1', en: 'h2, http/1.1' },
  },
  fingerprint: {
    title: { zh: 'uTLS 浏览器指纹', en: 'uTLS Fingerprint' },
    summary: {
      zh: '模拟主流浏览器（如 Chrome/Firefox/Safari）的 TLS ClientHello 特征，避免连接因 Go 默认指纹被识别。',
      en: 'Mimics mainstream browser TLS ClientHello signatures (Chrome/Firefox/Safari) to avoid fingerprint detection.',
    },
  },
  vless_flow: {
    title: { zh: 'VLESS 流控（Flow / Vision）', en: 'VLESS Flow Control' },
    summary: {
      zh: 'xtls-rprx-vision 可消除“TLS 套 TLS”特征并优化大流转发效率，仅在 TCP + TLS/REALITY 场景下启用。',
      en: 'xtls-rprx-vision removes TLS-in-TLS signatures and boosts throughput; used with TCP + TLS/REALITY.',
    },
    example: { zh: 'xtls-rprx-vision', en: 'xtls-rprx-vision' },
  },
  sniffing: {
    title: { zh: '流量嗅探（Sniffing / routeOnly）', en: 'Traffic Sniffing & routeOnly' },
    summary: {
      zh: '从连接前几个数据包识别真实目标域名（HTTP/TLS/QUIC），供路由规则按域名分流；勾选 routeOnly 则仅用于路由而不改写目标地址。',
      en: 'Detects real destination domains from initial packets for domain-based routing; routeOnly keeps the original IP untouched.',
    },
  },
  tproxy: {
    title: { zh: '透明代理（TProxy / Redirect）', en: 'Transparent Proxy (TProxy)' },
    summary: {
      zh: '配合 Linux iptables/nftables 接管本机或局域网流量：redirect 仅支持 TCP，tproxy 同时支持 TCP 与 UDP 透明转发。',
      en: 'Works with Linux iptables/nftables for transparent proxying: redirect handles TCP only; tproxy supports both TCP and UDP.',
    },
  },
  tcp_fast_open: {
    title: { zh: 'TCP Fast Open（TFO）', en: 'TCP Fast Open (TFO)' },
    summary: {
      zh: '允许在 TCP 三次握手的 SYN 包中直接携带应用数据，可减少首包延迟（需服务端与客户端操作系统内核均开启）。',
      en: 'Carries payload data inside the initial TCP SYN packet to cut handshake latency (requires OS kernel support on both ends).',
    },
  },
  proxy_protocol: {
    title: { zh: 'Proxy Protocol', en: 'HAProxy Proxy Protocol' },
    summary: {
      zh: '当入站前面挂有 Nginx/HAProxy/Cloudflare Spectrum 等反向代理时启用，用于还原真实客户端来源 IP。',
      en: 'Enable when behind Nginx/HAProxy/reverse proxies so Xray receives the real client source IP.',
    },
  },
  mux: {
    title: { zh: 'Mux 多路复用', en: 'Connection Multiplexing (Mux)' },
    summary: {
      zh: '将多条短 TCP 连接复用进同一条加密隧道减少握手开销；使用 VLESS Vision / XHTTP 时通常无需开启。',
      en: 'Multiplexes multiple short TCP streams over one encrypted tunnel; generally leave off for VLESS Vision or XHTTP.',
    },
  },
  proxy_chaining: {
    title: { zh: '前置代理链（proxySettings.tag）', en: 'Outbound Proxy Chaining' },
    summary: {
      zh: '指定当前出站流量不直接拨号，而是经由本实例内另一条出站（如链式落地机或集群隧道）转发出去。',
      en: 'Routes this outbound through another outbound tag in the same instance instead of dialing directly.',
    },
  },
  domain_strategy: {
    title: { zh: '路由域名策略（domainStrategy）', en: 'Routing Domain Strategy' },
    summary: {
      zh: 'AsIs 仅用原始域名匹配；IPIfNonMatch 域名未命中时解析 IP 再匹配；IPOnDemand 遇到 IP 规则立即解析域名。',
      en: 'AsIs matches domain as-is; IPIfNonMatch resolves IP if no domain rule matches; IPOnDemand resolves immediately for IP rules.',
    },
  },
  cluster_tunnel: {
    title: { zh: '集群隧道（Cluster Tunnel）', en: 'Cluster Tunnel Transport' },
    summary: {
      zh: '将 Xray 出站流量交给 Nexxara 集群联邦传输，按能力选择器自动路由到远端出口节点（自动支持 P2P 与中继回退）。',
      en: 'Hands Xray outbound traffic to the Nexxara cluster mesh, automatically resolving remote egress peers by selector.',
    },
    example: { zh: 'selector: egress:hk', en: 'selector: egress:hk' },
  },
  nxrpc_reverse: {
    title: { zh: 'nxrpc 反向穿透隧道', en: 'nxrpc Reverse Tunnel' },
    summary: {
      zh: '允许无公网 IP 的内网 Agent 主动连接公网 Edge，将外部请求通过反向隧道安全回传至内网服务。',
      en: 'Lets an intranet Agent behind NAT dial a public Edge so external traffic can securely reach private services.',
    },
  },
  sandbox_cert: {
    title: { zh: '工作区托管证书', en: 'Managed Workspace Certificates' },
    summary: {
      zh: '集中存放在受沙箱保护的 certs/ 目录中，可供实例 TLS 一键引用；已被实例引用的证书删除前会受 409 引用保护。',
      en: 'Stored inside the sandboxed certs/ vault for one-click TLS binding; active certificates are protected (409) against accidental deletion.',
    },
  },
  etag_lock: {
    title: { zh: 'ETag 并发乐观锁', en: 'ETag Optimistic Locking' },
    summary: {
      zh: '保存配置时携带文件哈希（If-Match），若磁盘文件已被他人或拓扑页修改，将拒绝覆盖（412）以防误丢变更。',
      en: 'Sends the file hash (If-Match) on save; returns 412 Conflict if modified elsewhere so concurrent edits are never silently lost.',
    },
  },

  // ---- Access & Telemetry ----
  share_uri: {
    title: { zh: '客户端导入链接 / 二维码', en: 'Client Share URI & QR Code' },
    summary: {
      zh: '根据当前入站协议与安全参数自动拼装标准分享链接，可直接扫码或复制到主流代理客户端使用。',
      en: 'Generates standard share links and QR codes from the active inbound protocol & security settings for client import.',
    },
  },
  proc_metrics: {
    title: { zh: '进程资源开销', en: 'Process Resources' },
    summary: {
      zh: '展示当前受管节点进程的实时 CPU 占用、物理内存（RSS）、打开句柄（FD）与活跃协程数，不计入 Go 虚拟预留空间。',
      en: 'Shows live CPU usage, resident physical memory (RSS), open file descriptors (FD), and active goroutines for the managed node process, excluding Go virtual reservations.',
    },
  },
  ssh_ops_mode: {
    title: { zh: 'SSH 运维模式', en: 'SSH Ops Mode' },
    summary: {
      zh: '通过 SSH 直连远端服务器本身来编辑 manager.yaml、部署证书、启停 systemd 服务与检测生效状态；即使远端 Nexxara 进程尚未启动或配置写坏也能连接修复。',
      en: 'Connects directly to the remote Linux host via SSH to edit manager.yaml, deploy certificates, control systemd, and verify live config — even if Nexxara is stopped or misconfigured.',
    },
  },
  ssh_tofu: {
    title: { zh: 'SSH 主机指纹校验 (TOFU)', en: 'SSH Host Key Pinning (TOFU)' },
    summary: {
      zh: '首次连接时展示远端 SSH 公钥 SHA256 指纹供确认并固定（Trust On First Use）；后续若指纹变更会立即拦截，防止中间人攻击。',
      en: 'Trust On First Use: verifies and pins the remote SSH server SHA256 public key fingerprint on first connect, blocking future mismatches.',
    },
  },
  ssh_tunnel_cp: {
    title: { zh: '通过 SSH 隧道进入控制面', en: 'Control Plane via SSH Tunnel' },
    summary: {
      zh: '复用当前已认证的 SSH 连接在内存里直连远端 127.0.0.1:5202，无需在服务器防火墙对外暴露控制端口，关闭 SSH 会话后隧道自动回收。',
      en: 'Reuses the active SSH session to reach loopback 127.0.0.1:5202 in memory without exposing management ports on the public firewall.',
    },
  },
  mgr_link_mode: {
    title: { zh: '运行模式 (linkMode)', en: 'Servant Link Mode' },
    summary: {
      zh: '0 为进程内直调（推荐，单进程低内存、零 IPC 开销）；1 为子进程隔离（每个实例独立进程，故障隔离更强但内存开销更高）。',
      en: '0 = in-process builtin (recommended, lowest RAM); 1 = isolated subprocess per instance.',
    },
  },
  mgr_api_auth: {
    title: { zh: '管理接口鉴权与哈希', en: 'API Auth & Secret Hashing' },
    summary: {
      zh: 'api.password 推荐使用 argon2id: 哈希存储，api.bearerToken 推荐 sha256: 或 argon2id:；sessionSecret 留空时每次重启会随机生成（导致旧登录态失效）。',
      en: 'Store api.password as argon2id: and api.bearerToken as sha256:/argon2id:; leaving sessionSecret empty rotates it on every restart.',
    },
  },
  mgr_api_tls: {
    title: { zh: 'API HTTPS 证书配置', en: 'API HTTPS Certificates' },
    summary: {
      zh: '若 api.listenAddr 仅监听 127.0.0.1:5202 并走 SSH 隧道，可不启用 TLS；若直接对外网开放，请开启 api.tls 并在「证书管理」中一键生成自签证书或上传正式证书。',
      en: 'TLS is optional for loopback + SSH tunnel; for public API ports, enable api.tls and generate or upload cert/key in Certificates.',
    },
  },
  mgr_cluster_tier: {
    title: { zh: '集群层级与基础设施能力', en: 'Cluster Tier & Infra' },
    summary: {
      zh: 'seed 为主权种子节点（管理 ACL 与全局目录）；member 为骨干成员；leaf 为轻量叶子节点（不可开启 signal/relay/hop 供给能力）。',
      en: 'seed = governance root (ACLs & directory); member = backbone peer; leaf = scoped client peer (cannot provide signal/relay/hop infra).',
    },
  },
  mgr_cluster_pki: {
    title: { zh: '集群 mTLS PKI 与共享令牌', en: 'Cluster mTLS PKI vs Token' },
    summary: {
      zh: '生产集群统一在顶层 identity 块配置 Cluster CA 签发的节点 Ed25519 证书（caCertPath / certPath / keyPath），实现严格身份与层级绑定；测试环境可临时用 identity.clusterToken 共享密钥。',
      en: 'Production clusters configure CA-signed Ed25519 certs in top-level identity (caCertPath / certPath / keyPath) for cryptographic tier enforcement; identity.clusterToken is a dev fallback.',
    },
  },
  mgr_admission: {
    title: { zh: '动态入网准入 (Admission)', en: 'Peer Admission Control' },
    summary: {
      zh: '控制哪些节点允许加入集群：denylist 为默认放行仅拦截黑名单，allowlist 为仅放行白名单；scopeTiers 可限定只对特定层级（如 leaf）生效。',
      en: 'Controls cluster entry via denylist or allowlist policies; scopeTiers optionally restricts enforcement to specific tiers such as leaf.',
    },
  },
  ops_certs: {
    title: { zh: '远端证书助手（零本地落盘）', en: 'Remote Certificate Assistant' },
    summary: {
      zh: '所有文本粘贴、本地文件上传与一键生成均在内存中完成并经 SSH 直写远端 certs/ 目录（私钥自动 0600 权限），绝不在本机留下任何临时私钥文件。',
      en: 'Text paste, file upload, and key generation stay strictly in memory and write directly to remote certs/ over SSH (0600 for keys) with zero local disk writes.',
    },
  },
  ops_verify: {
    title: { zh: '检测配置是否生效', en: 'Live Effectiveness Verification' },
    summary: {
      zh: '一键核查 5 项运行事实：服务是否运行且晚于配置文件修改时间启动、systemd 加载路径是否一致、配置端口是否实际监听、API 探活响应、以及所有引用证书的存在性与有效期。',
      en: 'Verifies 5 live facts: service active & restarted after config edit, ExecStart path match, TCP/UDP port listening, loopback API probe, and cert validity/permissions.',
    },
  },
  mgr_identity: {
    title: { zh: '统一节点身份 (identity)', en: 'Unified Node Identity' },
    summary: {
      zh: 'Core v1 基线将节点私钥、节点证书、Cluster CA、CRL 与在线签发 CA 私钥（Seed 专用）收口至顶层 identity 块，控制面、信令、中继与 Xray 数据总线全局共享同一 TrustStore。',
      en: 'Core v1 consolidates node key/cert, Cluster CA, CRL, and optional Seed CA key under top-level identity so control, signal, relay, and Xray data bus share one live TrustStore.',
    },
  },
  mgr_cluster_listen: {
    title: { zh: 'URL 监听与顺位继承 (cluster.listen)', en: 'URL Listeners & Positional Advertise' },
    summary: {
      zh: '所有集群端口统一用 tcp:// 或 udp:// URL（同端口 ALPN 自动分流控制/探测/中继/数据）。若第 1 条填写了 advertise 主机名，后续条目 advertise 留空会自动顺位继承该主机名并补全各自协议与端口。',
      en: 'All cluster listeners use tcp:// or udp:// URLs with ALPN multiplexing. Leaving advertise empty on subsequent entries automatically inherits the previous advertised host with the entry scheme and port.',
    },
    example: { zh: 'tcp://0.0.0.0:5203 -> advertise: seed.example.com', en: 'tcp://0.0.0.0:5203 -> advertise: seed.example.com' },
  },
  mgr_cluster_capabilities: {
    title: { zh: '集群能力显式开关 (capabilities)', en: 'Explicit Cluster Capabilities' },
    summary: {
      zh: 'manager.yaml 声明启动级监听能力：signal（加密信令协调与可选 auxProbe 双端口 NAT 探测）与 relay（独立连接 E2EE 中继监听）。hop（多跳）以及 relay 限速/会话上限/Mux 档位则在 runtime/cluster.yaml 热配置。',
      en: 'manager.yaml declares boot-time listeners: signal (authenticated signaling + optional auxProbe) and relay (dedicated E2EE relay listeners). hop (multi-hop) and relay rate/session/mux limits live in runtime/cluster.yaml.',
    },
  },
  cluster_join_token: {
    title: { zh: 'Join Token 零中间人入网', en: 'Join Token Zero-MITM Enrollment' },
    summary: {
      zh: '在配置了 caKeyPath 的 Seed 上签发短期、限次、固定 CA 指纹的邀请令牌（nxj1...）。新节点执行 nexxara join <token> 即可本地生成私钥、安全取回证书并生成 manager.yaml，私钥永不出本机。',
      en: 'Short-lived, use-limited, CA-fingerprint-pinned tokens (nxj1...) minted on a Seed with caKeyPath. New peers run nexxara join <token> to enroll without ever exporting their private key.',
    },
  },
  live_export: {
    title: { zh: '节点共享数据总线与 Live Export', en: 'Node-Shared Data Bus & Live Export' },
    summary: {
      zh: 'Xray 实例或原生 forward 引擎只需声明 endpoint（如 egress:hk / service:nas）或 target，即可直接复用节点集群身份与 mTLS/P2P/Relay 总线，启停实例自动上下线出口，零冗余配置。',
      en: 'Xray instances or native forward rules declare endpoint (e.g. egress:hk / service:nas) or target to share the node data bus and auto-publish/withdraw live exports.',
    },
  },
  forward_engine: {
    title: { zh: '原生 L4 转发引擎（engine: forward）', en: 'Native L4 Forward Engine' },
    summary: {
      zh: 'Core 内置的原生 TCP/UDP 端口转发引擎：直接在集群 P2P/直连/中继数据总线上做高效端口映射。',
      en: 'Core native L4 TCP/UDP port-forwarding engine operating directly over the cluster data bus (direct/P2P/relay).',
    },
    example: { zh: 'entries: 127.0.0.1:5210 → service:nas', en: 'entries: 127.0.0.1:5210 -> service:nas' },
  },
  proxy_engine: {
    title: { zh: '原生代理引擎（engine: proxy）', en: 'Native Proxy Engine' },
    summary: {
      zh: 'Core 内置的原生代理引擎：单端口同时提供 SOCKS5 与 HTTP(S) Mixed 代理，支持 TLS SNI / HTTP Host 嗅探、域名/CIDR/端口分流，以及集群动态落地出口与 SSRF 私网防护。',
      en: 'Core native proxy engine supporting single-port Mixed (SOCKS5+HTTP), TLS SNI/HTTP Host sniffing, domain/CIDR/port split routing, and cluster egress with SSRF guards.',
    },
    example: { zh: 'mixed 127.0.0.1:5210 → egress:default', en: 'mixed 127.0.0.1:5210 -> egress:default' },
  },
} as const satisfies Record<string, GlossaryEntry>

export type GlossaryKey = keyof typeof GLOSSARY
