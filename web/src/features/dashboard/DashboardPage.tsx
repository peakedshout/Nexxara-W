import { useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Cpu,
  GitBranch,
  HardDrive,
  Layers,
  Network,
  Plus,
  Radio,
  Terminal,
} from 'lucide-react'
import { useNavigate } from 'react-router'
import { bffApi } from '../../api/client'
import type { MonitorInfo } from '../../api/types'
import { DiagnosticBanner } from '../../components/DiagnosticBanner'
import { classifyDataPath, PathBadge } from '../../components/PathBadge'
import { formatTransportRule, hasCustomTransportPolicy, transportRuleTone } from '../../components/TransportPolicyFields'
import { Badge, Button, CopyButton, HelpTip, stateTone } from '../../design-system/primitives'
import { TelemetryChart } from '../../design-system/TelemetryChart'
import { evaluateNodeDiagnostics } from '../../lib/diagnostics'
import { cn, formatBytes, formatRate, formatUptime, shortPeerId } from '../../lib/format'
import { buildEndpointShareURI, fetchAllIngressEndpoints } from '../../lib/ingressEndpoints'
import { useConnectionStore } from '../../stores/connectionStore'
import { useSSEStore } from '../../stores/sseStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'

interface RemoteRuntimeMetrics {
  goroutines: number
  rssBytes: number
  cpuSecondsTotal: number | null
  cpuPercent: number | null
  numCpu: number
  openFds: number
  maxFds: number
}

interface UnifiedProcessView {
  title: string
  cpuPercent: number | null
  numCpu: number
  rssBytes: number
  openFds: number
  maxFds: number
  goroutines: number
}

function readPromMetric(promText: string, name: string): number {
  const m = promText.match(new RegExp(`^${name}\\s+([0-9.eE+-]+)`, 'm'))
  return m ? Number(m[1]) : NaN
}

function parseRuntimeGauges(promText: string): Omit<RemoteRuntimeMetrics, 'cpuPercent'> | null {
  const goroutines = readPromMetric(promText, 'go_goroutines')
  const rssRaw = readPromMetric(promText, 'process_resident_memory_bytes')
  const cpuRaw = readPromMetric(promText, 'process_cpu_seconds_total')
  const openFds = readPromMetric(promText, 'process_open_fds')
  const maxFds = readPromMetric(promText, 'process_max_fds')
  const numCpuRaw = readPromMetric(promText, 'go_cpu_cores')
  if (Number.isNaN(goroutines) && Number.isNaN(rssRaw)) return null
  return {
    goroutines: Number.isNaN(goroutines) ? 0 : Math.round(goroutines),
    rssBytes: !Number.isNaN(rssRaw) && rssRaw > 0 ? rssRaw : 0,
    cpuSecondsTotal: !Number.isNaN(cpuRaw) && cpuRaw >= 0 ? cpuRaw : null,
    numCpu: !Number.isNaN(numCpuRaw) && numCpuRaw > 0 ? Math.round(numCpuRaw) : 0,
    openFds: Number.isNaN(openFds) ? 0 : Math.round(openFds),
    maxFds: !Number.isNaN(maxFds) && maxFds > 0 ? Math.round(maxFds) : 0,
  }
}

function usageToneClass(pct: number): string {
  if (pct >= 90) return 'bg-[var(--danger)]'
  if (pct >= 70) return 'bg-[var(--warn)]'
  return 'bg-[var(--brand)]'
}

export function DashboardPage() {
  const navigate = useNavigate()
  const zh = useUIStore((s) => s.lang === 'zh')
  const { mode, profileId, directBaseURL, hasExtension, getClient } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)
  const activeNodeLabel = useStepUpVaultStore((s) => s.activeNodeLabel)
  const { latestMetrics, history } = useSSEStore()

  const isLocalDirect = mode === 'embedded' && !activePeerId
  const remoteTargetKey = `${mode}:${profileId}:${directBaseURL}:${activePeerId}`
  const remoteCpuRef = useRef<{
    targetKey: string
    cpuSec: number
    tsMs: number
    lastPct: number | null
  } | null>(null)

  const clusterEnabled = hasExtension('cluster')
  const hasFlowsExt = hasExtension('xray') || hasExtension('forward') || hasExtension('proxy')

  const { data: nodeStatus } = useQuery({
    queryKey: ['node-status', activePeerId],
    queryFn: () => getClient().nodeStatus(),
    refetchInterval: 6000,
  })

  const { data: procMetrics } = useQuery({
    queryKey: ['local-proc-metrics'],
    queryFn: () => bffApi.localMetrics(),
    enabled: isLocalDirect,
    refetchInterval: 3000,
  })

  const { data: remoteRuntime } = useQuery({
    queryKey: ['remote-runtime-metrics', remoteTargetKey],
    queryFn: async (): Promise<RemoteRuntimeMetrics | null> => {
      const parsed = parseRuntimeGauges(await getClient().metricsText().catch(() => ''))
      if (!parsed) return null

      let cpuPercent: number | null = null
      if (parsed.cpuSecondsTotal !== null) {
        const now = Date.now()
        const prev = remoteCpuRef.current
        if (prev && prev.targetKey === remoteTargetKey && parsed.cpuSecondsTotal >= prev.cpuSec) {
          const dt = (now - prev.tsMs) / 1000
          if (dt >= 0.5) {
            const pct = Math.max(0, Math.round(((parsed.cpuSecondsTotal - prev.cpuSec) / dt) * 1000) / 10)
            remoteCpuRef.current = { targetKey: remoteTargetKey, cpuSec: parsed.cpuSecondsTotal, tsMs: now, lastPct: pct }
            cpuPercent = pct
          } else {
            cpuPercent = prev.lastPct
          }
        } else {
          remoteCpuRef.current = { targetKey: remoteTargetKey, cpuSec: parsed.cpuSecondsTotal, tsMs: now, lastPct: null }
        }
      }
      return { ...parsed, cpuPercent }
    },
    enabled: !isLocalDirect && !activePeerId,
    refetchInterval: 4000,
  })

  const { data: instances = [] } = useQuery({
    queryKey: ['instances', activePeerId],
    queryFn: () => getClient().instances(),
    refetchInterval: 6000,
  })

  const { data: sessions = [] } = useQuery({
    queryKey: ['dashboard', 'sessions', activePeerId],
    queryFn: () => getClient().sessions().catch(() => []),
    enabled: hasFlowsExt,
    refetchInterval: 3000,
  })

  const { data: ingressEndpoints = [] } = useQuery({
    queryKey: ['ingress-endpoints', activePeerId],
    queryFn: () => fetchAllIngressEndpoints(getClient(), { hasGraph: hasExtension('graph') }),
    refetchInterval: 10000,
  })

  const { data: clusterStatus } = useQuery({
    queryKey: ['cluster', 'status', activePeerId],
    queryFn: () => getClient().clusterStatus().catch(() => null),
    enabled: clusterEnabled,
    refetchInterval: 8000,
  })

  const { data: clusterPeers = [] } = useQuery({
    queryKey: ['cluster', 'nodes', activePeerId],
    queryFn: () => getClient().clusterNodes().catch(() => []),
    enabled: clusterEnabled && Boolean(clusterStatus?.enabled),
    refetchInterval: 8000,
  })

  const { data: clusterConfig } = useQuery({
    queryKey: ['cluster', 'config', activePeerId],
    queryFn: () => getClient().clusterConfig().catch(() => null),
    enabled: clusterEnabled && Boolean(clusterStatus?.enabled),
    refetchInterval: 15000,
  })

  const diagnostics = useMemo(
    () =>
      evaluateNodeDiagnostics({
        zh,
        clusterStatus,
        clusterConfig,
        instances,
        sessions,
      }),
    [zh, clusterStatus, clusterConfig, instances, sessions],
  )

  const selfNode = useMemo(() => clusterPeers.find((n) => n.isSelf), [clusterPeers])
  const peers = useMemo(() => clusterPeers.filter((n) => !n.isSelf), [clusterPeers])
  const onlineClusterCount = useMemo(
    () => clusterPeers.filter((n) => n.state === 'online').length,
    [clusterPeers],
  )
  const infraCounts = useMemo(() => {
    let signal = 0
    let relay = 0
    let exportsCount = 0
    for (const n of clusterPeers) {
      if (n.state !== 'online') continue
      if (n.infra?.includes('signal')) signal++
      if (n.infra?.includes('relay')) relay++
      exportsCount += n.exports?.length || 0
    }
    return { signal, relay, exportsCount }
  }, [clusterPeers])

  const flowStats = useMemo(() => {
    let active = 0
    let rxBps = 0
    let txBps = 0
    const byBucket = { direct: 0, p2p_quic: 0, p2p_tcp: 0, relay: 0, local: 0 }
    for (const s of sessions) {
      const m = classifyDataPath(s.pathType, s.pathTransport)
      if (m.bucket in byBucket) byBucket[m.bucket as keyof typeof byBucket]++
      if (s.active) {
        active++
        rxBps += s.rxBps || 0
        txBps += s.txBps || 0
      }
    }
    return { active, total: sessions.length, rxBps, txBps, byBucket }
  }, [sessions])

  const runningCount = instances.filter((i) => i.state === 'ready' || i.state === 'running').length
  const latestPoint = history.length > 0 ? history[history.length - 1] : null
  const liveInBps = Math.max(latestPoint?.inBps || 0, flowStats.rxBps)
  const liveOutBps = Math.max(latestPoint?.outBps || 0, flowStats.txBps)
  const uptimeSec = latestMetrics?.uptimeSec ?? procMetrics?.uptimeSec ?? Math.floor((nodeStatus?.workLife || 0) / 1e9)
  const sumMonitorBytes = (m?: MonitorInfo) => Number(m?.rCount || 0) + Number(m?.wCount || 0)
  const nodeTotalBytes = sumMonitorBytes(nodeStatus?.inMonitor) + sumMonitorBytes(nodeStatus?.outMonitor)
  const instTotalBytes = instances.reduce((acc, it) => acc + sumMonitorBytes(it.inMonitor) + sumMonitorBytes(it.outMonitor), 0)
  const totalBytes = Math.max(nodeTotalBytes, instTotalBytes)

  const inbounds = useMemo(
    () =>
      ingressEndpoints.map((ep) => ({
        id: ep.id,
        tag: ep.tag,
        protocol: ep.protocol.toUpperCase(),
        addr: `${ep.listen}:${ep.port}`,
        status: ep.status,
        copyText: buildEndpointShareURI(ep, ep.listen === '0.0.0.0' || ep.listen === '::' ? '127.0.0.1' : ep.listen),
      })),
    [ingressEndpoints],
  )

  const processView: UnifiedProcessView | null = useMemo(() => {
    if (isLocalDirect && procMetrics) {
      return {
        title: zh ? '节点进程遥测' : 'Process Telemetry',
        cpuPercent: procMetrics.cpuPercent,
        numCpu: procMetrics.numCpu,
        rssBytes: procMetrics.rssBytes,
        openFds: procMetrics.openFds,
        maxFds: procMetrics.maxFds || 0,
        goroutines: procMetrics.goroutines,
      }
    }
    if (!isLocalDirect && remoteRuntime) {
      return {
        title: zh ? '节点进程遥测' : 'Process Telemetry',
        cpuPercent: remoteRuntime.cpuPercent,
        numCpu: remoteRuntime.numCpu,
        rssBytes: remoteRuntime.rssBytes,
        openFds: remoteRuntime.openFds,
        maxFds: remoteRuntime.maxFds,
        goroutines: remoteRuntime.goroutines,
      }
    }
    return null
  }, [isLocalDirect, procMetrics, remoteRuntime, zh])

  const cpuBarPct = processView?.cpuPercent !== null && processView?.cpuPercent !== undefined
    ? Math.min(100, Math.max(0, processView.cpuPercent))
    : 0
  const fdPct =
    processView && processView.maxFds > 0 && processView.openFds > 0
      ? Math.min(100, Math.round((processView.openFds / processView.maxFds) * 100))
      : null

  const heroTitle = activePeerId
    ? activeNodeLabel || shortPeerId(activePeerId)
    : clusterStatus?.nodeName || selfNode?.nodeName || (zh ? 'Nexxara 控制面' : 'Nexxara Control Plane')

  return (
    <div className="space-y-5">
      {/* Control Plane Hero Header Card */}
      <div className="nx-hero-card rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]" />
              <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[var(--fg)]">{heroTitle}</h1>
              {clusterStatus?.enabled && clusterStatus.tier && (
                <Badge tone={clusterStatus.tier === 'seed' ? 'info' : clusterStatus.tier === 'member' ? 'ok' : 'warn'}>
                  {clusterStatus.tier}
                </Badge>
              )}
              {clusterStatus?.reachability && (
                <Badge tone={clusterStatus.reachability === 'public' ? 'ok' : clusterStatus.reachability === 'nat' ? 'info' : 'warn'}>
                  {clusterStatus.reachability}
                </Badge>
              )}
              {clusterStatus?.natType && !(clusterStatus.reachability === 'public' && clusterStatus.natType === 'public') && (
                <Badge tone={clusterStatus.natType === 'cone' ? 'info' : clusterStatus.natType === 'symmetric' ? 'warn' : 'neutral'}>
                  NAT:{clusterStatus.natType}
                </Badge>
              )}
              {clusterStatus?.degraded && <Badge tone="warn">degraded</Badge>}
            </div>

            <div className="nx-mono flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--fg-muted)]">
              {clusterStatus?.clusterName && (
                <span>
                  {zh ? '集群' : 'Cluster'}: <strong className="text-[var(--fg-secondary)]">{clusterStatus.clusterName}</strong>
                </span>
              )}
              <span>
                {zh ? '运行时长' : 'Uptime'}: <strong className="text-[var(--fg-secondary)]">{formatUptime(uptimeSec)}</strong>
              </span>
              {clusterStatus?.localPeerId && (
                <span title={clusterStatus.localPeerId}>PeerID: {shortPeerId(clusterStatus.localPeerId)}</span>
              )}
              {hasCustomTransportPolicy(selfNode?.transportPolicy) && (
                <span className="inline-flex items-center gap-1">
                  {selfNode?.transportPolicy?.p2p && selfNode.transportPolicy.p2p !== 'auto' && (
                    <Badge tone={transportRuleTone(selfNode.transportPolicy.p2p)} className="px-1.5 py-0 text-[10px]">
                      p2p:{formatTransportRule(selfNode.transportPolicy.p2p, zh)}
                    </Badge>
                  )}
                  {selfNode?.transportPolicy?.relay && selfNode.transportPolicy.relay !== 'auto' && (
                    <Badge tone={transportRuleTone(selfNode.transportPolicy.relay)} className="px-1.5 py-0 text-[10px]">
                      relay:{formatTransportRule(selfNode.transportPolicy.relay, zh)}
                    </Badge>
                  )}
                </span>
              )}
            </div>
          </div>

          {/* Primary Operational Shortcuts */}
          <div className="flex flex-wrap items-center gap-2">
            {hasExtension('graph') && (
              <Button size="sm" variant="secondary" onClick={() => navigate('/topology')}>
                <GitBranch className="h-3.5 w-3.5" />
                {zh ? '实时拓扑' : 'Topology'}
              </Button>
            )}
            {hasFlowsExt && (
              <Button size="sm" variant="secondary" onClick={() => navigate('/flows')}>
                <Radio className="h-3.5 w-3.5" />
                {zh ? '实时流量' : 'Live Flows'}
              </Button>
            )}
            {clusterEnabled && (
              <Button size="sm" variant="secondary" onClick={() => navigate('/cluster')}>
                <Network className="h-3.5 w-3.5" />
                {zh ? '集群与 NAT' : 'Cluster & NAT'}
              </Button>
            )}
            <Button size="sm" variant="primary" onClick={() => navigate('/instances')}>
              <Plus className="h-3.5 w-3.5" />
              {zh ? '管理实例' : 'Instances'}
            </Button>
          </div>
        </div>
      </div>

      {/* Diagnostic-to-Remediation Shortcuts */}
      <DiagnosticBanner items={diagnostics} zh={zh} />

      {/* 4 Precision KPI Cards */}
      <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
        <div className="nx-card rounded-xl p-4">
          <div className="nx-label flex items-center justify-between">
            <span>{zh ? '实时吞吐' : 'Live Throughput'}</span>
            <Activity className="h-3.5 w-3.5 text-sky-400" />
          </div>
          <div className="nx-mono mt-2 text-[22px] font-semibold tracking-tight text-[var(--fg)]">
            {formatRate(liveInBps + liveOutBps)}
          </div>
          <div className="nx-mono mt-1 flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-0.5 text-emerald-500 dark:text-emerald-400">
              <ArrowDown className="h-3 w-3" /> {formatRate(liveInBps)}
            </span>
            <span className="inline-flex items-center gap-0.5 text-sky-500 dark:text-sky-400">
              <ArrowUp className="h-3 w-3" /> {formatRate(liveOutBps)}
            </span>
          </div>
        </div>

        <div className="nx-card rounded-xl p-4">
          <div className="nx-label flex items-center justify-between">
            <span>{zh ? '活跃流 / 累计流量' : 'Active Flows / Traffic'}</span>
            <Radio className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="nx-mono mt-2 flex items-baseline gap-2">
            <span className="text-[22px] font-semibold tracking-tight text-[var(--fg)]">{flowStats.active}</span>
            <span className="text-[12px] text-[var(--fg-muted)]">· {formatBytes(totalBytes)}</span>
          </div>
          <div className="nx-mono mt-1 truncate text-[11px] text-[var(--fg-muted)]">
            {zh ? `保留会话 ${flowStats.total} 条` : `${flowStats.total} retained sessions`}
          </div>
        </div>

        <div className="nx-card rounded-xl p-4">
          <div className="nx-label flex items-center justify-between">
            <span>{zh ? '受管实例' : 'Managed Instances'}</span>
            <Layers className="h-3.5 w-3.5 text-indigo-400" />
          </div>
          <div className="nx-mono mt-2 flex items-baseline gap-1.5">
            <span className="text-[22px] font-semibold tracking-tight text-[var(--fg)]">{runningCount}</span>
            <span className="text-[12px] text-[var(--fg-muted)]">/ {instances.length}</span>
          </div>
          <div className="nx-mono mt-1 truncate text-[11px] text-[var(--fg-muted)]">
            {zh ? '运行中 / 总配置数' : 'Running / Total configured'}
          </div>
        </div>

        <div className="nx-card rounded-xl p-4">
          <div className="nx-label flex items-center justify-between">
            <span>{zh ? '集群拓扑状态' : 'Cluster Fleet'}</span>
            <Network className="h-3.5 w-3.5 text-amber-400" />
          </div>
          <div className="nx-mono mt-2 flex items-baseline gap-1.5">
            <span className="text-[22px] font-semibold tracking-tight text-[var(--fg)]">
              {clusterEnabled ? onlineClusterCount : '—'}
            </span>
            {clusterEnabled && (
              <span className="text-[12px] text-[var(--fg-muted)]">/ {clusterPeers.length}</span>
            )}
          </div>
          <div className="nx-mono mt-1 break-words text-[11px] leading-snug text-[var(--fg-muted)]">
            {clusterEnabled
              ? `Signal ${infraCounts.signal} · Relay ${infraCounts.relay} · Export ${infraCounts.exportsCount}`
              : zh
                ? '单机运行模式'
                : 'Standalone mode'}
          </div>
        </div>
      </div>

      {/* Live Throughput Chart + Cluster Peer Matrix */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="nx-card flex flex-col rounded-xl p-5 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-[13.5px] font-semibold">{zh ? '实时吞吐曲线' : 'Real-Time Throughput'}</h2>
              {flowStats.total > 0 && (
                <div className="hidden items-center gap-1.5 sm:flex">
                  {flowStats.byBucket.direct > 0 && <PathBadge pathType="direct" compact />}
                  {flowStats.byBucket.p2p_quic > 0 && <PathBadge pathType="p2p" pathTransport="quic" compact />}
                  {flowStats.byBucket.p2p_tcp > 0 && <PathBadge pathType="p2p" pathTransport="tcp" compact />}
                  {flowStats.byBucket.relay > 0 && <PathBadge pathType="relay" compact />}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="nx-mono text-[11px] text-[var(--fg-muted)]">
                ↓ {formatRate(liveInBps)} · ↑ {formatRate(liveOutBps)}
              </span>
              {hasFlowsExt && (
                <Button size="sm" variant="ghost" onClick={() => navigate('/flows')}>
                  {zh ? '流量明细' : 'Flows'}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </div>
          {history.length < 2 ? (
            <div className="flex h-[215px] items-center justify-center text-[12px] text-[var(--fg-muted)]">
              {zh ? '正在采集实时流量样本…' : 'Collecting throughput samples…'}
            </div>
          ) : (
            <TelemetryChart data={history} height={215} />
          )}
        </div>

        <div className="nx-card flex flex-col rounded-xl p-5 lg:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[13.5px] font-semibold">{zh ? '集群对端节点' : 'Cluster Peers'}</h2>
            {clusterEnabled && (
              <Button size="sm" variant="ghost" onClick={() => navigate('/cluster')}>
                {zh ? '管理' : 'Manage'}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          {peers.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--fg-muted)]">
              {zh ? '暂无其他集群节点' : 'No remote cluster peers'}
            </div>
          ) : (
            <div className="max-h-[225px] flex-1 space-y-2 overflow-auto pr-0.5">
              {peers.map((p) => (
                <button
                  key={p.peerId}
                  type="button"
                  onClick={() => navigate('/cluster')}
                  className="nx-subtle nx-card-hover flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="nx-mono truncate font-medium text-[var(--fg)]">
                        {p.nodeName || shortPeerId(p.peerId)}
                      </span>
                      <Badge tone={p.tier === 'seed' ? 'info' : 'neutral'} className="px-1.5 py-0 text-[9.5px]">
                        {p.tier}
                      </Badge>
                    </div>
                    <div className="nx-mono mt-0.5 truncate text-[10.5px] text-[var(--fg-muted)]">
                      {p.reachability}
                      {p.exports && p.exports.length > 0 ? ` · ${p.exports.length} export` : ''}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone={stateTone(p.state)} dot>
                      {p.state}
                    </Badge>
                    <span className="nx-mono w-11 text-right text-[11px] text-[var(--fg-muted)]">
                      {p.rttMs ? `${p.rttMs}ms` : '—'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Client Ingress Endpoints + Compact Process Telemetry */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className={cn('nx-card rounded-xl p-5', processView ? 'lg:col-span-7' : 'lg:col-span-12')}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[13.5px] font-semibold">{zh ? '本地代理与转发入口' : 'Active Ingress Endpoints'}</h2>
            <Button size="sm" variant="ghost" onClick={() => navigate('/access')}>
              {zh ? '接入命令与二维码' : 'Access & QR'}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          {inbounds.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-7 text-center text-[12px] text-[var(--fg-muted)]">
              <span>{zh ? '当前节点未暴露入站监听端口' : 'No active inbound listener ports on this node'}</span>
              <Button size="sm" variant="secondary" onClick={() => navigate('/instances')}>
                {zh ? '前往实例配置' : 'Configure Instances'}
              </Button>
            </div>
          ) : (
            <div
              className={cn(
                'grid grid-cols-1 gap-2.5 sm:grid-cols-2',
                inbounds.length === 3 && 'xl:grid-cols-3',
              )}
            >
              {inbounds.slice(0, 6).map((ib) => (
                <div key={ib.id} className="nx-subtle flex items-center justify-between gap-2 rounded-lg px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Badge tone={stateTone(ib.status)} dot>{ib.protocol}</Badge>
                      <span className="truncate text-[12px] font-medium">{ib.tag}</span>
                    </div>
                    <div className="nx-mono mt-1 truncate text-[11px] text-[var(--fg-muted)]">{ib.addr}</div>
                  </div>
                  <CopyButton text={ib.copyText} />
                </div>
              ))}
            </div>
          )}
        </div>

        {processView && (
          <div data-tour="proc-metrics" className="nx-card rounded-xl p-5 lg:col-span-5">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="text-[13.5px] font-semibold">{processView.title}</h2>
              <HelpTip term="proc_metrics" size="xs" />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="nx-subtle rounded-lg p-3">
                <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Cpu className="h-3 w-3" /> CPU
                  </span>
                  {processView.numCpu > 0 && <span className="nx-mono">{processView.numCpu}C</span>}
                </div>
                <div className="nx-mono mt-1 text-[17px] font-semibold">
                  {processView.cpuPercent !== null ? `${processView.cpuPercent.toFixed(1)}%` : '…'}
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${usageToneClass(cpuBarPct)}`}
                    style={{ width: `${Math.max(cpuBarPct, 2)}%` }}
                  />
                </div>
              </div>

              <div className="nx-subtle rounded-lg p-3">
                <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <HardDrive className="h-3 w-3" /> {zh ? '内存' : 'RAM'}
                  </span>
                  <span className="nx-mono">RSS</span>
                </div>
                <div className="nx-mono mt-1 text-[17px] font-semibold">
                  {processView.rssBytes > 0 ? formatBytes(processView.rssBytes) : '—'}
                </div>
                <div className="mt-1 text-[10.5px] text-[var(--fg-muted)]">{zh ? '常驻物理内存' : 'Resident RAM'}</div>
              </div>

              <div className="nx-subtle rounded-lg p-3">
                <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Terminal className="h-3 w-3" /> FD
                  </span>
                  {processView.maxFds > 0 && <span className="nx-mono">/{processView.maxFds.toLocaleString()}</span>}
                </div>
                <div className="nx-mono mt-1 text-[17px] font-semibold">
                  {processView.openFds > 0 ? processView.openFds.toLocaleString() : '—'}
                </div>
                {fdPct !== null ? (
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${usageToneClass(fdPct)}`}
                      style={{ width: `${Math.max(fdPct, 2)}%` }}
                    />
                  </div>
                ) : (
                  <div className="mt-1 text-[10.5px] text-[var(--fg-muted)]">{zh ? '文件描述符' : 'File handles'}</div>
                )}
              </div>

              <div className="nx-subtle rounded-lg p-3">
                <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Layers className="h-3 w-3" /> {zh ? '协程' : 'Goroutines'}
                  </span>
                </div>
                <div className="nx-mono mt-1 text-[17px] font-semibold">{processView.goroutines.toLocaleString()}</div>
                <div className="mt-1 text-[10.5px] text-[var(--fg-muted)]">{zh ? '调度并发数' : 'Active routines'}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
