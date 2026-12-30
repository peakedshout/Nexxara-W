import { KeyRound } from 'lucide-react'
import type { ClusterNodeSummary, ClusterNodeView, ClusterTier } from '../../api/types'
import { formatTransportRule, hasCustomTransportPolicy, transportRuleTone } from '../../components/TransportPolicyFields'
import { Badge, Button, Drawer, HelpTip, PasswordInput, stateTone } from '../../design-system/primitives'
import { formatBytes, formatUptime, shortPeerId } from '../../lib/format'
import { STEP_UP_IDLE_PRESETS_MIN } from '../../stores/stepUpVaultStore'
import { formatNatType, reachabilityBadgeMeta, tierLabel, tierTone } from './clusterFormat'

export interface ClusterNodeDetailDrawerProps {
  zh: boolean
  selectedNode: ClusterNodeView | null
  nodeSummary: ClusterNodeSummary | null
  summaryErr: string
  showTakeover: boolean
  setShowTakeover: (v: boolean) => void
  targetSecret: string
  setTargetSecret: (v: string) => void
  takeoverIdleMin: number
  setTakeoverIdleMin: (v: number) => void
  takeoverBusy: boolean
  onClose: () => void
  onTakeover: (e: React.FormEvent) => void
}

export function ClusterNodeDetailDrawer({
  zh,
  selectedNode,
  nodeSummary,
  summaryErr,
  showTakeover,
  setShowTakeover,
  targetSecret,
  setTargetSecret,
  takeoverIdleMin,
  setTakeoverIdleMin,
  takeoverBusy,
  onClose,
  onTakeover,
}: ClusterNodeDetailDrawerProps) {
  return (
    <Drawer
      open={selectedNode !== null}
      onClose={onClose}
      title={selectedNode?.nodeName || shortPeerId(selectedNode?.peerId)}
      headerExtra={
        selectedNode && !selectedNode.isSelf ? (
          <Button
            size="sm"
            variant={showTakeover ? 'secondary' : 'primary'}
            onClick={() => setShowTakeover(!showTakeover)}
          >
            <KeyRound className="h-3 w-3" />
            {showTakeover ? (zh ? '收起接管' : 'Hide') : zh ? '远程控制' : 'Takeover'}
          </Button>
        ) : null
      }
    >
      {selectedNode && (
        <div className="space-y-4 text-[12.5px]">
          {showTakeover && (
            <form onSubmit={onTakeover} className="nx-subtle space-y-3 rounded-xl p-4">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
                <span>{zh ? '输入目标节点令牌以接管控制' : 'Enter Target Peer Token'}</span>
                <HelpTip term="step_up" size="xs" />
              </div>
              <PasswordInput
                value={targetSecret}
                onChange={(e) => setTargetSecret(e.target.value)}
                placeholder={zh ? '目标节点令牌' : 'Target token'}
                className="nx-input nx-mono rounded-lg px-3 py-2 text-[12px]"
                autoFocus
                required
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--fg-muted)]">
                  <span>{zh ? '空闲锁定' : 'Idle TTL'}</span>
                  <select
                    value={takeoverIdleMin}
                    onChange={(e) => setTakeoverIdleMin(Number(e.target.value) || 15)}
                    className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px]"
                  >
                    {STEP_UP_IDLE_PRESETS_MIN.map((m) => (
                      <option key={m} value={m}>
                        {m}m
                      </option>
                    ))}
                  </select>
                  {nodeSummary?.stepUpIdleMinutes ? (
                    <span className="nx-mono text-[10.5px] text-[var(--fg-muted)]">
                      {zh ? `上限 ${nodeSummary.stepUpIdleMinutes}m` : `max ${nodeSummary.stepUpIdleMinutes}m`}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" type="button" onClick={() => setShowTakeover(false)}>
                    {zh ? '取消' : 'Cancel'}
                  </Button>
                  <Button size="sm" variant="primary" type="submit" disabled={takeoverBusy}>
                    {takeoverBusy ? '...' : zh ? '验证并进入' : 'Connect'}
                  </Button>
                </div>
              </div>
            </form>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="nx-subtle rounded-lg p-3">
              <div className="nx-label flex items-center gap-1">
                <span>{zh ? '集群席位 (tier)' : 'Tier'}</span>
                <HelpTip term="tier" size="xs" />
              </div>
              <div className="mt-1">
                <Badge tone={tierTone(selectedNode.tier as ClusterTier)}>{tierLabel(selectedNode.tier, zh)}</Badge>
              </div>
            </div>
            <div className="nx-subtle rounded-lg p-3">
              <div className="nx-label">{zh ? '状态' : 'State'}</div>
              <div className="mt-1">
                <Badge tone={stateTone(selectedNode.state)} dot>
                  {selectedNode.state}
                </Badge>
              </div>
            </div>
            <div className="nx-subtle rounded-lg p-3">
              <div className="nx-label flex items-center gap-1">
                <span>{zh ? '网络可达性' : 'Reachability'}</span>
                <HelpTip term="outbound_only" size="xs" />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {(() => {
                  const rb = reachabilityBadgeMeta(selectedNode.reachability, zh)
                  const natLabel = formatNatType(selectedNode.natType, zh)
                  const skipDupPublic = selectedNode.reachability === 'public' && selectedNode.natType === 'public'
                  if (!rb && !natLabel) {
                    return <span className="text-[var(--fg-muted)]">—</span>
                  }
                  return (
                    <>
                      {rb && <Badge tone={rb.tone}>{rb.label}</Badge>}
                      {natLabel && !skipDupPublic && (
                        <Badge tone={selectedNode.natType === 'public' ? 'ok' : selectedNode.natType === 'cone' ? 'info' : 'warn'}>
                          {natLabel}
                        </Badge>
                      )}
                    </>
                  )
                })()}
              </div>
            </div>
            <div className="nx-subtle rounded-lg p-3">
              <div className="nx-label">{zh ? '延迟' : 'RTT'}</div>
              <div className="nx-mono mt-1 font-medium">{selectedNode.rttMs ? `${selectedNode.rttMs} ms` : '—'}</div>
            </div>
          </div>

          {(selectedNode.mux || selectedNode.relayMux) && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {selectedNode.mux && (
                <div className="nx-subtle rounded-lg p-3">
                  <div className="nx-label">{zh ? '数据面复用 (mux)' : 'Data Mux'}</div>
                  <div className="nx-mono mt-1 text-[11.5px] text-[var(--fg)]">
                    {selectedNode.mux.disabled
                      ? zh
                        ? '已禁用（单流模式）'
                        : 'Disabled (single-stream)'
                      : `smux ${selectedNode.mux.smuxMaxStreams ?? '—'} · quic ${selectedNode.mux.quicMaxStreams ?? '—'} · buf ${selectedNode.mux.streamBufferKB ?? '—'}/${selectedNode.mux.sessionBufferKB ?? '—'} KiB`}
                  </div>
                </div>
              )}
              {selectedNode.relayMux && (
                <div className="nx-subtle rounded-lg p-3">
                  <div className="nx-label">{zh ? '中继复用上限 (relayMux)' : 'Relay Mux Cap'}</div>
                  <div className="nx-mono mt-1 text-[11.5px] text-[var(--fg)]">
                    {selectedNode.relayMux.disabled
                      ? zh
                        ? '已禁用'
                        : 'Disabled'
                      : `smux ${selectedNode.relayMux.smuxMaxStreams ?? '—'} · quic ${selectedNode.relayMux.quicMaxStreams ?? '—'}`}
                  </div>
                </div>
              )}
            </div>
          )}

          {(hasCustomTransportPolicy(selectedNode.transportPolicy) ||
            (selectedNode.relayTransportPolicy && selectedNode.relayTransportPolicy !== 'auto')) && (
            <div className="nx-subtle space-y-1.5 rounded-lg p-3">
              <div className="nx-label">{zh ? '数据面传输策略 (transportPolicy)' : 'Data-Plane Transport Policy'}</div>
              <div className="flex flex-wrap gap-1.5">
                {selectedNode.transportPolicy?.direct && selectedNode.transportPolicy.direct !== 'auto' && (
                  <Badge tone={transportRuleTone(selectedNode.transportPolicy.direct)} className="nx-mono">
                    direct: {formatTransportRule(selectedNode.transportPolicy.direct, zh)}
                  </Badge>
                )}
                {selectedNode.transportPolicy?.p2p && selectedNode.transportPolicy.p2p !== 'auto' && (
                  <Badge tone={transportRuleTone(selectedNode.transportPolicy.p2p)} className="nx-mono">
                    p2p: {formatTransportRule(selectedNode.transportPolicy.p2p, zh)}
                  </Badge>
                )}
                {selectedNode.transportPolicy?.relay && selectedNode.transportPolicy.relay !== 'auto' && (
                  <Badge tone={transportRuleTone(selectedNode.transportPolicy.relay)} className="nx-mono">
                    relay: {formatTransportRule(selectedNode.transportPolicy.relay, zh)}
                  </Badge>
                )}
                {selectedNode.relayTransportPolicy && selectedNode.relayTransportPolicy !== 'auto' && (
                  <Badge tone={transportRuleTone(selectedNode.relayTransportPolicy)} className="nx-mono">
                    {zh ? '中继服务' : 'relay-serve'}: {formatTransportRule(selectedNode.relayTransportPolicy, zh)}
                  </Badge>
                )}
              </div>
            </div>
          )}

          {nodeSummary ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="nx-subtle rounded-lg p-3">
                  <div className="nx-label">{zh ? '运行时长' : 'Uptime'}</div>
                  <div className="nx-mono mt-1 font-medium">{formatUptime(nodeSummary.uptimeSec)}</div>
                </div>
                <div className="nx-subtle rounded-lg p-3">
                  <div className="nx-label">{zh ? '累计流量' : 'Traffic'}</div>
                  <div className="nx-mono mt-1 font-medium">
                    {formatBytes((nodeSummary.inRxBytes || 0) + (nodeSummary.outTxBytes || 0))}
                  </div>
                </div>
              </div>
              {nodeSummary.instances && nodeSummary.instances.length > 0 && (
                <div className="space-y-1.5">
                  <div className="nx-label">
                    {zh ? '运行实例' : 'Instances'} ({nodeSummary.instances.length})
                  </div>
                  {nodeSummary.instances.map((i) => (
                    <div key={i.id} className="nx-subtle flex items-center justify-between rounded-lg px-3 py-2 text-[12px]">
                      <span className="nx-mono">{i.path}</span>
                      <Badge tone={stateTone(i.status)} dot>
                        {i.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : summaryErr ? (
            <div className="text-[12px] text-[var(--fg-muted)]">{summaryErr}</div>
          ) : null}

          {(selectedNode.controlAddrs || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="nx-label">{zh ? '控制面监听 URL (controlAddrs)' : 'Control URLs'}</div>
              <div className="flex flex-wrap gap-1.5">
                {(selectedNode.controlAddrs || []).map((u) => (
                  <Badge key={u} tone="neutral" className="nx-mono">
                    {u}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {((selectedNode.relayUrls || []).length > 0 || (selectedNode.auxProbeUrls || []).length > 0) && (
            <div className="space-y-1.5">
              <div className="nx-label">{zh ? '独立中继 / 辅助探测 URL' : 'Relay / Aux Probe URLs'}</div>
              <div className="flex flex-wrap gap-1.5">
                {(selectedNode.relayUrls || []).map((u) => (
                  <Badge key={`rel-${u}`} tone="info" className="nx-mono">
                    relay: {u}
                  </Badge>
                ))}
                {(selectedNode.auxProbeUrls || []).map((u) => (
                  <Badge key={`aux-${u}`} tone="neutral" className="nx-mono">
                    probe: {u}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {(selectedNode.infra || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="nx-label">{zh ? '基础设施供给 (infra)' : 'Infrastructure Supply'}</div>
              <div className="flex flex-wrap gap-1.5">
                {(selectedNode.infra || []).map((cap) => (
                  <Badge key={cap} tone="info">
                    {cap}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {(selectedNode.exports || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="nx-label">{zh ? '业务出口供给 (exports)' : 'Business Exports'}</div>
              {(selectedNode.exports || []).map((exp) => (
                <div key={`${exp.kind}:${exp.name}`} className="nx-subtle nx-mono space-y-1.5 rounded-lg px-3 py-2 text-[11.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Badge tone={exp.kind === 'egress' ? 'ok' : 'neutral'}>{exp.kind}</Badge>
                      <span>{exp.name}</span>
                    </div>
                    <span className="text-[var(--fg-muted)]">
                      {exp.address ? `${exp.address}:${exp.port}` : exp.endpointKey || exp.protocol || '—'}
                    </span>
                  </div>
                  {hasCustomTransportPolicy(exp.transportPolicy) && (
                    <div className="flex flex-wrap gap-1">
                      {exp.transportPolicy?.direct && exp.transportPolicy.direct !== 'auto' && (
                        <Badge tone={transportRuleTone(exp.transportPolicy.direct)}>
                          direct:{exp.transportPolicy.direct}
                        </Badge>
                      )}
                      {exp.transportPolicy?.p2p && exp.transportPolicy.p2p !== 'auto' && (
                        <Badge tone={transportRuleTone(exp.transportPolicy.p2p)}>
                          p2p:{exp.transportPolicy.p2p}
                        </Badge>
                      )}
                      {exp.transportPolicy?.relay && exp.transportPolicy.relay !== 'auto' && (
                        <Badge tone={transportRuleTone(exp.transportPolicy.relay)}>
                          relay:{exp.transportPolicy.relay}
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {(selectedNode.tags || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="nx-label">{zh ? '节点标签 (tags)' : 'Tags'}</div>
              <div className="flex flex-wrap gap-1">
                {(selectedNode.tags || []).map((t) => (
                  <Badge key={`t-${t}`}>#{t}</Badge>
                ))}
              </div>
            </div>
          )}

          {(selectedNode.features || []).length > 0 && (
            <details className="nx-subtle rounded-lg px-3 py-2">
              <summary className="cursor-pointer select-none text-[11.5px] font-medium text-[var(--fg-muted)] hover:text-[var(--fg)]">
                {zh ? `引擎特性 (${selectedNode.features!.length})` : `Engine Features (${selectedNode.features!.length})`}
              </summary>
              <div className="mt-2 flex flex-wrap gap-1">
                {(selectedNode.features || []).map((f) => (
                  <Badge key={`f-${f}`} tone="neutral">
                    {f}
                  </Badge>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </Drawer>
  )
}
