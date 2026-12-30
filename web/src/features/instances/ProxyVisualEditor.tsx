import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowRightLeft, ArrowUp, Globe, Plus, Route, Shield, Trash2 } from 'lucide-react'
import type {
  ProxyInboundConfig,
  ProxyOutboundConfig,
  ProxyRouteRule,
  ProxyRoutingConfig,
} from '../../api/types'
import { TransportPolicyFields } from '../../components/TransportPolicyFields'
import { Badge, Button, HelpTip } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import type { AnyObj } from '../../lib/xraySchemas'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import type { ParsedService } from './instancePresets'
import { GeoRoutingHintBar } from './GeoAssetsPanel'
import { TransportsSection } from './TransportsSection'

interface ProxyVisualEditorProps {
  doc: ParsedService
  onMutate: (fn: (draft: ParsedService) => void) => void
  zh: boolean
  onOpenGeoAssets?: () => void
}

type ProxySection = 'inbounds' | 'outbounds' | 'routing' | 'transports' | 'basic'

function splitCsv(raw: string): string[] | undefined {
  const arr = raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
  return arr.length > 0 ? arr : undefined
}

function joinCsv(arr?: string[]): string {
  return (arr || []).join(', ')
}

function toggleNet(current: ('tcp' | 'udp')[] | undefined, net: 'tcp' | 'udp'): ('tcp' | 'udp')[] {
  const list: ('tcp' | 'udp')[] = current && current.length > 0 ? [...current] : ['tcp', 'udp']
  const idx = list.indexOf(net)
  if (idx >= 0) {
    if (list.length === 1) return list
    list.splice(idx, 1)
  } else {
    list.push(net)
  }
  return list
}

export function ProxyVisualEditor({ doc, onMutate, zh, onOpenGeoAssets }: ProxyVisualEditorProps) {
  const { getClient, hasExtension } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const inbounds = (doc.inbounds || []) as unknown as ProxyInboundConfig[]
  const outbounds = (doc.outbounds || []) as unknown as ProxyOutboundConfig[]
  const routing = (doc.routing || {}) as unknown as ProxyRoutingConfig
  const rules: ProxyRouteRule[] = routing.rules || []
  const transports = doc.transports || []

  const [section, setSection] = useState<ProxySection>('inbounds')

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

  const outboundChoices = useMemo(() => {
    const set = new Set<string>()
    for (const ob of outbounds) {
      if (ob.tag?.trim()) set.add(ob.tag.trim())
    }
    return Array.from(set)
  }, [outbounds])

  const setInbounds = (next: ProxyInboundConfig[]) => {
    onMutate((d) => {
      d.engine = 'proxy'
      d.inbounds = next as unknown as AnyObj[]
    })
  }
  const setOutbounds = (next: ProxyOutboundConfig[]) => {
    onMutate((d) => {
      d.engine = 'proxy'
      d.outbounds = next as unknown as AnyObj[]
    })
  }
  const setRouting = (next: ProxyRoutingConfig) => {
    onMutate((d) => {
      d.engine = 'proxy'
      const hasContent = Boolean(next.defaultOutbound) || Boolean(next.rules && next.rules.length > 0)
      d.routing = hasContent ? (next as unknown as ParsedService['routing']) : undefined
    })
  }

  const updateInbound = (idx: number, patch: Partial<ProxyInboundConfig>) => {
    const copy = [...inbounds]
    copy[idx] = { ...copy[idx], ...patch }
    setInbounds(copy)
  }

  const updateOutbound = (idx: number, patch: Partial<ProxyOutboundConfig>) => {
    const copy = [...outbounds]
    copy[idx] = { ...copy[idx], ...patch }
    setOutbounds(copy)
  }

  const updateRule = (idx: number, patch: Partial<ProxyRouteRule>) => {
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
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/25 bg-sky-500/8 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Globe className="h-4 w-4 text-sky-400" />
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold">
              <span>{zh ? '原生代理引擎 (engine: proxy)' : 'Native Proxy Engine (engine: proxy)'}</span>
              <HelpTip term="proxy_engine" size="xs" />
              <Badge tone="info">{zh ? '原生' : 'Native'}</Badge>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
              {zh
                ? '统一顶层 inbounds / outbounds / routing 管道，支持 Mixed (SOCKS5+HTTP)、集群落地出口入站、嗅探分流与出站 SSRF 防护。'
                : 'Unified top-level inbounds / outbounds / routing pipeline supporting Mixed, cluster egress inbounds, sniffing, routing, and SSRF guards.'}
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
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
              <ArrowRightLeft className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
              {zh ? `代理入站 (${inbounds.length})` : `Proxy Inbounds (${inbounds.length})`}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {(['mixed', 'socks5', 'http'] as const).map((proto) => (
                <Button
                  key={proto}
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setInbounds([
                      ...inbounds,
                      {
                        tag: `${proto}-${inbounds.length + 1}`,
                        protocol: proto,
                        listen: `127.0.0.1:${5210 + inbounds.length}`,
                        udp: proto !== 'http',
                        sniffing: { enable: true },
                      },
                    ])
                  }
                >
                  <Plus className="h-3 w-3" /> {proto.toUpperCase()}
                </Button>
              ))}
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setInbounds([
                    ...inbounds,
                    {
                      tag: `egress-in-${inbounds.length + 1}`,
                      protocol: 'cluster',
                      endpoint: 'egress:default',
                      networks: ['tcp', 'udp'],
                      udp: true,
                      defaultOutbound: outboundChoices.includes('direct') ? 'direct' : outboundChoices[0],
                    },
                  ])
                }
              >
                <Plus className="h-3 w-3" /> {zh ? '集群出口入站' : 'Cluster Egress'}
              </Button>
            </div>
          </div>

          {inbounds.length === 0 ? (
            <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
              {zh ? '至少需要配置 1 个入站（本地 mixed/socks5/http 或集群 cluster/transport 落地入站）。' : 'At least one inbound is required.'}
            </div>
          ) : (
            <div className="space-y-3">
              {inbounds.map((ib, idx) => {
                const proto = ib.protocol || 'mixed'
                const isTunnel = proto === 'cluster' || proto === 'transport'
                const isHttpOnly = proto === 'http'
                const sniffOn = Boolean(ib.sniffing?.enable)
                const nets = (ib.networks && ib.networks.length > 0 ? ib.networks : ['tcp', 'udp']) as ('tcp' | 'udp')[]
                return (
                  <div key={idx} className="nx-subtle space-y-3 rounded-xl p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone={isTunnel ? 'info' : 'ok'}>{proto.toUpperCase()}</Badge>
                        <input
                          type="text"
                          value={ib.tag || ''}
                          onChange={(e) => updateInbound(idx, { tag: e.target.value })}
                          placeholder="mixed-in"
                          className="nx-input nx-mono w-36 rounded-md px-2 py-1 text-[12px]"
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
                            const nextProto = e.target.value as ProxyInboundConfig['protocol']
                            const nextIsTunnel = nextProto === 'cluster' || nextProto === 'transport'
                            updateInbound(idx, {
                              protocol: nextProto,
                              listen: nextIsTunnel ? undefined : ib.listen || '127.0.0.1:5210',
                              endpoint: nextIsTunnel ? ib.endpoint || 'egress:default' : undefined,
                              udp: nextProto !== 'http',
                            })
                          }}
                          className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                        >
                          <option value="mixed">mixed (SOCKS5 + HTTP)</option>
                          <option value="socks5">socks5</option>
                          <option value="http">http</option>
                          <option value="cluster">cluster ({zh ? '集群出口广播' : 'Cluster Egress'})</option>
                          <option value="transport">transport ({zh ? '实例隧道后端' : 'Local Transport'})</option>
                        </select>
                      </div>

                      {isTunnel ? (
                        <div>
                          <label className="nx-label mb-1 block">{zh ? '广播端点 (endpoint)' : 'Logical Endpoint'}</label>
                          <input
                            type="text"
                            value={ib.endpoint || ''}
                            onChange={(e) => updateInbound(idx, { endpoint: e.target.value })}
                            placeholder="egress:hk"
                            className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="nx-label mb-1 block">{zh ? '监听地址 (listen)' : 'Listen host:port'}</label>
                          <input
                            type="text"
                            value={ib.listen || ''}
                            onChange={(e) => updateInbound(idx, { listen: e.target.value })}
                            placeholder="127.0.0.1:5210"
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
                          <option value="">{zh ? '继承路由默认' : 'Inherit routing default'}</option>
                          {outboundChoices.map((t) => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {isTunnel ? (
                      <>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '允许协议 (networks)' : 'Networks'}</label>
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
                                        : 'border-[var(--border)] text-[var(--fg-muted)]',
                                    )}
                                  >
                                    {nw}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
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
                                <option key={t.name} value={t.name}>{t.name}</option>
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
                      </>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '认证用户名 (可选)' : 'Auth User'}</label>
                            <input
                              type="text"
                              value={ib.auth?.username || ''}
                              onChange={(e) => {
                                const username = e.target.value
                                const password = ib.auth?.password || ''
                                updateInbound(idx, { auth: username || password ? { username, password } : undefined })
                              }}
                              placeholder={zh ? '留空免认证' : 'No auth if empty'}
                              className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                            />
                          </div>
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '认证密码 (可选)' : 'Auth Password'}</label>
                            <input
                              type="text"
                              value={ib.auth?.password || ''}
                              onChange={(e) => {
                                const password = e.target.value
                                const username = ib.auth?.username || ''
                                updateInbound(idx, { auth: username || password ? { username, password } : undefined })
                              }}
                              placeholder={zh ? '留空免认证' : 'No auth if empty'}
                              className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                            />
                          </div>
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

                        <div className="flex flex-wrap items-center gap-4 text-[12px]">
                          <label className={cn('flex items-center gap-1.5', isHttpOnly ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
                            <input
                              type="checkbox"
                              disabled={isHttpOnly}
                              checked={!isHttpOnly && ib.udp !== false}
                              onChange={(e) => updateInbound(idx, { udp: e.target.checked })}
                            />
                            <span>{zh ? '允许 SOCKS5 UDP 转发' : 'SOCKS5 UDP Associate'}</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={sniffOn}
                              onChange={(e) =>
                                updateInbound(idx, {
                                  sniffing: e.target.checked ? { enable: true, routeOnly: ib.sniffing?.routeOnly } : undefined,
                                })
                              }
                            />
                            <span>{zh ? '流量嗅探 (TLS SNI / HTTP Host)' : 'Sniffing (SNI / Host)'}</span>
                          </label>
                          <label className={cn('flex items-center gap-1.5', !sniffOn ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
                            <input
                              type="checkbox"
                              disabled={!sniffOn}
                              checked={sniffOn && Boolean(ib.sniffing?.routeOnly)}
                              onChange={(e) => updateInbound(idx, { sniffing: { enable: true, routeOnly: e.target.checked || undefined } })}
                            />
                            <span>{zh ? '仅用于分流 (routeOnly)' : 'Route Only'}</span>
                          </label>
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

      {/* SECTION: OUTBOUNDS */}
      {section === 'outbounds' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold">
              {zh ? `代理出站 (${outbounds.length})` : `Proxy Outbounds (${outbounds.length})`}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setOutbounds([
                    ...outbounds,
                    {
                      tag: `egress-${outbounds.length + 1}`,
                      protocol: 'cluster',
                      target: liveExportTargets[0] || 'egress:default',
                      mode: 'auto',
                    },
                  ])
                }
              >
                <Plus className="h-3 w-3" /> {zh ? '集群出口' : 'Cluster'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setOutbounds([
                    ...outbounds,
                    { tag: outbounds.some((o) => o.tag === 'direct') ? `direct-${outbounds.length + 1}` : 'direct', protocol: 'direct', blockPrivate: true },
                  ])
                }
              >
                <Plus className="h-3 w-3" /> {zh ? '直连 (direct)' : 'Direct'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setOutbounds([
                    ...outbounds,
                    { tag: outbounds.some((o) => o.tag === 'block') ? `block-${outbounds.length + 1}` : 'block', protocol: 'block' },
                  ])
                }
              >
                <Plus className="h-3 w-3" /> {zh ? '拦截 (block)' : 'Block'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setOutbounds([
                    ...outbounds,
                    { tag: `via-tr-${outbounds.length + 1}`, protocol: 'transport', backend: transports[0]?.name || '' },
                  ])
                }
              >
                <Plus className="h-3 w-3" /> {zh ? '传输后端' : 'Transport'}
              </Button>
            </div>
          </div>

          {outbounds.length === 0 ? (
            <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
              {zh ? '至少需要显式声明 1 个代理出站（如 direct / cluster / block）。' : 'At least one explicit outbound must be declared.'}
            </div>
          ) : (
            <div className="space-y-3">
              {outbounds.map((ob, idx) => {
                const proto = ob.protocol || 'direct'
                const isCluster = proto === 'cluster'
                const isTransport = proto === 'transport'
                const isDirect = proto === 'direct'
                return (
                  <div key={idx} className="nx-subtle space-y-3 rounded-xl p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone={isCluster ? 'info' : proto === 'block' ? 'err' : 'neutral'}>
                          {proto.toUpperCase()}
                        </Badge>
                        <input
                          type="text"
                          value={ob.tag || ''}
                          onChange={(e) => updateOutbound(idx, { tag: e.target.value })}
                          placeholder="out-tag"
                          className="nx-input nx-mono w-36 rounded-md px-2 py-1 text-[12px]"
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
                          onChange={(e) => updateOutbound(idx, { protocol: e.target.value as ProxyOutboundConfig['protocol'] })}
                          className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                        >
                          <option value="cluster">cluster ({zh ? '集群逻辑出口' : 'Cluster Egress'})</option>
                          <option value="direct">direct ({zh ? '本机直连' : 'Direct'})</option>
                          <option value="block">block ({zh ? '拦截丢弃' : 'Block'})</option>
                          <option value="transport">transport ({zh ? '实例传输后端' : 'Local Transport'})</option>
                        </select>
                      </div>

                      {isCluster && (
                        <>
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '集群目标 (target)' : 'Cluster Target'}</label>
                            <input
                              type="text"
                              value={ob.target || ''}
                              onChange={(e) => updateOutbound(idx, { target: e.target.value })}
                              placeholder="egress:hk"
                              className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="nx-label mb-1 block">{zh ? '模式 (mode)' : 'Mode'}</label>
                              <select
                                value={ob.mode || 'auto'}
                                onChange={(e) => updateOutbound(idx, { mode: e.target.value as ProxyOutboundConfig['mode'] })}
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
                              <label className="nx-label mb-1 block">{zh ? '选路 (selector)' : 'Selector'}</label>
                              <select
                                value={ob.selector || ''}
                                onChange={(e) => updateOutbound(idx, { selector: (e.target.value || undefined) as ProxyOutboundConfig['selector'] })}
                                className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                              >
                                <option value="">lowest_rtt</option>
                                <option value="lowest_rtt">lowest_rtt</option>
                                <option value="round_robin">round_robin</option>
                                <option value="weighted">weighted</option>
                                <option value="random">random</option>
                              </select>
                            </div>
                          </div>
                        </>
                      )}

                      {isTransport && (
                        <div className="sm:col-span-2">
                          <label className="nx-label mb-1 block">{zh ? '传输后端 (backend)' : 'Transport Backend'}</label>
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={ob.backend || ''}
                              onChange={(e) => updateOutbound(idx, { backend: e.target.value })}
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

                      {isDirect && (
                        <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-[12px] sm:col-span-2">
                          <input
                            type="checkbox"
                            checked={Boolean(ob.blockPrivate)}
                            onChange={(e) => updateOutbound(idx, { blockPrivate: e.target.checked })}
                          />
                          <Shield className="h-3.5 w-3.5 text-emerald-500" />
                          <span>{zh ? '拦截私网/回环与 DNS 重绑定 (blockPrivate · SSRF 防护)' : 'Block private/loopback & DNS rebinding (SSRF guard)'}</span>
                        </label>
                      )}
                    </div>

                    {isDirect && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="nx-label mb-1 block">{zh ? '允许域名白名单 (allowedDomains，可选)' : 'Allowed Domains (Optional)'}</label>
                          <input
                            type="text"
                            value={joinCsv(ob.allowedDomains)}
                            onChange={(e) => updateOutbound(idx, { allowedDomains: splitCsv(e.target.value) })}
                            placeholder="suffix:example.com, full:api.internal"
                            className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                          />
                        </div>
                        <div>
                          <label className="nx-label mb-1 block">{zh ? '禁止域名黑名单 (blockedDomains，可选)' : 'Blocked Domains (Optional)'}</label>
                          <input
                            type="text"
                            value={joinCsv(ob.blockedDomains)}
                            onChange={(e) => updateOutbound(idx, { blockedDomains: splitCsv(e.target.value) })}
                            placeholder="keyword:ads, suffix:tracker.net"
                            className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                          />
                        </div>
                      </div>
                    )}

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

                    {isCluster && (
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
          <GeoRoutingHintBar
            referencedValues={rules.flatMap((r) => [...(r.domains || []), ...(r.cidrs || [])])}
            zh={zh}
            onOpenGeoAssets={onOpenGeoAssets}
            domainDatalistId="proxy-geo-domains"
            ipDatalistId="proxy-geo-ips"
          />

          <div className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-3.5 sm:grid-cols-2">
            <div>
              <label className="nx-label mb-1 block">{zh ? '默认出站 (defaultOutbound)' : 'Default Outbound'}</label>
              <select
                value={routing.defaultOutbound || ''}
                onChange={(e) => setRouting({ ...routing, defaultOutbound: e.target.value || undefined })}
                className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
              >
                <option value="">{outboundChoices[0] ? `${outboundChoices[0]} (${zh ? '首个出站' : 'first'})` : '—'}</option>
                {outboundChoices.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="nx-label mb-1 block">{zh ? '域名解析策略 (domainStrategy)' : 'Domain Strategy'}</label>
              <select
                value={routing.domainStrategy || 'AsIs'}
                onChange={(e) =>
                  setRouting({
                    ...routing,
                    domainStrategy: (e.target.value as ProxyRoutingConfig['domainStrategy']) || 'AsIs',
                  })
                }
                className="nx-input w-full rounded-md px-2.5 py-1.5 text-[12px]"
              >
                <option value="AsIs">AsIs — {zh ? '仅按域名匹配（不触发 DNS 解析）' : 'Domain only (no DNS lookup)'}</option>
                <option value="IPOnDemand">IPOnDemand — {zh ? '遇 CIDR / geoip: 规则时按需解析 IP' : 'Resolve IP on demand for CIDR/geoip:'}</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold">
              {zh ? `分流规则 (${rules.length})` : `Routing Rules (${rules.length})`}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant="ghost"
                disabled={outboundChoices.length === 0}
                onClick={() => {
                  const directTag = outboundChoices.find((t) => t.includes('direct')) || outboundChoices[0] || ''
                  setRouting({
                    ...routing,
                    domainStrategy: routing.domainStrategy || 'IPOnDemand',
                    rules: [
                      ...rules,
                      { domains: ['geosite:cn'], outbound: directTag },
                      { cidrs: ['geoip:cn', 'geoip:private'], outbound: directTag },
                    ],
                  })
                }}
              >
                + {zh ? '国内直连 (Geo)' : 'CN Direct (Geo)'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={outboundChoices.length === 0}
                onClick={() => {
                  const blockTag = outboundChoices.find((t) => t.includes('block')) || outboundChoices[outboundChoices.length - 1] || ''
                  setRouting({
                    ...routing,
                    rules: [...rules, { domains: ['geosite:category-ads-all'], outbound: blockTag }],
                  })
                }}
              >
                + {zh ? '拦广告 (Geo)' : 'Block Ads (Geo)'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={outboundChoices.length === 0}
                onClick={() =>
                  setRouting({
                    ...routing,
                    rules: [...rules, { domains: [], outbound: outboundChoices[0] || '' }],
                  })
                }
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '添加分流规则' : 'Add Rule'}
              </Button>
            </div>
          </div>

          {rules.length === 0 ? (
            <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
              {zh ? '暂无分流规则，全部流量走默认出站。' : 'No routing rules; all traffic uses default outbound.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {rules.map((rule, idx) => {
                const ruleNets = (rule.networks || []) as ('tcp' | 'udp')[]
                const ruleProtos = (rule.protocols || []) as ('tls' | 'http')[]
                return (
                <div key={idx} className="nx-subtle space-y-2.5 rounded-xl p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[12px] font-medium">
                      <Route className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                      {zh ? `规则 #${idx + 1}` : `Rule #${idx + 1}`}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={rule.outbound || outboundChoices[0] || ''}
                        onChange={(e) => updateRule(idx, { outbound: e.target.value })}
                        className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px]"
                      >
                        {outboundChoices.map((t) => (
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
                        title={zh ? `删除规则 #${idx + 1}` : `Delete rule #${idx + 1}`}
                        aria-label={zh ? `删除规则 #${idx + 1}` : `Delete rule #${idx + 1}`}
                        onClick={() => setRouting({ ...routing, rules: rules.filter((_, i) => i !== idx) })}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '域名 / geosite:' : 'Domains / geosite:'}</label>
                      <input
                        type="text"
                        list="proxy-geo-domains"
                        value={joinCsv(rule.domains)}
                        onChange={(e) => updateRule(idx, { domains: splitCsv(e.target.value) })}
                        placeholder={zh ? '如 geosite:cn, suffix:cn' : 'e.g. geosite:cn, suffix:cn'}
                        className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 block">{zh ? 'IP / CIDR / geoip:' : 'IP / CIDR / geoip:'}</label>
                      <input
                        type="text"
                        list="proxy-geo-ips"
                        value={joinCsv(rule.cidrs)}
                        onChange={(e) => updateRule(idx, { cidrs: splitCsv(e.target.value) })}
                        placeholder={zh ? '如 geoip:cn, 10.0.0.0/8' : 'e.g. geoip:cn, 10.0.0.0/8'}
                        className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '目标端口 (可选)' : 'Ports (optional)'}</label>
                      <input
                        type="text"
                        value={joinCsv(rule.ports)}
                        onChange={(e) => updateRule(idx, { ports: splitCsv(e.target.value) })}
                        placeholder={zh ? '如 443, 8000-8080' : 'e.g. 443, 8000-8080'}
                        className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={joinCsv(rule.inbounds)}
                      onChange={(e) => updateRule(idx, { inbounds: splitCsv(e.target.value) })}
                      placeholder={zh ? '来源入站 tag (可选，逗号分隔)' : 'inbounds tags (optional)'}
                      className="nx-input nx-mono min-w-[180px] flex-1 rounded-md px-2.5 py-1 text-[11.5px]"
                    />
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] text-[var(--fg-muted)]">{zh ? '传输:' : 'Net:'}</span>
                      {(['tcp', 'udp'] as const).map((nw) => {
                        const on = ruleNets.includes(nw)
                        return (
                          <button
                            key={nw}
                            type="button"
                            onClick={() => {
                              const next = on ? ruleNets.filter((x) => x !== nw) : [...ruleNets, nw]
                              updateRule(idx, { networks: next.length > 0 ? next : undefined })
                            }}
                            className={cn(
                              'cursor-pointer rounded border px-1.5 py-0.5 text-[10.5px] uppercase',
                              on ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]' : 'border-[var(--border)] text-[var(--fg-muted)]',
                            )}
                          >
                            {nw}
                          </button>
                        )
                      })}
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] text-[var(--fg-muted)]">{zh ? '嗅探:' : 'Proto:'}</span>
                      {(['tls', 'http'] as const).map((pr) => {
                        const on = ruleProtos.includes(pr)
                        return (
                          <button
                            key={pr}
                            type="button"
                            onClick={() => {
                              const next = on ? ruleProtos.filter((x) => x !== pr) : [...ruleProtos, pr]
                              updateRule(idx, { protocols: next.length > 0 ? next : undefined })
                            }}
                            className={cn(
                              'cursor-pointer rounded border px-1.5 py-0.5 text-[10.5px] uppercase',
                              on ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]' : 'border-[var(--border)] text-[var(--fg-muted)]',
                            )}
                          >
                            {pr}
                          </button>
                        )
                      })}
                    </div>
                  </div>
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
                  placeholder="logs/proxy.log"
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
