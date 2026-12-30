import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Dices } from 'lucide-react'
import { stringify as stringifyYAML } from 'yaml'
import { Badge, Button, CopyButton, Drawer } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import { splitListenHostPort } from '../../lib/ingressEndpoints'
import { genUUID, type AnyObj } from '../../lib/xraySchemas'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'
import {
  buildPresetDoc,
  DEFAULT_INSTANCE_PORT_BASE,
  getPresetMeta,
  INSTANCE_PRESETS,
  suggestNextInstanceName,
  suggestNextInstancePort,
  type PresetCategory,
  type PresetTemplateId,
} from './instancePresets'

export interface CreateInstanceDrawerProps {
  open: boolean
  onClose: () => void
  existingNames?: string[]
  usedPorts?: number[]
  showDrillOption?: boolean
  onCreated?: (result: { id: string; path: string; drillToL2: boolean }) => void | Promise<void>
}

const CATEGORY_TABS: { id: 'all' | 'native' | PresetCategory; labelZh: string; labelEn: string }[] = [
  { id: 'all', labelZh: '全部', labelEn: 'All' },
  { id: 'native', labelZh: '原生引擎', labelEn: 'Native' },
  { id: 'cluster', labelZh: '集群与 Mesh', labelEn: 'Cluster & Mesh' },
  { id: 'proxy', labelZh: '代理接入', labelEn: 'Proxy' },
  { id: 'tunnel', labelZh: '穿透与转发', labelEn: 'Tunnel & Forward' },
]

export function CreateInstanceDrawer({
  open,
  onClose,
  existingNames = [],
  usedPorts = [],
  showDrillOption = false,
  onCreated,
}: CreateInstanceDrawerProps) {
  const qc = useQueryClient()
  const { lang, notify } = useUIStore()
  const zh = lang === 'zh'
  const { getClient, hasExtension } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const clusterAvailable = hasExtension('cluster')
  const forwardAvailable = hasExtension('forward')
  const proxyAvailable = hasExtension('proxy')

  const { data: liveTopology } = useQuery({
    queryKey: ['graph', 'topology', activePeerId],
    queryFn: () => getClient(activePeerId).graphTopology(),
    enabled: open && hasExtension('graph'),
    staleTime: 5000,
  })

  const { data: clusterStatus } = useQuery({
    queryKey: ['cluster', 'status', activePeerId],
    queryFn: () => getClient(activePeerId).clusterStatus().catch(() => null),
    enabled: open && clusterAvailable,
    staleTime: 30_000,
    retry: false,
  })

  const { data: clusterNodes } = useQuery({
    queryKey: ['cluster', 'nodes', activePeerId],
    queryFn: () => getClient(activePeerId).clusterNodes(),
    enabled: open && clusterAvailable && Boolean(clusterStatus?.enabled),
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

  const mergedUsedPorts = useMemo(() => {
    const out = new Set<number>()
    for (const p of usedPorts) {
      if (Number.isInteger(p) && p > 0) out.add(p)
    }
    for (const node of liveTopology?.nodes || []) {
      if (node.kind !== 'inbound') continue
      const spec = (node.spec || {}) as AnyObj
      const p = Number(spec.port || 0) || splitListenHostPort(String(spec.listen || ''))?.port || 0
      if (Number.isInteger(p) && p > 0) out.add(p)
    }
    return Array.from(out)
  }, [usedPorts, liveTopology])

  const [category, setCategory] = useState<'all' | 'native' | PresetCategory>('all')
  const [template, setTemplate] = useState<PresetTemplateId>('proxy_entry')
  const [name, setName] = useState('proxy-1')
  const [nameTouched, setNameTouched] = useState(false)
  const [portText, setPortText] = useState(String(DEFAULT_INSTANCE_PORT_BASE))
  const [portTouched, setPortTouched] = useState(false)
  const [target, setTarget] = useState('')
  const [remoteAddr, setRemoteAddr] = useState('')
  const [sharedKey, setSharedKey] = useState('')
  const [sharedUuid, setSharedUuid] = useState('')
  const [clusterMode, setClusterMode] = useState<'auto' | 'p2p' | 'direct' | 'relay'>('auto')
  const [forwardNetworks, setForwardNetworks] = useState<('tcp' | 'udp')[]>(['tcp'])
  const [drillToL2, setDrillToL2] = useState(false)
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState('')

  const preset = useMemo(() => getPresetMeta(template), [template])

  // Reset cleanly every time the drawer opens
  useEffect(() => {
    if (!open) return
    const initial = getPresetMeta(clusterAvailable && proxyAvailable ? 'proxy_entry' : proxyAvailable ? 'proxy_local' : 'local')
    setCategory('all')
    setTemplate(initial.id)
    setName(suggestNextInstanceName(existingNames, initial.defaultPrefix))
    setNameTouched(false)
    setPortText(String(suggestNextInstancePort(mergedUsedPorts, initial.portCount || 1)))
    setPortTouched(false)
    setTarget(initial.defaultTarget || '')
    setRemoteAddr(initial.defaultRemoteAddr || '')
    setSharedKey('')
    setSharedUuid('')
    setClusterMode('auto')
    setForwardNetworks(['tcp'])
    setDrillToL2(false)
    setFormError('')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  // Re-sync suggested port when live topology ports finish loading (unless user already typed a port)
  useEffect(() => {
    if (!open || portTouched || !preset.needsPort) return
    setPortText(String(suggestNextInstancePort(mergedUsedPorts, preset.portCount || 1)))
  }, [open, portTouched, preset.needsPort, preset.portCount, mergedUsedPorts])

  const handleSelectTemplate = (nextId: PresetTemplateId) => {
    const next = getPresetMeta(nextId)
    setTemplate(nextId)
    setFormError('')
    if (!nameTouched) {
      setName(suggestNextInstanceName(existingNames, next.defaultPrefix))
    }
    if (!portTouched && next.needsPort) {
      setPortText(String(suggestNextInstancePort(mergedUsedPorts, next.portCount || 1)))
    }
    setForwardNetworks(nextId === 'proxy_exit' ? ['tcp', 'udp'] : ['tcp'])
    setTarget(next.defaultTarget || '')
    setRemoteAddr(next.defaultRemoteAddr || '')
  }

  const filteredPresets = useMemo(
    () =>
      category === 'all'
        ? INSTANCE_PRESETS
        : category === 'native'
          ? INSTANCE_PRESETS.filter((p) => p.engine === 'proxy' || p.engine === 'forward')
          : INSTANCE_PRESETS.filter((p) => p.category === category),
    [category],
  )

  const existingSet = useMemo(() => {
    const s = new Set<string>()
    for (const raw of existingNames) {
      const clean = raw
        .replace(/^service\//, '')
        .replace(/\.(yaml|yml|json)$/i, '')
        .toLowerCase()
      if (clean) s.add(clean)
    }
    return s
  }, [existingNames])

  const parsedPort = /^\d+$/.test(portText.trim()) ? Number(portText.trim()) : NaN
  const portSpan = preset.portCount || 1
  const portValid = !preset.needsPort || (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort + portSpan - 1 <= 65535)
  const usedPortSet = useMemo(() => new Set(mergedUsedPorts), [mergedUsedPorts])
  const portConflict =
    preset.needsPort &&
    portValid &&
    Array.from({ length: portSpan }, (_, i) => parsedPort + i).some((p) => usedPortSet.has(p))
  const isForwardPreset = preset.id === 'forward_entry' || preset.id === 'forward_exit'
  const isProxyPreset = preset.id === 'proxy_local' || preset.id === 'proxy_entry' || preset.id === 'proxy_exit'
  const needsL4Networks = isForwardPreset || preset.id === 'proxy_exit'
  const isClusterOutboundPreset =
    preset.id === 'cluster_entry' ||
    preset.id === 'cluster_chain' ||
    preset.id === 'forward_entry' ||
    preset.id === 'proxy_entry'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')

    const slug = name
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
    if (!slug) {
      setFormError(zh ? '请输入有效的实例名称（支持字母、数字、-、_）' : 'Enter a valid instance name')
      return
    }
    if (existingSet.has(slug.toLowerCase())) {
      setFormError(zh ? `实例 ${slug} 已存在，请更换名称` : `Instance "${slug}" already exists`)
      return
    }
    if (!portValid) {
      setFormError(
        portSpan > 1
          ? zh
            ? `请输入 1 - ${65536 - portSpan} 之间的有效起始端口`
            : `Enter a valid start port between 1 and ${65536 - portSpan}`
          : zh
            ? '请输入 1 - 65535 之间的有效端口号'
            : 'Enter a valid port between 1 and 65535',
      )
      return
    }

    const path = `service/${slug}.yaml`
    setCreating(true)
    try {
      let realityPrivateKey: string | undefined
      let realityShortId: string | undefined
      if (preset.needsRealityKeygen) {
        try {
          const kg = await getClient(activePeerId).keygen({ type: 'reality_x25519' })
          if (kg.privateKey) realityPrivateKey = kg.privateKey
          if (kg.shortId) realityShortId = kg.shortId
        } catch {
          // Non-fatal fallback: user can still generate in Protocol Drawer
        }
      }

      const effectiveUuid = preset.needsSharedUuid ? (sharedUuid.trim() || genUUID()) : undefined

      const doc = buildPresetDoc({
        id: slug,
        template: preset.id,
        port: preset.needsPort ? parsedPort : undefined,
        target: preset.needsTarget ? target : undefined,
        remoteAddr: preset.needsRemoteAddr ? remoteAddr : undefined,
        sharedKey: preset.needsSharedKey ? sharedKey : undefined,
        sharedUuid: effectiveUuid,
        clusterMode: isClusterOutboundPreset ? clusterMode : undefined,
        forwardNetworks: needsL4Networks ? forwardNetworks : undefined,
        realityPrivateKey,
        realityShortId,
      })

      const yamlText = stringifyYAML(doc)
      const val = await getClient(activePeerId).validateConfig(path, yamlText)
      if (!val.ok) {
        const msg = val.issues?.[0]?.message || (zh ? '配置校验未通过' : 'Config validation failed')
        setFormError(msg)
        notify('err', zh ? '配置校验失败' : 'Validation failed', msg)
        return
      }

      await getClient(activePeerId).saveConfigRaw(path, yamlText)
      await getClient(activePeerId).nodeReload()
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['instances'] }),
        qc.invalidateQueries({ queryKey: ['configs'] }),
        qc.invalidateQueries({ queryKey: ['graph'] }),
        qc.invalidateQueries({ queryKey: ['ingress-endpoints'] }),
      ])

      onClose()
      notify(
        'ok',
        zh ? `已创建实例 ${slug}` : `Created ${slug}`,
        effectiveUuid
          ? (zh ? `对端共用 UUID: ${effectiveUuid}` : `Shared UUID: ${effectiveUuid}`)
          : undefined,
      )
      await onCreated?.({ id: slug, path, drillToL2 })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setFormError(msg)
      notify('err', zh ? '创建失败' : 'Create failed', msg)
    } finally {
      setCreating(false)
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={zh ? '新建实例' : 'New Instance'}
      headerExtra={
        <span className="nx-mono hidden rounded-md bg-[var(--subtle)] px-2 py-0.5 text-[11px] text-[var(--fg-muted)] sm:inline-block">
          {zh ? '默认端口 5210+' : 'Ports 5210+'}
        </span>
      }
      widthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Name + Conditional Port */}
        <div className={cn('grid gap-3', preset.needsPort ? 'grid-cols-1 sm:grid-cols-12' : 'grid-cols-1')}>
          <div className={preset.needsPort ? 'sm:col-span-7' : ''}>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="nx-label block">{zh ? '实例名称' : 'Instance Name'}</label>
              {!preset.needsPort && (
                <Badge tone="neutral">{zh ? '无需本地监听端口' : 'No local port'}</Badge>
              )}
            </div>
            <input
              data-testid="create-inst-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setNameTouched(true)
                setFormError('')
              }}
              placeholder="proxy-1"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
              required
            />
          </div>

          {preset.needsPort && (
            <div className="sm:col-span-5">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="nx-label block">
                  {portSpan > 1 ? (zh ? '起始端口' : 'Start Port') : (zh ? '监听端口' : 'Listen Port')}
                </label>
                {portSpan > 1 && portValid && (
                  <span className="nx-mono text-[10.5px] text-[var(--fg-muted)]">
                    SOCKS :{parsedPort} · HTTP :{parsedPort + 1}
                  </span>
                )}
              </div>
              <input
                data-testid="create-inst-port"
                type="text"
                inputMode="numeric"
                value={portText}
                onChange={(e) => {
                  const next = e.target.value.replace(/[^\d]/g, '').slice(0, 5)
                  setPortText(next)
                  setPortTouched(true)
                  setFormError('')
                }}
                placeholder={String(DEFAULT_INSTANCE_PORT_BASE)}
                className={cn(
                  'nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]',
                  portText.trim() !== '' && !portValid && 'border-red-500/70',
                  portConflict && 'border-amber-500/70',
                )}
              />
              {portConflict && (
                <p className="mt-1 text-[11px] text-amber-400">
                  {zh ? '该端口已被本机其他实例占用，建议换用未占用端口' : 'Port already used by another instance'}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Category Filter + Template Grid */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="nx-label block">{zh ? '场景模板' : 'Scenario Preset'}</label>
            <div className="flex flex-wrap items-center gap-1">
              {CATEGORY_TABS.map((tab) => {
                const count =
                  tab.id === 'all'
                    ? INSTANCE_PRESETS.length
                    : tab.id === 'native'
                      ? INSTANCE_PRESETS.filter((p) => p.engine === 'proxy' || p.engine === 'forward').length
                      : INSTANCE_PRESETS.filter((p) => p.category === tab.id).length
                const active = category === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategory(tab.id)}
                    className={cn(
                      'cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition',
                      active
                        ? 'bg-[var(--fg)] text-[var(--surface)]'
                        : 'bg-[var(--subtle)] text-[var(--fg-secondary)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]',
                    )}
                  >
                    {zh ? tab.labelZh : tab.labelEn}
                    <span className={cn('ml-1 opacity-70', active ? '' : 'text-[var(--fg-muted)]')}>{count}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid max-h-[300px] grid-cols-1 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-2">
            {filteredPresets.map((item) => {
              const selected = item.id === template
              return (
                <button
                  key={item.id}
                  data-testid={`create-inst-preset-${item.id}`}
                  type="button"
                  onClick={() => handleSelectTemplate(item.id)}
                  className={cn(
                    'cursor-pointer rounded-xl border p-3 text-left transition',
                    selected
                      ? 'border-[var(--fg)] bg-[var(--elevated)]'
                      : 'border-[var(--border)] bg-[var(--subtle)] hover:border-[var(--border-strong)]',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-[var(--fg)]">
                        {zh ? item.titleZh : item.titleEn}
                      </span>
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.engine === 'proxy' && (
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-sky-400">PROXY</span>
                      )}
                      {item.engine === 'forward' && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-400">L4</span>
                      )}
                      <span className="rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                        {item.needsPort
                          ? item.portCount && item.portCount > 1
                            ? zh
                              ? `${item.portCount} 端口`
                              : `${item.portCount} ports`
                            : zh
                              ? '本地端口'
                              : 'Port'
                          : zh
                            ? '无端口'
                            : 'Portless'}
                      </span>
                    </div>
                  </div>
                  <div className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                    {zh ? item.descZh : item.descEn}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* Proxy Engine Prerequisites Notice */}
        {isProxyPreset && !proxyAvailable && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {zh
                ? '当前节点未加载原生 proxy 引擎扩展（需升级 Core 至包含 ext/proxy 的版本），保存校验可能会提示不支持 engine: proxy。'
                : 'This node does not expose the native proxy extension yet (upgrade Core with ext/proxy).'}
            </span>
          </div>
        )}

        {/* Forward Engine Prerequisites Notice */}
        {isForwardPreset && !forwardAvailable && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {zh
                ? '当前节点未加载原生 forward 引擎扩展（需升级 Core 至包含 ext/forward 的版本），保存校验可能会提示不支持 engine: forward。'
                : 'This node does not expose the native forward extension yet (upgrade Core with ext/forward).'}
            </span>
          </div>
        )}

        {/* Cluster Prerequisites Notice */}
        {preset.category === 'cluster' && !clusterAvailable && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {zh
                ? '当前节点尚未启用集群联邦（cluster.enable），可先创建配置文件，但需在「运维 (Ops)」开启并加入集群后才会真正通网。'
                : 'Cluster federation is not enabled on this node yet. You can create the config now, then enable cluster in Ops.'}
            </span>
          </div>
        )}

        {/* Contextual Parameters */}
        {(preset.needsRemoteAddr || preset.needsTarget || preset.needsSharedKey || preset.needsSharedUuid || isClusterOutboundPreset) && (
          <div className="nx-subtle space-y-3 rounded-xl p-3.5">
            <div className="text-[11px] font-semibold text-[var(--fg-muted)]">
              {zh ? '模板专属参数' : 'Template Parameters'}
            </div>

            {preset.needsRemoteAddr && (
              <div>
                <label className="nx-label mb-1 block">
                  {zh ? preset.remoteAddrLabelZh || '远端地址' : preset.remoteAddrLabelEn || 'Remote Address'}
                </label>
                <input
                  type="text"
                  value={remoteAddr}
                  onChange={(e) => setRemoteAddr(e.target.value)}
                  placeholder={preset.defaultRemoteAddr || '127.0.0.1:5207'}
                  className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12px]"
                />
              </div>
            )}

            {preset.needsTarget && (
              <div className="space-y-1.5">
                <label className="nx-label block">
                  {(zh ? preset.targetLabelZh : preset.targetLabelEn) ||
                    (preset.targetKind === 'agent'
                      ? zh
                        ? '节点标识名'
                        : 'Agent Node Name'
                      : preset.targetKind === 'cluster'
                        ? zh
                          ? '集群逻辑路由表达式'
                          : 'Cluster Route Selector'
                        : zh
                          ? '目标节点 / 路由表达式'
                          : 'Target Peer / Route Selector')}
                </label>
                <input
                  type="text"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder={
                    preset.defaultTarget ||
                    (preset.targetKind === 'agent'
                      ? 'intranet-agent-01'
                      : 'PeerID / egress:default / egress:* / service:nas')
                  }
                  className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12px]"
                />
                {isClusterOutboundPreset && liveExportTargets.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                    <span className="text-[var(--fg-muted)]">{zh ? '集群在线出口：' : 'Online exports:'}</span>
                    {liveExportTargets.map((ep) => (
                      <button
                        key={ep}
                        type="button"
                        onClick={() => setTarget(preset.id === 'cluster_chain' ? `chain:hop:*->${ep}` : ep)}
                        className="nx-mono rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg)]"
                      >
                        {ep}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setTarget(preset.id === 'cluster_chain' ? 'chain:hop:*->egress:*' : 'egress:*')}
                      className="nx-mono rounded border border-dashed border-[var(--border)] px-1.5 py-0.5 text-[10.5px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
                    >
                      egress:*
                    </button>
                  </div>
                )}
              </div>
            )}

            {isClusterOutboundPreset && (
              <div>
                <label className="nx-label mb-1 block">
                  {zh ? '集群数据面传输模式 (mode)' : 'Cluster Data-Plane Mode'}
                </label>
                <select
                  value={clusterMode}
                  onChange={(e) => setClusterMode(e.target.value as 'auto' | 'p2p' | 'direct' | 'relay')}
                  className="nx-input w-full rounded-lg px-3 py-2 text-[12px]"
                >
                  <option value="auto">auto — {zh ? '智能选路（直连 → P2P 打洞 → E2EE 中继回退，推荐）' : 'Auto (Direct -> P2P Punch -> E2EE Relay fallback)'}</option>
                  <option value="p2p">p2p — {zh ? '仅直连 / P2P 打洞（严格禁止回退中继）' : 'Direct / P2P punch only (no relay fallback)'}</option>
                  <option value="direct">direct — {zh ? '仅直连公网节点（不打洞、不中继）' : 'Direct public endpoint only'}</option>
                  <option value="relay">relay — {zh ? '强制经 Relay 节点 E2EE 转发' : 'Force E2EE Relay bridge'}</option>
                </select>
              </div>
            )}

            {needsL4Networks && (
              <div>
                <label className="nx-label mb-1 block">
                  {zh ? '转发协议 (networks)' : 'L4 Protocols (networks)'}
                </label>
                <div className="flex items-center gap-2">
                  {(['tcp', 'udp'] as const).map((nw) => {
                    const active = forwardNetworks.includes(nw)
                    return (
                      <button
                        key={nw}
                        type="button"
                        onClick={() => {
                          setForwardNetworks((prev) => {
                            if (prev.includes(nw)) return prev.length === 1 ? prev : prev.filter((x) => x !== nw)
                            return [...prev, nw]
                          })
                        }}
                        className={cn(
                          'cursor-pointer rounded-md border px-3 py-1 text-[11.5px] font-medium uppercase transition',
                          active
                            ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
                            : 'border-[var(--border)] text-[var(--fg-muted)] hover:text-[var(--fg)]',
                        )}
                      >
                        {nw}
                      </button>
                    )
                  })}
                  <span className="text-[11px] text-[var(--fg-muted)]">
                    {zh ? '支持独立开启 TCP / UDP 或双协议' : 'Enable TCP, UDP, or both'}
                  </span>
                </div>
              </div>
            )}

            {(preset.needsSharedKey || preset.needsSharedUuid) && (
              <div className={cn('grid gap-3', preset.needsSharedKey && preset.needsSharedUuid ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1')}>
                {preset.needsSharedKey && (
                  <div>
                    <label className="nx-label mb-1 block">
                      {zh ? '隧道预共享密钥 (可选)' : 'Tunnel Pre-Shared Key (Optional)'}
                    </label>
                    <input
                      type="text"
                      value={sharedKey}
                      onChange={(e) => setSharedKey(e.target.value)}
                      placeholder={zh ? '留空自动生成；两端配对须一致' : 'Auto-generated if empty; must match peer'}
                      className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12px]"
                    />
                  </div>
                )}
                {preset.needsSharedUuid && (
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="nx-label block">
                        {zh ? '对端共用 VLESS UUID' : 'Shared VLESS UUID'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setSharedUuid(genUUID())}
                        className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
                      >
                        <Dices className="h-3 w-3" /> {zh ? '生成并填入' : 'Generate'}
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={sharedUuid}
                        onChange={(e) => setSharedUuid(e.target.value)}
                        placeholder={zh ? '留空自动生成；入口与出口必须一致' : 'Auto-generated if empty; must match exit/entry'}
                        className="nx-input nx-mono min-w-0 flex-1 rounded-lg px-3 py-2 text-[12px]"
                      />
                      {sharedUuid.trim() && <CopyButton text={sharedUuid.trim()} />}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {showDrillOption && (
          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--fg-secondary)] select-none">
            <input
              type="checkbox"
              checked={drillToL2}
              onChange={(e) => setDrillToL2(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--fg)]"
            />
            <span>{zh ? '创建后直接下钻单实例编排 (L2)' : 'Drill into L2 instance editor after creation'}</span>
          </label>
        )}

        {formError && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">
            {formError}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            {zh ? '取消' : 'Cancel'}
          </Button>
          <Button type="submit" variant="primary" disabled={creating}>
            {creating ? '...' : zh ? '创建并启动' : 'Create & Start'}
          </Button>
        </div>
      </form>
    </Drawer>
  )
}
