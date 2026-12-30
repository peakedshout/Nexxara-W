import type { LocalSessionRecord } from '../api/types'
import { Badge } from '../design-system/primitives'
import { cn, formatBytes, formatRate, shortPeerId } from '../lib/format'
import {
  computeClosedAvgBps,
  detectIpVersion,
  formatSessionDuration,
  resolveInstanceLabel,
  resolveSessionDstLabel,
} from '../lib/sessions'
import { PathBadge } from './PathBadge'

export interface ConnectionsTableProps {
  sessions: LocalSessionRecord[]
  zh: boolean
  peerNameById?: Map<string, string>
  instanceNameById?: Map<string, string>
  selectedId?: number | null
  onSelect?: (session: LocalSessionRecord) => void
  showInstanceColumn?: boolean
  compact?: boolean
  emptyText?: string
}

export function ConnectionsTable({
  sessions,
  zh,
  peerNameById,
  instanceNameById,
  selectedId,
  onSelect,
  showInstanceColumn = true,
  compact = false,
  emptyText,
}: ConnectionsTableProps) {
  const resolvePeer = (peerId?: string) => {
    if (!peerId) return ''
    return peerNameById?.get(peerId) || shortPeerId(peerId)
  }

  const colSpan = showInstanceColumn ? 5 : 4

  const tableEl = (
    <table className={cn('w-full text-left text-[12px]', compact ? 'table-fixed' : 'min-w-[780px]')}>
      <thead
        className={cn(
          'border-b border-[var(--border)] text-[11px] text-[var(--fg-muted)]',
          compact ? 'sticky top-0 bg-[var(--surface)]' : 'bg-[var(--subtle)]',
        )}
      >
        <tr>
          <th className={cn('px-4 py-2.5 font-medium', compact && (showInstanceColumn ? 'w-[30%]' : 'w-[38%]'))}>
            {zh ? '目标 / 来源地址' : 'Destination / Source'}
          </th>
          {showInstanceColumn && (
            <th className={cn('px-3 py-2.5 font-medium', compact && 'w-[18%]')}>
              {zh ? '实例 / 入出站' : 'Instance / Tags'}
            </th>
          )}
          <th className={cn('px-3 py-2.5 font-medium', compact && 'w-[26%]')}>
            {zh ? '数据路径与对端' : 'Data Path & Peer'}
          </th>
          <th className={cn('px-3 py-2.5 text-right font-medium', compact && 'w-[14%]')}>
            {zh ? '实时速率' : 'Rate'}
          </th>
          <th className={cn('px-4 py-2.5 text-right font-medium', compact && 'w-[16%]')}>
            {zh ? '累计流量 / 时长' : 'Traffic / Dur'}
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[var(--border)]">
        {sessions.length === 0 ? (
          <tr>
            <td colSpan={colSpan} className="px-4 py-10 text-center text-[var(--fg-muted)]">
              {emptyText || (zh ? '暂无连接记录' : 'No connections')}
            </td>
          </tr>
        ) : (
          sessions.map((s) => {
            const total = (s.rxBytes || 0) + (s.txBytes || 0)
            const dstLabel = resolveSessionDstLabel(s)
            const remoteLabel = resolvePeer(s.remotePeerId)
            const relayLabel = resolvePeer(s.relayPeerId)
            const ipVer = detectIpVersion(s.peerAddr)
            const closedAvg = computeClosedAvgBps(s)
            const isSel = selectedId !== undefined && selectedId !== null && selectedId === s.id
            const routeLabel =
              s.inboundTag || s.outboundTag
                ? `${s.inboundTag || 'in'} → ${s.outboundTag || 'out'}`
                : s.network === 'nexxara'
                  ? s.peerId || 'cluster'
                  : s.network || ''

            return (
              <tr
                key={s.id}
                onClick={onSelect ? () => onSelect(s) : undefined}
                className={cn(
                  'align-top transition',
                  onSelect && 'cursor-pointer hover:bg-[var(--elevated)]/60',
                  !s.active && 'opacity-80',
                  isSel && 'bg-[var(--elevated)]',
                )}
              >
                <td className="nx-mono max-w-[280px] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span
                      title={s.active ? (zh ? '活跃' : 'Active') : zh ? '已关闭' : 'Closed'}
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        s.active
                          ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.65)]'
                          : 'bg-zinc-500/60',
                      )}
                    />
                    <span className="truncate font-medium text-[var(--fg)]" title={s.dstAddr || dstLabel}>
                      {dstLabel}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 truncate pl-3.5 text-[10.5px] text-[var(--fg-muted)]">
                    <span className="truncate" title={s.srcAddr || ''}>
                      {s.network ? `${s.network.toUpperCase()} · ` : ''}
                      {s.srcAddr || '—'}
                    </span>
                    {!showInstanceColumn && routeLabel && (
                      <>
                        <span className="shrink-0 opacity-50">·</span>
                        <span className="max-w-[45%] shrink-0 truncate" title={routeLabel}>
                          {routeLabel}
                        </span>
                      </>
                    )}
                  </div>
                </td>

                {showInstanceColumn && (
                  <td className="nx-mono max-w-[180px] px-3 py-2.5">
                    <div
                      className="truncate text-[11.5px] font-medium text-[var(--fg-secondary)]"
                      title={s.instanceId || undefined}
                    >
                      {resolveInstanceLabel(s.instanceId, instanceNameById)}
                    </div>
                    <div className="mt-0.5 truncate text-[10.5px] text-[var(--fg-muted)]">
                      {s.inboundTag || 'in'} → {s.outboundTag || 'out'}
                    </div>
                  </td>
                )}

                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <PathBadge pathType={s.pathType} pathTransport={s.pathTransport} />
                    {ipVer && (
                      <Badge tone="neutral" className="px-1 py-0 text-[9.5px]">
                        {ipVer}
                      </Badge>
                    )}
                    {remoteLabel && (
                      <span className="nx-mono text-[11px] text-[var(--fg-secondary)]">→ {remoteLabel}</span>
                    )}
                  </div>
                  {(relayLabel || s.peerAddr) && (
                    <div
                      className="nx-mono mt-0.5 truncate text-[10.5px] text-[var(--fg-muted)]"
                      title={[relayLabel ? `via ${relayLabel}` : '', s.peerAddr || ''].filter(Boolean).join(' · ')}
                    >
                      {relayLabel ? `via ${relayLabel}` : ''}
                      {relayLabel && s.peerAddr ? ' · ' : ''}
                      {s.peerAddr || ''}
                    </div>
                  )}
                </td>

                <td className="nx-mono px-3 py-2.5 text-right text-[11px] tabular-nums">
                  {s.active ? (
                    <div className="flex flex-col items-end gap-0.5">
                      <span className="text-emerald-500 dark:text-emerald-400">↓ {formatRate(s.rxBps || 0)}</span>
                      <span className="text-sky-500 dark:text-sky-400">↑ {formatRate(s.txBps || 0)}</span>
                    </div>
                  ) : closedAvg ? (
                    <div className="flex flex-col items-end gap-0.5 text-[var(--fg-muted)]">
                      <span>
                        {zh ? '均 ' : 'avg '}
                        {formatRate(closedAvg.avgBps)}
                      </span>
                      <span className="text-[10px]">
                        {closedAvg.durSec < 10 ? `${closedAvg.durSec.toFixed(1)}s` : `${Math.round(closedAvg.durSec)}s`}
                      </span>
                    </div>
                  ) : (
                    <span className="text-[var(--fg-secondary)]">{zh ? '已结束' : 'Closed'}</span>
                  )}
                </td>

                <td className="nx-mono px-4 py-2.5 text-right text-[11px] tabular-nums">
                  <div className="font-medium text-[var(--fg)]">{formatBytes(total)}</div>
                  <div className="mt-0.5 text-[10px] text-[var(--fg-muted)]">
                    {compact
                      ? `↓${formatBytes(s.rxBytes || 0)} · ↑${formatBytes(s.txBytes || 0)}`
                      : formatSessionDuration(s.startedAt, s.endedAt, s.active)}
                  </div>
                </td>
              </tr>
            )
          })
        )}
      </tbody>
    </table>
  )

  if (compact) {
    return tableEl
  }

  return (
    <div className="nx-card overflow-hidden rounded-xl">
      <div className="overflow-x-auto">{tableEl}</div>
    </div>
  )
}
