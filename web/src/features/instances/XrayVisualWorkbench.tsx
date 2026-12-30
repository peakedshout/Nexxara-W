import { useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, Cpu, Link2, Plus, Route, SlidersHorizontal, Trash2 } from 'lucide-react'
import { Badge, Button, CopyButton, HelpTip } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import {
  buildInboundShareURI,
  defaultInboundByProtocol,
  defaultOutboundByProtocol,
  genUUID,
  summarizeStreamBadges,
  type AnyObj,
} from '../../lib/xraySchemas'
import { BufferedCsvInput } from './drawers/shared'
import { GeoRoutingHintBar } from './GeoAssetsPanel'
import { suggestNextInstancePort, type ParsedService, type RuleItem } from './instancePresets'
import { TransportsSection } from './TransportsSection'
import { XrayDnsSection, XrayPolicySection } from './XrayAdvancedSections'

export interface XrayVisualWorkbenchProps {
  parsedDoc: ParsedService
  zh: boolean
  mutateVisualDoc: (mutator: (doc: ParsedService) => void) => void
  onEditInbound: (idx: number) => void
  onEditOutbound: (idx: number) => void
  onOpenGeoAssets?: () => void
}

type VisualSection = 'inbounds' | 'outbounds' | 'routing' | 'transports' | 'dns' | 'basic'

export function XrayVisualWorkbench({
  parsedDoc,
  zh,
  mutateVisualDoc,
  onEditInbound,
  onEditOutbound,
  onOpenGeoAssets,
}: XrayVisualWorkbenchProps) {
  const [visualSection, setVisualSection] = useState<VisualSection>('inbounds')
  const [expandedRuleIdx, setExpandedRuleIdx] = useState<number | null>(null)

  const transports = parsedDoc.transports || []
  const inbounds = parsedDoc.inbounds || []
  const outbounds = parsedDoc.outbounds || []
  const rules = (parsedDoc.routing?.rules || []) as RuleItem[]
  const balancers = ((parsedDoc.routing as AnyObj | undefined)?.balancers as AnyObj[] | undefined) || []
  const observatory = (parsedDoc.xray?.observatory as AnyObj | undefined) || null
  const outboundTags = outbounds.map((o) => String(o.tag || '')).filter(Boolean)
  const balancerTags = balancers.map((b) => String(b.tag || '')).filter(Boolean)

  const addPresetRule = (kind: 'private_block' | 'ads_block' | 'bt_block' | 'cn_direct') => {
    const directTag = outboundTags.find((t) => t.includes('direct')) || outboundTags[0] || 'direct'
    const blockTag = outboundTags.find((t) => t.includes('block')) || outboundTags[outboundTags.length - 1] || 'block'
    const rule: RuleItem =
      kind === 'private_block'
        ? { type: 'field', ip: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'], outboundTag: blockTag }
        : kind === 'ads_block'
          ? { type: 'field', domain: ['geosite:category-ads-all'], outboundTag: blockTag }
          : kind === 'bt_block'
            ? { type: 'field', protocol: ['bittorrent'], outboundTag: blockTag }
            : { type: 'field', domain: ['geosite:cn'], ip: ['geoip:cn'], outboundTag: directTag }
    mutateVisualDoc((d) => {
      const list = [...(d.routing?.rules || []), rule]
      d.routing = { ...(d.routing || {}), domainStrategy: d.routing?.domainStrategy || 'IPIfNonMatch', rules: list }
    })
  }

  const moveRule = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir
    if (nextIdx < 0 || nextIdx >= rules.length) return
    mutateVisualDoc((d) => {
      const list = [...(d.routing?.rules || [])]
      const [item] = list.splice(idx, 1)
      list.splice(nextIdx, 0, item)
      d.routing = { ...(d.routing || {}), rules: list }
    })
  }

  const moveOutbound = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir
    if (nextIdx < 0 || nextIdx >= outbounds.length) return
    mutateVisualDoc((d) => {
      const list = [...(d.outbounds || [])]
      const [item] = list.splice(idx, 1)
      list.splice(nextIdx, 0, item)
      d.outbounds = list
    })
  }

  const addInboundProtocol = (proto: string, clusterBus = false) => {
    const nextIdx = inbounds.length
    mutateVisualDoc((d) => {
      const list = [...(d.inbounds || [])]
      if (clusterBus) {
        list.push({
          tag: `cluster-in-${list.length + 1}`,
          protocol: 'vless',
          settings: { clients: [{ id: genUUID() }], decryption: 'none' },
          streamSettings: {
            network: 'nexxara',
            nexxaraSettings: { backend: 'cluster', endpoint: 'egress:default' },
          },
        })
      } else {
        const nextPort = suggestNextInstancePort(list.map((ib) => Number(ib.port || 0)))
        list.push(defaultInboundByProtocol(proto, `${proto}-${list.length + 1}`, nextPort))
      }
      d.inbounds = list
    })
    onEditInbound(nextIdx)
  }

  const addOutboundProtocol = (proto: string, clusterBus = false) => {
    const nextIdx = outbounds.length
    mutateVisualDoc((d) => {
      const list = [...(d.outbounds || [])]
      if (clusterBus) {
        list.push({
          tag: `cluster-out-${list.length + 1}`,
          protocol: 'vless',
          settings: { vnext: [{ address: 'nexxara.local', port: 1, users: [{ id: genUUID(), encryption: 'none' }] }] },
          streamSettings: {
            network: 'nexxara',
            nexxaraSettings: { backend: 'cluster', target: 'egress:default', mode: 'auto', selector: 'lowest_rtt' },
          },
        })
      } else {
        const prefix = proto === 'freedom' ? 'direct' : proto === 'blackhole' ? 'block' : proto
        list.push(defaultOutboundByProtocol(proto, `${prefix}-${list.length + 1}`))
      }
      d.outbounds = list
    })
    onEditOutbound(nextIdx)
  }

  const patchRule = (idx: number, fn: (rule: RuleItem) => void) => {
    mutateVisualDoc((d) => {
      const list = [...((d.routing?.rules || []) as RuleItem[])]
      const next = { ...list[idx] }
      fn(next)
      list[idx] = next
      d.routing = { ...(d.routing || {}), rules: list }
    })
  }

  const displayHost = typeof window !== 'undefined' && window.location.hostname ? window.location.hostname : '127.0.0.1'

  return (
    <div className="space-y-5">
      {/* Header Banner (consistent with ProxyVisualEditor & ForwardVisualEditor) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/25 bg-violet-500/8 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Cpu className="h-4 w-4 text-violet-400" />
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold">
              <span>{zh ? 'Xray 代理引擎 (engine: xray)' : 'Xray Core Engine (engine: xray)'}</span>
              <Badge tone="neutral">Xray</Badge>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
              {zh
                ? '统一顶层 inbounds / outbounds / routing 管道，支持 VLESS / VMess / Trojan / Shadowsocks / WireGuard、TLS 证书与指纹、REALITY、负载均衡与 DNS。'
                : 'Unified top-level inbounds / outbounds / routing pipeline supporting VLESS, VMess, Trojan, Shadowsocks, WireGuard, TLS/REALITY, balancers, and DNS.'}
            </p>
          </div>
        </div>
      </div>

      {/* External xrayFile notice */}
      {parsedDoc.xrayFile && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {zh
              ? `当前实例通过 xrayFile 引用外部配置文件（${parsedDoc.xrayFile}）。若需内联可视化编辑，请在 YAML 标签页查看或将配置迁移至本文件。`
              : `This instance references external xrayFile (${parsedDoc.xrayFile}). Inspect YAML tab or inline it for visual editing.`}
          </span>
        </div>
      )}

      {/* Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] pb-3">
        {(
          [
            ['inbounds', zh ? `入站 (${inbounds.length})` : `Inbounds (${inbounds.length})`],
            ['outbounds', zh ? `出站 (${outbounds.length})` : `Outbounds (${outbounds.length})`],
            ['routing', zh ? `路由 (${rules.length})` : `Routing (${rules.length})`],
            ['transports', zh ? `传输隧道 (${transports.length})` : `Tunnels (${transports.length})`],
            ['dns', 'DNS / FakeDNS'],
            ['basic', zh ? '基础与日志' : 'General'],
          ] as const
        ).map(([secId, label]) => (
          <button
            key={secId}
            type="button"
            onClick={() => setVisualSection(secId)}
            className={cn(
              'cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-medium transition',
              visualSection === secId
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--subtle)] text-[var(--fg-secondary)] hover:text-[var(--fg)]',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {/* SECTION: INBOUNDS */}
      {visualSection === 'inbounds' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold">
              {zh ? `入站入口 (${inbounds.length})` : `Inbounds (${inbounds.length})`}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {(['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http', 'dokodemo-door', 'wireguard'] as const).map((p) => (
                <Button key={p} size="sm" variant="secondary" onClick={() => addInboundProtocol(p)}>
                  <Plus className="h-3 w-3" /> {p === 'dokodemo-door' ? 'Dokodemo' : p.toUpperCase()}
                </Button>
              ))}
              <Button size="sm" variant="secondary" onClick={() => addInboundProtocol('vless', true)}>
                <Plus className="h-3 w-3" /> {zh ? '集群出口入站' : 'Cluster In'}
              </Button>
            </div>
          </div>

          {inbounds.length === 0 ? (
            <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
              {zh ? '暂无入站监听，点击上方协议按钮即可添加并配置。' : 'No inbounds configured.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {inbounds.map((ib, idx) => {
                const proto = String(ib.protocol || 'socks').toLowerCase()
                const streamBadges = summarizeStreamBadges(ib)
                const clients = ((ib.settings as AnyObj | undefined)?.clients as AnyObj[] | undefined) || []
                const listenDesc = ib.port
                  ? `${String(ib.listen || '0.0.0.0')}:${String(ib.port)}`
                  : String(((ib.streamSettings as AnyObj | undefined)?.nexxaraSettings as AnyObj | undefined)?.endpoint || 'transport')
                const canShare = Boolean(ib.port) && ['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http'].includes(proto)
                return (
                  <div key={idx} className="nx-subtle flex items-center justify-between gap-3 rounded-xl px-3.5 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="ok">{proto.toUpperCase()}</Badge>
                        <span className="nx-mono truncate text-[13px] font-medium">{String(ib.tag || `in-${idx + 1}`)}</span>
                        {streamBadges.map((b) => (
                          <Badge key={b} tone="neutral" className="text-[10px]">{b}</Badge>
                        ))}
                      </div>
                      <div className="nx-mono mt-1.5 truncate text-[11.5px] text-[var(--fg-muted)]">
                        {listenDesc}
                        {clients.length > 0 ? ` · ${clients.length} ${zh ? '用户' : 'clients'}` : ''}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {canShare && (
                        <CopyButton text={buildInboundShareURI(ib, displayHost)} label={zh ? '链接' : 'URI'} />
                      )}
                      <Button size="sm" variant="secondary" onClick={() => onEditInbound(idx)}>
                        <SlidersHorizontal className="h-3 w-3" />
                        {zh ? '详细配置' : 'Configure'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          mutateVisualDoc((d) => {
                            d.inbounds = (d.inbounds || []).filter((_, i) => i !== idx)
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION: OUTBOUNDS */}
      {visualSection === 'outbounds' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-semibold">
                {zh ? `出站目标 (${outbounds.length})` : `Outbounds (${outbounds.length})`}
              </h3>
              <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                {zh ? 'Xray 默认将未命中路由规则的流量发往第一个出站（#1 默认出站），可通过 ↑/↓ 调整优先级。' : 'Unmatched traffic falls through to the first outbound (#1 Default).'}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="primary" onClick={() => addOutboundProtocol('vless')}>
                <Link2 className="h-3 w-3" /> {zh ? '添加 / 导入 URI' : 'Add / Import URI'}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => addOutboundProtocol('vless', true)}>
                <Plus className="h-3 w-3" /> {zh ? '集群出口' : 'Cluster'}
              </Button>
              {(['vmess', 'trojan', 'shadowsocks', 'wireguard', 'socks', 'freedom', 'blackhole', 'dns'] as const).map((p) => (
                <Button key={p} size="sm" variant="secondary" onClick={() => addOutboundProtocol(p)}>
                  <Plus className="h-3 w-3" /> {p === 'freedom' ? (zh ? '直连' : 'Direct') : p === 'blackhole' ? (zh ? '拦截' : 'Block') : p.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {outbounds.map((ob, idx) => {
              const proto = String(ob.protocol || 'freedom').toUpperCase()
              const streamBadges = summarizeStreamBadges(ob)
              const st = (ob.settings || {}) as AnyObj
              const vnext0 = ((st.vnext as AnyObj[] | undefined) || [])[0]
              const srv0 = ((st.servers as AnyObj[] | undefined) || [])[0]
              const nx = ((ob.streamSettings as AnyObj | undefined)?.nexxaraSettings as AnyObj | undefined)
              const targetDesc = nx?.target
                ? `→ ${String(nx.target)} (${String(nx.mode || 'auto')})`
                : vnext0?.address
                  ? `${String(vnext0.address)}:${String(vnext0.port || 443)}`
                  : srv0?.address
                    ? `${String(srv0.address)}:${String(srv0.port || 443)}`
                    : proto === 'BLACKHOLE'
                      ? zh ? '丢弃匹配流量' : 'Drop traffic'
                      : proto === 'DNS'
                        ? zh ? '拦截并转发 DNS 查询' : 'DNS outbound'
                        : zh ? '直接出站访问' : 'Direct outbound'
              return (
                <div key={idx} className="nx-subtle flex items-center justify-between gap-3 rounded-xl px-3.5 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {idx === 0 && <Badge tone="ok">{zh ? '默认' : 'Default'}</Badge>}
                      <Badge tone={proto === 'BLACKHOLE' ? 'err' : 'neutral'}>{proto}</Badge>
                      <span className="nx-mono truncate text-[13px] font-medium">{String(ob.tag || `out-${idx + 1}`)}</span>
                      {streamBadges.map((b) => (
                        <Badge key={b} tone="neutral" className="text-[10px]">{b}</Badge>
                      ))}
                    </div>
                    <div className="nx-mono mt-1.5 truncate text-[11.5px] text-[var(--fg-muted)]">{targetDesc}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveOutbound(idx, -1)}
                      title={zh ? '上移' : 'Move up'}
                      className="cursor-pointer p-1 text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === outbounds.length - 1}
                      onClick={() => moveOutbound(idx, 1)}
                      title={zh ? '下移' : 'Move down'}
                      className="cursor-pointer p-1 text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <Button size="sm" variant="secondary" onClick={() => onEditOutbound(idx)}>
                      <SlidersHorizontal className="h-3 w-3" />
                      {zh ? '详细配置' : 'Configure'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        mutateVisualDoc((d) => {
                          d.outbounds = (d.outbounds || []).filter((_, i) => i !== idx)
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* SECTION: TRANSPORTS */}
      {visualSection === 'transports' && (
        <TransportsSection transports={transports} onMutate={mutateVisualDoc} zh={zh} />
      )}

      {/* SECTION: ROUTING & BALANCERS */}
      {visualSection === 'routing' && (
        <section className="space-y-4">
          <GeoRoutingHintBar
            referencedValues={rules.flatMap((r) => [...(r.domain || []), ...(r.ip || [])])}
            zh={zh}
            onOpenGeoAssets={onOpenGeoAssets}
            domainDatalistId="xray-geo-domains"
            ipDatalistId="xray-geo-ips"
          />

          <div className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-3.5 sm:grid-cols-2">
            <div>
              <label className="nx-label mb-1 flex items-center gap-1">
                <span>{zh ? '域名解析策略 (domainStrategy)' : 'Domain Strategy'}</span>
                <HelpTip term="domain_strategy" size="xs" />
              </label>
              <select
                value={String(parsedDoc.routing?.domainStrategy || 'AsIs')}
                onChange={(e) =>
                  mutateVisualDoc((d) => {
                    d.routing = { ...(d.routing || {}), domainStrategy: e.target.value }
                  })
                }
                className="nx-input w-full rounded-lg px-3 py-1.5 text-[12.5px]"
              >
                <option value="AsIs">AsIs — {zh ? '仅按域名匹配' : 'Domain only'}</option>
                <option value="IPIfNonMatch">IPIfNonMatch — {zh ? '域名未命中时解析 IP 再匹配' : 'Resolve IP if unmatched'}</option>
                <option value="IPOnDemand">IPOnDemand — {zh ? '遇到 IP 规则立即解析' : 'Resolve on IP rule'}</option>
              </select>
            </div>
            <div>
              <label className="nx-label mb-1 block">{zh ? '域名匹配引擎 (domainMatcher)' : 'Domain Matcher'}</label>
              <select
                value={String(parsedDoc.routing?.domainMatcher || 'hybrid')}
                onChange={(e) =>
                  mutateVisualDoc((d) => {
                    d.routing = { ...(d.routing || {}), domainMatcher: e.target.value }
                  })
                }
                className="nx-input w-full rounded-lg px-3 py-1.5 text-[12.5px]"
              >
                <option value="hybrid">hybrid ({zh ? '推荐，高速低内存' : 'Recommended'})</option>
                <option value="linear">linear</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold">
              {zh ? `分流规则 (${rules.length})` : `Routing Rules (${rules.length})`}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => addPresetRule('private_block')}>+ {zh ? '拦局域网' : 'Block LAN'}</Button>
              <Button size="sm" variant="ghost" onClick={() => addPresetRule('ads_block')}>+ {zh ? '拦广告 (Geo)' : 'Block Ads (Geo)'}</Button>
              <Button size="sm" variant="ghost" onClick={() => addPresetRule('bt_block')}>+ {zh ? '拦 BT' : 'Block BT'}</Button>
              <Button size="sm" variant="ghost" onClick={() => addPresetRule('cn_direct')}>+ {zh ? '国内直连 (Geo)' : 'CN Direct (Geo)'}</Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  mutateVisualDoc((d) => {
                    const list = [...(d.routing?.rules || [])]
                    list.push({ type: 'field', outboundTag: outboundTags[0] || 'direct' })
                    d.routing = { ...(d.routing || {}), domainStrategy: d.routing?.domainStrategy || 'AsIs', rules: list }
                  })
                }
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '添加分流规则' : 'Add Rule'}
              </Button>
            </div>
          </div>

          <div className="space-y-2.5">
            {rules.map((r, idx) => {
              const usesBalancer = Boolean(r.balancerTag)
              const targetVal = usesBalancer ? `bal:${String(r.balancerTag)}` : `out:${String(r.outboundTag || '')}`
              const unknownOutbound = !usesBalancer && Boolean(r.outboundTag) && !outboundTags.includes(String(r.outboundTag))
              const unknownBalancer = usesBalancer && !balancerTags.includes(String(r.balancerTag))
              const isExpanded = expandedRuleIdx === idx || Boolean(r.port || r.sourcePort || r.network || (r.source as string[] | undefined)?.length || (r.user as string[] | undefined)?.length || r.ruleTag)

              return (
                <div key={idx} className="nx-subtle space-y-2.5 rounded-xl p-3">
                  {/* Rule Header (aligned with ProxyVisualEditor 2-row card pattern) */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[12px] font-medium">
                      <Route className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                      {zh ? `规则 #${idx + 1}` : `Rule #${idx + 1}`}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={targetVal}
                        onChange={(e) => {
                          const raw = e.target.value
                          patchRule(idx, (next) => {
                            if (raw.startsWith('bal:')) {
                              delete next.outboundTag
                              next.balancerTag = raw.slice(4)
                            } else {
                              delete next.balancerTag
                              next.outboundTag = raw.slice(4)
                            }
                          })
                        }}
                        className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px]"
                      >
                        {unknownOutbound && <option value={`out:${String(r.outboundTag)}`}>→ {String(r.outboundTag)} (missing)</option>}
                        {outboundTags.map((tag) => <option key={`out:${tag}`} value={`out:${tag}`}>→ {tag}</option>)}
                        {unknownBalancer && <option value={`bal:${String(r.balancerTag)}`}>⚖ {String(r.balancerTag)} (missing)</option>}
                        {balancerTags.map((tag) => <option key={`bal:${tag}`} value={`bal:${tag}`}>⚖ {tag}</option>)}
                      </select>
                      <button
                        type="button"
                        onClick={() => setExpandedRuleIdx(expandedRuleIdx === idx ? null : idx)}
                        className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] text-sky-500 hover:underline dark:text-sky-400"
                      >
                        {isExpanded ? (zh ? '收起条件' : 'Less') : (zh ? '+ 更多条件' : '+ More')}
                      </button>
                      <button type="button" onClick={() => moveRule(idx, -1)} title={zh ? '上移' : 'Move up'} aria-label={zh ? '上移' : 'Move up'} className="cursor-pointer p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]">
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button type="button" onClick={() => moveRule(idx, 1)} title={zh ? '下移' : 'Move down'} aria-label={zh ? '下移' : 'Move down'} className="cursor-pointer p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]">
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title={zh ? `删除规则 #${idx + 1}` : `Delete rule #${idx + 1}`}
                        aria-label={zh ? `删除规则 #${idx + 1}` : `Delete rule #${idx + 1}`}
                        onClick={() =>
                          mutateVisualDoc((d) => {
                            d.routing = { ...(d.routing || {}), rules: (d.routing?.rules || []).filter((_, i) => i !== idx) }
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    </div>
                  </div>

                  {/* Primary Labeled Matchers */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '域名 / geosite:' : 'Domain / geosite:'}</label>
                      <BufferedCsvInput
                        value={r.domain || []}
                        onCommit={(arr) => patchRule(idx, (next) => { if (arr.length) next.domain = arr; else delete next.domain })}
                        placeholder={zh ? '如 geosite:cn, domain:google.com' : 'e.g. geosite:cn, domain:a.com'}
                        list="xray-geo-domains"
                        className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 block">{zh ? 'IP / CIDR / geoip:' : 'IP / CIDR / geoip:'}</label>
                      <BufferedCsvInput
                        value={r.ip || []}
                        onCommit={(arr) => patchRule(idx, (next) => { if (arr.length) next.ip = arr; else delete next.ip })}
                        placeholder={zh ? '如 geoip:cn, 10.0.0.0/8' : 'e.g. geoip:cn, 10.0.0.0/8'}
                        list="xray-geo-ips"
                        className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '嗅探协议 (protocol)' : 'Protocol'}</label>
                      <BufferedCsvInput
                        value={r.protocol || []}
                        onCommit={(arr) => patchRule(idx, (next) => { if (arr.length) next.protocol = arr; else delete next.protocol })}
                        placeholder={zh ? '如 http, tls, bittorrent' : 'e.g. http, tls, bittorrent'}
                        className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                      />
                    </div>
                  </div>

                  {/* Secondary Row (inboundTag always visible + optional advanced matchers) */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <div className={isExpanded ? 'sm:col-span-4' : 'sm:col-span-12'}>
                      <BufferedCsvInput
                        value={r.inboundTag || []}
                        onCommit={(arr) => patchRule(idx, (next) => { if (arr.length) next.inboundTag = arr; else delete next.inboundTag })}
                        placeholder={zh ? '来源入站 tag (可选，逗号分隔)' : 'inboundTag (optional)'}
                        className="nx-input nx-mono w-full rounded-md px-2.5 py-1 text-[11.5px]"
                      />
                    </div>
                    {isExpanded && (
                      <>
                        <input
                          type="text"
                          value={String(r.port || '')}
                          onChange={(e) => patchRule(idx, (next) => { if (e.target.value.trim()) next.port = e.target.value.trim(); else delete next.port })}
                          placeholder={zh ? '目标端口 (80,443)' : 'port (80,443)'}
                          className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px] sm:col-span-2"
                        />
                        <select
                          value={String(r.network || '')}
                          onChange={(e) => patchRule(idx, (next) => { if (e.target.value) next.network = e.target.value; else delete next.network })}
                          className="nx-input rounded-md px-2 py-1 text-[11.5px] sm:col-span-2"
                        >
                          <option value="">{zh ? '网络: 全部' : 'network: any'}</option>
                          <option value="tcp">tcp</option>
                          <option value="udp">udp</option>
                          <option value="tcp,udp">tcp,udp</option>
                        </select>
                        <div className="sm:col-span-2">
                          <BufferedCsvInput
                            value={(r.source as string[] | undefined) || []}
                            onCommit={(arr) => patchRule(idx, (next) => { if (arr.length) next.source = arr; else delete next.source })}
                            placeholder={zh ? '来源 IP' : 'source IP'}
                            className="nx-input nx-mono w-full rounded-md px-2 py-1 text-[11.5px]"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <BufferedCsvInput
                            value={(r.user as string[] | undefined) || []}
                            onCommit={(arr) => patchRule(idx, (next) => { if (arr.length) next.user = arr; else delete next.user })}
                            placeholder={zh ? '用户 email' : 'user email'}
                            className="nx-input nx-mono w-full rounded-md px-2 py-1 text-[11.5px]"
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Load Balancers (routing.balancers) */}
          <div className="space-y-2.5 border-t border-[var(--border)] pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold">
                {zh ? `负载均衡器 (${balancers.length})` : `Balancers (${balancers.length})`}
              </h3>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  mutateVisualDoc((d) => {
                    const cur = Array.isArray((d.routing as AnyObj | undefined)?.balancers) ? [...((d.routing as AnyObj).balancers as AnyObj[])] : []
                    cur.push({ tag: `balancer-${cur.length + 1}`, selector: [outboundTags[0] || 'proxy'], strategy: { type: 'random' } })
                    d.routing = { ...(d.routing || {}), balancers: cur }
                  })
                }
              >
                <Plus className="h-3 w-3" /> {zh ? '新增均衡器' : 'Add Balancer'}
              </Button>
            </div>
            {balancers.map((bal, bIdx) => (
              <div key={bIdx} className="nx-subtle grid grid-cols-1 gap-2 rounded-xl p-3 sm:grid-cols-12">
                <input
                  type="text"
                  value={String(bal.tag || '')}
                  onChange={(e) =>
                    mutateVisualDoc((d) => {
                      const cur = [...balancers]
                      cur[bIdx] = { ...cur[bIdx], tag: e.target.value }
                      d.routing = { ...(d.routing || {}), balancers: cur }
                    })
                  }
                  placeholder="balancer tag"
                  className="nx-input nx-mono rounded-md px-2 py-1.5 text-[11.5px] sm:col-span-2"
                />
                <div className="sm:col-span-4">
                  <BufferedCsvInput
                    value={(bal.selector as string[] | undefined) || []}
                    onCommit={(arr) =>
                      mutateVisualDoc((d) => {
                        const cur = [...balancers]
                        cur[bIdx] = { ...cur[bIdx], selector: arr }
                        d.routing = { ...(d.routing || {}), balancers: cur }
                      })
                    }
                    placeholder={zh ? '出站 tag 前缀 (逗号分隔)' : 'selector prefixes'}
                    className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[11.5px]"
                  />
                </div>
                <select
                  value={String((bal.strategy as AnyObj | undefined)?.type || 'random')}
                  onChange={(e) =>
                    mutateVisualDoc((d) => {
                      const cur = [...balancers]
                      cur[bIdx] = { ...cur[bIdx], strategy: { type: e.target.value } }
                      d.routing = { ...(d.routing || {}), balancers: cur }
                    })
                  }
                  className="nx-input rounded-md px-2 py-1.5 text-[11.5px] sm:col-span-3"
                >
                  <option value="random">random</option>
                  <option value="roundRobin">roundRobin</option>
                  <option value="leastPing">leastPing ({zh ? '需 Observatory' : 'Observatory'})</option>
                  <option value="leastLoad">leastLoad ({zh ? '需 Observatory' : 'Observatory'})</option>
                </select>
                <select
                  value={String(bal.fallbackTag || '')}
                  onChange={(e) =>
                    mutateVisualDoc((d) => {
                      const cur = [...balancers]
                      const next = { ...cur[bIdx] }
                      if (e.target.value) next.fallbackTag = e.target.value
                      else delete next.fallbackTag
                      cur[bIdx] = next
                      d.routing = { ...(d.routing || {}), balancers: cur }
                    })
                  }
                  className="nx-input nx-mono rounded-md px-2 py-1.5 text-[11.5px] sm:col-span-2"
                >
                  <option value="">{zh ? '无回退' : 'No fallback'}</option>
                  {outboundTags.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    mutateVisualDoc((d) => {
                      const cur = balancers.filter((_, i) => i !== bIdx)
                      const nextR = { ...(d.routing || {}) }
                      if (cur.length) (nextR as AnyObj).balancers = cur
                      else delete (nextR as AnyObj).balancers
                      d.routing = nextR
                    })
                  }
                  className="flex cursor-pointer items-center justify-end text-red-500 sm:col-span-1"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}

            {/* Observatory (Health Probe for leastPing / leastLoad) */}
            <div className="nx-subtle space-y-2.5 rounded-xl p-3.5">
              <label className="flex cursor-pointer items-center justify-between text-[12px] font-medium">
                <span>{zh ? '连接观测与测速探针 (Observatory)' : 'Connection Observatory'}</span>
                <input
                  type="checkbox"
                  checked={Boolean(observatory)}
                  onChange={(e) =>
                    mutateVisualDoc((d) => {
                      const nextX = { ...(d.xray || {}) }
                      if (e.target.checked) {
                        nextX.observatory = {
                          subjectSelector: [outboundTags[0] || 'proxy'],
                          probeUrl: 'https://www.gstatic.com/generate_204',
                          probeInterval: '1m',
                          enableConcurrency: true,
                        }
                      } else {
                        delete nextX.observatory
                      }
                      d.xray = Object.keys(nextX).length ? nextX : undefined
                    })
                  }
                />
              </label>
              {observatory && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-4">
                    <BufferedCsvInput
                      value={(observatory.subjectSelector as string[] | undefined) || []}
                      onCommit={(arr) =>
                        mutateVisualDoc((d) => {
                          d.xray = { ...(d.xray || {}), observatory: { ...observatory, subjectSelector: arr } }
                        })
                      }
                      placeholder="subjectSelector"
                      className="nx-input nx-mono w-full rounded-md px-2 py-1 text-[11.5px]"
                    />
                  </div>
                  <input
                    type="text"
                    value={String(observatory.probeUrl || '')}
                    onChange={(e) =>
                      mutateVisualDoc((d) => {
                        d.xray = { ...(d.xray || {}), observatory: { ...observatory, probeUrl: e.target.value } }
                      })
                    }
                    placeholder="https://www.gstatic.com/generate_204"
                    className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px] sm:col-span-5"
                  />
                  <input
                    type="text"
                    value={String(observatory.probeInterval || '1m')}
                    onChange={(e) =>
                      mutateVisualDoc((d) => {
                        d.xray = { ...(d.xray || {}), observatory: { ...observatory, probeInterval: e.target.value } }
                      })
                    }
                    placeholder="1m"
                    className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px] sm:col-span-3"
                  />
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* SECTION: DNS & FAKEDNS */}
      {visualSection === 'dns' && (
        <XrayDnsSection parsedDoc={parsedDoc} zh={zh} mutateVisualDoc={mutateVisualDoc} />
      )}

      {/* SECTION: BASIC, POLICY & LOGS */}
      {visualSection === 'basic' && (
        <div className="space-y-4">
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="nx-label mb-1 block">{zh ? '实例标识 (instanceId)' : 'Instance ID'}</label>
              <input
                type="text"
                value={parsedDoc.instanceId || ''}
                onChange={(e) => mutateVisualDoc((d) => { d.instanceId = e.target.value })}
                className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
              />
            </div>
            <div>
              <label className="nx-label mb-1 block">{zh ? 'Xray 日志级别 (loglevel)' : 'Xray Log Level'}</label>
              <select
                value={String(parsedDoc.xray?.log?.loglevel || 'warning')}
                onChange={(e) => mutateVisualDoc((d) => { d.xray = { ...d.xray, log: { ...(d.xray?.log || {}), loglevel: e.target.value } } })}
                className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]"
              >
                <option value="none">none</option>
                <option value="error">error</option>
                <option value="warning">warning</option>
                <option value="info">info</option>
                <option value="debug">debug</option>
              </select>
            </div>
            <label className="nx-subtle flex cursor-pointer items-center justify-between self-end rounded-lg px-3.5 py-2.5 text-[12.5px]">
              <span>{zh ? '开机自动启用' : 'Enabled'}</span>
              <input
                type="checkbox"
                checked={Boolean(parsedDoc.enable)}
                onChange={(e) => mutateVisualDoc((d) => { d.enable = e.target.checked })}
                className="accent-zinc-900 dark:accent-zinc-100"
              />
            </label>
          </section>

          {/* Extended Xray Log Settings */}
          <section className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-4 sm:grid-cols-4">
            <div>
              <label className="nx-label mb-1 block">access log</label>
              <input
                type="text"
                value={String(parsedDoc.xray?.log?.access || '')}
                onChange={(e) =>
                  mutateVisualDoc((d) => {
                    const log = { ...(d.xray?.log || {}) }
                    if (e.target.value.trim()) log.access = e.target.value.trim()
                    else delete log.access
                    d.xray = { ...(d.xray || {}), log }
                  })
                }
                placeholder="none / logs/access.log"
                className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
              />
            </div>
            <div>
              <label className="nx-label mb-1 block">error log</label>
              <input
                type="text"
                value={String(parsedDoc.xray?.log?.error || '')}
                onChange={(e) =>
                  mutateVisualDoc((d) => {
                    const log = { ...(d.xray?.log || {}) }
                    if (e.target.value.trim()) log.error = e.target.value.trim()
                    else delete log.error
                    d.xray = { ...(d.xray || {}), log }
                  })
                }
                placeholder="none / logs/error.log"
                className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
              />
            </div>
            <div>
              <label className="nx-label mb-1 block">maskAddress</label>
              <select
                value={String(parsedDoc.xray?.log?.maskAddress || '')}
                onChange={(e) =>
                  mutateVisualDoc((d) => {
                    const log = { ...(d.xray?.log || {}) }
                    if (e.target.value) log.maskAddress = e.target.value
                    else delete log.maskAddress
                    d.xray = { ...(d.xray || {}), log }
                  })
                }
                className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]"
              >
                <option value="">{zh ? '不脱敏' : 'Off'}</option>
                <option value="quarter">quarter</option>
                <option value="half">half</option>
                <option value="full">full</option>
              </select>
            </div>
            <label className="flex cursor-pointer items-center justify-between self-end rounded-lg bg-[var(--surface)] px-3 py-2 text-[12px]">
              <span>dnsLog</span>
              <input
                type="checkbox"
                checked={Boolean(parsedDoc.xray?.log?.dnsLog)}
                onChange={(e) =>
                  mutateVisualDoc((d) => {
                    const log = { ...(d.xray?.log || {}) }
                    if (e.target.checked) log.dnsLog = true
                    else delete log.dnsLog
                    d.xray = { ...(d.xray || {}), log }
                  })
                }
              />
            </label>
          </section>

          <XrayPolicySection parsedDoc={parsedDoc} zh={zh} mutateVisualDoc={mutateVisualDoc} />

          {/* Nexxara Structured Instance Logger */}
          <section className="nx-subtle space-y-3 rounded-xl p-4">
            <div>
              <div className="text-[12.5px] font-medium">
                {zh ? '实例结构化日志与轮转 (logger)' : 'Instance Structured Logger & Rotation (logger)'}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                {zh
                  ? '配置内存环形缓冲区容量与可选磁盘轮转日志文件（受工作区沙箱限制，留空使用默认值）。'
                  : 'Configure in-memory ring buffer capacity and optional workspace-confined rotating log file.'}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="nx-label mb-1 block">{zh ? '日志级别 (logLevel)' : 'Log Level'}</label>
                <select
                  value={parsedDoc.logger?.logLevel || ''}
                  onChange={(e) =>
                    mutateVisualDoc((d) => {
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
                  value={parsedDoc.logger?.logFile || ''}
                  onChange={(e) =>
                    mutateVisualDoc((d) => {
                      const next = { ...(d.logger || {}) }
                      if (e.target.value.trim()) next.logFile = e.target.value.trim()
                      else delete next.logFile
                      d.logger = Object.keys(next).length > 0 ? next : undefined
                    })
                  }
                  placeholder="logs/inst.log"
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
                    value={parsedDoc.logger?.maxSizeMb ?? ''}
                    onChange={(e) =>
                      mutateVisualDoc((d) => {
                        const next = { ...(d.logger || {}) }
                        if (e.target.value) next.maxSizeMb = Number(e.target.value)
                        else delete next.maxSizeMb
                        d.logger = Object.keys(next).length > 0 ? next : undefined
                      })
                    }
                    placeholder="20"
                    title="maxSizeMb"
                    className="nx-input nx-mono w-full rounded-lg px-2 py-1.5 text-[12px]"
                  />
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={parsedDoc.logger?.maxBackups ?? ''}
                    onChange={(e) =>
                      mutateVisualDoc((d) => {
                        const next = { ...(d.logger || {}) }
                        if (e.target.value !== '') next.maxBackups = Number(e.target.value)
                        else delete next.maxBackups
                        d.logger = Object.keys(next).length > 0 ? next : undefined
                      })
                    }
                    placeholder="5"
                    title="maxBackups"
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
                  value={parsedDoc.logger?.bufferLines ?? ''}
                  onChange={(e) =>
                    mutateVisualDoc((d) => {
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
