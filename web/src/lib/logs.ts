import type { LogEntry, LogQueryParams } from '../api/types'

const LEVEL_RANK: Record<string, number> = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  LOG: 3,
  ERROR: 4,
  FATAL: 5,
}

export function buildLogQueryString(params?: LogQueryParams): string {
  if (!params) return ''
  const sp = new URLSearchParams()
  if (params.tail !== undefined && params.tail >= 0) sp.set('tail', String(params.tail))
  if (params.afterSeq !== undefined && params.afterSeq > 0) sp.set('afterSeq', String(params.afterSeq))
  if (params.level) sp.set('level', params.level)
  if (params.component && params.component.trim()) sp.set('component', params.component.trim())
  if (params.q && params.q.trim()) sp.set('q', params.q.trim())
  if (params.since && params.since.trim()) sp.set('since', params.since.trim())
  if (params.format) sp.set('format', params.format)
  if (params.follow) sp.set('follow', 'true')
  const qs = sp.toString()
  return qs ? `?${qs}` : ''
}

export function parseNDJSONChunk(
  remainder: string,
  chunk: string,
): { entries: LogEntry[]; remainder: string } {
  const combined = remainder + chunk
  const lines = combined.split(/\r?\n/)
  const nextRem = lines.pop() ?? ''
  const entries: LogEntry[] = []
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    try {
      const obj = JSON.parse(line) as Partial<LogEntry>
      if (obj && typeof obj === 'object' && typeof obj.msg === 'string') {
        entries.push({
          seq: typeof obj.seq === 'number' ? obj.seq : 0,
          time: typeof obj.time === 'string' ? obj.time : new Date().toISOString(),
          level: (obj.level || 'INFO') as LogEntry['level'],
          component: obj.component,
          msg: obj.msg,
          attrs: obj.attrs,
        })
      }
    } catch {
      // Fallback for legacy plain-text lines if connecting to an older node.
      entries.push({
        seq: 0,
        time: new Date().toISOString(),
        level: 'INFO',
        msg: line,
      })
    }
  }
  return { entries, remainder: nextRem }
}

export function mergeLogEntries(
  prev: LogEntry[],
  incoming: LogEntry[],
  maxEntries = 5000,
): LogEntry[] {
  if (incoming.length === 0) return prev
  const seenSeq = new Set<number>()
  const merged: LogEntry[] = []
  for (const e of prev) {
    if (e.seq > 0) seenSeq.add(e.seq)
    merged.push(e)
  }
  for (const e of incoming) {
    if (e.seq > 0) {
      if (seenSeq.has(e.seq)) continue
      seenSeq.add(e.seq)
    }
    merged.push(e)
  }
  if (merged.length > maxEntries) {
    return merged.slice(merged.length - maxEntries)
  }
  return merged
}

export function maxLogSeq(entries: LogEntry[], fallback = 0): number {
  let max = fallback
  for (const e of entries) {
    if (e.seq > max) max = e.seq
  }
  return max
}

export function formatLogTime(iso?: string): string {
  if (!iso) return '--:--:--'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(11, 23) || iso
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  const ms = String(d.getMilliseconds()).padStart(3, '0')
  return `${hh}:${mm}:${ss}.${ms}`
}

export function formatLogEntryText(e: LogEntry): string {
  const parts = [e.time, e.level]
  if (e.component) parts.push(`[${e.component}]`)
  parts.push(e.msg)
  if (e.attrs) {
    for (const [k, v] of Object.entries(e.attrs)) {
      parts.push(`${k}=${v}`)
    }
  }
  return parts.join(' ')
}

export function filterLogEntriesClient(
  entries: LogEntry[],
  opts: { level?: string; component?: string; q?: string },
): LogEntry[] {
  const minRank = opts.level ? (LEVEL_RANK[opts.level.toUpperCase()] ?? -1) : -1
  const comp = (opts.component || '').trim().toLowerCase()
  const q = (opts.q || '').trim().toLowerCase()
  if (minRank < 0 && !comp && !q) return entries
  return entries.filter((e) => {
    if (minRank >= 0) {
      const rank = LEVEL_RANK[(e.level || 'INFO').toUpperCase()] ?? 1
      if (rank < minRank) return false
    }
    if (comp && !(e.component || '').toLowerCase().includes(comp)) {
      return false
    }
    if (q) {
      if ((e.msg || '').toLowerCase().includes(q)) return true
      if ((e.component || '').toLowerCase().includes(q)) return true
      if (e.attrs) {
        for (const [k, v] of Object.entries(e.attrs)) {
          if (k.toLowerCase().includes(q) || String(v).toLowerCase().includes(q)) return true
        }
      }
      return false
    }
    return true
  })
}

export function extractLogComponents(entries: LogEntry[], limit = 10): string[] {
  const counts = new Map<string, number>()
  for (const e of entries) {
    const c = (e.component || '').trim()
    if (!c) continue
    counts.set(c, (counts.get(c) || 0) + 1)
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([c]) => c)
}

export function logLevelStyle(level?: string): { badge: string; row: string } {
  switch ((level || 'INFO').toUpperCase()) {
    case 'DEBUG':
      return {
        badge: 'border-zinc-500/25 bg-zinc-500/10 text-zinc-600 dark:text-zinc-400',
        row: '',
      }
    case 'WARN':
      return {
        badge: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
        row: 'bg-amber-500/[0.04]',
      }
    case 'ERROR':
    case 'FATAL':
      return {
        badge: 'border-red-500/40 bg-red-500/12 text-red-700 dark:text-red-300',
        row: 'bg-red-500/[0.06]',
      }
    case 'LOG':
      return {
        badge: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
        row: '',
      }
    default:
      return {
        badge: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
        row: '',
      }
  }
}
