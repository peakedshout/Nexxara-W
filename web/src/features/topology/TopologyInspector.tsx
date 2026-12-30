import { useEffect, useRef, useState } from 'react'
import type { Edge, Node } from '@xyflow/react'
import {
  KeyRound,
  Link2,
  Maximize2,
  Play,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  Square,
  Trash2,
  Unlink,
} from 'lucide-react'
import type { ClusterExport, ClusterNodeSummary, ClusterTier } from '../../api/types'
import { Badge, Button, HelpTip, PasswordInput, stateTone } from '../../design-system/primitives'
import { cn, formatBytes, formatUptime } from '../../lib/format'
import type { StarNodeData } from '../../lib/graphLayout'
import type { AnyObj } from '../../lib/xraySchemas'
import { STEP_UP_IDLE_PRESETS_MIN } from '../../stores/stepUpVaultStore'
import { BufferedCsvField, InputField } from './GraphNodeCard'
import { getAccent, type Dimension } from './topologyModel'

export function TopologyInspector({
  zh,
  dim,
  instanceEngine,
  selectedService,
  instanceTransports = [],
  selectedNode,
  selectedEdge,
  selectedNodeEdges,
  quickConnectOptions,
  meshDefaultMode,
  setMeshDefaultMode,
  meshTransitCandidates,
  onDrillToL3,
  onDrillToL2,
  onTakeoverPeer,
  stepUpPromptSeq,
  remoteSummary,
  remoteSummaryLoading,
  remoteSummaryErr,
  onRefreshRemoteSummary,
  onOpenInstanceForm,
  onInstanceLifecycle,
  onOpenProtoDrawer,
  onRemoveEdgeById,
  onQuickConnect,
  onUpdateSelectedNodeSpec,
  onUpdateSelectedEdgeData,
}: {
  zh: boolean
  dim: Dimension
  instanceEngine?: string
  selectedService?: string
  instanceTransports?: { name: string; type: string }[]
  selectedNode: Node<StarNodeData> | null
  selectedEdge: Edge | null
  selectedNodeEdges: Edge[]
  quickConnectOptions: { source: string; target: string; label: string }[]
  meshDefaultMode: 'auto' | 'direct' | 'p2p' | 'relay' | 'hybrid' | 'p2p_only' | 'relay_only'
  setMeshDefaultMode: (m: 'auto' | 'direct' | 'p2p' | 'relay' | 'hybrid' | 'p2p_only' | 'relay_only') => void
  meshTransitCandidates: Node<StarNodeData>[]
  onDrillToL3: () => void
  onDrillToL2: (servicePath: string) => void
  onTakeoverPeer?: (
    peerId: string,
    label: string,
    credential: string | { username: string; password: string },
    idleMinutes?: number,
  ) => Promise<void>
  stepUpPromptSeq?: number
  remoteSummary?: ClusterNodeSummary | null
  remoteSummaryLoading?: boolean
  remoteSummaryErr?: string
  onRefreshRemoteSummary?: () => void
  onOpenInstanceForm: (servicePath: string) => void
  onInstanceLifecycle: (path: string, action: 'start' | 'stop' | 'restart' | 'delete') => Promise<void>
  onOpenProtoDrawer: (kind: 'inbound' | 'outbound') => void
  onRemoveEdgeById: (edgeId: string) => void
  onQuickConnect: (source: string, target: string) => void
  onUpdateSelectedNodeSpec: (patch: AnyObj) => void
  onUpdateSelectedEdgeData: (patch: AnyObj) => void
}) {
  const [showStepUp, setShowStepUp] = useState(false)
  const [stepUpMode, setStepUpMode] = useState<'token' | 'password'>('token')
  const [stepUpToken, setStepUpToken] = useState('')
  const [stepUpUser, setStepUpUser] = useState('admin')
  const [stepUpPass, setStepUpPass] = useState('')
  const [stepUpIdleMin, setStepUpIdleMin] = useState<number>(15)
  const [stepUpBusy, setStepUpBusy] = useState(false)

  useEffect(() => {
    setShowStepUp(false)
    setStepUpToken('')
    setStepUpPass('')
    setStepUpBusy(false)
  }, [selectedNode?.id])

  const isNativeEngine = instanceEngine === 'proxy' || instanceEngine === 'forward'

  const canTakeoverRemote = Boolean(
    dim === 'L4' &&
      onTakeoverPeer &&
      selectedNode &&
      selectedNode.id !== 'node:local' &&
      !selectedNode.data.spec?.isSelf &&
      selectedNode.data.peerId &&
      selectedNode.data.kind !== 'cluster_leaf',
  )

  const lastPromptSeqRef = useRef(0)
  useEffect(() => {
    if (stepUpPromptSeq && stepUpPromptSeq !== lastPromptSeqRef.current && canTakeoverRemote) {
      lastPromptSeqRef.current = stepUpPromptSeq
      setShowStepUp(true)
    }
  }, [stepUpPromptSeq, canTakeoverRemote])
  return (
    <div data-tour="topo-inspector" className="nx-card order-3 flex min-h-0 flex-col gap-3 overflow-auto rounded-xl p-3.5 lg:col-span-3">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-semibold">{zh ? '属性' : 'Inspector'}</span>
        {selectedNode && <Badge>{getAccent(selectedNode.data.kind, selectedNode.data.spec)[zh ? 'zh' : 'en']}</Badge>}
      </div>

      {selectedNode ? (
        <div className="space-y-3 text-[12px]">
          <div className="nx-mono truncate text-[12.5px] font-semibold">
            {selectedNode.data.labelI18n ? (zh ? selectedNode.data.labelI18n.zh : selectedNode.data.labelI18n.en) : selectedNode.data.label}
          </div>

          {/* Unified Function I/O Summary */}
          {((selectedNode.data.inputs?.length || 0) > 0 || (selectedNode.data.outputs?.length || 0) > 0) && (
            <div className="nx-subtle space-y-1.5 rounded-xl p-2.5 text-[11px]">
              {selectedNode.data.inputs && selectedNode.data.inputs.length > 0 && (
                <div className="flex items-start gap-2">
                  <span className="shrink-0 font-semibold text-emerald-600 dark:text-emerald-400">
                    {dim === 'L4' ? (zh ? '接入' : 'IN') : zh ? '入站' : 'IN'}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {selectedNode.data.inputs.map((x) => (
                      <span key={x} className="nx-mono rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">
                        {/^__instances:(\d+)$/.test(x) ? (zh ? `${x.split(':')[1]} 实例` : `${x.split(':')[1]} inst`) : x}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {selectedNode.data.outputs && selectedNode.data.outputs.length > 0 && (
                <div className="flex items-start gap-2">
                  <span className="shrink-0 font-semibold text-violet-600 dark:text-violet-400">
                    {dim === 'L4' ? (zh ? '供给' : 'OUT') : zh ? '出站' : 'OUT'}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {selectedNode.data.outputs.map((x) => (
                      <span key={x} className="nx-mono rounded bg-violet-500/10 px-1.5 py-0.5 text-[10.5px] text-violet-700 dark:text-violet-300">{x}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {selectedNode.data.drillTarget?.dim === 'L3' && !selectedNode.data.drillTarget.peerId && (
            <Button size="sm" variant="primary" className="w-full" onClick={onDrillToL3}>
              <Maximize2 className="h-3.5 w-3.5" /> {zh ? '下钻查看实例结构' : 'Drill into Instances'}
            </Button>
          )}

          {canTakeoverRemote && selectedNode.data.peerId && (
            <div className="space-y-2.5">
              {/* Tier-1 On-Demand Read-Only Summary (cached 15s, zero CRDT bloat, no credentials required) */}
              <div className="nx-subtle space-y-2 rounded-xl p-2.5">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-[var(--fg-secondary)]">
                    {zh ? '实时只读摘要 (按需查询)' : 'Live Summary (On-Demand)'}
                  </span>
                  {onRefreshRemoteSummary && (
                    <button
                      type="button"
                      onClick={onRefreshRemoteSummary}
                      disabled={remoteSummaryLoading}
                      title={zh ? '刷新远端摘要' : 'Refresh summary'}
                      className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--elevated)] hover:text-[var(--fg)] disabled:opacity-40"
                    >
                      <RefreshCw className={cn('h-3 w-3', remoteSummaryLoading && 'animate-spin')} />
                    </button>
                  )}
                </div>
                {remoteSummary ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-1.5">
                      <div className="rounded-lg bg-[var(--surface)] px-2 py-1.5">
                        <div className="text-[10px] text-[var(--fg-muted)]">{zh ? '运行时长' : 'Uptime'}</div>
                        <div className="nx-mono tabular-nums text-[11.5px] font-medium">
                          {formatUptime(remoteSummary.uptimeSec)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[var(--surface)] px-2 py-1.5">
                        <div className="text-[10px] text-[var(--fg-muted)]">{zh ? '累计流量' : 'Traffic'}</div>
                        <div className="nx-mono tabular-nums text-[11.5px] font-medium">
                          {formatBytes((remoteSummary.inRxBytes || 0) + (remoteSummary.outTxBytes || 0))}
                        </div>
                      </div>
                    </div>
                    {remoteSummary.instances && remoteSummary.instances.length > 0 ? (
                      <div className="space-y-1">
                        {remoteSummary.instances.map((inst) => (
                          <div
                            key={inst.id}
                            className="flex items-center justify-between gap-1.5 rounded-md bg-[var(--surface)] px-2 py-1 text-[11px]"
                          >
                            <span className="nx-mono truncate">{inst.path.replace(/^service\//, '')}</span>
                            <Badge tone={stateTone(inst.status)} dot className="px-1.5 py-0 text-[9.5px]">
                              {inst.status}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[10.5px] text-[var(--fg-muted)]">
                        {zh
                          ? `实例数：${remoteSummary.instanceCount ?? 0}（visibility: ${remoteSummary.visibility || 'summary'}）`
                          : `Instances: ${remoteSummary.instanceCount ?? 0} (visibility: ${remoteSummary.visibility || 'summary'})`}
                      </div>
                    )}
                  </div>
                ) : remoteSummaryLoading ? (
                  <div className="text-[11px] text-[var(--fg-muted)]">{zh ? '正在按需拉取远端状态...' : 'Querying peer...'}</div>
                ) : remoteSummaryErr ? (
                  <div className="text-[11px] text-[var(--fg-muted)]">{remoteSummaryErr}</div>
                ) : null}
              </div>

              {!showStepUp ? (
                <Button size="sm" variant="primary" className="w-full" onClick={() => setShowStepUp(true)}>
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>{zh ? '接管并进入节点结构 (Step-Up)' : 'Takeover & Drill In (Step-Up)'}</span>
                </Button>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!onTakeoverPeer || !selectedNode.data.peerId) return
                    const cred =
                      stepUpMode === 'password'
                        ? { username: stepUpUser.trim() || 'admin', password: stepUpPass }
                        : stepUpToken.trim()
                    if (typeof cred === 'string' && !cred) return
                    if (typeof cred !== 'string' && !cred.password) return
                    setStepUpBusy(true)
                    try {
                      await onTakeoverPeer(selectedNode.data.peerId, selectedNode.data.label, cred, stepUpIdleMin)
                      setShowStepUp(false)
                      setStepUpToken('')
                      setStepUpPass('')
                    } finally {
                      setStepUpBusy(false)
                    }
                  }}
                  className="nx-subtle space-y-2 rounded-xl p-2.5"
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-[var(--fg-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      <span>{zh ? '验证目标节点凭据并进入结构' : 'Authenticate & Drill In'}</span>
                      <HelpTip term="step_up" size="xs" />
                    </span>
                    <div className="inline-flex rounded-md border border-[var(--border)] p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setStepUpMode('token')}
                        className={cn(
                          'cursor-pointer rounded px-1.5 py-0.5',
                          stepUpMode === 'token' ? 'bg-[var(--surface)] font-medium text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                        )}
                      >
                        Token
                      </button>
                      <button
                        type="button"
                        onClick={() => setStepUpMode('password')}
                        className={cn(
                          'cursor-pointer rounded px-1.5 py-0.5',
                          stepUpMode === 'password' ? 'bg-[var(--surface)] font-medium text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                        )}
                      >
                        {zh ? '账密' : 'User'}
                      </button>
                    </div>
                  </div>
                  {stepUpMode === 'token' ? (
                    <PasswordInput
                      value={stepUpToken}
                      onChange={(e) => setStepUpToken(e.target.value)}
                      placeholder={zh ? '目标节点 Bearer Token' : 'Target Bearer Token'}
                      className="nx-input nx-mono rounded-lg px-2.5 py-1.5 text-[11.5px]"
                      autoFocus
                      required
                    />
                  ) : (
                    <div className="space-y-1.5">
                      <input
                        value={stepUpUser}
                        onChange={(e) => setStepUpUser(e.target.value)}
                        placeholder="admin"
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[11.5px]"
                        autoFocus
                        required
                      />
                      <PasswordInput
                        value={stepUpPass}
                        onChange={(e) => setStepUpPass(e.target.value)}
                        placeholder={zh ? '目标节点管理员密码' : 'Target admin password'}
                        className="nx-input rounded-lg px-2.5 py-1.5 text-[11.5px]"
                        required
                      />
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
                    <span>
                      {zh ? '空闲锁定' : 'Idle TTL'}
                      {remoteSummary?.stepUpIdleMinutes ? (
                        <span className="nx-mono ml-1 opacity-75">
                          ({zh ? `上限 ${remoteSummary.stepUpIdleMinutes}m` : `max ${remoteSummary.stepUpIdleMinutes}m`})
                        </span>
                      ) : null}
                    </span>
                    <select
                      value={stepUpIdleMin}
                      onChange={(e) => setStepUpIdleMin(Number(e.target.value) || 15)}
                      className="nx-input nx-mono rounded-md px-2 py-0.5 text-[11px]"
                    >
                      {STEP_UP_IDLE_PRESETS_MIN.map((m) => (
                        <option key={m} value={m}>{m}m</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center justify-end gap-1.5 pt-0.5">
                    <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={() => setShowStepUp(false)}>
                      {zh ? '取消' : 'Cancel'}
                    </Button>
                    <Button size="sm" variant="primary" type="submit" disabled={stepUpBusy} className="whitespace-nowrap">
                      {stepUpBusy ? '...' : zh ? '验证并进入' : 'Enter'}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          )}

          {selectedNode.data.drillTarget?.dim === 'L2' && selectedNode.data.instancePath && (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <Button size="sm" variant="primary" onClick={() => onDrillToL2(selectedNode.data.instancePath!)}>
                  {zh ? '下钻编排' : 'Edit Graph'}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onOpenInstanceForm(selectedNode.data.instancePath!)}>
                  {zh ? '详细表单' : 'Open Form'}
                </Button>
              </div>
              <div className="grid grid-cols-4 gap-1">
                <Button size="sm" variant="secondary" title={zh ? '启动' : 'Start'} onClick={() => void onInstanceLifecycle(selectedNode.data.instancePath!, 'start')}>
                  <Play className="h-3 w-3" />
                </Button>
                <Button size="sm" variant="secondary" title={zh ? '停止' : 'Stop'} onClick={() => void onInstanceLifecycle(selectedNode.data.instancePath!, 'stop')}>
                  <Square className="h-3 w-3" />
                </Button>
                <Button size="sm" variant="secondary" title={zh ? '重启' : 'Restart'} onClick={() => void onInstanceLifecycle(selectedNode.data.instancePath!, 'restart')}>
                  <RotateCw className="h-3 w-3" />
                </Button>
                <Button size="sm" variant="danger" title={zh ? '删除' : 'Delete'} onClick={() => void onInstanceLifecycle(selectedNode.data.instancePath!, 'delete')}>
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            </>
          )}

          {dim === 'L2' && (selectedNode.data.kind === 'inbound' || selectedNode.data.kind === 'outbound') && (
            isNativeEngine ? (
              selectedService ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  onClick={() => onOpenInstanceForm(selectedService)}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" /> {zh ? '在表单工作台打开' : 'Open in Form'}
                </Button>
              ) : null
            ) : (
              <Button
                size="sm"
                variant="primary"
                className="w-full"
                onClick={() => onOpenProtoDrawer(selectedNode.data.kind as 'inbound' | 'outbound')}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" /> {zh ? '详细配置' : 'Configure'}
              </Button>
            )
          )}

          {(quickConnectOptions.length > 0 || selectedNodeEdges.length > 0) && (
            <div className="nx-subtle space-y-2 rounded-xl p-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--fg-secondary)]">
                <Link2 className="h-3 w-3" /> {zh ? '连接' : 'Links'}
              </div>

              {selectedNodeEdges.length > 0 && (
                <div className="space-y-1">
                  {selectedNodeEdges.map((e) => (
                    <div key={e.id} className="flex items-center justify-between gap-1 rounded-md bg-[var(--surface)] px-2 py-1 text-[11px]">
                      <span className="nx-mono truncate">{e.source === selectedNode.id ? `→ ${e.target}` : `← ${e.source}`}</span>
                      {(dim === 'L2' || dim === 'L4') && (
                        <button type="button" onClick={() => onRemoveEdgeById(e.id)} className="cursor-pointer p-0.5 text-[var(--fg-muted)] hover:text-red-500">
                          <Unlink className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {quickConnectOptions.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {quickConnectOptions.slice(0, 6).map((opt) => (
                    <button
                      key={`${opt.source}->${opt.target}`}
                      type="button"
                      onClick={() => onQuickConnect(opt.source, opt.target)}
                      className="cursor-pointer rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] hover:border-[var(--fg)]"
                    >
                      + {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {dim === 'L4' ? (
            <div className="space-y-2.5">
              <InputField label={zh ? '名称' : 'Name'} value={String(selectedNode.data.spec.name || selectedNode.data.label)} onChange={(v) => onUpdateSelectedNodeSpec({ name: v })} />
              <InputField label="Peer ID" tip="peer_id" value={String(selectedNode.data.spec.peerId || selectedNode.data.peerId || '')} onChange={(v) => onUpdateSelectedNodeSpec({ peerId: v })} />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="nx-label mb-1 flex items-center gap-1">
                    <span>{zh ? '集群席位 (tier)' : 'Tier'}</span>
                    <HelpTip term="tier" size="xs" />
                  </label>
                  <select
                    value={String(selectedNode.data.spec.tier || 'member')}
                    onChange={(e) => {
                      const t = e.target.value as ClusterTier
                      onUpdateSelectedNodeSpec({
                        tier: t,
                        ...(t === 'leaf' ? { infra: [] } : {}),
                      })
                    }}
                    className="nx-input w-full rounded-lg px-2 py-1.5 text-[12px]"
                  >
                    <option value="seed">{zh ? '种子 (seed)' : 'seed'}</option>
                    <option value="member">{zh ? '成员 (member)' : 'member'}</option>
                    <option value="leaf">{zh ? '叶端 (leaf)' : 'leaf'}</option>
                  </select>
                </div>
                <div>
                  <label className="nx-label mb-1 block">{zh ? '编排形态' : 'Topology Role'}</label>
                  <select
                    value={String(selectedNode.data.spec.role || (selectedNode.data.kind === 'node' ? 'gateway' : selectedNode.data.kind))}
                    onChange={(e) => onUpdateSelectedNodeSpec({ role: e.target.value })}
                    className="nx-input w-full rounded-lg px-2 py-1.5 text-[12px]"
                  >
                    <option value="entry">{zh ? '入口 (entry)' : 'entry'}</option>
                    <option value="transit">{zh ? '中转 (transit)' : 'transit'}</option>
                    <option value="egress">{zh ? '出口 (egress)' : 'egress'}</option>
                    <option value="gateway">{zh ? '网关 (gateway)' : 'gateway'}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="nx-label mb-1 flex items-center gap-1">
                  <span>{zh ? '基础设施供给 (infra)' : 'Infra Supply'}</span>
                  <HelpTip term="infra" size="xs" />
                </label>
                <div className="flex flex-wrap gap-2">
                  {(['signal', 'relay', 'hop'] as const).map((cap) => {
                    const curInfra = Array.isArray(selectedNode.data.spec.infra) ? (selectedNode.data.spec.infra as string[]) : []
                    const isLeaf = selectedNode.data.spec.tier === 'leaf'
                    const active = !isLeaf && curInfra.includes(cap)
                    return (
                      <label
                        key={cap}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]',
                          isLeaf ? 'cursor-not-allowed opacity-40' : 'cursor-pointer',
                          active ? 'border-sky-500/60 bg-sky-500/15 text-sky-400' : 'border-[var(--border)] bg-[var(--subtle)]',
                        )}
                      >
                        <input
                          type="checkbox"
                          disabled={isLeaf}
                          checked={active}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? Array.from(new Set([...curInfra, cap]))
                              : curInfra.filter((x) => x !== cap)
                            onUpdateSelectedNodeSpec({ infra: next })
                          }}
                        />
                        <span className="nx-mono">{cap}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
              <BufferedCsvField
                resetKey={selectedNode.id}
                label={zh ? '业务出口 (egress:名, service:名)' : 'Exports (egress:name, service:name)'}
                tip="exports"
                placeholder="egress:hk, service:nas"
                value={
                  Array.isArray(selectedNode.data.spec.exports)
                    ? (selectedNode.data.spec.exports as ClusterExport[]).map((e) => `${e.kind}:${e.name}`).join(', ')
                    : ''
                }
                onCommit={(v) => {
                  const parsed: ClusterExport[] = v
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((tok): ClusterExport => {
                      const [k, ...rest] = tok.split(':')
                      if ((k === 'egress' || k === 'service') && rest.length > 0) {
                        return { kind: k, name: rest.join(':').trim() }
                      }
                      return { kind: 'egress', name: tok }
                    })
                    .filter((e) => e.name.length > 0)
                  onUpdateSelectedNodeSpec({ exports: parsed })
                }}
              />
              <BufferedCsvField
                resetKey={selectedNode.id}
                label={zh ? '标签 (逗号分隔)' : 'Tags'}
                placeholder="hk, office"
                value={Array.isArray(selectedNode.data.spec.tags) ? (selectedNode.data.spec.tags as string[]).join(', ') : ''}
                onCommit={(v) => onUpdateSelectedNodeSpec({ tags: v.split(',').map((s) => s.trim()).filter(Boolean) })}
              />
              <BufferedCsvField
                resetKey={selectedNode.id}
                label={zh ? '放行网段 (allowIps)' : 'Allow IPs'}
                placeholder="10.0.0.0/8, 192.168.1.0/24"
                value={Array.isArray(selectedNode.data.spec.allowIps) ? (selectedNode.data.spec.allowIps as string[]).join(', ') : ''}
                onCommit={(v) => onUpdateSelectedNodeSpec({ allowIps: v.split(',').map((s) => s.trim()).filter(Boolean) })}
              />
            </div>
          ) : dim === 'L3' && selectedNode.data.kind === 'external_instance' ? (
            <div className="space-y-2">
              <InputField label={zh ? '名称' : 'Name'} value={String(selectedNode.data.spec.name || selectedNode.data.label)} onChange={(v) => onUpdateSelectedNodeSpec({ name: v })} />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="nx-label mb-1 block">{zh ? '协议' : 'Protocol'}</label>
                  <select
                    value={String(selectedNode.data.spec.protocol || 'vless')}
                    onChange={(e) => onUpdateSelectedNodeSpec({ protocol: e.target.value })}
                    className="nx-input w-full rounded-lg px-2 py-1.5 text-[12px]"
                  >
                    {(['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http'] as const).map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
                <InputField label={zh ? '端口' : 'Port'} type="number" value={String(selectedNode.data.spec.port || 443)} onChange={(v) => onUpdateSelectedNodeSpec({ port: Number(v) || 443 })} />
              </div>
              <InputField label={zh ? '地址' : 'Address'} value={String(selectedNode.data.spec.address || '')} onChange={(v) => onUpdateSelectedNodeSpec({ address: v })} />
              <InputField label={zh ? 'UUID / 密钥' : 'UUID / Secret'} value={String(selectedNode.data.spec.secret || '')} onChange={(v) => onUpdateSelectedNodeSpec({ secret: v })} />
            </div>
          ) : dim === 'L2' && isNativeEngine && selectedNode.data.kind === 'inbound' ? (
            <div className="space-y-2">
              <InputField
                label={zh ? '标签 (tag)' : 'Tag'}
                value={String(selectedNode.data.spec.tag || '')}
                onChange={(v) => onUpdateSelectedNodeSpec({ tag: v })}
              />
              <div>
                <label className="nx-label mb-1 block">{zh ? '协议 (protocol)' : 'Protocol'}</label>
                <select
                  value={String(selectedNode.data.spec.protocol || (instanceEngine === 'forward' ? 'listen' : 'mixed'))}
                  onChange={(e) => {
                    const p = e.target.value
                    const isTunnel = p === 'cluster' || p === 'transport'
                    onUpdateSelectedNodeSpec({
                      protocol: p,
                      listen: isTunnel ? undefined : String(selectedNode.data.spec.listen || '127.0.0.1:5210'),
                      endpoint: isTunnel ? String(selectedNode.data.spec.endpoint || (instanceEngine === 'forward' ? 'service:app' : 'egress:default')) : undefined,
                    })
                  }}
                  className="nx-input w-full rounded-lg px-2 py-1.5 text-[12px]"
                >
                  {instanceEngine === 'forward' ? (
                    <>
                      <option value="listen">listen</option>
                      <option value="cluster">cluster</option>
                      <option value="transport">transport</option>
                    </>
                  ) : (
                    <>
                      <option value="mixed">mixed</option>
                      <option value="socks5">socks5</option>
                      <option value="http">http</option>
                      <option value="cluster">cluster</option>
                      <option value="transport">transport</option>
                    </>
                  )}
                </select>
              </div>
              {String(selectedNode.data.spec.protocol || '') === 'cluster' || String(selectedNode.data.spec.protocol || '') === 'transport' ? (
                <>
                  <InputField
                    label={zh ? '端点 (endpoint)' : 'Endpoint'}
                    value={String(selectedNode.data.spec.endpoint || '')}
                    onChange={(v) => onUpdateSelectedNodeSpec({ endpoint: v })}
                  />
                  {String(selectedNode.data.spec.protocol || '') === 'transport' && (
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '传输后端 (backend)' : 'Backend'}</label>
                      <select
                        value={String(selectedNode.data.spec.backend || '')}
                        onChange={(e) => onUpdateSelectedNodeSpec({ backend: e.target.value })}
                        className="nx-input nx-mono w-full rounded-lg px-2 py-1.5 text-[12px]"
                      >
                        <option value="">{zh ? '请选择后端' : 'Select backend'}</option>
                        {instanceTransports.map((t) => (
                          <option key={t.name} value={t.name}>{t.name} ({t.type})</option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              ) : (
                <InputField
                  label={zh ? '监听地址 (listen)' : 'Listen host:port'}
                  value={String(selectedNode.data.spec.listen || '')}
                  onChange={(v) => onUpdateSelectedNodeSpec({ listen: v })}
                />
              )}
              <InputField
                label={zh ? '默认出站 (可选)' : 'Default Outbound'}
                value={String(selectedNode.data.spec.defaultOutbound || '')}
                onChange={(v) => onUpdateSelectedNodeSpec({ defaultOutbound: v || undefined })}
              />
            </div>
          ) : dim === 'L2' && isNativeEngine && selectedNode.data.kind === 'outbound' ? (
            <div className="space-y-2">
              <InputField
                label={zh ? '标签 (tag)' : 'Tag'}
                value={String(selectedNode.data.spec.tag || '')}
                onChange={(v) => onUpdateSelectedNodeSpec({ tag: v })}
              />
              <div>
                <label className="nx-label mb-1 block">{zh ? '协议 (protocol)' : 'Protocol'}</label>
                <select
                  value={String(selectedNode.data.spec.protocol || 'direct')}
                  onChange={(e) => onUpdateSelectedNodeSpec({ protocol: e.target.value })}
                  className="nx-input w-full rounded-lg px-2 py-1.5 text-[12px]"
                >
                  <option value="direct">direct</option>
                  {instanceEngine === 'proxy' && <option value="block">block</option>}
                  <option value="cluster">cluster</option>
                  <option value="transport">transport</option>
                </select>
              </div>
              {(instanceEngine === 'forward' || String(selectedNode.data.spec.protocol || '') === 'cluster') && (
                <InputField
                  label={zh ? '目标 (target)' : 'Target'}
                  value={String(selectedNode.data.spec.target || '')}
                  onChange={(v) => onUpdateSelectedNodeSpec({ target: v })}
                />
              )}
              {String(selectedNode.data.spec.protocol || '') === 'cluster' && (
                <div>
                  <label className="nx-label mb-1 block">{zh ? '传输模式 (mode)' : 'Mode'}</label>
                  <select
                    value={String(selectedNode.data.spec.mode || 'auto')}
                    onChange={(e) => onUpdateSelectedNodeSpec({ mode: e.target.value })}
                    className="nx-input w-full rounded-lg px-2 py-1.5 text-[12px]"
                  >
                    <option value="auto">auto</option>
                    <option value="hybrid">hybrid</option>
                    <option value="direct">direct</option>
                    <option value="p2p">p2p</option>
                    <option value="relay">relay</option>
                  </select>
                </div>
              )}
              {String(selectedNode.data.spec.protocol || '') === 'transport' && (
                <div>
                  <label className="nx-label mb-1 block">{zh ? '传输后端 (backend)' : 'Backend'}</label>
                  <select
                    value={String(selectedNode.data.spec.backend || '')}
                    onChange={(e) => onUpdateSelectedNodeSpec({ backend: e.target.value })}
                    className="nx-input nx-mono w-full rounded-lg px-2 py-1.5 text-[12px]"
                  >
                    <option value="">{zh ? '请选择后端' : 'Select backend'}</option>
                    {instanceTransports.map((t) => (
                      <option key={t.name} value={t.name}>{t.name} ({t.type})</option>
                    ))}
                  </select>
                </div>
              )}
              {instanceEngine === 'proxy' && String(selectedNode.data.spec.protocol || '') === 'direct' && (
                <label className="nx-subtle flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-[11.5px]">
                  <span>{zh ? 'SSRF 防护 (blockPrivate)' : 'Block Private (SSRF)'}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(selectedNode.data.spec.blockPrivate)}
                    onChange={(e) => onUpdateSelectedNodeSpec({ blockPrivate: e.target.checked })}
                  />
                </label>
              )}
            </div>
          ) : dim === 'L2' && selectedNode.data.kind === 'transport' ? (
            <>
              <InputField label={zh ? '名称' : 'Name'} value={String(selectedNode.data.spec.name || '')} onChange={(v) => onUpdateSelectedNodeSpec({ name: v })} />
              {String(selectedNode.data.spec.type || '').startsWith('ssh_') ? (
                <>
                  <InputField
                    label={String(selectedNode.data.spec.type || '') === 'ssh_reverse_server' ? (zh ? '监听地址' : 'Listen Addr') : (zh ? 'SSH 地址' : 'SSH Addr')}
                    value={String(
                      String(selectedNode.data.spec.type || '') === 'ssh_reverse_server'
                        ? ((selectedNode.data.spec.ssh as AnyObj | undefined)?.listenAddr || '')
                        : ((selectedNode.data.spec.ssh as AnyObj | undefined)?.addr || ''),
                    )}
                    onChange={(v) => {
                      const cur = (selectedNode.data.spec.ssh as AnyObj | undefined) || {}
                      const isRevSrv = String(selectedNode.data.spec.type || '') === 'ssh_reverse_server'
                      onUpdateSelectedNodeSpec({ ssh: isRevSrv ? { ...cur, listenAddr: v } : { ...cur, addr: v } })
                    }}
                  />
                  <InputField
                    label={zh ? '用户名' : 'Username'}
                    value={String(((selectedNode.data.spec.ssh as AnyObj | undefined)?.username) || '')}
                    onChange={(v) => {
                      const cur = (selectedNode.data.spec.ssh as AnyObj | undefined) || {}
                      onUpdateSelectedNodeSpec({ ssh: { ...cur, username: v || undefined } })
                    }}
                  />
                </>
              ) : (
                <InputField
                  label={zh ? '地址' : 'Address'}
                  value={String(((selectedNode.data.spec.networks as AnyObj[] | undefined)?.[0]?.address) || '')}
                  onChange={(v) => {
                    const cur = ((selectedNode.data.spec.networks as AnyObj[] | undefined)?.[0]) || { network: 'tcp' }
                    onUpdateSelectedNodeSpec({ networks: [{ ...cur, address: v }] })
                  }}
                />
              )}
            </>
          ) : (
            <pre className="nx-subtle nx-mono max-h-56 overflow-auto rounded-lg p-2.5 text-[11px] text-[var(--fg-secondary)]">
              {JSON.stringify(selectedNode.data.spec, null, 2)}
            </pre>
          )}
        </div>
      ) : selectedEdge ? (
        <div className="space-y-3 text-[12px]">
          <div className="nx-mono rounded-lg bg-[var(--subtle)] px-2.5 py-1.5 text-[11px] text-[var(--fg-secondary)]">
            {selectedEdge.source} → {selectedEdge.target}
          </div>
          {dim === 'L4' ? (
            <>
              <div>
                <label className="nx-label mb-1 flex items-center gap-1">
                  <span>{zh ? '链路模式' : 'Mode'}</span>
                  <HelpTip term="mesh_mode" size="xs" />
                </label>
                <select
                  value={String((selectedEdge.data as AnyObj)?.mode || meshDefaultMode)}
                  onChange={(e) => onUpdateSelectedEdgeData({ mode: e.target.value })}
                  className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                >
                  <option value="auto">auto ({zh ? '直连→打洞→中继' : 'Auto'})</option>
                  <option value="direct">direct ({zh ? '仅直连' : 'Direct only'})</option>
                  <option value="p2p">p2p ({zh ? '仅直连/打洞' : 'P2P only'})</option>
                  <option value="relay">relay ({zh ? '强制中继' : 'Relay only'})</option>
                  <option value="hybrid">hybrid</option>
                  <option value="p2p_only">p2p_only</option>
                  <option value="relay_only">relay_only</option>
                </select>
              </div>
              <InputField
                label={zh ? '目标出口名 (可选)' : 'Target Outlet'}
                value={String((selectedEdge.data as AnyObj)?.targetEndpoint || '')}
                onChange={(v) => onUpdateSelectedEdgeData({ targetEndpoint: v })}
              />
              {meshTransitCandidates.length > 0 && (
                <div className="space-y-1">
                  <label className="nx-label flex items-center gap-1">
                    <span>{zh ? '经由中转' : 'Via'}</span>
                    <HelpTip term="hop" size="xs" />
                  </label>
                  {meshTransitCandidates
                    .filter((t) => t.id !== selectedEdge.source && t.id !== selectedEdge.target)
                    .map((t) => {
                      const cur = ((selectedEdge.data as AnyObj)?.viaNodes as string[] | undefined) || []
                      const checked = cur.includes(t.id)
                      return (
                        <label key={t.id} className="nx-subtle flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-[11.5px]">
                          <span className="truncate">{t.data.label}</span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => onUpdateSelectedEdgeData({ viaNodes: e.target.checked ? [...cur, t.id] : cur.filter((id) => id !== t.id) })}
                          />
                        </label>
                      )
                    })}
                </div>
              )}
              <Button size="sm" variant="danger" className="w-full" onClick={() => onRemoveEdgeById(selectedEdge.id)}>
                <Unlink className="h-3.5 w-3.5" /> {zh ? '移除连线' : 'Remove Link'}
              </Button>
            </>
          ) : dim === 'L3' ? (
            <div className="space-y-2">
              <div className="nx-subtle nx-mono rounded-lg p-2.5 text-[11px] text-[var(--fg-secondary)]">
                <div>{zh ? '类型' : 'Kind'}: {String((selectedEdge.data as AnyObj)?.kind || 'link')}</div>
                {selectedEdge.label && <div>{zh ? '关系' : 'Label'}: {String(selectedEdge.label)}</div>}
              </div>
              {selectedEdge.source.startsWith('inst:') && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  onClick={() => onDrillToL2(selectedEdge.source.slice(5))}
                >
                  {zh ? '编辑源实例内部' : 'Edit Source Instance'}
                </Button>
              )}
            </div>
          ) : String((selectedEdge.data as AnyObj)?.kind || 'route') === 'bind' ? (
            <>
              <InputField
                label={zh ? '隧道端点 (endpoint)' : 'Endpoint'}
                value={String((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.endpoint) || '')}
                onChange={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, endpoint: v || undefined } })
                }}
              />
              <InputField
                label={zh ? '目标节点 (target)' : 'Target Peer / Expression'}
                value={String((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.target) || '')}
                onChange={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, target: v || undefined } })
                }}
              />
              <div>
                <label className="nx-label mb-1 block">{zh ? '传输模式 (mode)' : 'Mode'}</label>
                <select
                  value={String((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.mode) || 'auto')}
                  onChange={(e) => {
                    const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                    onUpdateSelectedEdgeData({ spec: { ...prevSpec, mode: e.target.value } })
                  }}
                  className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                >
                  <option value="auto">auto</option>
                  <option value="direct">direct</option>
                  <option value="p2p">p2p</option>
                  <option value="relay">relay</option>
                  <option value="hybrid">hybrid</option>
                  <option value="p2p_only">p2p_only</option>
                  <option value="relay_only">relay_only</option>
                  <option value="nxrpc">nxrpc</option>
                  <option value="nxrpc_reverse">nxrpc_reverse</option>
                </select>
              </div>
              <Button size="sm" variant="danger" className="w-full" onClick={() => onRemoveEdgeById(selectedEdge.id)}>
                <Unlink className="h-3.5 w-3.5" /> {zh ? '移除绑定连线' : 'Remove Bind'}
              </Button>
            </>
          ) : instanceEngine === 'proxy' ? (
            <>
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label={zh ? '来源入站 (inbounds)' : 'Inbounds'}
                placeholder="mixed-in"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.inbounds as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim()).filter(Boolean)
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, inbounds: arr.length ? arr : undefined } })
                }}
              />
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label={zh ? '匹配域名 (domains)' : 'Domains'}
                placeholder="suffix:cn, keyword:google"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.domains as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim()).filter(Boolean)
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, domains: arr.length ? arr : undefined } })
                }}
              />
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label="CIDRs"
                placeholder="10.0.0.0/8, 192.168.0.0/16"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.cidrs as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim()).filter(Boolean)
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, cidrs: arr.length ? arr : undefined } })
                }}
              />
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label={zh ? '目标端口 (ports)' : 'Ports'}
                placeholder="443, 8000-8080"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.ports as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim()).filter(Boolean)
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, ports: arr.length ? arr : undefined } })
                }}
              />
              <Button size="sm" variant="danger" className="w-full" onClick={() => onRemoveEdgeById(selectedEdge.id)}>
                <Unlink className="h-3.5 w-3.5" /> {zh ? '移除路由连线' : 'Remove Route'}
              </Button>
            </>
          ) : instanceEngine === 'forward' ? (
            <>
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label={zh ? '来源入站 (inbounds)' : 'Inbounds'}
                placeholder="listen-1"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.inbounds as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim()).filter(Boolean)
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, inbounds: arr.length ? arr : undefined } })
                }}
              />
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label={zh ? '传输层协议 (networks)' : 'Networks (tcp, udp)'}
                placeholder="tcp, udp"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.networks as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim().toLowerCase()).filter((x) => x === 'tcp' || x === 'udp')
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, networks: arr.length ? arr : undefined } })
                }}
              />
              <Button size="sm" variant="danger" className="w-full" onClick={() => onRemoveEdgeById(selectedEdge.id)}>
                <Unlink className="h-3.5 w-3.5" /> {zh ? '移除路由连线' : 'Remove Route'}
              </Button>
            </>
          ) : (
            <>
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label={zh ? '来源入站 (inboundTag)' : 'Inbound Tags'}
                placeholder="socks-in, http-in"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.inboundTag as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim()).filter(Boolean)
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, type: 'field', inboundTag: arr.length ? arr : undefined } })
                }}
              />
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label={zh ? '匹配域名' : 'Domains'}
                placeholder="geosite:cn, example.com"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.domain as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim()).filter(Boolean)
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, type: 'field', domain: arr.length ? arr : undefined } })
                }}
              />
              <BufferedCsvField
                resetKey={selectedEdge.id}
                label="IP / CIDR"
                placeholder="geoip:private, 10.0.0.0/8"
                value={((((selectedEdge.data as AnyObj)?.spec as AnyObj | undefined)?.ip as string[] | undefined) || []).join(', ')}
                onCommit={(v) => {
                  const prevSpec = ((selectedEdge.data as AnyObj)?.spec as AnyObj) || {}
                  const arr = v.split(',').map((s) => s.trim()).filter(Boolean)
                  onUpdateSelectedEdgeData({ spec: { ...prevSpec, type: 'field', ip: arr.length ? arr : undefined } })
                }}
              />
              <Button size="sm" variant="danger" className="w-full" onClick={() => onRemoveEdgeById(selectedEdge.id)}>
                <Unlink className="h-3.5 w-3.5" /> {zh ? '移除路由连线' : 'Remove Route'}
              </Button>
            </>
          )}
        </div>
      ) : (
        <div className="py-12 text-center text-[12px] text-[var(--fg-muted)]">
          {zh ? '未选中节点' : 'No selection'}
        </div>
      )}

      {dim === 'L4' && (
        <div className="mt-auto border-t border-[var(--border)] pt-2.5">
          <label className="nx-label mb-1 block">{zh ? '默认链路模式' : 'Default Mode'}</label>
          <select
            value={meshDefaultMode}
            onChange={(e) => setMeshDefaultMode(e.target.value as 'auto' | 'direct' | 'p2p' | 'relay' | 'hybrid' | 'p2p_only' | 'relay_only')}
            className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]"
          >
            <option value="auto">auto ({zh ? '直连→打洞→中继' : 'Auto'})</option>
            <option value="direct">direct ({zh ? '仅直连' : 'Direct'})</option>
            <option value="p2p">p2p ({zh ? '仅直连/打洞' : 'P2P'})</option>
            <option value="relay">relay ({zh ? '强制中继' : 'Relay'})</option>
            <option value="hybrid">hybrid</option>
            <option value="p2p_only">p2p_only</option>
            <option value="relay_only">relay_only</option>
          </select>
        </div>
      )}
    </div>
  )
}
