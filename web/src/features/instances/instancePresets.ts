import type { SSHTransportConfig } from '../../api/types'
import {
  defaultInboundByProtocol,
  defaultOutboundByProtocol,
  genBase64Key,
  genHex,
  genUUID,
  type AnyObj,
} from '../../lib/xraySchemas'

export type DetailTab = 'visual' | 'code' | 'logs' | 'connections'

export type PresetCategory = 'proxy' | 'cluster' | 'tunnel'

export type PresetTemplateId =
  | 'local'
  | 'proxy_local'
  | 'socks_only'
  | 'vless_reality'
  | 'vless_ws'
  | 'vless_xhttp'
  | 'vless_grpc'
  | 'trojan_tls'
  | 'vmess_ws'
  | 'ss2022'
  | 'proxy_entry'
  | 'proxy_exit'
  | 'cluster_exit'
  | 'cluster_service_exit'
  | 'cluster_entry'
  | 'cluster_chain'
  | 'forward_entry'
  | 'forward_exit'
  | 'reverse_server'
  | 'reverse_client'
  | 'nxrpc_forward_exit'
  | 'nxrpc_forward_entry'
  | 'ssh_bastion_proxy'
  | 'ssh_reverse_agent'
  | 'port_forward'
  | 'blank'

export interface PresetMeta {
  id: PresetTemplateId
  category: PresetCategory
  engine?: 'proxy' | 'forward' | 'xray'
  titleZh: string
  titleEn: string
  descZh: string
  descEn: string
  defaultPrefix: string
  needsPort: boolean
  portCount?: number
  needsSignal?: boolean
  needsTarget?: boolean
  targetKind?: 'peer' | 'cluster' | 'agent'
  targetLabelZh?: string
  targetLabelEn?: string
  defaultTarget?: string
  needsRemoteAddr?: boolean
  remoteAddrLabelZh?: string
  remoteAddrLabelEn?: string
  defaultRemoteAddr?: string
  needsSharedKey?: boolean
  needsSharedUuid?: boolean
  needsRealityKeygen?: boolean
}

export const DEFAULT_INSTANCE_PORT_BASE = 5210

export const INSTANCE_PRESETS: PresetMeta[] = [
  // 原生引擎
  {
    id: 'proxy_entry',
    category: 'cluster',
    engine: 'proxy',
    titleZh: '原生混合代理 · 集群入口',
    titleEn: 'Native Mixed Proxy · Cluster Entry',
    descZh: '单口 SOCKS5+HTTP，直通集群 P2P/直连/中继出口，内置流量嗅探与私网直连分流',
    descEn: 'Single-port Mixed SOCKS5+HTTP over cluster bus with traffic sniffing & LAN direct rule',
    defaultPrefix: 'mesh-proxy',
    needsPort: true,
    needsTarget: true,
    targetKind: 'cluster',
    targetLabelZh: '集群出口目标 (target，如 egress:default)',
    targetLabelEn: 'Cluster Egress Target (e.g. egress:default)',
    defaultTarget: 'egress:default',
  },
  {
    id: 'proxy_exit',
    category: 'cluster',
    engine: 'proxy',
    titleZh: '原生代理落地 · 集群出口',
    titleEn: 'Native Proxy Egress · Cluster Exit',
    descZh: '启停自动上下线 egress:* 动态代理出口，内置 SSRF 私网防护与域名黑白名单',
    descEn: 'Auto-publishes egress:* dynamic proxy exit with built-in SSRF private-IP guard',
    defaultPrefix: 'mesh-exit',
    needsPort: false,
    needsTarget: true,
    targetKind: 'cluster',
    targetLabelZh: '发布出口标识 (endpoint，如 egress:default)',
    targetLabelEn: 'Published Egress Endpoint (e.g. egress:default)',
    defaultTarget: 'egress:default',
  },
  {
    id: 'forward_entry',
    category: 'cluster',
    engine: 'forward',
    titleZh: '原生 L4 端口转发 · 入口',
    titleEn: 'Native L4 Forward · Entry',
    descZh: '原生 TCP/UDP 端口转发：监听本地端口直通集群 service:* 目标',
    descEn: 'Native TCP/UDP port forwarder listening locally and dialing cluster service:* targets',
    defaultPrefix: 'fwd-entry',
    needsPort: true,
    needsTarget: true,
    targetKind: 'cluster',
    targetLabelZh: '远端逻辑目标 (target，如 service:nas)',
    targetLabelEn: 'Cluster Target (e.g. service:nas)',
    defaultTarget: 'service:nas',
  },
  {
    id: 'forward_exit',
    category: 'cluster',
    engine: 'forward',
    titleZh: '原生 L4 端口转发 · 出口',
    titleEn: 'Native L4 Forward · Exit',
    descZh: '原生 TCP/UDP 端口暴露：将本机或内网固定 host:port 发布为集群 service:*',
    descEn: 'Native TCP/UDP port exposure publishing a local/LAN host:port as cluster service:*',
    defaultPrefix: 'fwd-exit',
    needsPort: false,
    needsTarget: true,
    targetKind: 'cluster',
    targetLabelZh: '发布逻辑端点 (endpoint，如 service:nas)',
    targetLabelEn: 'Published Endpoint (e.g. service:nas)',
    defaultTarget: 'service:nas',
    needsRemoteAddr: true,
    remoteAddrLabelZh: '内网目标地址 (host:port)',
    remoteAddrLabelEn: 'Local/LAN Destination (host:port)',
    defaultRemoteAddr: '127.0.0.1:5000',
  },
  {
    id: 'proxy_local',
    category: 'proxy',
    engine: 'proxy',
    titleZh: '原生混合代理 · 单口直出',
    titleEn: 'Native Mixed Proxy · Direct',
    descZh: '单端口同时提供 SOCKS5 + HTTP 代理直出，内置 TLS SNI / HTTP Host 嗅探',
    descEn: 'Single-port Mixed SOCKS5+HTTP direct proxy with TLS SNI / HTTP Host sniffing',
    defaultPrefix: 'mixed',
    needsPort: true,
  },
  {
    id: 'ssh_bastion_proxy',
    category: 'tunnel',
    engine: 'proxy',
    titleZh: 'SSH 堡垒机代理 · 原生代理',
    titleEn: 'SSH Bastion Proxy · Native',
    descZh: '本地 Mixed 代理经 ssh_forward (direct-tcpip) 复用转发至 OpenSSH 或 Nexxara SSH 服务端',
    descEn: 'Local Mixed proxy forwarding over multiplexed ssh_forward (direct-tcpip) to sshd/Nexxara',
    defaultPrefix: 'ssh-proxy',
    needsPort: true,
    needsRemoteAddr: true,
    remoteAddrLabelZh: '远端 SSH 服务端地址 (host:22)',
    remoteAddrLabelEn: 'Remote SSH Server (host:22)',
    defaultRemoteAddr: 'bastion.example.com:22',
  },
  {
    id: 'ssh_reverse_agent',
    category: 'tunnel',
    engine: 'forward',
    titleZh: 'SSH 反向穿透 · 内网暴露',
    titleEn: 'SSH Reverse Tunnel · Agent',
    descZh: '内网主动出站建立 ssh_reverse_client (tcpip-forward)，将本机服务安全暴露到公网入口',
    descEn: 'Outbound ssh_reverse_client (tcpip-forward) exposing a local service to a public SSH ingress',
    defaultPrefix: 'ssh-rev',
    needsPort: false,
    needsRemoteAddr: true,
    remoteAddrLabelZh: '公网 SSH 反向服务端地址 (host:2222)',
    remoteAddrLabelEn: 'Public SSH Reverse Server (host:2222)',
    defaultRemoteAddr: 'public-ingress.example.com:2222',
  },

  // 代理接入 (Xray)
  {
    id: 'local',
    category: 'proxy',
    titleZh: '本地双协议代理 (Xray)',
    titleEn: 'Local Dual Proxy (Xray)',
    descZh: 'Xray 引擎：SOCKS5 + HTTP 双入站直连（占用连续 2 个端口）',
    descEn: 'Xray engine: SOCKS5 + HTTP local ingress (uses 2 consecutive ports)',
    defaultPrefix: 'proxy',
    needsPort: true,
    portCount: 2,
  },
  {
    id: 'socks_only',
    category: 'proxy',
    titleZh: '极简 SOCKS5 代理',
    titleEn: 'Minimal SOCKS5',
    descZh: '单端口本地 SOCKS5（TCP/UDP）直连与分流起点',
    descEn: 'Single-port local SOCKS5 (TCP/UDP) proxy',
    defaultPrefix: 'socks',
    needsPort: true,
  },
  {
    id: 'vless_reality',
    category: 'proxy',
    titleZh: 'VLESS + REALITY',
    titleEn: 'VLESS + REALITY',
    descZh: 'Vision 流控 + REALITY 抗探测，自动签发 X25519 密钥对',
    descEn: 'VLESS Vision + REALITY with auto-generated X25519 keys',
    defaultPrefix: 'reality',
    needsPort: true,
    needsRealityKeygen: true,
  },
  {
    id: 'vless_ws',
    category: 'proxy',
    titleZh: 'VLESS + WebSocket',
    titleEn: 'VLESS + WebSocket',
    descZh: '标准 VLESS WS 入站，适合反代 / CDN 承载',
    descEn: 'VLESS over WebSocket, CDN / reverse-proxy friendly',
    defaultPrefix: 'vless-ws',
    needsPort: true,
  },
  {
    id: 'vless_xhttp',
    category: 'proxy',
    titleZh: 'VLESS + XHTTP',
    titleEn: 'VLESS + XHTTP',
    descZh: '新一代 SplitHTTP 抗干扰传输入站',
    descEn: 'Modern SplitHTTP (XHTTP) transport ingress',
    defaultPrefix: 'vless-xhttp',
    needsPort: true,
  },
  {
    id: 'vless_grpc',
    category: 'proxy',
    titleZh: 'VLESS + gRPC',
    titleEn: 'VLESS + gRPC',
    descZh: 'HTTP/2 多路复用，适合网关与反代透传',
    descEn: 'HTTP/2 multiplexed gRPC ingress',
    defaultPrefix: 'vless-grpc',
    needsPort: true,
  },
  {
    id: 'trojan_tls',
    category: 'proxy',
    titleZh: 'Trojan 入口',
    titleEn: 'Trojan Ingress',
    descZh: '轻量密码认证入站，可前置 TLS 或反代',
    descEn: 'Lightweight password-authenticated Trojan ingress',
    defaultPrefix: 'trojan',
    needsPort: true,
  },
  {
    id: 'vmess_ws',
    category: 'proxy',
    titleZh: 'VMess + WebSocket',
    titleEn: 'VMess + WebSocket',
    descZh: '标准兼容型 VMess WebSocket 入站',
    descEn: 'Standard VMess over WebSocket ingress',
    defaultPrefix: 'vmess-ws',
    needsPort: true,
  },
  {
    id: 'ss2022',
    category: 'proxy',
    titleZh: 'Shadowsocks 2022',
    titleEn: 'Shadowsocks 2022',
    descZh: 'BLAKE3 AES-128-GCM 现代 AEAD（TCP + UDP）',
    descEn: 'SS 2022 BLAKE3 AES-128-GCM (TCP + UDP)',
    defaultPrefix: 'ss2022',
    needsPort: true,
  },

  // 集群与 Mesh (Xray VLESS 总线)
  {
    id: 'cluster_exit',
    category: 'cluster',
    titleZh: '集群落地出口 (Live Export)',
    titleEn: 'Cluster Egress Exit (Live Export)',
    descZh: 'v1 节点共享总线：启停自动上下线 egress:* 出口，零信令与密钥配置',
    descEn: 'v1 node-shared bus: auto-publishes/withdraws egress:* live export (no local port)',
    defaultPrefix: 'exit',
    needsPort: false,
    needsTarget: true,
    targetKind: 'cluster',
    targetLabelZh: '注册出口标识 (endpoint，如 egress:hk)',
    targetLabelEn: 'Live Export Endpoint (e.g. egress:hk)',
    defaultTarget: 'egress:default',
    needsSharedUuid: true,
  },
  {
    id: 'cluster_service_exit',
    category: 'cluster',
    titleZh: '集群私网服务出口 (service:*)',
    titleEn: 'Cluster Service Exit (service:*)',
    descZh: 'v1 节点共享总线：将内网/本机服务暴露为 service:* 逻辑目标',
    descEn: 'v1 node-shared bus: exposes LAN/local services as a service:* logical target',
    defaultPrefix: 'svc-exit',
    needsPort: false,
    needsTarget: true,
    targetKind: 'cluster',
    targetLabelZh: '注册服务标识 (endpoint，如 service:nas)',
    targetLabelEn: 'Service Endpoint (e.g. service:nas)',
    defaultTarget: 'service:intranet',
    needsSharedUuid: true,
  },
  {
    id: 'cluster_entry',
    category: 'cluster',
    titleZh: '集群出口路由入口 (v1 自动穿透)',
    titleEn: 'Cluster Egress Entry (v1 Bus)',
    descZh: 'v1 节点共享总线：本地 SOCKS5 自动直连 / P2P 打洞 / 中继至 egress:*',
    descEn: 'v1 node-shared bus: local SOCKS5 auto-routed via direct/P2P/relay to egress:*',
    defaultPrefix: 'cluster-gw',
    needsPort: true,
    needsTarget: true,
    targetKind: 'cluster',
    targetLabelZh: '集群目标表达式 (target)',
    targetLabelEn: 'Cluster Target Selector',
    defaultTarget: 'egress:default',
    needsSharedUuid: true,
  },
  {
    id: 'cluster_chain',
    category: 'cluster',
    titleZh: '集群多跳链入口 (v1 多跳)',
    titleEn: 'Cluster Multi-Hop Entry (v1 Bus)',
    descZh: 'v1 节点共享总线：按 chain:hop:*->egress:* 级联转发，支持捷径折叠',
    descEn: 'v1 node-shared bus: chained multi-hop via chain:hop:*->egress:*',
    defaultPrefix: 'chain-gw',
    needsPort: true,
    needsTarget: true,
    targetKind: 'cluster',
    targetLabelZh: '多跳链表达式 (target)',
    targetLabelEn: 'Chain Route Selector',
    defaultTarget: 'chain:hop:*->egress:*',
    needsSharedUuid: true,
  },

  // 穿透与转发
  {
    id: 'reverse_server',
    category: 'tunnel',
    titleZh: '反向穿透 · 公网边缘（接收回连）',
    titleEn: 'Reverse Tunnel · Public Edge',
    descZh: '部署在公网：监听隧道端口等内网回连，并对外暴露接入端口',
    descEn: 'Public edge: accepts reverse agent dial-in and exposes ingress',
    defaultPrefix: 'rev-edge',
    needsPort: true,
    needsTarget: true,
    targetKind: 'agent',
    targetLabelZh: '转发目标 Agent 名称 (target)',
    targetLabelEn: 'Target Agent Name (target)',
    defaultTarget: 'intranet-agent-01',
    needsRemoteAddr: true,
    remoteAddrLabelZh: '反向隧道监听地址',
    remoteAddrLabelEn: 'Reverse Tunnel Listen',
    defaultRemoteAddr: '0.0.0.0:5207',
    needsSharedKey: true,
    needsSharedUuid: true,
  },
  {
    id: 'reverse_client',
    category: 'tunnel',
    titleZh: '反向穿透 · 内网 Agent（主动回连）',
    titleEn: 'Reverse Tunnel · Intranet Agent',
    descZh: '部署在内网：主动外连公网边缘注册身份，落地访问内网（无本地端口）',
    descEn: 'Intranet agent: dials public edge and routes traffic locally (portless)',
    defaultPrefix: 'rev-agent',
    needsPort: false,
    needsTarget: true,
    targetKind: 'agent',
    targetLabelZh: '本机注册标识名 (nodeName)',
    targetLabelEn: 'Local Agent Name (nodeName)',
    defaultTarget: 'intranet-agent-01',
    needsRemoteAddr: true,
    remoteAddrLabelZh: '公网边缘隧道地址',
    remoteAddrLabelEn: 'Public Edge Tunnel Address',
    defaultRemoteAddr: 'edge.example.com:5207',
    needsSharedKey: true,
    needsSharedUuid: true,
  },
  {
    id: 'nxrpc_forward_exit',
    category: 'tunnel',
    titleZh: 'nxrpc 正向隧道 · 出口落地',
    titleEn: 'nxrpc Forward · Exit Server',
    descZh: '免信令高速加密隧道出口：监听 TCP 隧道并落地转发',
    descEn: 'Signalless encrypted nxrpc_forward exit node',
    defaultPrefix: 'nx-exit',
    needsPort: false,
    needsRemoteAddr: true,
    remoteAddrLabelZh: '隧道监听地址 (nxrpc_forward)',
    remoteAddrLabelEn: 'Tunnel Listen Address',
    defaultRemoteAddr: '0.0.0.0:5207',
    needsSharedKey: true,
    needsSharedUuid: true,
  },
  {
    id: 'nxrpc_forward_entry',
    category: 'tunnel',
    titleZh: 'nxrpc 正向隧道 · 入口代理',
    titleEn: 'nxrpc Forward · Entry Client',
    descZh: '本地 SOCKS5 入站经 nxrpc 加密直连远端出口节点',
    descEn: 'Local SOCKS5 dialing a remote nxrpc_forward exit directly',
    defaultPrefix: 'nx-entry',
    needsPort: true,
    needsRemoteAddr: true,
    remoteAddrLabelZh: '远端出口隧道地址',
    remoteAddrLabelEn: 'Remote Exit Tunnel Address',
    defaultRemoteAddr: 'exit.example.com:5207',
    needsSharedKey: true,
    needsSharedUuid: true,
  },
  {
    id: 'port_forward',
    category: 'tunnel',
    titleZh: 'TCP / UDP 端口转发',
    titleEn: 'TCP / UDP Port Forward',
    descZh: 'Dokodemo-door 透明转发本地监听端口至目标服务',
    descEn: 'Dokodemo-door transparent TCP/UDP port forwarder',
    defaultPrefix: 'fwd',
    needsPort: true,
    needsRemoteAddr: true,
    remoteAddrLabelZh: '转发目标地址 (host:port)',
    remoteAddrLabelEn: 'Forward Target (host:port)',
    defaultRemoteAddr: '127.0.0.1:80',
  },
  {
    id: 'blank',
    category: 'tunnel',
    titleZh: '空白自定义实例',
    titleEn: 'Blank Instance',
    descZh: '仅预置 direct / block 出站，留白供拓扑自由编排',
    descEn: 'Minimal direct/block scaffold for custom orchestration',
    defaultPrefix: 'svc',
    needsPort: false,
  },
]

export function getPresetMeta(id: PresetTemplateId): PresetMeta {
  return INSTANCE_PRESETS.find((p) => p.id === id) || INSTANCE_PRESETS[0]
}

export function suggestNextInstancePort(
  usedPorts: Iterable<number>,
  count = 1,
  base = DEFAULT_INSTANCE_PORT_BASE,
): number {
  const occupied = new Set<number>()
  for (const p of usedPorts) {
    if (Number.isInteger(p) && p > 0 && p <= 65535) occupied.add(p)
  }
  const span = Math.max(1, count)
  for (let cand = Math.max(1, base); cand + span - 1 <= 65535; cand++) {
    let ok = true
    for (let offset = 0; offset < span; offset++) {
      if (occupied.has(cand + offset)) {
        ok = false
        break
      }
    }
    if (ok) return cand
  }
  return base
}

export function suggestNextInstanceName(existingNames: Iterable<string>, prefix = 'svc'): string {
  const taken = new Set<string>()
  for (const raw of existingNames) {
    const clean = raw
      .replace(/^service\//, '')
      .replace(/\.(yaml|yml|json)$/i, '')
      .toLowerCase()
    if (clean) taken.add(clean)
  }
  for (let i = 1; i < 1000; i++) {
    const cand = `${prefix}-${i}`
    if (!taken.has(cand.toLowerCase())) return cand
  }
  return `${prefix}-${Date.now().toString(36).slice(-4)}`
}

export function parseHostPort(raw: string, fallbackHost: string, fallbackPort: number): { host: string; port: number } {
  const trimmed = raw.trim()
  if (!trimmed) return { host: fallbackHost, port: fallbackPort }
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']')
    if (closeIdx > 1) {
      const host = trimmed.slice(1, closeIdx)
      const rest = trimmed.slice(closeIdx + 1)
      if (rest.startsWith(':')) {
        const p = Number(rest.slice(1))
        if (Number.isInteger(p) && p >= 1 && p <= 65535) return { host, port: p }
      }
      return { host, port: fallbackPort }
    }
  }
  const lastColon = trimmed.lastIndexOf(':')
  if (lastColon > 0) {
    const host = trimmed.slice(0, lastColon).trim()
    const p = Number(trimmed.slice(lastColon + 1).trim())
    if (host && Number.isInteger(p) && p >= 1 && p <= 65535) return { host, port: p }
  }
  return { host: trimmed, port: fallbackPort }
}

export interface TransportNetwork {
  network?: string
  address?: string
  [key: string]: unknown
}

export interface TransportCrypto {
  crypto?: string
  keyRaws?: string[]
  [key: string]: unknown
}

export interface TransportItem {
  name: string
  type:
    | 'nxrpc_forward'
    | 'nxrpc_reverse_server'
    | 'nxrpc_reverse_client'
    | 'ssh_forward'
    | 'ssh_reverse_server'
    | 'ssh_reverse_client'
    | string
  mode?: string
  nodeName?: string
  networks?: TransportNetwork[]
  cryptos?: TransportCrypto[]
  ssh?: SSHTransportConfig
  [key: string]: unknown
}

export interface RuleItem {
  type?: string
  inboundTag?: string[]
  domain?: string[]
  ip?: string[]
  port?: string
  network?: string
  protocol?: string[]
  outboundTag?: string
  [key: string]: unknown
}

export interface ParsedService {
  _nexxara?: string
  enable?: boolean
  instanceId?: string
  engine?: string
  transports?: TransportItem[]
  inbounds?: AnyObj[]
  outbounds?: AnyObj[]
  routing?: {
    domainStrategy?: string
    domainMatcher?: string
    defaultOutbound?: string
    rules?: AnyObj[]
    [key: string]: unknown
  }
  xrayFile?: string
  xray?: {
    log?: Record<string, unknown>
    dns?: { servers?: unknown[]; queryStrategy?: string; disableCache?: boolean; [key: string]: unknown }
    fakedns?: unknown
    policy?: { levels?: Record<string, Record<string, unknown>>; [key: string]: unknown }
    [key: string]: unknown
  }
  logger?: {
    logLevel?: string
    format?: string
    logFile?: string
    maxSizeMb?: number
    maxBackups?: number
    bufferLines?: number
    clear?: boolean
    needStack?: boolean
    needColor?: boolean
    [key: string]: unknown
  }
  identity?: { keyPath?: string; certPath?: string; caCertPath?: string; caKeyPath?: string; crlPath?: string; clusterToken?: string; [key: string]: unknown }
  cluster?: { enable?: boolean; tier?: 'seed' | 'member' | 'leaf'; infra?: string[]; exports?: unknown[]; tags?: string[]; seeds?: unknown[]; acls?: unknown[]; [key: string]: unknown }
  [key: string]: unknown
}

export interface BuildPresetOptions {
  id: string
  template: PresetTemplateId
  port?: number
  target?: string
  remoteAddr?: string
  sharedKey?: string
  sharedUuid?: string
  clusterMode?: string
  forwardNetworks?: ('tcp' | 'udp')[]
  realityPrivateKey?: string
  realityShortId?: string
}

export function buildPresetDoc(opts: BuildPresetOptions): ParsedService {
  const { id, template } = opts
  const port = opts.port ?? DEFAULT_INSTANCE_PORT_BASE
  const uid = (opts.sharedUuid || '').trim() || genUUID()
  const sharedKey = (opts.sharedKey || '').trim() || genHex(32)
  const target = (opts.target || '').trim()
  const remoteAddr = (opts.remoteAddr || '').trim()

  switch (template) {
    case 'local':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          defaultInboundByProtocol('socks', 'socks-in', port),
          defaultInboundByProtocol('http', 'http-in', port + 1),
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'proxy_local':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'proxy',
        inbounds: [
          {
            tag: 'mixed-in',
            protocol: 'mixed',
            listen: `127.0.0.1:${port}`,
            udp: true,
            sniffing: { enable: true },
          },
        ],
        outbounds: [
          { tag: 'direct', protocol: 'direct', blockPrivate: true },
        ],
        routing: {
          defaultOutbound: 'direct',
        },
      }
    case 'proxy_entry':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'proxy',
        inbounds: [
          {
            tag: 'mixed-in',
            protocol: 'mixed',
            listen: `127.0.0.1:${port}`,
            udp: true,
            sniffing: { enable: true },
          },
        ],
        outbounds: [
          {
            tag: 'egress',
            protocol: 'cluster',
            target: target || 'egress:default',
            mode: opts.clusterMode || 'auto',
            selector: 'lowest_rtt',
          },
          { tag: 'direct', protocol: 'direct', blockPrivate: true },
        ],
        routing: {
          defaultOutbound: 'egress',
          rules: [
            {
              cidrs: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8'],
              outbound: 'direct',
            },
          ],
        },
      }
    case 'proxy_exit':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'proxy',
        inbounds: [
          {
            tag: `${id}-in`,
            protocol: 'cluster',
            endpoint: target || 'egress:default',
            networks: opts.forwardNetworks && opts.forwardNetworks.length > 0 ? opts.forwardNetworks : ['tcp', 'udp'],
            defaultOutbound: 'direct',
          },
        ],
        outbounds: [
          { tag: 'direct', protocol: 'direct', blockPrivate: true },
        ],
      }
    case 'socks_only':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [defaultInboundByProtocol('socks', 'socks-in', port)],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'vless_ws':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          {
            tag: 'vless-ws',
            protocol: 'vless',
            listen: '0.0.0.0',
            port,
            settings: { clients: [{ id: uid }], decryption: 'none' },
            streamSettings: { network: 'ws', wsSettings: { path: '/ws' }, security: 'none' },
            sniffing: { enabled: true, destOverride: ['http', 'tls'] },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'vless_xhttp':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          {
            tag: 'vless-xhttp',
            protocol: 'vless',
            listen: '0.0.0.0',
            port,
            settings: { clients: [{ id: uid }], decryption: 'none' },
            streamSettings: { network: 'xhttp', xhttpSettings: { path: '/xhttp', mode: 'auto' }, security: 'none' },
            sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'] },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'vless_grpc':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          {
            tag: 'vless-grpc',
            protocol: 'vless',
            listen: '0.0.0.0',
            port,
            settings: { clients: [{ id: uid }], decryption: 'none' },
            streamSettings: { network: 'grpc', grpcSettings: { serviceName: 'nx' }, security: 'none' },
            sniffing: { enabled: true, destOverride: ['http', 'tls'] },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'vless_reality':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          {
            tag: 'vless-reality',
            protocol: 'vless',
            listen: '0.0.0.0',
            port,
            settings: { clients: [{ id: uid, flow: 'xtls-rprx-vision' }], decryption: 'none' },
            streamSettings: {
              network: 'tcp',
              security: 'reality',
              realitySettings: {
                dest: 'www.microsoft.com:443',
                serverNames: ['www.microsoft.com'],
                privateKey: opts.realityPrivateKey || '',
                shortIds: [opts.realityShortId || genHex(8)],
                xver: 0,
              },
            },
            sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'] },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'trojan_tls':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [defaultInboundByProtocol('trojan', 'trojan-in', port)],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'vmess_ws':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [defaultInboundByProtocol('vmess', 'vmess-ws', port)],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'ss2022':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          {
            tag: 'ss-in',
            protocol: 'shadowsocks',
            listen: '0.0.0.0',
            port,
            settings: { method: '2022-blake3-aes-128-gcm', password: genBase64Key(16), network: 'tcp,udp' },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'cluster_exit':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          {
            tag: 'cluster-egress-in',
            protocol: 'vless',
            settings: { clients: [{ id: uid }], decryption: 'none' },
            streamSettings: {
              network: 'nexxara',
              nexxaraSettings: {
                backend: 'cluster',
                endpoint: target || 'egress:default',
              },
            },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'cluster_service_exit':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          {
            tag: 'cluster-svc-in',
            protocol: 'vless',
            settings: { clients: [{ id: uid }], decryption: 'none' },
            streamSettings: {
              network: 'nexxara',
              nexxaraSettings: {
                backend: 'cluster',
                endpoint: target || 'service:intranet',
              },
            },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'allow-intranet'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'cluster_entry':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [defaultInboundByProtocol('socks', 'socks-in', port)],
        outbounds: [
          {
            tag: 'to-exit-pool',
            protocol: 'vless',
            settings: { vnext: [{ address: 'nexxara.local', port: 1, users: [{ id: uid, encryption: 'none' }] }] },
            streamSettings: {
              network: 'nexxara',
              nexxaraSettings: {
                backend: 'cluster',
                target: target || 'egress:default',
                mode: opts.clusterMode || 'auto',
                selector: 'lowest_rtt',
              },
            },
          },
          defaultOutboundByProtocol('freedom', 'direct'),
        ],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'cluster_chain':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [defaultInboundByProtocol('socks', 'socks-in', port)],
        outbounds: [
          {
            tag: 'to-chain',
            protocol: 'vless',
            settings: { vnext: [{ address: 'nexxara.local', port: 1, users: [{ id: uid, encryption: 'none' }] }] },
            streamSettings: {
              network: 'nexxara',
              nexxaraSettings: {
                backend: 'cluster',
                target: target || 'chain:hop:*->egress:default',
                mode: opts.clusterMode || 'auto',
                selector: 'lowest_rtt',
                shortcut: true,
              },
            },
          },
          defaultOutboundByProtocol('freedom', 'direct'),
        ],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'forward_entry':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'forward',
        inbounds: [
          {
            tag: `${id}-in`,
            protocol: 'listen',
            listen: `127.0.0.1:${port}`,
            networks: opts.forwardNetworks && opts.forwardNetworks.length > 0 ? opts.forwardNetworks : ['tcp'],
          },
        ],
        outbounds: [
          {
            tag: `${id}-out`,
            protocol: 'cluster',
            target: target || 'service:nas',
            mode: opts.clusterMode || 'auto',
          },
        ],
      }
    case 'forward_exit':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'forward',
        inbounds: [
          {
            tag: `${id}-ep`,
            protocol: 'cluster',
            endpoint: target || 'service:nas',
            networks: opts.forwardNetworks && opts.forwardNetworks.length > 0 ? opts.forwardNetworks : ['tcp'],
          },
        ],
        outbounds: [
          {
            tag: `${id}-local`,
            protocol: 'direct',
            target: remoteAddr || '127.0.0.1:5000',
          },
        ],
      }
    case 'reverse_server':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        transports: [
          {
            name: 'rev',
            type: 'nxrpc_reverse_server',
            networks: [{ network: 'tcp', address: remoteAddr || '0.0.0.0:5207' }],
            cryptos: [{ crypto: 'aes-256-gcm', keyRaws: [sharedKey] }],
          },
        ],
        inbounds: [
          {
            tag: 'public-in',
            protocol: 'vless',
            listen: '0.0.0.0',
            port,
            settings: { clients: [{ id: uid }], decryption: 'none' },
            streamSettings: { network: 'ws', wsSettings: { path: '/edge' } },
          },
        ],
        outbounds: [
          {
            tag: 'to-intranet',
            protocol: 'vless',
            settings: { vnext: [{ address: 'intranet.local', port: 443, users: [{ id: uid, encryption: 'none' }] }] },
            streamSettings: { network: 'nexxara', nexxaraSettings: { endpoint: 'rev', target: target || 'intranet-agent-01', mode: 'nxrpc_reverse' } },
          },
        ],
        xray: { log: { loglevel: 'warning' } },
      }
    case 'reverse_client':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        transports: [
          {
            name: 'rev',
            type: 'nxrpc_reverse_client',
            nodeName: target || 'intranet-agent-01',
            networks: [{ network: 'tcp', address: remoteAddr || 'edge.example.com:5207' }],
            cryptos: [{ crypto: 'aes-256-gcm', keyRaws: [sharedKey] }],
          },
        ],
        inbounds: [
          {
            tag: 'from-edge',
            protocol: 'vless',
            settings: { clients: [{ id: uid }], decryption: 'none' },
            streamSettings: { network: 'nexxara', nexxaraSettings: { endpoint: 'rev' } },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'allow-intranet'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'nxrpc_forward_exit':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        transports: [
          {
            name: 'nx',
            type: 'nxrpc_forward',
            networks: [{ network: 'tcp', address: remoteAddr || '0.0.0.0:5207' }],
            cryptos: [{ crypto: 'aes-256-gcm', keyRaws: [sharedKey] }],
          },
        ],
        inbounds: [
          {
            tag: 'vless-in',
            protocol: 'vless',
            settings: { clients: [{ id: uid }], decryption: 'none' },
            streamSettings: { network: 'nexxara', nexxaraSettings: { endpoint: 'nx' } },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'nxrpc_forward_entry':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        transports: [
          {
            name: 'nx',
            type: 'nxrpc_forward',
            networks: [{ network: 'tcp', address: remoteAddr || 'exit.example.com:5207' }],
            cryptos: [{ crypto: 'aes-256-gcm', keyRaws: [sharedKey] }],
          },
        ],
        inbounds: [defaultInboundByProtocol('socks', 'socks-in', port)],
        outbounds: [
          {
            tag: 'to-exit',
            protocol: 'vless',
            settings: { vnext: [{ address: 'exit.nxrpc.internal', port: 443, users: [{ id: uid, encryption: 'none' }] }] },
            streamSettings: { network: 'nexxara', nexxaraSettings: { endpoint: 'nx', target: remoteAddr || 'exit.example.com:5207' } },
          },
          defaultOutboundByProtocol('freedom', 'direct'),
        ],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    case 'ssh_bastion_proxy':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'proxy',
        transports: [
          {
            name: 'bastion-ssh',
            type: 'ssh_forward',
            ssh: {
              addr: remoteAddr || 'bastion.example.com:22',
              username: 'ops',
              privateKeyPath: './ssh_ed25519.key',
              hostKeyFingerprint: 'SHA256:replace-with-server-fingerprint',
              keepAliveSec: 20,
            },
          },
        ],
        inbounds: [
          {
            tag: 'mixed-in',
            protocol: 'mixed',
            listen: `127.0.0.1:${port}`,
            defaultOutbound: 'via-bastion',
          },
        ],
        outbounds: [
          {
            tag: 'via-bastion',
            protocol: 'transport',
            backend: 'bastion-ssh',
          },
        ],
      }
    case 'ssh_reverse_agent':
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'forward',
        transports: [
          {
            name: 'rev-ssh',
            type: 'ssh_reverse_client',
            ssh: {
              addr: remoteAddr || 'public-ingress.example.com:2222',
              username: 'agent-1',
              privateKeyPath: './ssh_ed25519.key',
              hostKeyFingerprint: 'SHA256:replace-with-server-fingerprint',
              remoteBind: 'service-web:0',
            },
          },
        ],
        inbounds: [
          {
            tag: 'web-ep',
            protocol: 'transport',
            backend: 'rev-ssh',
            endpoint: 'service:web',
            networks: ['tcp'],
          },
        ],
        outbounds: [
          {
            tag: 'web-local',
            protocol: 'direct',
            target: '127.0.0.1:8080',
          },
        ],
      }
    case 'port_forward': {
      const dst = parseHostPort(remoteAddr, '127.0.0.1', 80)
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [
          {
            tag: 'fwd-in',
            protocol: 'dokodemo-door',
            listen: '0.0.0.0',
            port,
            settings: {
              address: dst.host,
              port: dst.port,
              network: 'tcp,udp',
              followRedirect: false,
            },
          },
        ],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
    }
    default:
      return {
        _nexxara: 'service',
        enable: true,
        instanceId: id,
        engine: 'xray',
        inbounds: [],
        outbounds: [defaultOutboundByProtocol('freedom', 'direct'), defaultOutboundByProtocol('blackhole', 'block')],
        routing: { domainStrategy: 'AsIs', rules: [] },
        xray: { log: { loglevel: 'warning' } },
      }
  }
}
