// Complete Xray + Nexxara protocol schemas, builders, and standard share-URI encoder/decoder
// Supports VLESS, VMess, Trojan, Shadowsocks (incl. 2022-blake3), SOCKS5, HTTP, Dokodemo-door, WireGuard, Freedom, Blackhole, DNS.

export type AnyObj = Record<string, unknown>

export const SS_METHODS = [
  '2022-blake3-aes-128-gcm',
  '2022-blake3-aes-256-gcm',
  '2022-blake3-chacha20-poly1305',
  'aes-256-gcm',
  'aes-128-gcm',
  'chacha20-ietf-poly1305',
  'none',
] as const

export const VMESS_SECURITIES = ['auto', 'aes-128-gcm', 'chacha20-poly1305', 'none', 'zero'] as const

export const UTLS_FINGERPRINTS = [
  '',
  'chrome',
  'firefox',
  'safari',
  'ios',
  'android',
  'edge',
  '360',
  'qq',
  'random',
  'randomized',
] as const

export const TLS_VERSIONS = ['', '1.0', '1.1', '1.2', '1.3'] as const

export const CERT_USAGES = ['encipherment', 'verify', 'issue'] as const

export const SOCKOPT_DOMAIN_STRATEGIES = [
  '',
  'AsIs',
  'UseIP',
  'UseIPv4',
  'UseIPv6',
  'UseIPv4v6',
  'UseIPv6v4',
  'ForceIP',
  'ForceIPv4',
  'ForceIPv6',
] as const

export const VLESS_FLOWS = ['', 'xtls-rprx-vision', 'xtls-rprx-vision-udp443'] as const

export const STREAM_NETWORKS = [
  { value: 'tcp', labelZh: 'TCP / RAW', labelEn: 'TCP / RAW' },
  { value: 'ws', labelZh: 'WebSocket (WS)', labelEn: 'WebSocket' },
  { value: 'grpc', labelZh: 'gRPC', labelEn: 'gRPC' },
  { value: 'xhttp', labelZh: 'XHTTP (SplitHTTP)', labelEn: 'XHTTP' },
  { value: 'httpupgrade', labelZh: 'HTTPUpgrade', labelEn: 'HTTPUpgrade' },
  { value: 'kcp', labelZh: 'mKCP (UDP)', labelEn: 'mKCP' },
  { value: 'nexxara', labelZh: '绑定传输后端 (Nexxara)', labelEn: 'Transport Backend' },
] as const

export function genUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

export function genHex(len = 32): string {
  const chars = 'abcdef0123456789'
  let out = ''
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}

export function genBase64Key(byteLen = 16): string {
  const bytes = new Uint8Array(byteLen)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < byteLen; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

export function defaultInboundByProtocol(proto: string, tag: string, port: number): AnyObj {
  const base: AnyObj = { tag, protocol: proto, listen: proto === 'socks' || proto === 'http' ? '127.0.0.1' : '0.0.0.0', port }
  switch (proto) {
    case 'socks':
      return { ...base, settings: { auth: 'noauth', udp: true }, sniffing: { enabled: true, destOverride: ['http', 'tls'] } }
    case 'http':
      return { ...base, settings: { allowTransparent: false } }
    case 'vless':
      return {
        ...base,
        settings: { clients: [{ id: genUUID(), flow: '' }], decryption: 'none' },
        streamSettings: { network: 'tcp', security: 'none' },
        sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'] },
      }
    case 'vmess':
      return {
        ...base,
        settings: { clients: [{ id: genUUID(), alterId: 0 }] },
        streamSettings: { network: 'ws', wsSettings: { path: '/vmess' }, security: 'none' },
        sniffing: { enabled: true, destOverride: ['http', 'tls'] },
      }
    case 'trojan':
      return {
        ...base,
        settings: { clients: [{ password: genUUID() }] },
        streamSettings: { network: 'tcp', security: 'none' },
        sniffing: { enabled: true, destOverride: ['http', 'tls'] },
      }
    case 'shadowsocks':
      return {
        ...base,
        settings: { method: '2022-blake3-aes-128-gcm', password: genBase64Key(16), network: 'tcp,udp' },
      }
    case 'dokodemo-door':
      return {
        ...base,
        settings: { address: '127.0.0.1', port: 80, network: 'tcp,udp', followRedirect: false },
      }
    case 'wireguard':
      return {
        ...base,
        settings: { secretKey: genBase64Key(32), peers: [{ publicKey: '', allowedIPs: ['0.0.0.0/0'] }], mtu: 1420 },
      }
    default:
      return base
  }
}

export function defaultOutboundByProtocol(proto: string, tag: string): AnyObj {
  switch (proto) {
    case 'freedom':
      return { tag, protocol: 'freedom', settings: { domainStrategy: 'AsIs' } }
    case 'blackhole':
      return { tag, protocol: 'blackhole', settings: { response: { type: 'none' } } }
    case 'dns':
      return { tag, protocol: 'dns' }
    case 'vless':
      return {
        tag,
        protocol: 'vless',
        settings: { vnext: [{ address: 'example.com', port: 443, users: [{ id: genUUID(), encryption: 'none', flow: '' }] }] },
        streamSettings: { network: 'tcp', security: 'tls', tlsSettings: { serverName: 'example.com', fingerprint: 'chrome' } },
      }
    case 'vmess':
      return {
        tag,
        protocol: 'vmess',
        settings: { vnext: [{ address: 'example.com', port: 443, users: [{ id: genUUID(), security: 'auto', alterId: 0 }] }] },
        streamSettings: { network: 'ws', wsSettings: { path: '/vmess' }, security: 'tls', tlsSettings: { serverName: 'example.com', fingerprint: 'chrome' } },
      }
    case 'trojan':
      return {
        tag,
        protocol: 'trojan',
        settings: { servers: [{ address: 'example.com', port: 443, password: genUUID() }] },
        streamSettings: { network: 'tcp', security: 'tls', tlsSettings: { serverName: 'example.com', fingerprint: 'chrome' } },
      }
    case 'shadowsocks':
      return {
        tag,
        protocol: 'shadowsocks',
        settings: { servers: [{ address: 'example.com', port: 8388, method: '2022-blake3-aes-128-gcm', password: genBase64Key(16) }] },
      }
    case 'socks':
    case 'http':
      return {
        tag,
        protocol: proto,
        settings: { servers: [{ address: '127.0.0.1', port: 1080 }] },
      }
    case 'wireguard':
      return {
        tag,
        protocol: 'wireguard',
        settings: {
          secretKey: genBase64Key(32),
          address: ['10.0.0.2/32'],
          peers: [{ endpoint: 'example.com:51820', publicKey: '', allowedIPs: ['0.0.0.0/0'], keepAlive: 25 }],
          mtu: 1420,
        },
      }
    default:
      return { tag, protocol: proto }
  }
}

/** Build a standard client-importable share URI (vless://, vmess://, trojan://, ss://, socks5://, http://) */
export function buildInboundShareURI(ib: AnyObj, displayHost: string, opts?: { realityPublicKey?: string }): string {
  const proto = String(ib.protocol || '').toLowerCase()
  const port = Number(ib.port || 0)
  const tag = String(ib.tag || proto)
  const settings = (ib.settings || {}) as AnyObj
  const stream = (ib.streamSettings || {}) as AnyObj
  const net = String(stream.network || 'tcp').toLowerCase()
  const sec = String(stream.security || 'none').toLowerCase()
  const ws = (stream.wsSettings || {}) as AnyObj
  const grpc = (stream.grpcSettings || {}) as AnyObj
  const xhttp = (stream.xhttpSettings || {}) as AnyObj
  const httpup = (stream.httpupgradeSettings || {}) as AnyObj
  const tls = (stream.tlsSettings || {}) as AnyObj
  const reality = (stream.realitySettings || {}) as AnyObj

  const clients = (settings.clients as AnyObj[] | undefined) || []
  const c0 = clients[0] || {}

  if (proto === 'socks') return `socks5://${displayHost}:${port}#${encodeURIComponent(tag)}`
  if (proto === 'http') return `http://${displayHost}:${port}#${encodeURIComponent(tag)}`

  if (proto === 'vmess') {
    const payload = {
      v: '2',
      ps: tag,
      add: displayHost,
      port: String(port),
      id: String(c0.id || ''),
      aid: String(c0.alterId || 0),
      scy: 'auto',
      net: net === 'tcp' ? 'tcp' : net,
      type: 'none',
      host: String(ws.host || (ws.headers as AnyObj | undefined)?.Host || xhttp.host || httpup.host || ''),
      path: String(ws.path || grpc.serviceName || xhttp.path || httpup.path || ''),
      tls: sec === 'tls' ? 'tls' : '',
      sni: String(tls.serverName || ''),
    }
    try {
      const json = JSON.stringify(payload)
      const b64 = btoa(unescape(encodeURIComponent(json)))
      return `vmess://${b64}`
    } catch {
      return `vmess://${displayHost}:${port}`
    }
  }

  if (proto === 'shadowsocks') {
    const method = String(settings.method || 'aes-256-gcm')
    const pass = String(settings.password || '')
    try {
      const userInfo = btoa(`${method}:${pass}`).replace(/=+$/, '')
      return `ss://${userInfo}@${displayHost}:${port}#${encodeURIComponent(tag)}`
    } catch {
      return `ss://${displayHost}:${port}#${encodeURIComponent(tag)}`
    }
  }

  if (proto === 'vless' || proto === 'trojan') {
    const user = proto === 'vless' ? String(c0.id || '') : String(c0.password || '')
    const p = new URLSearchParams()
    if (proto === 'vless') {
      p.set('encryption', String(settings.decryption || 'none'))
      if (c0.flow) p.set('flow', String(c0.flow))
    }
    p.set('type', net)
    if (net === 'ws') {
      if (ws.path) p.set('path', String(ws.path))
      const h = ws.host || (ws.headers as AnyObj | undefined)?.Host
      if (h) p.set('host', String(h))
    } else if (net === 'grpc') {
      if (grpc.serviceName) p.set('serviceName', String(grpc.serviceName))
    } else if (net === 'xhttp') {
      if (xhttp.path) p.set('path', String(xhttp.path))
      if (xhttp.host) p.set('host', String(xhttp.host))
      if (xhttp.mode) p.set('mode', String(xhttp.mode))
    } else if (net === 'httpupgrade') {
      if (httpup.path) p.set('path', String(httpup.path))
      if (httpup.host) p.set('host', String(httpup.host))
    }
    p.set('security', sec)
    if (sec === 'tls') {
      if (tls.serverName) p.set('sni', String(tls.serverName))
      if (tls.fingerprint) p.set('fp', String(tls.fingerprint))
      const alpn = (tls.alpn as string[] | undefined) || []
      if (alpn.length > 0) p.set('alpn', alpn.join(','))
    }
    if (sec === 'reality') {
      const sNames = (reality.serverNames as string[] | undefined) || []
      if (sNames[0]) p.set('sni', sNames[0])
      const sids = (reality.shortIds as string[] | undefined) || []
      if (sids[0]) p.set('sid', sids[0])
      const pbk = opts?.realityPublicKey || String(reality.publicKey || '')
      if (pbk) p.set('pbk', pbk)
      p.set('fp', String(reality.fingerprint || 'chrome'))
    }
    return `${proto}://${encodeURIComponent(user)}@${displayHost}:${port}?${p.toString()}#${encodeURIComponent(tag)}`
  }

  return `${proto}://${displayHost}:${port}`
}

/** Parse a standard vless://, vmess://, trojan://, or ss:// share URI into a full native Xray outbound object. */
export function parseShareURIToOutbound(rawUri: string): { outbound: AnyObj; error?: string } {
  const uri = rawUri.trim()
  if (!uri) return { outbound: {}, error: 'Empty URI' }

  try {
    if (uri.startsWith('vmess://')) {
      const b64 = uri.slice('vmess://'.length).trim()
      const decoded = decodeURIComponent(escape(atob(b64.replace(/-/g, '+').replace(/_/g, '/'))))
      const j = JSON.parse(decoded) as Record<string, string>
      const tag = (j.ps || 'vmess-out').replace(/\s+/g, '-').slice(0, 32)
      const net = j.net || 'tcp'
      const stream: AnyObj = { network: net, security: j.tls === 'tls' ? 'tls' : 'none' }
      if (net === 'ws') stream.wsSettings = { path: j.path || '/', ...(j.host ? { headers: { Host: j.host } } : {}) }
      else if (net === 'grpc') stream.grpcSettings = { serviceName: j.path || '' }
      else if (net === 'xhttp') stream.xhttpSettings = { path: j.path || '/', ...(j.host ? { host: j.host } : {}) }
      if (j.tls === 'tls') {
        stream.tlsSettings = { serverName: j.sni || j.host || j.add, fingerprint: j.fp || 'chrome' }
      }
      return {
        outbound: {
          tag,
          protocol: 'vmess',
          settings: {
            vnext: [
              {
                address: j.add || 'example.com',
                port: Number(j.port) || 443,
                users: [{ id: j.id || genUUID(), alterId: Number(j.aid) || 0, security: j.scy || 'auto' }],
              },
            ],
          },
          streamSettings: stream,
        },
      }
    }

    if (uri.startsWith('ss://')) {
      const body = uri.slice('ss://'.length)
      const [mainPart, hashPart] = body.split('#')
      const tag = decodeURIComponent(hashPart || 'ss-out').replace(/\s+/g, '-').slice(0, 32)
      let method = 'aes-256-gcm'
      let password = ''
      let host = ''
      let port = 8388

      if (mainPart.includes('@')) {
        const [userInfo, hostPort] = mainPart.split('@')
        const decodedUI = userInfo.includes(':')
          ? decodeURIComponent(userInfo)
          : atob(userInfo.replace(/-/g, '+').replace(/_/g, '/'))
        const colonIdx = decodedUI.indexOf(':')
        if (colonIdx > 0) {
          method = decodedUI.slice(0, colonIdx)
          password = decodedUI.slice(colonIdx + 1)
        }
        const hpClean = hostPort.split('?')[0]
        const lastColon = hpClean.lastIndexOf(':')
        host = hpClean.slice(0, lastColon).replace(/^\[|\]$/g, '')
        port = Number(hpClean.slice(lastColon + 1)) || 8388
      } else {
        const decoded = atob(mainPart.split('?')[0].replace(/-/g, '+').replace(/_/g, '/'))
        const atIdx = decoded.lastIndexOf('@')
        const ui = decoded.slice(0, atIdx)
        const hp = decoded.slice(atIdx + 1)
        const colonIdx = ui.indexOf(':')
        method = ui.slice(0, colonIdx)
        password = ui.slice(colonIdx + 1)
        const lastColon = hp.lastIndexOf(':')
        host = hp.slice(0, lastColon)
        port = Number(hp.slice(lastColon + 1)) || 8388
      }

      return {
        outbound: {
          tag,
          protocol: 'shadowsocks',
          settings: { servers: [{ address: host, port, method, password }] },
        },
      }
    }

    if (uri.startsWith('vless://') || uri.startsWith('trojan://')) {
      const u = new URL(uri)
      const proto = u.protocol.replace(':', '')
      const tag = decodeURIComponent(u.hash.replace(/^#/, '') || `${proto}-out`).replace(/\s+/g, '-').slice(0, 32)
      const q = u.searchParams
      const net = q.get('type') || 'tcp'
      const sec = q.get('security') || 'none'
      const stream: AnyObj = { network: net, security: sec }

      if (net === 'ws') {
        stream.wsSettings = { path: q.get('path') || '/', ...(q.get('host') ? { host: q.get('host') } : {}) }
      } else if (net === 'grpc') {
        stream.grpcSettings = { serviceName: q.get('serviceName') || q.get('path') || '' }
      } else if (net === 'xhttp') {
        stream.xhttpSettings = { path: q.get('path') || '/', ...(q.get('host') ? { host: q.get('host') } : {}), ...(q.get('mode') ? { mode: q.get('mode') } : {}) }
      } else if (net === 'httpupgrade') {
        stream.httpupgradeSettings = { path: q.get('path') || '/', ...(q.get('host') ? { host: q.get('host') } : {}) }
      } else if (net === 'kcp') {
        stream.kcpSettings = {
          ...(q.get('seed') ? { seed: q.get('seed') } : {}),
          header: { type: q.get('headerType') || 'none' },
        }
      }

      if (sec === 'tls') {
        stream.tlsSettings = {
          serverName: q.get('sni') || q.get('host') || u.hostname,
          fingerprint: q.get('fp') || 'chrome',
          ...(q.get('alpn') ? { alpn: q.get('alpn')!.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
          ...(q.get('allowInsecure') === '1' || q.get('insecure') === '1' ? { allowInsecure: true } : {}),
          ...(q.get('pcs') ? { pinnedPeerCertSha256: q.get('pcs') } : {}),
          ...(q.get('vcn') ? { verifyPeerCertByName: q.get('vcn') } : {}),
          ...(q.get('ech') ? { echConfigList: q.get('ech') } : {}),
        }
      } else if (sec === 'reality') {
        stream.realitySettings = {
          serverName: q.get('sni') || '',
          fingerprint: q.get('fp') || 'chrome',
          publicKey: q.get('pbk') || '',
          shortId: q.get('sid') || '',
          spiderX: q.get('spx') || '/',
        }
      }

      const settings: AnyObj =
        proto === 'vless'
          ? {
              vnext: [
                {
                  address: u.hostname,
                  port: Number(u.port) || 443,
                  users: [
                    {
                      id: decodeURIComponent(u.username),
                      encryption: q.get('encryption') || 'none',
                      ...(q.get('flow') ? { flow: q.get('flow') } : {}),
                    },
                  ],
                },
              ],
            }
          : {
              servers: [{ address: u.hostname, port: Number(u.port) || 443, password: decodeURIComponent(u.username) }],
            }

      return { outbound: { tag, protocol: proto, settings, streamSettings: stream } }
    }

    return { outbound: {}, error: 'Unsupported protocol URI (supports vless://, vmess://, trojan://, ss://)' }
  } catch (err) {
    return { outbound: {}, error: err instanceof Error ? err.message : String(err) }
  }
}

export function summarizeStreamBadges(item: AnyObj): string[] {
  const badges: string[] = []
  const stream = (item.streamSettings || {}) as AnyObj
  const net = String(stream.network || '').toLowerCase()
  const sec = String(stream.security || '').toLowerCase()
  if (net === 'nexxara') {
    const nx = (stream.nexxaraSettings || {}) as AnyObj
    badges.push(`隧道:${String(nx.endpoint || 'nx')}`)
  } else if (net && net !== 'tcp') {
    badges.push(net.toUpperCase())
  }
  if (sec && sec !== 'none') {
    badges.push(sec.toUpperCase())
    if (sec === 'tls') {
      const tls = (stream.tlsSettings || {}) as AnyObj
      if (tls.fingerprint) badges.push(`fp:${String(tls.fingerprint)}`)
      if (tls.pinnedPeerCertSha256 || (Array.isArray(tls.pinnedPeerCertificateChainSha256) && tls.pinnedPeerCertificateChainSha256.length > 0)) {
        badges.push('SHA256-Pin')
      }
    } else if (sec === 'reality') {
      const rel = (stream.realitySettings || {}) as AnyObj
      if (rel.fingerprint) badges.push(`fp:${String(rel.fingerprint)}`)
    }
  }
  if ((item.sniffing as AnyObj | undefined)?.enabled) badges.push('Sniff')
  if ((item.mux as AnyObj | undefined)?.enabled) badges.push('Mux')
  return badges
}
