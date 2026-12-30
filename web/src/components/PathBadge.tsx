import { cn } from '../lib/format'

export type DataPathBucket = 'direct' | 'p2p_quic' | 'p2p_tcp' | 'relay' | 'local' | 'other'

export interface DataPathMeta {
  bucket: DataPathBucket
  label: string
  shortLabel: string
  dotClass: string
  badgeClass: string
  barColor: string
}

export function classifyDataPath(pathType?: string, pathTransport?: string): DataPathMeta {
  const pt = (pathType || '').toLowerCase().trim()
  const tr = (pathTransport || '').toLowerCase().trim()

  if (pt === 'local' || tr === 'memory') {
    return {
      bucket: 'local',
      label: 'LOCAL · MEM',
      shortLabel: 'Local',
      dotClass: 'bg-teal-400',
      badgeClass: 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
      barColor: 'var(--path-local)',
    }
  }
  if (pt === 'p2p') {
    if (tr === 'tcp') {
      return {
        bucket: 'p2p_tcp',
        label: 'P2P · TCP',
        shortLabel: 'P2P/TCP',
        dotClass: 'bg-indigo-400',
        badgeClass: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
        barColor: 'var(--path-p2p-tcp)',
      }
    }
    return {
      bucket: 'p2p_quic',
      label: tr === 'quic' ? 'P2P · QUIC' : tr ? `P2P · ${tr.toUpperCase()}` : 'P2P',
      shortLabel: 'P2P/QUIC',
      dotClass: 'bg-sky-400',
      badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
      barColor: 'var(--path-p2p-quic)',
    }
  }
  if (pt === 'direct') {
    return {
      bucket: 'direct',
      label: tr ? `DIRECT · ${tr.toUpperCase()}` : 'DIRECT',
      shortLabel: 'Direct',
      dotClass: 'bg-emerald-400',
      badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      barColor: 'var(--path-direct)',
    }
  }
  if (pt === 'relay') {
    return {
      bucket: 'relay',
      label: tr ? `RELAY · ${tr.toUpperCase()}` : 'RELAY · E2EE',
      shortLabel: 'Relay',
      dotClass: 'bg-amber-400',
      badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      barColor: 'var(--path-relay)',
    }
  }
  return {
    bucket: 'other',
    label: pt ? pt.toUpperCase() : 'DIRECT',
    shortLabel: pt || 'Direct',
    dotClass: 'bg-zinc-400',
    badgeClass: 'border-[var(--border)] bg-[var(--subtle)] text-[var(--fg-secondary)]',
    barColor: 'var(--fg-muted)',
  }
}

export function PathBadge({
  pathType,
  pathTransport,
  compact = false,
  className,
}: {
  pathType?: string
  pathTransport?: string
  compact?: boolean
  className?: string
}) {
  const meta = classifyDataPath(pathType, pathTransport)
  return (
    <span
      className={cn(
        'nx-mono inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10.5px] font-medium',
        meta.badgeClass,
        className,
      )}
    >
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dotClass)} />
      {compact ? meta.shortLabel : meta.label}
    </span>
  )
}
