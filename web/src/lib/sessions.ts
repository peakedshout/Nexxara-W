import type { LocalSessionRecord } from '../api/types'
import { classifyDataPath, type DataPathBucket } from '../components/PathBadge'

export type SessionSortKey = 'speed' | 'traffic' | 'recent'

export interface SessionBucketStat {
  total: number
  active: number
  bps: number
  bytes: number
}

export interface SessionSummary {
  counts: Record<DataPathBucket, SessionBucketStat>
  activeCount: number
  sumRxBps: number
  sumTxBps: number
  sumBytes: number
  directP2PPct: number | null
}

export interface FilterSessionsOptions {
  activeOnly?: boolean
  instanceFilter?: string
  matchInstanceIds?: Set<string>
  pathFilter?: DataPathBucket | 'all'
  query?: string
  sortBy?: SessionSortKey
  peerNameById?: Map<string, string>
  instanceNameById?: Map<string, string>
}

const HEX32_RE = /^[0-9a-f]{32}$/i

export function buildInstanceMetaMap(
  instances: { id?: string; instanceId?: string; path?: string }[],
): { nameById: Map<string, string>; pathById: Map<string, string> } {
  const nameById = new Map<string, string>()
  const pathById = new Map<string, string>()
  for (const inst of instances) {
    const cleanPath = (inst.path || '').trim()
    const base = cleanPath.replace(/^service\//, '').replace(/\.(yaml|yml|json)$/i, '')
    for (const key of [inst.id, inst.instanceId]) {
      if (!key) continue
      if (cleanPath) pathById.set(key, cleanPath)
      if (base) nameById.set(key, base)
    }
  }
  return { nameById, pathById }
}

export function resolveInstanceLabel(
  instanceId?: string,
  instanceNameById?: Map<string, string>,
): string {
  if (!instanceId) return '—'
  const mapped = instanceNameById?.get(instanceId)
  if (mapped) return mapped
  if (HEX32_RE.test(instanceId)) {
    return `${instanceId.slice(0, 6)}…${instanceId.slice(-4)}`
  }
  return instanceId
}

export function formatSessionDuration(
  startedAt?: string,
  endedAt?: string,
  active?: boolean,
  nowMs: number = Date.now(),
): string {
  if (!startedAt) return '—'
  const start = Date.parse(startedAt)
  if (Number.isNaN(start)) return '—'
  const end = !active && endedAt ? Date.parse(endedAt) : nowMs
  const sec = Math.max(0, (end - start) / 1000)
  if (sec < 1) return `${Math.round(sec * 1000)} ms`
  if (sec < 60) return `${sec.toFixed(1)} s`
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${Math.floor(sec % 60)}s`
  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
}

export function detectIpVersion(peerAddr?: string): 'IPv6' | 'IPv4' | '' {
  if (!peerAddr) return ''
  return peerAddr.startsWith('[') || (peerAddr.match(/:/g)?.length || 0) > 1 ? 'IPv6' : 'IPv4'
}

export function resolveSessionDstLabel(s: LocalSessionRecord): string {
  if (s.peerId && (!s.dstAddr || s.dstAddr.includes('nexxara.local'))) {
    return s.peerId
  }
  return s.dstAddr || '—'
}

export function computeClosedAvgBps(s: LocalSessionRecord): { avgBps: number; durSec: number } | null {
  if (s.active || !s.startedAt || !s.endedAt) return null
  const total = (s.rxBytes || 0) + (s.txBytes || 0)
  if (total <= 0) return null
  const durSec = Math.max(0.05, (Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 1000)
  if (!Number.isFinite(durSec) || durSec <= 0) return null
  return { avgBps: total / durSec, durSec }
}

export function summarizeSessions(sessions: LocalSessionRecord[]): SessionSummary {
  const counts: Record<DataPathBucket, SessionBucketStat> = {
    direct: { total: 0, active: 0, bps: 0, bytes: 0 },
    p2p_quic: { total: 0, active: 0, bps: 0, bytes: 0 },
    p2p_tcp: { total: 0, active: 0, bps: 0, bytes: 0 },
    relay: { total: 0, active: 0, bps: 0, bytes: 0 },
    local: { total: 0, active: 0, bps: 0, bytes: 0 },
    other: { total: 0, active: 0, bps: 0, bytes: 0 },
  }
  let activeCount = 0
  let sumRxBps = 0
  let sumTxBps = 0
  let sumBytes = 0
  for (const s of sessions) {
    const m = classifyDataPath(s.pathType, s.pathTransport)
    const b = counts[m.bucket]
    const bytes = (s.rxBytes || 0) + (s.txBytes || 0)
    const bps = s.active ? (s.rxBps || 0) + (s.txBps || 0) : 0
    b.total++
    b.bytes += bytes
    b.bps += bps
    sumBytes += bytes
    if (s.active) {
      b.active++
      activeCount++
      sumRxBps += s.rxBps || 0
      sumTxBps += s.txBps || 0
    }
  }
  const nonRelay = counts.direct.total + counts.p2p_quic.total + counts.p2p_tcp.total + counts.local.total
  const tunnelTotal = nonRelay + counts.relay.total
  const directP2PPct = tunnelTotal > 0 ? Math.round((nonRelay / tunnelTotal) * 100) : null
  return { counts, activeCount, sumRxBps, sumTxBps, sumBytes, directP2PPct }
}

export function filterAndSortSessions(
  sessions: LocalSessionRecord[],
  opts: FilterSessionsOptions,
): LocalSessionRecord[] {
  const {
    activeOnly = false,
    instanceFilter = 'all',
    matchInstanceIds,
    pathFilter = 'all',
    query = '',
    sortBy = 'speed',
    peerNameById,
    instanceNameById,
  } = opts
  const q = query.trim().toLowerCase()

  const list = sessions.filter((s) => {
    if (activeOnly && !s.active) return false
    if (instanceFilter !== 'all' && (s.instanceId || '') !== instanceFilter) return false
    if (matchInstanceIds && matchInstanceIds.size > 0 && s.instanceId && !matchInstanceIds.has(s.instanceId)) {
      return false
    }
    if (pathFilter !== 'all' && classifyDataPath(s.pathType, s.pathTransport).bucket !== pathFilter) {
      return false
    }
    if (!q) return true
    const remoteName = s.remotePeerId && peerNameById ? peerNameById.get(s.remotePeerId) || '' : ''
    const relayName = s.relayPeerId && peerNameById ? peerNameById.get(s.relayPeerId) || '' : ''
    const instName = s.instanceId && instanceNameById ? instanceNameById.get(s.instanceId) || '' : ''
    return (
      (s.dstAddr || '').toLowerCase().includes(q) ||
      (s.srcAddr || '').toLowerCase().includes(q) ||
      (s.inboundTag || '').toLowerCase().includes(q) ||
      (s.outboundTag || '').toLowerCase().includes(q) ||
      (s.instanceId || '').toLowerCase().includes(q) ||
      instName.toLowerCase().includes(q) ||
      (s.peerId || '').toLowerCase().includes(q) ||
      (s.pathType || '').toLowerCase().includes(q) ||
      (s.pathTransport || '').toLowerCase().includes(q) ||
      (s.peerAddr || '').toLowerCase().includes(q) ||
      (s.remotePeerId || '').toLowerCase().includes(q) ||
      remoteName.toLowerCase().includes(q) ||
      relayName.toLowerCase().includes(q)
    )
  })

  return list.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    if (sortBy === 'speed') {
      const ra = (a.rxBps || 0) + (a.txBps || 0)
      const rb = (b.rxBps || 0) + (b.txBps || 0)
      if (ra !== rb) return rb - ra
    }
    if (sortBy === 'traffic') {
      const ta = (a.rxBytes || 0) + (a.txBytes || 0)
      const tb = (b.rxBytes || 0) + (b.txBytes || 0)
      if (ta !== tb) return tb - ta
    }
    const ta = Date.parse(a.startedAt || '') || 0
    const tb = Date.parse(b.startedAt || '') || 0
    if (tb !== ta) return tb - ta
    return (b.id || 0) - (a.id || 0)
  })
}
