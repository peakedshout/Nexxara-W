import { Compass } from 'lucide-react'
import type { ClusterResolveDetail } from '../../api/types'
import { Badge, Button, HelpTip, TermTooltip } from '../../design-system/primitives'
import { shortPeerId } from '../../lib/format'

export function ClusterRoutingTab({
  zh,
  routeTarget,
  setRouteTarget,
  routeSelector,
  setRouteSelector,
  selectors,
  routeErr,
  routeDetail,
  onResolve,
  tierTone,
}: {
  zh: boolean
  routeTarget: string
  setRouteTarget: (v: string) => void
  routeSelector: string
  setRouteSelector: (v: string) => void
  selectors: string[]
  routeErr: string
  routeDetail: ClusterResolveDetail | null
  onResolve: (overrideTarget?: string) => Promise<void>
  tierTone: (tier?: string) => 'info' | 'ok' | 'warn' | 'neutral'
}) {
  return (
    <div className="nx-card space-y-4 rounded-xl p-5">
      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={routeTarget}
          onChange={(e) => setRouteTarget(e.target.value)}
          placeholder="egress:* / service:nas / hop:sg / signal:* / relay:* / tag:hk / peer:..."
          className="nx-input nx-mono flex-1 rounded-lg px-3 py-2 text-[12.5px]"
        />
        <select
          value={routeSelector}
          onChange={(e) => setRouteSelector(e.target.value)}
          className="nx-input nx-mono rounded-lg px-3 py-2 text-[12.5px]"
        >
          {selectors.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <Button variant="primary" onClick={() => void onResolve()}>
          <Compass className="h-3.5 w-3.5" />
          {zh ? '解析目标' : 'Resolve'}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <span className="inline-flex items-center gap-1 text-[var(--fg-muted)]">
          {zh ? '快捷试探：' : 'Presets:'}
          <HelpTip term="selector" size="xs" />
        </span>
        {['egress:*', 'service:*', 'hop:*', 'signal:*', 'relay:*'].map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => void onResolve(preset)}
            className="nx-subtle nx-mono cursor-pointer rounded-md px-2 py-0.5 hover:border-[var(--border-strong)]"
          >
            {preset}
          </button>
        ))}
      </div>
      {routeErr && <div className="text-[12px] text-red-500">{routeErr}</div>}
      {routeDetail && (
        <div className="space-y-3">
          <div className="nx-subtle flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 font-medium">
                <Badge tone="ok" dot>{zh ? '命中' : 'Matched'}</Badge>
                <span>{routeDetail.selected.nodeName || routeDetail.selected.peerId}</span>
                {routeDetail.selected.tier && <Badge tone={tierTone(routeDetail.selected.tier)}>{routeDetail.selected.tier}</Badge>}
                {routeDetail.inferredMode && <Badge tone="info">{zh ? '推断模式' : 'Mode'}: {routeDetail.inferredMode}</Badge>}
              </div>
              <div className="nx-mono mt-1 text-[11px] text-[var(--fg-muted)]">{routeDetail.selected.peerId}</div>
              {routeDetail.matchedExport && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                  <span className="text-[var(--fg-muted)]">{zh ? '命中出口：' : 'Matched Export:'}</span>
                  <Badge tone="ok">{routeDetail.matchedExport.kind}:{routeDetail.matchedExport.name}</Badge>
                  {routeDetail.matchedExport.endpointKey && (
                    <span className="nx-mono text-[var(--fg-muted)]">ep:{routeDetail.matchedExport.endpointKey}</span>
                  )}
                  {routeDetail.matchedExport.address && (
                    <span className="nx-mono text-[var(--fg-muted)]">{routeDetail.matchedExport.address}:{routeDetail.matchedExport.port}</span>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {(routeDetail.selected.infra || []).map((cap) => <Badge key={cap} tone="info">{cap}</Badge>)}
              {(routeDetail.selected.tags || []).map((t) => <Badge key={t}>#{t}</Badge>)}
            </div>
          </div>

          {routeDetail.candidates && routeDetail.candidates.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-[var(--border)]">
              <div className="border-b border-[var(--border)] bg-[var(--subtle)] px-3.5 py-2 text-[11.5px] font-medium text-[var(--fg-muted)]">
                {zh ? `候选对比 (${routeDetail.candidates.length}) · 选路器 ${routeDetail.selector}` : `Candidates (${routeDetail.candidates.length}) · ${routeDetail.selector}`}
              </div>
              <table className="w-full text-left text-[12px]">
                <thead className="border-b border-[var(--border)] text-[11px] text-[var(--fg-muted)]">
                  <tr>
                    <th className="px-3.5 py-2">{zh ? '节点' : 'Peer'}</th>
                    <th className="px-3.5 py-2">{zh ? '席位' : 'Tier'}</th>
                    <th className="px-3.5 py-2">{zh ? '可达性' : 'Reachability'}</th>
                    <th className="px-3.5 py-2">{zh ? '延迟' : 'RTT'}</th>
                    <th className="px-3.5 py-2 text-right">{zh ? '结果' : 'Result'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {routeDetail.candidates.map((c) => (
                    <tr key={c.peerId} className={c.selected ? 'bg-emerald-500/5' : ''}>
                      <td className="px-3.5 py-2">
                        <div className="font-medium">{c.nodeName || shortPeerId(c.peerId)}</div>
                        <div className="nx-mono text-[10.5px] text-[var(--fg-muted)]">{shortPeerId(c.peerId, 8, 4)}</div>
                      </td>
                      <td className="px-3.5 py-2">{c.tier && <Badge tone={tierTone(c.tier)}>{c.tier}</Badge>}</td>
                      <td className="nx-mono px-3.5 py-2">
                        {c.reachability === 'outbound_only' ? (
                          <TermTooltip term="outbound_only">
                            <span className="underline decoration-dotted underline-offset-2">{c.reachability}</span>
                          </TermTooltip>
                        ) : (
                          c.reachability || '—'
                        )}
                      </td>
                      <td className="nx-mono px-3.5 py-2">{c.rttMs ? `${c.rttMs} ms` : '0 ms'}</td>
                      <td className="px-3.5 py-2 text-right">
                        {c.selected ? <Badge tone="ok" dot>{zh ? '选中' : 'Selected'}</Badge> : <span className="text-[var(--fg-muted)]">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
