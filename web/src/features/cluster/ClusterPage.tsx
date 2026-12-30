import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Ban,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Network,
  Radar,
  RefreshCw,
  Search,
  Unplug,
} from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router'
import type {
  ClusterNATProbeResult,
  ClusterNodeSummary,
  ClusterNodeView,
  ClusterResolveDetail,
} from '../../api/types'
import { DiagnosticBanner } from '../../components/DiagnosticBanner'
import { Badge, Button, EmptyState, HelpTip, PageHeader, StatCard, stateTone, TermTooltip } from '../../design-system/primitives'
import { evaluateNodeDiagnostics } from '../../lib/diagnostics'
import { cn, shortPeerId } from '../../lib/format'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'
import { ClusterAdmissionTab } from './ClusterAdmissionTab'
import { ClusterGovernanceTab } from './ClusterGovernanceTab'
import { ClusterNodeDetailDrawer } from './ClusterNodeDetailDrawer'
import { ClusterRoutingTab } from './ClusterRoutingTab'
import { ClusterRuntimeConfigTab } from './ClusterRuntimeConfigTab'
import { formatNatType, tierLabel, tierTone } from './clusterFormat'

type ClusterTab = 'members' | 'governance' | 'admission' | 'routing' | 'config'

export function ClusterPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { lang, notify } = useUIStore()
  const zh = lang === 'zh'
  const { getClient, hasExtension } = useConnectionStore()
  const { activePeerId, enterContext } = useStepUpVaultStore()

  const parseTab = (raw: string | null): ClusterTab => {
    if (raw === 'members' || raw === 'governance' || raw === 'admission' || raw === 'routing' || raw === 'config') {
      return raw
    }
    return 'members'
  }
  const [tab, setTabState] = useState<ClusterTab>(() => parseTab(searchParams.get('tab')))
  const setTab = (next: ClusterTab) => {
    setTabState(next)
    if (searchParams.get('tab') !== next) {
      const sp = new URLSearchParams(searchParams)
      sp.set('tab', next)
      setSearchParams(sp, { replace: true })
    }
  }
  useEffect(() => {
    const qTab = searchParams.get('tab')
    if (qTab) {
      const parsed = parseTab(qTab)
      if (parsed !== tab) setTabState(parsed)
    }
  }, [searchParams, tab])
  const [search, setSearch] = useState('')
  const [selectedNode, setSelectedNode] = useState<ClusterNodeView | null>(null)
  const [nodeSummary, setNodeSummary] = useState<ClusterNodeSummary | null>(null)
  const [summaryErr, setSummaryErr] = useState('')

  // Remote takeover form inside node drawer
  const [showTakeover, setShowTakeover] = useState(false)
  const [targetSecret, setTargetSecret] = useState('')
  const [takeoverIdleMin, setTakeoverIdleMin] = useState<number>(15)
  const [takeoverBusy, setTakeoverBusy] = useState(false)

  // Routing diagnostic state (resolve?detail=true)
  const [routeTarget, setRouteTarget] = useState('egress:*')
  const [routeSelector, setRouteSelector] = useState('lowest_rtt')
  const [routeDetail, setRouteDetail] = useState<ClusterResolveDetail | null>(null)
  const [routeErr, setRouteErr] = useState('')

  // Attached Leaves collapse & multi-select batch actions
  const [leavesCollapsed, setLeavesCollapsed] = useState(false)
  const [selectedLeafIds, setSelectedLeafIds] = useState<string[]>([])
  const [leafBatchBusy, setLeafBatchBusy] = useState(false)

  // Active NAT / P2P probe state
  const [natProbing, setNatProbing] = useState(false)
  const [natProbeResult, setNatProbeResult] = useState<ClusterNATProbeResult | null>(null)
  const [natProbeErr, setNatProbeErr] = useState('')

  const { data: status, refetch: refetchStatus, isFetching } = useQuery({
    queryKey: ['cluster', 'status', activePeerId],
    queryFn: () => getClient().clusterStatus(),
    enabled: hasExtension('cluster'),
    refetchInterval: 8000,
  })

  const { data: nodes = [], refetch: refetchNodes } = useQuery({
    queryKey: ['cluster', 'nodes', activePeerId],
    queryFn: () => getClient().clusterNodes(),
    enabled: Boolean(status?.enabled),
    refetchInterval: 8000,
  })

  const canManageLeaves = Boolean(
    status?.enabled &&
      (status.tier === 'seed' || (status.infra || []).includes('signal')),
  )

  const { data: leaves = [], refetch: refetchLeaves } = useQuery({
    queryKey: ['cluster', 'leaves', activePeerId],
    queryFn: () => getClient().clusterLeaves().catch(() => []),
    enabled: canManageLeaves,
    refetchInterval: 8000,
  })

  const { data: clusterPolicy, refetch: refetchPolicy } = useQuery({
    queryKey: ['cluster', 'policy', activePeerId],
    queryFn: () => getClient().clusterPolicy().catch(() => null),
    enabled: Boolean(status?.enabled && status.tier !== 'leaf'),
    refetchInterval: 15000,
  })

  const { data: selectorsResp } = useQuery({
    queryKey: ['cluster', 'selectors', activePeerId],
    queryFn: () => getClient().clusterSelectors(),
    enabled: Boolean(status?.enabled),
  })

  const { data: activeGrant, refetch: refetchGrant } = useQuery({
    queryKey: ['cluster', 'grant', activePeerId],
    queryFn: () => getClient().clusterGrant().catch(() => null),
    enabled: Boolean(status?.enabled && (status.tier === 'leaf' || status.hasGrant)),
    refetchInterval: 15000,
  })

  const admissionExtEnabled = hasExtension('admission')
  const { data: admissionPolicy, refetch: refetchAdmission } = useQuery({
    queryKey: ['admission', 'policy', activePeerId],
    queryFn: () => getClient().admissionPolicy().catch(() => null),
    enabled: admissionExtEnabled,
    refetchInterval: 10000,
  })

  const { data: clusterConfig } = useQuery({
    queryKey: ['cluster', 'config', activePeerId],
    queryFn: () => getClient().clusterConfig().catch(() => null),
    enabled: Boolean(status?.enabled),
    refetchInterval: 15000,
  })

  const diagnostics = useMemo(
    () =>
      evaluateNodeDiagnostics({
        zh,
        clusterStatus: status,
        clusterConfig,
      }),
    [zh, status, clusterConfig],
  )

  useEffect(() => {
    setSelectedNode(null)
    setNodeSummary(null)
    setSummaryErr('')
    setShowTakeover(false)
    setRouteDetail(null)
    setSelectedLeafIds([])
    setNatProbeResult(null)
    setNatProbeErr('')
  }, [activePeerId])

  const selectors = selectorsResp?.selectors?.length
    ? selectorsResp.selectors
    : ['lowest_rtt', 'weighted', 'tag_affinity', 'round_robin', 'random', 'failover']

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return nodes
    return nodes.filter(
      (n) =>
        (n.nodeName || '').toLowerCase().includes(q) ||
        n.peerId.toLowerCase().includes(q) ||
        (n.tier || '').toLowerCase().includes(q) ||
        (n.infra || []).some((cap) => cap.toLowerCase().includes(q)) ||
        (n.exports || []).some((exp) => `${exp.kind}:${exp.name}`.toLowerCase().includes(q)) ||
        (n.tags || []).some((t) => t.toLowerCase().includes(q)),
    )
  }, [nodes, search])

  const openNodeDetail = async (n: ClusterNodeView, startTakeover = false) => {
    setSelectedNode(n)
    setNodeSummary(null)
    setSummaryErr('')
    setShowTakeover(startTakeover)
    setTargetSecret('')
    try {
      setNodeSummary(await getClient().clusterNodeSummary(n.peerId))
    } catch (err) {
      setSummaryErr(err instanceof Error ? err.message : String(err))
    }
  }

  const handleTakeover = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedNode || !targetSecret.trim()) return
    setTakeoverBusy(true)
    try {
      const exchanged = await getClient().exchangeStepUpCredential(selectedNode.peerId, targetSecret, takeoverIdleMin)
      enterContext(
        selectedNode.peerId,
        selectedNode.nodeName || shortPeerId(selectedNode.peerId),
        exchanged.authHeader,
        exchanged.ttlMs,
      )
      setSelectedNode(null)
      setTargetSecret('')
      notify('info', zh ? `已接管 ${selectedNode.nodeName || shortPeerId(selectedNode.peerId)}` : 'Connected to remote peer')
      navigate('/instances')
    } catch (err) {
      notify('err', zh ? '认证失败' : 'Authentication failed', err instanceof Error ? err.message : String(err))
    } finally {
      setTakeoverBusy(false)
    }
  }

  const handleNatProbe = async () => {
    setTab('members')
    setNatProbing(true)
    setNatProbeErr('')
    try {
      const res = await getClient().clusterNatProbe()
      setNatProbeResult(res)
      void refetchStatus()
      void refetchNodes()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setNatProbeErr(msg)
      notify('err', zh ? 'NAT 探测失败' : 'NAT probe failed', msg)
    } finally {
      setNatProbing(false)
    }
  }

  const handleResolve = async (overrideTarget?: string) => {
    const t = (overrideTarget ?? routeTarget).trim()
    if (!t) return
    if (overrideTarget !== undefined) setRouteTarget(overrideTarget)
    setRouteErr('')
    setRouteDetail(null)
    try {
      setRouteDetail(await getClient().clusterResolveDetail(t, routeSelector))
    } catch (err) {
      setRouteErr(err instanceof Error ? err.message : String(err))
    }
  }

  const handleKickLeaf = async (peerId: string, label?: string) => {
    try {
      await getClient().clusterKickLeaf(peerId)
      await Promise.all([refetchLeaves(), refetchStatus()])
      notify('ok', zh ? `已断开叶端 ${label || shortPeerId(peerId)}` : `Disconnected leaf ${label || shortPeerId(peerId)}`)
    } catch (err) {
      notify('err', zh ? '断开失败' : 'Disconnect failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleQuickBanPeer = async (peerId: string, reason: string) => {
    try {
      const res = await getClient().admissionAddBlacklist({ peerId, reason, ttlSeconds: 0 })
      await Promise.all([refetchAdmission(), refetchLeaves(), refetchStatus()])
      notify(
        'ok',
        zh
          ? `已加入黑名单${res.kicked ? '并断开连接' : ''}，可在「准入控制」随时撤销`
          : `Blacklisted peer${res.kicked ? ' & kicked' : ''} — manage or unban in Admission`,
      )
    } catch (err) {
      notify('err', zh ? '拉黑失败' : 'Blacklist failed', err instanceof Error ? err.message : String(err))
    }
  }

  const leafIdSet = useMemo(() => new Set(leaves.map((l) => l.peerId)), [leaves])
  const activeLeafSelected = useMemo(
    () => selectedLeafIds.filter((id) => leafIdSet.has(id)),
    [selectedLeafIds, leafIdSet],
  )
  const allLeavesSelected = leaves.length > 0 && leaves.every((l) => activeLeafSelected.includes(l.peerId))

  const toggleLeafSelection = (peerId: string) => {
    setSelectedLeafIds((prev) => (prev.includes(peerId) ? prev.filter((id) => id !== peerId) : [...prev, peerId]))
  }

  const toggleAllLeaves = () => {
    if (allLeavesSelected) {
      setSelectedLeafIds([])
    } else {
      setSelectedLeafIds(leaves.map((l) => l.peerId))
    }
  }

  const handleKickLeavesBatch = async () => {
    if (activeLeafSelected.length === 0) return
    setLeafBatchBusy(true)
    try {
      for (const pid of activeLeafSelected) {
        await getClient().clusterKickLeaf(pid)
      }
      setSelectedLeafIds([])
      await Promise.all([refetchLeaves(), refetchStatus()])
      notify('ok', zh ? `已批量断开 ${activeLeafSelected.length} 个叶端` : `Disconnected ${activeLeafSelected.length} leaves`)
    } catch (err) {
      notify('err', zh ? '批量断开失败' : 'Batch disconnect failed', err instanceof Error ? err.message : String(err))
    } finally {
      setLeafBatchBusy(false)
    }
  }

  const handleBanLeavesBatch = async () => {
    if (activeLeafSelected.length === 0) return
    setLeafBatchBusy(true)
    try {
      for (const pid of activeLeafSelected) {
        const lf = leaves.find((l) => l.peerId === pid)
        await getClient().admissionAddBlacklist({
          peerId: pid,
          reason: `batch banned from leaf panel (${lf?.nodeName || pid})`,
          ttlSeconds: 0,
        })
      }
      setSelectedLeafIds([])
      await Promise.all([refetchAdmission(), refetchLeaves(), refetchStatus()])
      notify(
        'ok',
        zh
          ? `已批量拉黑 ${activeLeafSelected.length} 个叶端，可在「准入控制」随时撤销`
          : `Blacklisted ${activeLeafSelected.length} leaves — manage in Admission`,
      )
    } catch (err) {
      notify('err', zh ? '批量拉黑失败' : 'Batch ban failed', err instanceof Error ? err.message : String(err))
    } finally {
      setLeafBatchBusy(false)
    }
  }

  if (status && !status.enabled && !admissionPolicy?.enabled) {
    return (
      <div className="space-y-5">
        <PageHeader title={zh ? '集群管理' : 'Cluster'} />
        <EmptyState
          icon={<Network className="h-6 w-6" />}
          title={zh ? '当前节点未加入集群' : 'Cluster mode is not enabled on this peer'}
          action={
            <Button variant="primary" onClick={() => navigate('/topology?mode=mesh')}>
              {zh ? '前往集群拓扑编排' : 'Open Cluster Topology'}
            </Button>
          }
        />
      </div>
    )
  }

  const healthText = status?.degraded
    ? zh ? '失锚降级 (degraded)' : 'Degraded'
    : status?.partitioned
      ? zh ? '存在分区' : 'Partitioned'
      : zh ? '健康' : 'Healthy'

  return (
    <div className="space-y-5">
      <PageHeader
        title={zh ? '集群管理' : 'Cluster'}
        actions={
          <div className="flex max-w-full items-center gap-2">
            <div className="nx-subtle inline-flex max-w-full overflow-x-auto rounded-lg p-0.5 text-[12px]">
              {status?.enabled && (
                <>
                  <button
                    type="button"
                    onClick={() => setTab('members')}
                    className={cn('cursor-pointer whitespace-nowrap rounded-md px-3 py-1 font-medium', tab === 'members' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]')}
                  >
                    {zh ? '节点' : 'Peers'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('governance')}
                    className={cn('cursor-pointer whitespace-nowrap rounded-md px-3 py-1 font-medium', tab === 'governance' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]')}
                  >
                    {zh ? '治理与票据' : 'Governance'}
                  </button>
                </>
              )}
              {admissionExtEnabled && (
                <button
                  type="button"
                  onClick={() => setTab('admission')}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1 font-medium',
                    tab === 'admission' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                  )}
                >
                  <span>{zh ? '准入控制' : 'Admission'}</span>
                  {(admissionPolicy?.blacklist.length || 0) > 0 && (
                    <span className="nx-mono rounded-full bg-red-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-red-500">
                      {admissionPolicy?.blacklist.length}
                    </span>
                  )}
                </button>
              )}
              {status?.enabled && (
                <>
                  <button
                    type="button"
                    onClick={() => setTab('routing')}
                    className={cn('cursor-pointer whitespace-nowrap rounded-md px-3 py-1 font-medium', tab === 'routing' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]')}
                  >
                    {zh ? '路由测试' : 'Routing'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('config')}
                    className={cn('cursor-pointer whitespace-nowrap rounded-md px-3 py-1 font-medium', tab === 'config' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]')}
                  >
                    {zh ? '运行配置' : 'Runtime Config'}
                  </button>
                </>
              )}
            </div>
            {status?.enabled && (
              <Button variant="secondary" disabled={natProbing} onClick={() => void handleNatProbe()}>
                <Radar className={`h-3.5 w-3.5 ${natProbing ? 'animate-spin' : ''}`} />
                <span>{natProbing ? (zh ? '探测中…' : 'Probing…') : zh ? 'NAT / P2P 探测' : 'NAT Probe'}</span>
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                void refetchStatus()
                void refetchNodes()
                void refetchLeaves()
                void refetchPolicy()
                void refetchGrant()
                void refetchAdmission()
              }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        }
      />

      <DiagnosticBanner items={diagnostics} zh={zh} />

      {tab === 'members' && status?.enabled && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label={<>{zh ? '集群 / 本机席位' : 'Cluster / Tier'} <HelpTip term="tier" size="xs" /></>}
              value={status.clusterName || 'default'}
              sub={`${tierLabel(status.tier, zh)} · ${healthText}${formatNatType(status.natType, zh) ? ` · ${formatNatType(status.natType, zh)}` : ''}`}
            />
            <StatCard
              label={zh ? '骨干在线' : 'Backbone Online'}
              value={`${status.onlineNodes || 0} / ${status.totalNodes || 0}`}
              sub={status.absentSeeds ? (zh ? `失联 Seed: ${status.absentSeeds}` : `Absent seeds: ${status.absentSeeds}`) : (status.infra || []).join(', ') || undefined}
            />
            <StatCard
              label={<>{zh ? '叶端 / 反向接入' : 'Leaves / Reverse'} <HelpTip term="outbound_only" size="xs" /></>}
              value={`${status.leafPeers || 0} / ${status.reversePeers || 0}`}
              sub={zh ? '受控叶端 / ReverseRpc' : 'Scoped leaves / ReverseRpc'}
            />
            <StatCard
              label={<>{zh ? '策略 / 吊销' : 'Policy / CRL'} <HelpTip term="crl" size="xs" /></>}
              value={`v${status.policyVersion || 0}`}
              sub={zh ? `CRL v${status.crlVersion || 0} · 已吊销 ${status.revokedCount || 0}` : `CRL v${status.crlVersion || 0} · Revoked ${status.revokedCount || 0}`}
            />
          </div>

          {(natProbeResult || natProbeErr) && (
            <div className="nx-card space-y-3 p-4 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Radar className="h-4 w-4 text-[var(--fg-muted)]" />
                  <span className="font-semibold">{zh ? '主动 NAT / P2P 能力探测报告' : 'Active NAT / P2P Probe Report'}</span>
                  {natProbeResult && (
                    <Badge
                      tone={
                        natProbeResult.p2pReady === 'yes'
                          ? 'ok'
                          : natProbeResult.p2pReady === 'partial'
                            ? 'warn'
                            : natProbeResult.p2pReady === 'no'
                              ? 'err'
                              : 'neutral'
                      }
                    >
                      {natProbeResult.p2pReady === 'yes'
                        ? zh ? '支持公网 P2P' : 'P2P Ready'
                        : natProbeResult.p2pReady === 'partial'
                          ? zh ? '部分支持 (对称 NAT)' : 'Partial (Symmetric)'
                          : natProbeResult.p2pReady === 'unknown'
                            ? zh ? '反射正常 · 需 auxProbe 判定' : 'Reflected · Needs auxProbe'
                            : zh ? '不可用' : 'Unavailable'}
                    </Badge>
                  )}
                  {natProbeResult?.signalNodeName && (
                    <span className="nx-mono text-[11px] text-[var(--fg-muted)]">
                      Signal: {natProbeResult.signalNodeName}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNatProbeResult(null)
                    setNatProbeErr('')
                  }}
                  className="cursor-pointer text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
                >
                  {zh ? '收起' : 'Dismiss'}
                </button>
              </div>
              {natProbeErr && <div className="text-[var(--danger)]">{natProbeErr}</div>}
              {natProbeResult && (
                <>
                  <p className="text-[var(--fg-secondary)]">{natProbeResult.summary}</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[natProbeResult.udp, natProbeResult.tcp].filter(Boolean).map((pr) => (
                      <div key={pr!.proto} className="nx-subtle space-y-1.5 rounded-xl p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="nx-mono font-semibold uppercase">{pr!.proto}</span>
                            {formatNatType(pr!.natType, zh) ? (
                              <Badge tone={pr!.natType === 'public' ? 'ok' : pr!.natType === 'cone' ? 'info' : 'warn'}>
                                {formatNatType(pr!.natType, zh)}
                              </Badge>
                            ) : (
                              <Badge tone="neutral">{pr!.natType}</Badge>
                            )}
                          </div>
                          {pr!.latencyMs ? (
                            <span className="nx-mono text-[11px] text-[var(--fg-muted)]">{pr!.latencyMs} ms</span>
                          ) : null}
                        </div>
                        {pr!.observedPrimary && (
                          <div className="nx-mono text-[11px] text-[var(--fg-muted)]">
                            {zh ? '主探测映射: ' : 'Primary: '}
                            <span className="text-[var(--fg)]">{pr!.observedPrimary}</span>
                          </div>
                        )}
                        {pr!.observedAux ? (
                          <div className="nx-mono text-[11px] text-[var(--fg-muted)]">
                            {zh ? '辅探测映射: ' : 'Aux: '}
                            <span className="text-[var(--fg)]">{pr!.observedAux}</span>
                          </div>
                        ) : pr!.observedPrimary && pr!.natType === 'unknown' ? (
                          <div className="text-[11px] text-[var(--fg-muted)]">
                            {pr!.auxUrl
                              ? zh
                                ? `辅探测未返回（${pr!.auxUrl} 可能被防火墙拦截或本机同源端口复用受限）`
                                : `Aux probe failed (${pr!.auxUrl} blocked or local source-port reuse rejected)`
                              : zh
                                ? `Signal 未配置 ${pr!.proto.toUpperCase()} auxProbe，无法判定锥形/对称 NAT`
                                : `No ${pr!.proto.toUpperCase()} auxProbe configured on Signal peer`}
                          </div>
                        ) : null}
                        {pr!.error && <div className="text-[11px] text-[var(--danger)]">{pr!.error}</div>}
                      </div>
                    ))}
                  </div>
                  {natProbeResult.warnings && natProbeResult.warnings.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5 text-[11.5px] text-[var(--warn)]">
                      {natProbeResult.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}

          <div className="nx-card overflow-hidden rounded-xl">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
              <div className="relative w-full sm:w-80">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={zh ? '搜索节点、席位、供给、出口或标签...' : 'Search peers, tier, infra, exports, tags...'}
                  className="nx-input w-full rounded-lg py-1.5 pr-3 pl-8 text-[12px]"
                />
              </div>
              <span className="nx-mono shrink-0 text-[11.5px] text-[var(--fg-muted)]">{filteredNodes.length}</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-[12px]">
                <thead className="border-b border-[var(--border)] bg-[var(--subtle)] text-[11px] text-[var(--fg-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">{zh ? '节点' : 'Peer'}</th>
                    <th className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1">{zh ? '席位' : 'Tier'} <HelpTip term="tier" size="xs" /></span>
                    </th>
                    <th className="px-4 py-2.5">{zh ? '状态' : 'State'}</th>
                    <th className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1">{zh ? '供给 (Infra / Exports)' : 'Supply (Infra / Exports)'} <HelpTip term="exports" size="xs" /></span>
                    </th>
                    <th className="px-4 py-2.5">{zh ? '标签' : 'Tags'}</th>
                    <th className="px-4 py-2.5">{zh ? '延迟' : 'RTT'}</th>
                    <th className="px-4 py-2.5 text-right">{zh ? '操作' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredNodes.map((n) => (
                    <tr key={n.peerId} className="cursor-pointer transition hover:bg-[var(--elevated)]/60" onClick={() => void openNodeDetail(n)}>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center gap-2 font-medium">
                          <span>{n.nodeName || shortPeerId(n.peerId)}</span>
                          {n.isSelf && <Badge>{zh ? '本机' : 'self'}</Badge>}
                          {n.viaReverseRpc && (
                            <TermTooltip term="outbound_only">
                              <Badge tone="info">rev-rpc</Badge>
                            </TermTooltip>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <span className="nx-mono text-[11px] text-[var(--fg-muted)]">{shortPeerId(n.peerId, 10, 6)}</span>
                          {formatNatType(n.natType, zh) && (
                            <Badge tone={n.natType === 'public' ? 'ok' : n.natType === 'cone' ? 'info' : 'warn'}>
                              {formatNatType(n.natType, zh)}
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <TermTooltip term={(n.tier === 'seed' || n.tier === 'leaf' ? n.tier : 'member')}>
                          <Badge tone={tierTone(n.tier)}>{n.tier}</Badge>
                        </TermTooltip>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={stateTone(n.state)} dot>{n.state}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(n.infra || []).map((cap) => (
                            <TermTooltip key={`infra-${cap}`} term={cap === 'hop' ? 'hop' : cap === 'relay' ? 'relay' : 'signal'}>
                              <Badge tone="info">{cap}</Badge>
                            </TermTooltip>
                          ))}
                          {(n.exports || []).map((exp) => (
                            <Badge key={`exp-${exp.kind}-${exp.name}`} tone={exp.kind === 'egress' ? 'ok' : 'neutral'}>
                              {exp.kind}:{exp.name}
                            </Badge>
                          ))}
                          {!(n.infra && n.infra.length) && !(n.exports && n.exports.length) && (
                            <span className="text-[var(--fg-muted)]">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(n.tags || []).map((t) => <Badge key={t}>#{t}</Badge>)}
                        </div>
                      </td>
                      <td className="nx-mono px-4 py-3">{n.rttMs ? `${n.rttMs} ms` : '—'}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); void openNodeDetail(n, false) }}>
                            {zh ? '详情' : 'Inspect'}
                          </Button>
                          {!n.isSelf && (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={(e) => {
                                e.stopPropagation()
                                void openNodeDetail(n, true)
                              }}
                            >
                              <KeyRound className="h-3 w-3" />
                              {zh ? '远程接管' : 'Takeover'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {canManageLeaves && (
            <div className="nx-card overflow-hidden rounded-xl">
              <div className={cn('flex flex-wrap items-center justify-between gap-2 px-4 py-3', !leavesCollapsed && 'border-b border-[var(--border)]')}>
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setLeavesCollapsed((c) => !c)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md py-0.5 text-left transition hover:opacity-80"
                    aria-expanded={!leavesCollapsed}
                  >
                    {leavesCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    )}
                    <span>{zh ? '本机挂靠叶端 (Attached Leaves)' : 'Attached Leaf Sessions'}</span>
                  </button>
                  <HelpTip term="leaf" size="xs" />
                  <Badge tone="warn">{leaves.length}</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {activeLeafSelected.length > 0 && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={leafBatchBusy}
                        onClick={() => void handleKickLeavesBatch()}
                      >
                        <Unplug className="h-3 w-3" />
                        {leafBatchBusy ? '...' : zh ? `批量断开 (${activeLeafSelected.length})` : `Kick (${activeLeafSelected.length})`}
                      </Button>
                      {admissionPolicy?.enabled && (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={leafBatchBusy}
                          onClick={() => void handleBanLeavesBatch()}
                        >
                          <Ban className="h-3 w-3" />
                          {leafBatchBusy ? '...' : zh ? `批量拉黑 (${activeLeafSelected.length})` : `Ban (${activeLeafSelected.length})`}
                        </Button>
                      )}
                    </>
                  )}
                  {(admissionPolicy?.blacklist.length || 0) > 0 && (
                    <Button size="sm" variant="danger" onClick={() => setTab('admission')}>
                      <Ban className="h-3 w-3" />
                      {zh
                        ? `黑名单 (${admissionPolicy?.blacklist.length}) · 查看 / 撤销`
                        : `Blacklist (${admissionPolicy?.blacklist.length}) · Unban`}
                    </Button>
                  )}
                  {activeLeafSelected.length === 0 && (
                    <span className="hidden text-[11.5px] text-[var(--fg-muted)] md:inline">
                      {zh ? '支持多选批量断控/拉黑、票据观测与折叠' : 'Multi-select batch kick/ban, grant view & collapse'}
                    </span>
                  )}
                </div>
              </div>
              {!leavesCollapsed && (
                leaves.length === 0 ? (
                  <div className="px-4 py-6 text-center text-[12px] text-[var(--fg-muted)]">
                    {zh ? '当前无叶端节点挂靠在本机落点' : 'No untrusted leaf peers currently attached'}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[680px] text-left text-[12px]">
                      <thead className="border-b border-[var(--border)] bg-[var(--subtle)] text-[11px] text-[var(--fg-muted)]">
                        <tr>
                          <th className="w-10 px-4 py-2.5">
                            <input
                              type="checkbox"
                              checked={allLeavesSelected}
                              onChange={toggleAllLeaves}
                              aria-label={zh ? '全选叶端' : 'Select all leaves'}
                              className="cursor-pointer accent-zinc-900 dark:accent-zinc-100"
                            />
                          </th>
                          <th className="px-4 py-2.5">{zh ? '叶端节点' : 'Leaf Peer'}</th>
                          <th className="px-4 py-2.5">{zh ? '标签 / 配额' : 'Tags / Quota'}</th>
                          <th className="px-4 py-2.5">{zh ? '授权出口' : 'Authorized Exports'}</th>
                          <th className="px-4 py-2.5">{zh ? '票据到期' : 'Grant Expiry'}</th>
                          <th className="px-4 py-2.5 text-right">{zh ? '操作' : 'Action'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {leaves.map((lf) => {
                          const checked = activeLeafSelected.includes(lf.peerId)
                          return (
                            <tr key={lf.peerId} className={cn(checked && 'bg-sky-500/5')}>
                              <td className="w-10 px-4 py-3">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleLeafSelection(lf.peerId)}
                                  aria-label={lf.nodeName || lf.peerId}
                                  className="cursor-pointer accent-zinc-900 dark:accent-zinc-100"
                                />
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-1.5 font-medium">
                                  <span>{lf.nodeName || shortPeerId(lf.peerId)}</span>
                                  <Badge tone="warn">leaf</Badge>
                                  {lf.viaReverseRpc && <Badge tone="info">rev-rpc</Badge>}
                                </div>
                                <div className="nx-mono text-[11px] text-[var(--fg-muted)]">{shortPeerId(lf.peerId, 10, 6)}</div>
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-wrap gap-1">
                                  {(lf.tags || []).map((t) => <Badge key={t}>#{t}</Badge>)}
                                  {lf.quota && <Badge tone="info">{lf.quota}</Badge>}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-wrap gap-1">
                                  {(lf.authorizedExports || []).map((exp) => <Badge key={exp} tone="ok">{exp}</Badge>)}
                                  {(lf.tempExports || []).map((te) => (
                                    <Badge key={`tmp-${te.kind}:${te.name}`} tone="warn">tmp:{te.name}</Badge>
                                  ))}
                                  {!(lf.authorizedExports?.length || lf.tempExports?.length) && (
                                    <span className="text-[var(--fg-muted)]">—</span>
                                  )}
                                </div>
                              </td>
                              <td className="nx-mono px-4 py-3 text-[11.5px]">
                                {lf.grantExpiresAt ? new Date(lf.grantExpiresAt).toLocaleTimeString() : '—'}
                                {lf.policyVersion ? <span className="ml-1.5 text-[var(--fg-muted)]">v{lf.policyVersion}</span> : null}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="flex justify-end gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => void handleKickLeaf(lf.peerId, lf.nodeName)}
                                  >
                                    <Unplug className="h-3 w-3" /> {zh ? '断开' : 'Kick'}
                                  </Button>
                                  {admissionPolicy?.enabled && (
                                    <Button
                                      size="sm"
                                      variant="danger"
                                      onClick={() => void handleQuickBanPeer(lf.peerId, `banned from leaf panel (${lf.nodeName || lf.peerId})`)}
                                    >
                                      <Ban className="h-3 w-3" /> {zh ? '拉黑' : 'Ban'}
                                    </Button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              )}
            </div>
          )}
        </>
      )}

      {tab === 'governance' && status?.enabled && (
        <ClusterGovernanceTab
          zh={zh}
          activePeerId={activePeerId}
          status={status}
          clusterPolicy={clusterPolicy}
          activeGrant={activeGrant}
          onPolicySaved={async () => {
            await Promise.all([refetchStatus(), refetchPolicy()])
          }}
        />
      )}

      {tab === 'admission' && admissionExtEnabled && (
        <ClusterAdmissionTab
          zh={zh}
          activePeerId={activePeerId}
          admissionPolicy={admissionPolicy}
          nodes={nodes}
          leaves={leaves}
          onRefresh={async () => {
            await Promise.all([refetchAdmission(), refetchLeaves(), refetchStatus()])
          }}
        />
      )}

      {tab === 'routing' && (
        <ClusterRoutingTab
          zh={zh}
          routeTarget={routeTarget}
          setRouteTarget={setRouteTarget}
          routeSelector={routeSelector}
          setRouteSelector={setRouteSelector}
          selectors={selectors}
          routeErr={routeErr}
          routeDetail={routeDetail}
          onResolve={handleResolve}
          tierTone={tierTone}
        />
      )}

      {tab === 'config' && status?.enabled && (
        <ClusterRuntimeConfigTab
          zh={zh}
          onApplied={() => {
            void refetchStatus()
            void refetchNodes()
          }}
        />
      )}

      {/* Peer Detail & Remote Takeover Drawer */}
      <ClusterNodeDetailDrawer
        zh={zh}
        selectedNode={selectedNode}
        nodeSummary={nodeSummary}
        summaryErr={summaryErr}
        showTakeover={showTakeover}
        setShowTakeover={setShowTakeover}
        targetSecret={targetSecret}
        setTargetSecret={setTargetSecret}
        takeoverIdleMin={takeoverIdleMin}
        setTakeoverIdleMin={setTakeoverIdleMin}
        takeoverBusy={takeoverBusy}
        onClose={() => setSelectedNode(null)}
        onTakeover={handleTakeover}
      />
    </div>
  )
}
