import { parse as parseYAML, stringify as stringifyYAML } from 'yaml'
import type {
  ClusterControlLinkPolicy,
  ClusterMuxConfig,
  ClusterReverseLinkPolicy,
  ClusterRuntimeConfig,
  ClusterSeedSpec,
} from '../api/types'
import { cleanTransportPolicy } from '../components/TransportPolicyFields'

export function splitCsv(raw: string): string[] | undefined {
  const arr = raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
  return arr.length > 0 ? arr : undefined
}

export function joinCsv(arr?: string[]): string {
  return (arr || []).join(', ')
}

export function cleanMuxConfig(m?: ClusterMuxConfig): ClusterMuxConfig | undefined {
  if (!m) return undefined
  const out: ClusterMuxConfig = {}
  if (m.enable === false) out.enable = false
  if (m.profile) out.profile = m.profile
  if (m.smuxMaxStreams && m.smuxMaxStreams > 0) out.smuxMaxStreams = m.smuxMaxStreams
  if (m.quicMaxStreams && m.quicMaxStreams > 0) out.quicMaxStreams = m.quicMaxStreams
  if (m.streamBufferKB && m.streamBufferKB > 0) out.streamBufferKB = m.streamBufferKB
  if (m.sessionBufferKB && m.sessionBufferKB > 0) out.sessionBufferKB = m.sessionBufferKB
  if (m.idleTimeoutSec && m.idleTimeoutSec > 0) out.idleTimeoutSec = m.idleTimeoutSec
  return Object.keys(out).length > 0 ? out : undefined
}

export function cleanReverseLinkPolicy(rl?: ClusterReverseLinkPolicy): ClusterReverseLinkPolicy | undefined {
  if (!rl) return undefined
  const out: ClusterReverseLinkPolicy = {}
  if (rl.mode) out.mode = rl.mode
  if (rl.preferTransport) out.preferTransport = rl.preferTransport
  return Object.keys(out).length > 0 ? out : undefined
}

export function cleanControlLinkPolicy(
  cl?: Partial<ClusterControlLinkPolicy>,
): ClusterControlLinkPolicy | undefined {
  if (!cl) return undefined
  const transport = cl.transport || 'auto'
  const discoverAddrs = cl.discoverAddrs || 'same_scheme'
  const failback = cl.failback !== false
  if (transport === 'auto' && discoverAddrs === 'same_scheme' && failback) {
    return undefined
  }
  return { transport, discoverAddrs, failback }
}

export function cleanSeedsList(seeds?: ClusterSeedSpec[]): ClusterSeedSpec[] | undefined {
  if (!seeds || seeds.length === 0) return undefined
  const cleaned = seeds
    .map((s) => ({
      ...(s.name?.trim() ? { name: s.name.trim() } : {}),
      ...(s.peerId?.trim() ? { peerId: s.peerId.trim() } : {}),
      ...(s.addrs && s.addrs.length > 0 ? { addrs: s.addrs.map((a) => a.trim()).filter(Boolean) } : {}),
    }))
    .filter((s) => s.name || s.peerId || (s.addrs && s.addrs.length > 0))
  return cleaned.length > 0 ? cleaned : undefined
}

export function normalizeClusterRuntimePayload(
  draft: ClusterRuntimeConfig,
  tagsRaw?: string,
): ClusterRuntimeConfig {
  const relayMux = cleanMuxConfig(draft.relay?.mux)
  const relay = draft.relay
    ? {
        ...(draft.relay.maxSessions ? { maxSessions: draft.relay.maxSessions } : {}),
        ...(draft.relay.maxBytesPerSec ? { maxBytesPerSec: draft.relay.maxBytesPerSec } : {}),
        ...(relayMux ? { mux: relayMux } : {}),
        ...(draft.relay.transportPolicy ? { transportPolicy: draft.relay.transportPolicy } : {}),
      }
    : undefined

  const payload: ClusterRuntimeConfig = {
    ...draft,
    tags: tagsRaw !== undefined ? splitCsv(tagsRaw) : draft.tags && draft.tags.length > 0 ? draft.tags : undefined,
    mux: cleanMuxConfig(draft.mux),
    transportPolicy: cleanTransportPolicy(draft.transportPolicy),
    reverseLink: cleanReverseLinkPolicy(draft.reverseLink),
    controlLink: cleanControlLinkPolicy(draft.controlLink),
    relay: relay && Object.keys(relay).length > 0 ? relay : undefined,
    seeds: cleanSeedsList(draft.seeds) || [],
  }
  return payload
}

export function pruneEmptyClusterFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    const cleaned = value.map(pruneEmptyClusterFields).filter((v) => v !== undefined)
    return cleaned.length > 0 ? cleaned : undefined
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || v === null || v === '') continue
      const next = pruneEmptyClusterFields(v)
      if (next === undefined) continue
      out[k] = next
    }
    return Object.keys(out).length > 0 ? out : undefined
  }
  return value
}

export function parseClusterRuntimeYAML(raw: string): { doc: ClusterRuntimeConfig | null; error: string } {
  if (!raw.trim()) return { doc: {}, error: '' }
  try {
    const parsed = parseYAML(raw)
    if (parsed === null || parsed === undefined) return { doc: {}, error: '' }
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { doc: null, error: 'Root YAML node must be a mapping object' }
    }
    return { doc: parsed as ClusterRuntimeConfig, error: '' }
  } catch (err) {
    return { doc: null, error: err instanceof Error ? err.message : String(err) }
  }
}

export function serializeClusterRuntimeYAML(doc: ClusterRuntimeConfig): string {
  const cleaned = pruneEmptyClusterFields(doc)
  if (!cleaned || typeof cleaned !== 'object') return ''
  return stringifyYAML(cleaned, { lineWidth: 0 })
}
