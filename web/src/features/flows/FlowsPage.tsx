import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Pause, Play, Radio, RefreshCw, Search } from 'lucide-react'
import type { LocalSessionRecord } from '../../api/types'
import { ConnectionsTable } from '../../components/ConnectionsTable'
import { DiagnosticBanner } from '../../components/DiagnosticBanner'
import { FlowInspectorDrawer } from '../../components/FlowInspectorDrawer'
import type { DataPathBucket } from '../../components/PathBadge'
import { Button, EmptyState, PageHeader } from '../../design-system/primitives'
import { evaluateNodeDiagnostics } from '../../lib/diagnostics'
import { cn, formatBytes, formatRate, shortPeerId } from '../../lib/format'
import { useIsZh } from '../../lib/i18n'
import {
  buildInstanceMetaMap,
  filterAndSortSessions,
  resolveInstanceLabel,
  summarizeSessions,
  type SessionSortKey,
} from '../../lib/sessions'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'

const PATH_ORDER: { bucket: DataPathBucket; label: string; color: string; dot: string }[] = [
  { bucket: 'direct', label: 'Direct', color: 'var(--path-direct)', dot: 'bg-emerald-400' },
  { bucket: 'p2p_quic', label: 'P2P · QUIC', color: 'var(--path-p2p-quic)', dot: 'bg-sky-400' },
  { bucket: 'p2p_tcp', label: 'P2P · TCP', color: 'var(--path-p2p-tcp)', dot: 'bg-indigo-400' },
  { bucket: 'relay', label: 'Relay · E2EE', color: 'var(--path-relay)', dot: 'bg-amber-400' },
  { bucket: 'local', label: 'Local · Mem', color: 'var(--path-local)', dot: 'bg-teal-400' },
]

export function FlowsPage() {
  const zh = useIsZh()
  const { getClient, hasExtension } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const [paused, setPaused] = useState(false)
  const [activeOnly, setActiveOnly] = useState(false)
  const [pathFilter, setPathFilter] = useState<DataPathBucket | 'all'>('all')
  const [instanceFilter, setInstanceFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<SessionSortKey>('speed')
  const [selected, setSelected] = useState<LocalSessionRecord | null>(null)

  const hasSessionsExt = hasExtension('xray') || hasExtension('forward') || hasExtension('proxy')

  const {
    data: sessions = [],
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['flows', 'sessions', activePeerId],
    queryFn: () => {
      if (activePeerId !== null && useStepUpVaultStore.getState().activePeerId !== activePeerId) {
        return Promise.resolve([])
      }
      return getClient(activePeerId).sessions().catch(() => [])
    },
    enabled: hasSessionsExt,
    refetchInterval: paused ? false : 2000,
  })

  const { data: clusterNodes = [] } = useQuery({
    queryKey: ['cluster', 'nodes', activePeerId],
    queryFn: () => getClient(activePeerId).clusterNodes().catch(() => []),
    enabled: hasExtension('cluster'),
    refetchInterval: 10000,
  })

  const { data: instances = [] } = useQuery({
    queryKey: ['instances', activePeerId],
    queryFn: () => getClient(activePeerId).instances().catch(() => []),
    refetchInterval: 10000,
  })

  const { nameById: instanceNameById, pathById: instancePathById } = useMemo(
    () => buildInstanceMetaMap(instances),
    [instances],
  )

  const peerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const n of clusterNodes) {
      if (n.peerId) map.set(n.peerId, n.nodeName || shortPeerId(n.peerId))
    }
    return map
  }, [clusterNodes])

  const instanceOptions = useMemo(() => {
    const set = new Set<string>()
    for (const s of sessions) {
      if (s.instanceId) set.add(s.instanceId)
    }
    return Array.from(set).sort()
  }, [sessions])

  const bucketStats = useMemo(() => summarizeSessions(sessions), [sessions])
  const flowDiagnostics = useMemo(
    () => evaluateNodeDiagnostics({ zh, sessions }),
    [zh, sessions],
  )

  const filtered = useMemo(
    () =>
      filterAndSortSessions(sessions, {
        activeOnly,
        instanceFilter,
        pathFilter,
        query,
        sortBy,
        peerNameById,
        instanceNameById,
      }),
    [sessions, activeOnly, instanceFilter, pathFilter, query, sortBy, peerNameById, instanceNameById],
  )

  const liveSelected = useMemo(() => {
    if (!selected) return null
    return sessions.find((s) => s.id === selected.id) || selected
  }, [selected, sessions])

  return (
    <div className="space-y-5">
      <PageHeader
        title={zh ? '实时流量与路径观测' : 'Live Flows & Path Inspector'}
        actions={
          <>
            <span className="nx-subtle nx-mono hidden items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] text-[var(--fg-muted)] sm:inline-flex">
              <span className={cn('h-1.5 w-1.5 rounded-full', paused ? 'bg-zinc-500' : 'animate-pulse bg-emerald-400')} />
              {paused ? (zh ? '已暂停采样' : 'Paused') : zh ? '服务端单调速率 · 2s 轮询' : 'Server Monotonic · 2s'}
            </span>
            <Button size="sm" variant="secondary" onClick={() => setPaused((v) => !v)}>
              {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {paused ? (zh ? '恢复' : 'Resume') : zh ? '暂停' : 'Pause'}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void refetch()}>
              <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
            </Button>
          </>
        }
      />

      <DiagnosticBanner items={flowDiagnostics} zh={zh} />

      {/* Top 4 Instrument KPI Cards */}
      <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
        <div className="nx-card rounded-xl p-4">
          <div className="nx-label">{zh ? '活跃会话 / 保留记录' : 'Active / Retained Flows'}</div>
          <div className="nx-mono mt-2 flex items-baseline gap-2">
            <span className="text-[22px] font-semibold tracking-tight text-[var(--fg)]">{bucketStats.activeCount}</span>
            <span className="text-[12px] text-[var(--fg-muted)]">/ {sessions.length}</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">
            {zh ? '跨引擎统一唯一 Session ID' : 'Unified cross-engine session IDs'}
          </div>
        </div>

        <div className="nx-card rounded-xl p-4">
          <div className="nx-label">{zh ? '当前聚合吞吐' : 'Aggregate Throughput'}</div>
          <div className="nx-mono mt-2 text-[22px] font-semibold tracking-tight text-[var(--fg)]">
            {formatRate(bucketStats.sumRxBps + bucketStats.sumTxBps)}
          </div>
          <div className="nx-mono mt-1 flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-0.5 text-emerald-500 dark:text-emerald-400">
              <ArrowDown className="h-3 w-3" /> {formatRate(bucketStats.sumRxBps)}
            </span>
            <span className="inline-flex items-center gap-0.5 text-sky-500 dark:text-sky-400">
              <ArrowUp className="h-3 w-3" /> {formatRate(bucketStats.sumTxBps)}
            </span>
          </div>
        </div>

        <div className="nx-card rounded-xl p-4">
          <div className="nx-label">{zh ? '直连 / P2P 占比' : 'Direct + P2P Ratio'}</div>
          <div className="nx-mono mt-2 text-[22px] font-semibold tracking-tight text-[var(--fg)]">
            {bucketStats.directP2PPct !== null ? `${bucketStats.directP2PPct}%` : '—'}
          </div>
          <div className="nx-mono mt-1 text-[11px] text-[var(--fg-muted)]">
            P2P {bucketStats.counts.p2p_quic.total + bucketStats.counts.p2p_tcp.total} · Direct {bucketStats.counts.direct.total} · Relay {bucketStats.counts.relay.total}
          </div>
        </div>

        <div className="nx-card rounded-xl p-4">
          <div className="nx-label">{zh ? '会话列表累计流量' : 'Total Window Traffic'}</div>
          <div className="nx-mono mt-2 text-[22px] font-semibold tracking-tight text-[var(--fg)]">
            {formatBytes(bucketStats.sumBytes)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--fg-muted)]">
            {zh ? '点击任意行查看跳点路径详情' : 'Select any row to inspect hop path'}
          </div>
        </div>
      </div>

      {/* Path Distribution Bar + Filter Strip */}
      <div className="nx-card space-y-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-[var(--fg-secondary)]">
            {zh ? '传输路径分布（点击筛选）' : 'Transport Path Distribution (Click to Filter)'}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPathFilter('all')}
              className={cn(
                'nx-mono cursor-pointer rounded-md border px-2 py-0.5 text-[11px] transition',
                pathFilter === 'all'
                  ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]'
                  : 'border-[var(--border)] bg-[var(--subtle)] text-[var(--fg-muted)] hover:text-[var(--fg)]',
              )}
            >
              {zh ? `全部 (${sessions.length})` : `All (${sessions.length})`}
            </button>
            {PATH_ORDER.map((p) => {
              const st = bucketStats.counts[p.bucket]
              const active = pathFilter === p.bucket
              return (
                <button
                  key={p.bucket}
                  type="button"
                  onClick={() => setPathFilter(active ? 'all' : p.bucket)}
                  className={cn(
                    'nx-mono inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition',
                    active
                      ? 'border-[var(--fg)] bg-[var(--elevated)] font-medium text-[var(--fg)]'
                      : 'border-[var(--border)] bg-[var(--subtle)] text-[var(--fg-muted)] hover:text-[var(--fg)]',
                  )}
                >
                  <span className={cn('h-1.5 w-1.5 rounded-full', p.dot)} />
                  <span>{p.label}</span>
                  <span className="opacity-75">{st.total}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Proportional distribution bar */}
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--subtle)]">
          {sessions.length > 0 &&
            PATH_ORDER.map((p) => {
              const cnt = bucketStats.counts[p.bucket].total
              if (cnt === 0) return null
              const pct = (cnt / sessions.length) * 100
              return (
                <div
                  key={p.bucket}
                  title={`${p.label}: ${cnt} (${pct.toFixed(0)}%)`}
                  style={{ width: `${pct}%`, backgroundColor: p.color }}
                  className="h-full transition-all duration-300"
                />
              )
            })}
        </div>

        {/* Search & Filters */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <div className="nx-input flex h-8 flex-1 items-center gap-2 rounded-lg px-2.5 sm:max-w-sm">
            <Search className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={zh ? '筛选目标地址、来源、实例、对端节点…' : 'Filter target, source, instance, peer…'}
              className="w-full bg-transparent text-[12px] outline-none placeholder:text-[var(--fg-muted)]"
            />
          </div>

          <select
            value={instanceFilter}
            onChange={(e) => setInstanceFilter(e.target.value)}
            className="nx-input nx-mono h-8 rounded-lg px-2.5 text-[12px]"
          >
            <option value="all">{zh ? '全部实例' : 'All instances'}</option>
            {instanceOptions.map((id) => (
              <option key={id} value={id}>
                {resolveInstanceLabel(id, instanceNameById)}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SessionSortKey)}
            className="nx-input h-8 rounded-lg px-2.5 text-[12px]"
          >
            <option value="speed">{zh ? '按实时速率排序' : 'Sort: Live Speed'}</option>
            <option value="traffic">{zh ? '按累计流量排序' : 'Sort: Traffic'}</option>
            <option value="recent">{zh ? '按建立时间排序' : 'Sort: Recent'}</option>
          </select>

          <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--fg-secondary)]">
            <input
              type="checkbox"
              checked={activeOnly}
              onChange={(e) => setActiveOnly(e.target.checked)}
              className="accent-[var(--fg)]"
            />
            <span>{zh ? '仅显示活跃连接' : 'Active only'}</span>
          </label>
        </div>
      </div>

      {/* Flows Table */}
      {!hasSessionsExt ? (
        <EmptyState
          icon={<Radio className="h-6 w-6" />}
          title={zh ? '当前节点未启用数据面会话观测扩展' : 'No dataplane session extension enabled'}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Radio className="h-6 w-6" />}
          title={zh ? '当前筛选条件下暂无流量记录' : 'No matching flow records'}
        />
      ) : (
        <ConnectionsTable
          sessions={filtered}
          zh={zh}
          peerNameById={peerNameById}
          instanceNameById={instanceNameById}
          selectedId={liveSelected?.id}
          onSelect={setSelected}
          showInstanceColumn
        />
      )}

      {/* Flow Path Inspector Drawer */}
      <FlowInspectorDrawer
        session={liveSelected}
        onClose={() => setSelected(null)}
        zh={zh}
        peerNameById={peerNameById}
        instanceNameById={instanceNameById}
        instancePathById={instancePathById}
        showOpenInstanceAction
        showClusterAction={hasExtension('cluster')}
      />
    </div>
  )
}
