import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowRightLeft, ArrowUp, Plus, Route, Trash2, Zap } from 'lucide-react'
import type {
  ForwardInboundConfig,
  ForwardOutboundConfig,
  ForwardRouteRule,
  ForwardRoutingConfig,
} from '../../api/types'
import { TransportPolicyFields } from '../../components/TransportPolicyFields'
import { Badge, Button, HelpTip } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import type { AnyObj } from '../../lib/xraySchemas'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import type { ParsedService } from './instancePresets'
import { TransportsSection } from './TransportsSection'

interface ForwardVisualEditorProps {
  doc: ParsedService
  onMutate: (fn: (draft: ParsedService) => void) => void
  zh: boolean
}

type ForwardSection = 'inbounds' | 'outbounds' | 'routing' | 'transports' | 'basic'

function toggleNet(current: ('tcp' | 'udp')[] | undefined, net: 'tcp' | 'udp'): ('tcp' | 'udp')[] {
  const list: ('tcp' | 'udp')[] = current && current.length > 0 ? [...current] : ['tcp']
  const idx = list.indexOf(net)
  if (idx >= 0) {
    if (list.length === 1) return list
    list.splice(idx, 1)
  } else {
    list.push(net)
  }
  return list
}

export function ForwardVisualEditor({ doc, onMutate, zh }: ForwardVisualEditorProps) {
  const { getClient, hasExtension } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)
  const [section, setSection] = useState<ForwardSection>('inbounds')

  const { data: clusterStatus } = useQuery({
    queryKey: ['cluster', 'status', activePeerId],
    queryFn: () => getClient(activePeerId).clusterStatus().catch(() => null),
    enabled: hasExtension('cluster'),
    staleTime: 30_000,
    retry: false,
  })

  const { data: clusterNodes } = useQuery({
    queryKey: ['cluster', 'nodes', activePeerId],
    queryFn: () => getClient(activePeerId).clusterNodes(),
    enabled: hasExtension('cluster') && Boolean(clusterStatus?.enabled),
    staleTime: 10_000,
    retry: false,
  })

  const liveExportTargets = useMemo(() => {
    const set = new Set<string>()
    for (const node of clusterNodes || []) {
      if (node.state !== 'online') continue
      for (const ex of node.exports || []) {
        const key = ex.endpointKey || (ex.kind && ex.name ? `${ex.kind}:${ex.name}` : '')
        if (key) set.add(key)
      }
    }
    return Array.from(set).sort()
  }, [clusterNodes])

  const inbounds = (doc.inbounds || []) as unknown as ForwardInboundConfig[]
  const outbounds = (doc.outbounds || []) as unknown as ForwardOutboundConfig[]
  const routing = (doc.routing || {}) as unknown as ForwardRoutingConfig
  const rules: ForwardRouteRule[] = routing.rules || []
  const transports = doc.transports || []

  const inboundTags = useMemo(
    () => inbounds.map((ib) => ib.tag?.trim()).filter((t): t is string => Boolean(t)),
    [inbounds],
  )
  const outboundTags = useMemo(
    () => outbounds.map((ob) => ob.tag?.trim()).filter((t): t is string => Boolean(t)),
    [outbounds],
  )

  const setInbounds = (next: ForwardInboundConfig[]) => {
    onMutate((d) => {
      d.engine = 'forward'
      d.inbounds = next as unknown as AnyObj[]
    })
  }
  const setOutbounds = (next: ForwardOutboundConfig[]) => {
    onMutate((d) => {
      d.engine = 'forward'
      d.outbounds = next as unknown as AnyObj[]
    })
  }
  const setRouting = (next: ForwardRoutingConfig) => {
    onMutate((d) => {
      d.engine = 'forward'
      const hasContent = Boolean(next.defaultOutbound) || Boolean(next.rules && next.rules.length > 0)
      d.routing = hasContent ? (next as unknown as ParsedService['routing']) : undefined
    })
  }

  const updateInbound = (idx: number, patch: Partial<ForwardInboundConfig>) => {
    const copy = [...inbounds]
    copy[idx] = { ...copy[idx], ...patch }
    setInbounds(copy)
  }

  const updateOutbound = (idx: number, patch: Partial<ForwardOutboundConfig>) => {
    const copy = [...outbounds]
    copy[idx] = { ...copy[idx], ...patch }
    setOutbounds(copy)
  }

  const updateRule = (idx: number, patch: Partial<ForwardRouteRule>) => {
    const copy = [...rules]
    copy[idx] = { ...copy[idx], ...patch }
    setRouting({ ...routing, rules: copy })
  }

  const moveRule = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir
    if (nextIdx < 0 || nextIdx >= rules.length) return
    const copy = [...rules]
    const [item] = copy.splice(idx, 1)
    copy.splice(nextIdx, 0, item)
    setRouting({ ...routing, rules: copy })
  }

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Zap className="h-4 w-4 text-emerald-400" />
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold">
              <span>{zh ? '原生 L4 端口转发引擎 (engine: forward)' : 'Native L4 Port-Forwarding Engine (engine: forward)'}</span>
              <HelpTip term="forward_engine" size="xs" />
              <Badge tone="ok">{zh ? '原生' : 'Native'}</Badge>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
              {zh
                ? '统一顶层 inbounds / outbounds / routing 管道，原生执行 TCP & UDP 端口监听、集群逻辑端点暴露与直连/中继转发。'
                : 'Unified top-level inbounds / outbounds / routing pipeline for native TCP & UDP port forwarding.'}
            </p>
          </div>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] pb-3">
        {([
          ['inbounds', zh ? `入站 (${inbounds.length})` : `Inbounds (${inbounds.length})`],
          ['outbounds', zh ? `出站 (${outbounds.length})` : `Outbounds (${outbounds.length})`],
          ['routing', zh ? `路由 (${rules.length})` : `Routing (${rules.length})`],
          ['transports', zh ? `传输隧道 (${transports.length})` : `Tunnels (${transports.length})`],
          ['basic', zh ? '基础与日志' : 'General'],
        ] as const).map(([secId, label]) => (
          <button
            key={secId}
            type="button"
            onClick={() => setSection(secId)}
            className={cn(
              'cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-medium transition',
              section === secId
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--subtle)] text-[var(--fg-secondary)] hover:text-[var(--fg)]',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {/* SECTION: INBOUNDS */}
      {section === 'inbounds' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
                <ArrowRightLeft className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                {zh ? `L4 入站 (${inbounds.length})` : `Forward Inbounds (${inbounds.length})`}
              </h3>
              <p className="text-[11.5px] text-[var(--fg-muted)]">
                {zh ? '支持本地端口监听 (listen)、集群逻辑端点广播 (cluster) 与实例隧道入站 (transport)。' : 'Supports local port listen, cluster logical endpoint exposure, and transport backend inbounds.'}
              </p>
            </div>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setInbounds([
                    ...inbounds,
                    {
                      tag: `listen-${inbounds.length + 1}`,
                      protocol: 'listen',
                      listen: `127.0.0.1:${5210 + inbounds.length}`,
                      networks: ['tcp'],
                    },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '本地监听 (listen)' : 'Listen'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setInbounds([
                    ...inbounds,
                    {
                      tag: `ep-${inbounds.length + 1}`,
                      protocol: 'cluster',
                      endpoint: `service:app-${inbounds.length + 1}`,
                      networks: ['tcp'],
                    },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '集群端点 (cluster)' : 'Cluster Endpoint'}
              </Button>
            </div>
          </div>

          {inbounds.length === 0 ? (
            <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
              {zh ? '至少需要配置 1 个 L4 入站。' : 'At least one forward inbound is required.'}
            </div>
          ) : (
            <div className="space-y-3">
              {inbounds.map((ib, idx) => {
                const proto = ib.protocol || 'listen'
                const isListen = proto === 'listen'
                const nets = (ib.networks && ib.networks.length > 0 ? ib.networks : ['tcp']) as ('tcp' | 'udp')[]
                return (
                  <div key={idx} className="nx-subtle space-y-3 rounded-xl p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone={isListen ? 'info' : 'ok'}>{proto.toUpperCase()}</Badge>
                        <input
                          type="text"
                          value={ib.tag || ''}
                          onChange={(e) => updateInbound(idx, { tag: e.target.value })}
                          placeholder="in-tag"
                          className="nx-input nx-mono w-40 rounded-md px-2 py-1 text-[12px]"
                        />
                      </div>
                      <Button size="sm" variant="ghost" onClick={() => setInbounds(inbounds.filter((_, i) => i !== idx))}>
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="nx-label mb-1 block">{zh ? '入站协议 (protocol)' : 'Protocol'}</label>
                        <select
                          value={proto}
                          onChange={(e) => {
                            const nextProto = e.target.value as ForwardInboundConfig['protocol']
                            updateInbound(idx, {
                              protocol: nextProto,
                              listen: nextProto === 'listen' ? ib.listen || '127.0.0.1:5210' : undefined,
                              endpoint: nextProto !== 'listen' ? ib.endpoint || 'service:app' : undefined,
                            })
                          }}
                          className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                        >
                          <option value="listen">listen ({zh ? '本地监听' : 'Local Listen'})</option>
                          <option value="cluster">cluster ({zh ? '集群逻辑端点' : 'Cluster Bus'})</option>
                          <option value="transport">transport ({zh ? '实例隧道后端' : 'Local Transport'})</option>
                        </select>
                      </div>

                      {isListen ? (
                        <div>
                          <label className="nx-label mb-1 block">{zh ? '本地监听地址 (listen)' : 'Listen host:port'}</label>
                          <input
                            type="text"
                            value={ib.listen || ''}
                            onChange={(e) => updateInbound(idx, { listen: e.target.value })}
                            placeholder="127.0.0.1:5210"
                            className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="nx-label mb-1 block">{zh ? '广播逻辑端点 (endpoint)' : 'Logical Endpoint'}</label>
                          <input
                            type="text"
                            value={ib.endpoint || ''}
                            onChange={(e) => updateInbound(idx, { endpoint: e.target.value })}
                            placeholder="service:nas"
                            className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                          />
                        </div>
                      )}

                      <div>
                        <label className="nx-label mb-1 block">{zh ? '默认出站 (可选)' : 'Default Outbound'}</label>
                        <select
                          value={ib.defaultOutbound || ''}
                          onChange={(e) => updateInbound(idx, { defaultOutbound: e.target.value || undefined })}
                          className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
                        >
                          <option value="">{zh ? '继承路由默认' : 'Inherit default'}</option>
                          {outboundTags.map((t) => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="nx-label mb-1 block">{zh ? '协议 (networks)' : 'Networks'}</label>
                        <div className="flex gap-1.5">
                          {(['tcp', 'udp'] as const).map((nw) => {
                            const on = nets.includes(nw)
                            return (
                              <button
                                key={nw}
                                type="button"
                                onClick={() => updateInbound(idx, { networks: toggleNet(nets, nw) })}
                                className={cn(
                                  'cursor-pointer rounded-md border px-2.5 py-1 text-[11.5px] font-medium uppercase transition',
                                  on
                                    ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]'
                                    : 'border-[var(--border)] text-[var(--fg-muted)] hover:text-[var(--fg)]',
                                )}
                              >
                                {nw}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {!isListen && (
                        <div>
                          <label className="nx-label mb-1 block">{zh ? '隧道后端 (backend)' : 'Backend'}</label>
                          <select
                            value={ib.backend || ''}
                            onChange={(e) => updateInbound(idx, { backend: e.target.value || undefined })}
                            className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
                          >
                            <option value="">{proto === 'cluster' ? (zh ? '默认 (cluster)' : 'Default (cluster)') : zh ? '请选择后端' : 'Select backend'}</option>
                            {proto === 'cluster' && <option value="cluster">cluster</option>}
                            {transports.map((t) => (
                              <option key={t.name} value={t.name}>{t.name} ({t.type})</option>
                            ))}
                          </select>
                          {proto === 'transport' && transports.length === 0 && (
                            <button
                              type="button"
                              onClick={() => setSection('transports')}
                              className="mt-1 cursor-pointer text-[11px] text-sky-500 hover:underline"
                            >
                              {zh ? '暂无实例传输后端，前往「传输隧道」新增 →' : 'No backends yet — add in Tunnels →'}
                            </button>
                          )}
                        </div>
                      )}

                      <div>
                        <label className="nx-label mb-1 block">{zh ? '空闲超时 (秒)' : 'Idle Timeout (s)'}</label>
                        <input
                          type="number"
                          min={0}
                          value={ib.idleTimeoutSec ?? ''}
                          onChange={(e) => updateInbound(idx, { idleTimeoutSec: e.target.value ? Number(e.target.value) : undefined })}
                          placeholder="0"
                          className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                        />
                      </div>
                    </div>

                    {!isListen && (
                      <div className="border-t border-[var(--border)] pt-2.5">
                        <TransportPolicyFields
                          value={ib.transportPolicy}
                          onChange={(tp) => updateInbound(idx, { transportPolicy: tp })}
                          zh={zh}
                          mode="override"
                          compact
                          title={zh ? '入站传输协议策略覆盖 (transportPolicy · 可选)' : 'Inbound Transport Policy Override'}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION: OUTBOUNDS */}
      {section === 'outbounds' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold">
              {zh ? `L4 出站 (${outbounds.length})` : `Forward Outbounds (${outbounds.length})`}
            </h3>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setOutbounds([
                    ...outbounds,
                    {
                      tag: `cluster-${outbounds.length + 1}`,
                      protocol: 'cluster',
                      target: liveExportTargets[0] || 'service:nas',
                      mode: 'auto',
                    },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '集群目标 (cluster)' : 'Cluster'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setOutbounds([
                    ...outbounds,
                    {
                      tag: `direct-${outbounds.length + 1}`,
                      protocol: 'direct',
                      target: '127.0.0.1:5000',
                    },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '直连地址 (direct)' : 'Direct'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setOutbounds([
                    ...outbounds,
                    {
                      tag: `via-tr-${outbounds.length + 1}`,
                      protocol: 'transport',
                      backend: transports[0]?.name || '',
                      target: '127.0.0.1:5000',
                    },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '传输后端 (transport)' : 'Transport'}
              </Button>
            </div>
          </div>

          {outbounds.length === 0 ? (
            <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
              {zh ? '至少需要配置 1 个 L4 出站。' : 'At least one forward outbound is required.'}
            </div>
          ) : (
            <div className="space-y-3">
              {outbounds.map((ob, idx) => {
                const proto = ob.protocol || 'cluster'
                const isDirect = proto === 'direct'
                const isCluster = proto === 'cluster'
                const isTransport = proto === 'transport'
                return (
                  <div key={idx} className="nx-subtle space-y-3 rounded-xl p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone={isDirect ? 'neutral' : 'info'}>{proto.toUpperCase()}</Badge>
                        <input
                          type="text"
                          value={ob.tag || ''}
                          onChange={(e) => updateOutbound(idx, { tag: e.target.value })}
                          placeholder="out-tag"
                          className="nx-input nx-mono w-40 rounded-md px-2 py-1 text-[12px]"
                        />
                      </div>
                      <Button size="sm" variant="ghost" onClick={() => setOutbounds(outbounds.filter((_, i) => i !== idx))}>
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="nx-label mb-1 block">{zh ? '出站协议 (protocol)' : 'Protocol'}</label>
                        <select
                          value={proto}
                          onChange={(e) => updateOutbound(idx, { protocol: e.target.value as ForwardOutboundConfig['protocol'] })}
                          className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                        >
                          <option value="cluster">cluster ({zh ? '集群逻辑目标' : 'Cluster Target'})</option>
                          <option value="direct">direct ({zh ? '直连固定 host:port' : 'Direct host:port'})</option>
                          <option value="transport">transport ({zh ? '实例隧道后端' : 'Local Transport'})</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="nx-label mb-1 block">
                          {isDirect
                            ? zh ? '目标地址 (target host:port)' : 'Target host:port'
                            : isTransport
                              ? zh ? '远端目标地址 (target)' : 'Remote Target'
                              : zh ? '集群/逻辑目标 (target)' : 'Logical Target'}
                        </label>
                        <input
                          type="text"
                          value={ob.target || ''}
                          onChange={(e) => updateOutbound(idx, { target: e.target.value })}
                          placeholder={isDirect || isTransport ? '127.0.0.1:5000' : 'service:nas / egress:hk / peer:<id>'}
                          className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                        />
                      </div>
                    </div>

                    {isCluster && liveExportTargets.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-[var(--fg-muted)]">{zh ? '在线出口：' : 'Online exports:'}</span>
                        {liveExportTargets.map((ep) => (
                          <button
                            key={ep}
                            type="button"
                            onClick={() => updateOutbound(idx, { target: ep })}
                            className="nx-mono cursor-pointer rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:text-[var(--fg)]"
                          >
                            {ep}
                          </button>
                        ))}
                      </div>
                    )}

                    {isTransport && (
                      <div>
                        <label className="nx-label mb-1 block">{zh ? '传输后端 (backend)' : 'Transport Backend'}</label>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={ob.backend || ''}
                            onChange={(e) => updateOutbound(idx, { backend: e.target.value || undefined })}
                            className="nx-input nx-mono min-w-44 flex-1 rounded-md px-2 py-1.5 text-[12px]"
                          >
                            <option value="">{zh ? '请选择后端' : 'Select backend'}</option>
                            {transports.map((t) => (
                              <option key={t.name} value={t.name}>{t.name} ({t.type})</option>
                            ))}
                          </select>
                          {transports.length === 0 && (
                            <Button size="sm" variant="secondary" onClick={() => setSection('transports')}>
                              <Plus className="h-3 w-3" /> {zh ? '前往「传输隧道」新增' : 'Add in Tunnels'}
                            </Button>
                          )}
                        </div>
                        {transports.length === 0 && (
                          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">
                            {zh
                              ? 'protocol: transport 需先在「传输隧道」页签声明 SSH 或 nxrpc 后端，再在此下拉框中选择。'
                              : 'Declare an SSH or nxrpc backend in the Tunnels tab first to select it here.'}
                          </div>
                        )}
                      </div>
                    )}

                    {isCluster && (
                      <>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '传输模式 (mode)' : 'Mode'}</label>
                            <select
                              value={ob.mode || 'auto'}
                              onChange={(e) => updateOutbound(idx, { mode: e.target.value as ForwardOutboundConfig['mode'] })}
                              className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                            >
                              <option value="auto">auto</option>
                              <option value="hybrid">hybrid</option>
                              <option value="direct">direct</option>
                              <option value="p2p">p2p</option>
                              <option value="relay">relay</option>
                            </select>
                          </div>
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '隧道后端 (backend)' : 'Backend'}</label>
                            <select
                              value={ob.backend || ''}
                              onChange={(e) => updateOutbound(idx, { backend: e.target.value || undefined })}
                              className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
                            >
                              <option value="">{zh ? '默认 (cluster)' : 'Default (cluster)'}</option>
                              <option value="cluster">cluster</option>
                              {transports.map((t) => (
                                <option key={t.name} value={t.name}>{t.name} ({t.type})</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '选路 (selector)' : 'Selector'}</label>
                            <select
                              value={ob.selector || ''}
                              onChange={(e) => updateOutbound(idx, { selector: e.target.value || undefined })}
                              className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                            >
                              <option value="">lowest_rtt ({zh ? '默认' : 'default'})</option>
                              <option value="lowest_rtt">lowest_rtt</option>
                              <option value="round_robin">round_robin</option>
                              <option value="weighted">weighted</option>
                              <option value="random">random</option>
                            </select>
                          </div>
                        </div>
                        <div className="border-t border-[var(--border)] pt-2.5">
                          <TransportPolicyFields
                            value={ob.transportPolicy}
                            onChange={(tp) => updateOutbound(idx, { transportPolicy: tp })}
                            zh={zh}
                            mode="override"
                            compact
                            title={zh ? '出站传输协议策略覆盖 (transportPolicy · 可选)' : 'Outbound Transport Policy Override'}
                          />
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION: TRANSPORTS */}
      {section === 'transports' && (
        <TransportsSection transports={transports} onMutate={onMutate} zh={zh} />
      )}

      {/* SECTION: ROUTING */}
      {section === 'routing' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-[var(--fg-muted)]">{zh ? '默认出站：' : 'Default Outbound:'}</span>
              <select
                value={routing.defaultOutbound || ''}
                onChange={(e) => setRouting({ ...routing, defaultOutbound: e.target.value || undefined })}
                className="nx-input nx-mono rounded-md px-2.5 py-1 text-[12px]"
              >
                <option value="">{outboundTags[0] ? `${outboundTags[0]} (${zh ? '首个出站' : 'first'})` : '—'}</option>
                {outboundTags.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <Button
              size="sm"
              variant="secondary"
              disabled={outboundTags.length === 0}
              onClick={() =>
                setRouting({
                  ...routing,
                  rules: [...rules, { inbounds: inboundTags.slice(0, 1), networks: ['tcp'], outbound: outboundTags[0] || '' }],
                })
              }
            >
              <Plus className="h-3.5 w-3.5" /> {zh ? '添加路由规则' : 'Add Rule'}
            </Button>
          </div>

          {rules.length === 0 ? (
            <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
              {zh ? '未配置显式路由规则，将按入站 defaultOutbound 或默认出站转发。' : 'No explicit routing rules; falls back to inbound or default outbound.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {rules.map((rule, idx) => {
                const nets = (rule.networks || []) as ('tcp' | 'udp')[]
                return (
                  <div key={idx} className="nx-subtle flex flex-wrap items-center gap-2.5 rounded-xl p-3">
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium">
                      <Route className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                      #{idx + 1}
                    </span>
                    <input
                      type="text"
                      value={(rule.inbounds || []).join(', ')}
                      onChange={(e) =>
                        updateRule(idx, {
                          inbounds: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                        })
                      }
                      placeholder={zh ? '匹配入站 tag (逗号分隔)' : 'inbounds tags (csv)'}
                      className="nx-input nx-mono min-w-[160px] flex-1 rounded-md px-2.5 py-1 text-[11.5px]"
                    />
                    <div className="flex gap-1">
                      {(['tcp', 'udp'] as const).map((nw) => {
                        const on = nets.includes(nw)
                        return (
                          <button
                            key={nw}
                            type="button"
                            onClick={() => {
                              const next = on ? nets.filter((x) => x !== nw) : [...nets, nw]
                              updateRule(idx, { networks: next.length > 0 ? next : undefined })
                            }}
                            className={cn(
                              'cursor-pointer rounded border px-2 py-0.5 text-[10.5px] uppercase',
                              on
                                ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]'
                                : 'border-[var(--border)] text-[var(--fg-muted)]',
                            )}
                          >
                            {nw}
                          </button>
                        )
                      })}
                    </div>
                    <select
                      value={rule.outbound || ''}
                      onChange={(e) => updateRule(idx, { outbound: e.target.value })}
                      className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px]"
                    >
                      {outboundTags.map((t) => (
                        <option key={t} value={t}>→ {t}</option>
                      ))}
                    </select>
                    <button type="button" onClick={() => moveRule(idx, -1)} className="cursor-pointer p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]" title={zh ? '上移' : 'Move up'}>
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button type="button" onClick={() => moveRule(idx, 1)} className="cursor-pointer p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]" title={zh ? '下移' : 'Move down'}>
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setRouting({ ...routing, rules: rules.filter((_, i) => i !== idx) })}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION: BASIC & LOGGER */}
      {section === 'basic' && (
        <div className="space-y-4">
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="nx-label mb-1 block">{zh ? '实例标识 (instanceId)' : 'Instance ID'}</label>
              <input
                type="text"
                value={doc.instanceId || ''}
                onChange={(e) => onMutate((d) => { d.instanceId = e.target.value })}
                className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
              />
            </div>
            <label className="nx-subtle flex cursor-pointer items-center justify-between self-end rounded-lg px-3.5 py-2.5 text-[12.5px]">
              <span>{zh ? '开机自动启用 (enable)' : 'Enabled'}</span>
              <input
                type="checkbox"
                checked={Boolean(doc.enable)}
                onChange={(e) => onMutate((d) => { d.enable = e.target.checked })}
                className="accent-zinc-900 dark:accent-zinc-100"
              />
            </label>
          </section>

          <section className="nx-subtle space-y-3 rounded-xl p-4">
            <div className="text-[12.5px] font-medium">
              {zh ? '实例结构化日志与轮转 (logger)' : 'Instance Structured Logger & Rotation (logger)'}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="nx-label mb-1 block">{zh ? '日志级别 (logLevel)' : 'Log Level'}</label>
                <select
                  value={doc.logger?.logLevel || ''}
                  onChange={(e) =>
                    onMutate((d) => {
                      const next = { ...(d.logger || {}) }
                      if (e.target.value) next.logLevel = e.target.value
                      else delete next.logLevel
                      d.logger = Object.keys(next).length > 0 ? next : undefined
                    })
                  }
                  className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                >
                  <option value="">{zh ? '默认 (INFO)' : 'Default (INFO)'}</option>
                  <option value="DEBUG">DEBUG</option>
                  <option value="INFO">INFO</option>
                  <option value="WARN">WARN</option>
                  <option value="ERROR">ERROR</option>
                </select>
              </div>
              <div>
                <label className="nx-label mb-1 block">{zh ? '日志文件 (logFile)' : 'Log File'}</label>
                <input
                  type="text"
                  value={doc.logger?.logFile || ''}
                  onChange={(e) =>
                    onMutate((d) => {
                      const next = { ...(d.logger || {}) }
                      if (e.target.value.trim()) next.logFile = e.target.value.trim()
                      else delete next.logFile
                      d.logger = Object.keys(next).length > 0 ? next : undefined
                    })
                  }
                  placeholder="logs/forward.log"
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                />
              </div>
              <div>
                <label className="nx-label mb-1 block">{zh ? '轮转 MB / 备份数' : 'Max MB / Backups'}</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={1024}
                    value={doc.logger?.maxSizeMb ?? ''}
                    onChange={(e) =>
                      onMutate((d) => {
                        const next = { ...(d.logger || {}) }
                        if (e.target.value) next.maxSizeMb = Number(e.target.value)
                        else delete next.maxSizeMb
                        d.logger = Object.keys(next).length > 0 ? next : undefined
                      })
                    }
                    placeholder="20"
                    className="nx-input nx-mono w-full rounded-lg px-2 py-1.5 text-[12px]"
                  />
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={doc.logger?.maxBackups ?? ''}
                    onChange={(e) =>
                      onMutate((d) => {
                        const next = { ...(d.logger || {}) }
                        if (e.target.value !== '') next.maxBackups = Number(e.target.value)
                        else delete next.maxBackups
                        d.logger = Object.keys(next).length > 0 ? next : undefined
                      })
                    }
                    placeholder="5"
                    className="nx-input nx-mono w-full rounded-lg px-2 py-1.5 text-[12px]"
                  />
                </div>
              </div>
              <div>
                <label className="nx-label mb-1 block">{zh ? '缓冲条数 (bufferLines)' : 'Buffer Lines'}</label>
                <input
                  type="number"
                  min={1}
                  max={50000}
                  value={doc.logger?.bufferLines ?? ''}
                  onChange={(e) =>
                    onMutate((d) => {
                      const next = { ...(d.logger || {}) }
                      if (e.target.value) next.bufferLines = Number(e.target.value)
                      else delete next.bufferLines
                      d.logger = Object.keys(next).length > 0 ? next : undefined
                    })
                  }
                  placeholder="1000"
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                />
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
