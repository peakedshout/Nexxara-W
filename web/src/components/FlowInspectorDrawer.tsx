import { ArrowRight, ArrowUpRight, Server } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { LocalSessionRecord } from '../api/types'
import { Badge, Button, Drawer } from '../design-system/primitives'
import { formatBytes, formatRate, shortPeerId } from '../lib/format'
import { formatSessionDuration, resolveInstanceLabel, resolveSessionDstLabel } from '../lib/sessions'
import { PathBadge } from './PathBadge'

export interface FlowInspectorDrawerProps {
  session: LocalSessionRecord | null
  onClose: () => void
  zh: boolean
  peerNameById?: Map<string, string>
  instanceNameById?: Map<string, string>
  instancePathById?: Map<string, string>
  showOpenInstanceAction?: boolean
  showClusterAction?: boolean
}

export function FlowInspectorDrawer({
  session,
  onClose,
  zh,
  peerNameById,
  instanceNameById,
  instancePathById,
  showOpenInstanceAction = true,
  showClusterAction = true,
}: FlowInspectorDrawerProps) {
  const navigate = useNavigate()

  const resolvePeer = (peerId?: string) => {
    if (!peerId) return ''
    return peerNameById?.get(peerId) || shortPeerId(peerId)
  }

  return (
    <Drawer
      open={Boolean(session)}
      onClose={onClose}
      title={zh ? '连接路径详情' : 'Flow Path Inspector'}
      widthClass="max-w-lg"
    >
      {session && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge tone={session.active ? 'ok' : 'neutral'} dot>
                {session.active ? (zh ? '活跃' : 'Active') : session.status || (zh ? '已关闭' : 'Closed')}
              </Badge>
              <PathBadge pathType={session.pathType} pathTransport={session.pathTransport} />
            </div>
            <span className="nx-mono text-[11px] text-[var(--fg-muted)]">ID #{session.id}</span>
          </div>

          {/* Structured Hop Chain Trace */}
          <div className="nx-subtle space-y-2 rounded-xl p-3.5">
            <div className="nx-label">{zh ? '数据链路追踪 (Hop Trace)' : 'Data-Plane Hop Trace'}</div>
            <div className="nx-mono flex flex-wrap items-center gap-x-1.5 gap-y-2 text-[11.5px]">
              <span
                className="max-w-[200px] truncate rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1"
                title={session.srcAddr || 'client'}
              >
                {session.srcAddr || 'client'}
              </span>
              <span className="inline-flex max-w-full items-center gap-1.5">
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                <span
                  className="max-w-[200px] truncate rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1"
                  title={`${session.instanceId || 'instance'} (${session.inboundTag || 'in'})`}
                >
                  {resolveInstanceLabel(session.instanceId, instanceNameById)} ({session.inboundTag || 'in'})
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                <PathBadge pathType={session.pathType} pathTransport={session.pathTransport} />
              </span>
              {session.relayPeerId && (
                <span className="inline-flex max-w-full items-center gap-1.5">
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span
                    className="max-w-[200px] truncate rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-amber-700 dark:text-amber-300"
                    title={session.relayPeerId}
                  >
                    Relay: {resolvePeer(session.relayPeerId)}
                  </span>
                </span>
              )}
              {session.remotePeerId && (
                <span className="inline-flex max-w-full items-center gap-1.5">
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                  <span
                    className="max-w-[200px] truncate rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-sky-700 dark:text-sky-300"
                    title={session.remotePeerId}
                  >
                    {resolvePeer(session.remotePeerId)}
                  </span>
                </span>
              )}
              <span className="inline-flex max-w-full items-center gap-1.5">
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                <span
                  className="max-w-[220px] truncate rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-emerald-700 dark:text-emerald-300"
                  title={resolveSessionDstLabel(session)}
                >
                  {resolveSessionDstLabel(session)}
                </span>
              </span>
            </div>
          </div>

          {/* Key Telemetry Metrics */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="nx-subtle rounded-lg p-3">
              <div className="nx-label">{zh ? '下行速率 / 累计 (Rx)' : 'Download Rate / Bytes'}</div>
              <div className="nx-mono mt-1 text-[15px] font-semibold text-emerald-500 dark:text-emerald-400">
                ↓ {formatRate(session.active ? session.rxBps || 0 : 0)}
              </div>
              <div className="nx-mono mt-0.5 text-[11px] text-[var(--fg-muted)]">{formatBytes(session.rxBytes || 0)}</div>
            </div>
            <div className="nx-subtle rounded-lg p-3">
              <div className="nx-label">{zh ? '上行速率 / 累计 (Tx)' : 'Upload Rate / Bytes'}</div>
              <div className="nx-mono mt-1 text-[15px] font-semibold text-sky-500 dark:text-sky-400">
                ↑ {formatRate(session.active ? session.txBps || 0 : 0)}
              </div>
              <div className="nx-mono mt-0.5 text-[11px] text-[var(--fg-muted)]">{formatBytes(session.txBytes || 0)}</div>
            </div>
          </div>

          {/* Detailed Metadata */}
          <div className="nx-subtle divide-y divide-[var(--border)] rounded-xl text-[12px]">
            {[
              [zh ? '所属实例' : 'Instance', resolveInstanceLabel(session.instanceId, instanceNameById)],
              [zh ? '传输协议 (L4)' : 'Network', (session.network || '—').toUpperCase()],
              [zh ? '入站 / 出站标签' : 'In / Out Tag', `${session.inboundTag || '—'} → ${session.outboundTag || '—'}`],
              [zh ? '底层对端套接字' : 'Underlying Peer Addr', session.peerAddr || '—'],
              [zh ? '远端 PeerID' : 'Remote PeerID', session.remotePeerId || '—'],
              [zh ? '中继 PeerID' : 'Relay PeerID', session.relayPeerId || '—'],
              [zh ? '持续时长' : 'Duration', formatSessionDuration(session.startedAt, session.endedAt, session.active)],
              [
                zh ? '建立时间' : 'Started At',
                session.startedAt ? new Date(session.startedAt).toLocaleString(zh ? 'zh-CN' : 'en-US') : '—',
              ],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-3 px-3.5 py-2">
                <span className="text-[var(--fg-muted)]">{k}</span>
                <span className="nx-mono max-w-[260px] truncate text-right text-[var(--fg)]" title={v}>
                  {v}
                </span>
              </div>
            ))}
          </div>

          {(showOpenInstanceAction || showClusterAction) && (
            <div className="flex flex-wrap gap-2">
              {showOpenInstanceAction && session.instanceId && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const resolvedPath =
                      (session.instanceId && instancePathById?.get(session.instanceId)) ||
                      `service/${resolveInstanceLabel(session.instanceId, instanceNameById)}.yaml`
                    onClose()
                    navigate(`/instances?path=${encodeURIComponent(resolvedPath)}`)
                  }}
                >
                  <Server className="h-3.5 w-3.5" />
                  {zh ? '查看所属实例' : 'Open Instance'}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Button>
              )}
              {showClusterAction && session.remotePeerId && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onClose()
                    navigate('/cluster')
                  }}
                >
                  {zh ? '查看集群节点' : 'View Cluster'}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </Drawer>
  )
}
