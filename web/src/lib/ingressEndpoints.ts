import { parse as parseYAML } from 'yaml'
import type { NexxaraApiClient } from '../api/client'
import type { EditView, GraphDocument, ViewManagerLinkUnit } from '../api/types'
import { buildInboundShareURI, type AnyObj } from './xraySchemas'

export interface IngressEndpoint {
  id: string
  tag: string
  engine: 'xray' | 'proxy' | 'forward'
  protocol: string
  listen: string
  port: number
  instancePath: string
  status: string
  target?: string
  authUser?: string
  authPass?: string
  networks?: string[]
  spec: AnyObj
}

export function splitListenHostPort(raw?: string): { host: string; port: number } | null {
  const s = (raw || '').trim()
  if (!s) return null
  // IPv6 bracketed form: [::1]:10808
  if (s.startsWith('[')) {
    const close = s.indexOf(']')
    if (close < 0) return null
    const host = s.slice(1, close) || '::'
    const rest = s.slice(close + 1)
    if (!rest.startsWith(':')) return null
    const port = Number(rest.slice(1))
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
    return { host, port }
  }
  const idx = s.lastIndexOf(':')
  if (idx < 0) return null
  const host = s.slice(0, idx).trim() || '0.0.0.0'
  const port = Number(s.slice(idx + 1).trim())
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
  return { host, port }
}

/**
 * Extracts locally listening client ingress endpoints from a unified top-level ServiceConfig YAML.
 * Non-local mesh/tunnel inbounds (`protocol: cluster` or `protocol: transport`) are skipped.
 */
export function extractEndpointsFromServiceYAML(
  rawYAML: string,
  instancePath: string,
  status: string,
): IngressEndpoint[] {
  let doc: Record<string, unknown> | null = null
  try {
    const parsed = parseYAML(rawYAML)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      doc = parsed as Record<string, unknown>
    }
  } catch {
    return []
  }
  if (!doc) return []
  if (doc.enable === false && status === 'stopped') return []

  const out: IngressEndpoint[] = []
  const rawEngine = String(doc.engine || '').toLowerCase()
  const engine: 'xray' | 'proxy' | 'forward' =
    rawEngine === 'proxy' ? 'proxy' : rawEngine === 'forward' ? 'forward' : 'xray'

  const inbounds = Array.isArray(doc.inbounds) ? (doc.inbounds as Record<string, unknown>[]) : []
  const outbounds = Array.isArray(doc.outbounds) ? (doc.outbounds as Record<string, unknown>[]) : []
  const outboundByTag = new Map<string, Record<string, unknown>>()
  for (const ob of outbounds) {
    if (ob && typeof ob === 'object' && ob.tag) {
      outboundByTag.set(String(ob.tag), ob)
    }
  }
  const routingDefault = String((doc.routing as Record<string, unknown> | undefined)?.defaultOutbound || '')

  for (let i = 0; i < inbounds.length; i++) {
    const ib = inbounds[i]
    if (!ib || typeof ib !== 'object') continue
    const protocol = String(ib.protocol || '').toLowerCase()
    if (!protocol || protocol === 'cluster' || protocol === 'transport') continue

    if (engine === 'proxy') {
      const hp = splitListenHostPort(String(ib.listen || ''))
      if (!hp) continue
      const tag = String(ib.tag || `${protocol}-${i + 1}`)
      const auth = ib.auth as Record<string, unknown> | undefined
      out.push({
        id: `proxy:${instancePath}:${tag}:${hp.port}`,
        tag,
        engine: 'proxy',
        protocol,
        listen: hp.host,
        port: hp.port,
        instancePath,
        status,
        authUser: auth?.username ? String(auth.username) : undefined,
        authPass: auth?.password ? String(auth.password) : undefined,
        spec: ib as AnyObj,
      })
      continue
    }

    if (engine === 'forward') {
      if (protocol !== 'listen') continue
      const hp = splitListenHostPort(String(ib.listen || ''))
      if (!hp) continue
      const nets = Array.isArray(ib.networks)
        ? ib.networks.map((n) => String(n).toLowerCase()).filter(Boolean)
        : ['tcp']
      const proto = nets.length > 0 ? nets.join('/') : 'tcp'
      const tag = String(ib.tag || `fwd-${i + 1}`)
      const defaultOutTag = String(ib.defaultOutbound || routingDefault || '')
      const targetOut = defaultOutTag ? outboundByTag.get(defaultOutTag) : outbounds[0]
      const target = targetOut
        ? String(targetOut.target || defaultOutTag || '')
        : defaultOutTag || undefined
      out.push({
        id: `forward:${instancePath}:${tag}:${hp.port}`,
        tag,
        engine: 'forward',
        protocol: proto,
        listen: hp.host,
        port: hp.port,
        instancePath,
        status,
        target: target || undefined,
        networks: nets,
        spec: ib as AnyObj,
      })
      continue
    }

    // Xray engine: skip nexxara mesh/transport-only inbounds without a local listening port
    const port = Number(ib.port || 0)
    if (!port) continue
    const tag = String(ib.tag || `inbound-${i + 1}`)
    out.push({
      id: `xray:${instancePath}:${tag}:${port}`,
      tag,
      engine: 'xray',
      protocol,
      listen: String(ib.listen || '127.0.0.1'),
      port,
      instancePath,
      status,
      spec: ib as AnyObj,
    })
  }

  return out
}

export function extractEndpointsFromTopology(topology?: GraphDocument | null): IngressEndpoint[] {
  const out: IngressEndpoint[] = []
  const engineByParentId = new Map<string, 'xray' | 'proxy' | 'forward'>()
  for (const node of topology?.nodes || []) {
    if (node.kind === 'instance') {
      const eng = String(((node.spec || {}) as AnyObj).engine || '').toLowerCase()
      if (eng === 'proxy' || eng === 'forward' || eng === 'xray') {
        engineByParentId.set(node.id, eng)
      }
    }
  }

  for (const node of topology?.nodes || []) {
    if (node.kind !== 'inbound') continue
    const spec = (node.spec || {}) as AnyObj
    const rawProto = String(spec.protocol || '').toLowerCase()
    if (!rawProto || rawProto === 'cluster' || rawProto === 'transport') continue

    const parentEngine = (node.parentId && engineByParentId.get(node.parentId)) ||
      (rawProto === 'listen' ? 'forward' : rawProto === 'mixed' || rawProto === 'socks5' ? 'proxy' : 'xray')

    let port = Number(spec.port || 0)
    let listen = String(spec.listen || '127.0.0.1')
    if (!port && spec.listen) {
      const hp = splitListenHostPort(String(spec.listen))
      if (hp) {
        listen = hp.host
        port = hp.port
      }
    }
    if (!port) continue

    const nets = Array.isArray(spec.networks)
      ? (spec.networks as unknown[]).map((n) => String(n).toLowerCase()).filter(Boolean)
      : undefined
    const protocol =
      parentEngine === 'forward' && rawProto === 'listen'
        ? (nets && nets.length > 0 ? nets.join('/') : 'tcp')
        : rawProto
    const auth = spec.auth as Record<string, unknown> | undefined

    out.push({
      id: node.id,
      tag: String(spec.tag || node.label),
      engine: parentEngine,
      protocol,
      listen,
      port,
      instancePath: node.parentId?.replace(/^inst:/, '') || '',
      status: node.status || 'ready',
      authUser: auth?.username ? String(auth.username) : undefined,
      authPass: auth?.password ? String(auth.password) : undefined,
      networks: nets,
      spec,
    })
  }
  return out
}

export function buildEndpointShareURI(ep: IngressEndpoint, displayHost: string): string {
  const host =
    ep.listen === '0.0.0.0' || ep.listen === '::' || ep.listen === '127.0.0.1' || ep.listen === '::1'
      ? displayHost
      : ep.listen
  const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  const authPrefix = ep.authUser
    ? `${encodeURIComponent(ep.authUser)}:${encodeURIComponent(ep.authPass || '')}@`
    : ''

  if (ep.engine === 'forward') {
    const scheme = ep.networks?.includes('udp') && !ep.networks?.includes('tcp') ? 'udp' : 'tcp'
    return `${scheme}://${formattedHost}:${ep.port}`
  }
  if (ep.protocol === 'mixed' || ep.protocol === 'socks5' || ep.protocol === 'socks') {
    return `socks5://${authPrefix}${formattedHost}:${ep.port}`
  }
  if (ep.protocol === 'http') {
    return `http://${authPrefix}${formattedHost}:${ep.port}`
  }
  return buildInboundShareURI(ep.spec, host)
}

/**
 * Loads all ingress endpoints across Xray, native Proxy, and native Forward instances
 * via Graph topology + unified top-level ServiceConfig YAML fallback/enrichment.
 */
export async function fetchAllIngressEndpoints(
  client: NexxaraApiClient,
  opts: { hasGraph: boolean },
): Promise<IngressEndpoint[]> {
  const [topology, instances, configs] = await Promise.all([
    opts.hasGraph ? client.graphTopology().catch(() => null) : Promise.resolve(null),
    client.instances().catch((): ViewManagerLinkUnit[] => []),
    client.configs().catch((): EditView | null => null),
  ])

  const graphEndpoints = extractEndpointsFromTopology(topology)
  const graphCoveredPaths = new Set(graphEndpoints.map((e) => e.instancePath).filter(Boolean))

  const stateByPath = new Map<string, { state: string; engine?: string }>()
  for (const u of instances) {
    if (u.path) stateByPath.set(u.path, { state: u.state, engine: u.engine })
  }
  for (const svc of configs?.service || []) {
    if (svc.path && !stateByPath.has(svc.path)) {
      stateByPath.set(svc.path, { state: 'stopped' })
    }
  }

  // Enrich native proxy/forward instances from YAML (captures forward target & proxy auth)
  // and cover any instance not returned by ext/graph.
  const pathsToRead: string[] = []
  for (const [p, meta] of stateByPath.entries()) {
    if (meta.engine === 'proxy' || meta.engine === 'forward' || !graphCoveredPaths.has(p)) {
      pathsToRead.push(p)
    }
  }

  const parsedGroups = await Promise.all(
    pathsToRead.map(async (p) => {
      try {
        const raw = await client.getConfigRaw(p)
        const st = stateByPath.get(p)?.state || 'ready'
        return extractEndpointsFromServiceYAML(raw.content, p, st)
      } catch {
        return []
      }
    }),
  )

  // Prefer YAML-enriched records for native engines so forward target & proxy auth stay complete.
  const dedup = new Map<string, IngressEndpoint>()
  for (const ep of [...parsedGroups.flat(), ...graphEndpoints]) {
    const key = `${ep.instancePath}::${ep.engine}::${ep.protocol}::${ep.port}::${ep.tag}`
    if (!dedup.has(key)) dedup.set(key, ep)
  }
  return Array.from(dedup.values())
}
