import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowDownToLine,
  Download,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { StreamingNotSupportedError } from '../api/client'
import type { LogEntry, LogLevelFilter, LogSnapshot } from '../api/types'
import { Badge, Button, CopyButton } from '../design-system/primitives'
import { cn } from '../lib/format'
import {
  extractLogComponents,
  filterLogEntriesClient,
  formatLogEntryText,
  formatLogTime,
  logLevelStyle,
  maxLogSeq,
  mergeLogEntries,
} from '../lib/logs'
import { useConnectionStore } from '../stores/connectionStore'
import { useStepUpVaultStore } from '../stores/stepUpVaultStore'

export type LogSourceSpec =
  | { kind: 'node' }
  | { kind: 'instance'; path: string }

export interface StructuredLogViewerProps {
  source: LogSourceSpec
  zh: boolean
  initialLevel?: LogLevelFilter
  compact?: boolean
}

type StreamMode = 'stream' | 'poll' | 'paused'

const LEVEL_OPTIONS: { value: LogLevelFilter; label: string }[] = [
  { value: '', label: 'ALL' },
  { value: 'debug', label: 'DEBUG' },
  { value: 'info', label: 'INFO' },
  { value: 'warn', label: 'WARN' },
  { value: 'error', label: 'ERROR' },
]

export function StructuredLogViewer({
  source,
  zh,
  initialLevel = '',
  compact = false,
}: StructuredLogViewerProps) {
  const { getClient } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const [entries, setEntries] = useState<LogEntry[]>([])
  const [meta, setMeta] = useState<Pick<LogSnapshot, 'totalBuffered' | 'capacity' | 'dropped' | 'truncated'>>({
    totalBuffered: 0,
    capacity: 0,
    dropped: 0,
    truncated: false,
  })
  const [level, setLevel] = useState<LogLevelFilter>(initialLevel)
  const [componentFilter, setComponentFilter] = useState('')
  const [query, setQuery] = useState('')
  const [tail, setTail] = useState(500)
  const [live, setLive] = useState(true)
  const [autoFollow, setAutoFollow] = useState(true)
  const [loading, setLoading] = useState(false)
  const [streamMode, setStreamMode] = useState<StreamMode>('stream')
  const [error, setError] = useState('')
  const [selectedEntry, setSelectedEntry] = useState<LogEntry | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const lastSeqRef = useRef(0)

  const sourceKey = source.kind === 'node' ? 'node' : `inst:${source.path}`

  useEffect(() => {
    setLevel(initialLevel)
  }, [initialLevel])

  useEffect(() => {
    setSelectedEntry(null)
  }, [sourceKey, activePeerId])

  const fetchSnapshot = useCallback(
    async (peerId: string | null, opts: { tail?: number; afterSeq?: number }): Promise<LogSnapshot> => {
      const client = getClient(peerId)
      if (source.kind === 'node') {
        return client.nodeLogs(opts)
      }
      return client.instanceLogs(source.path, opts)
    },
    [getClient, source],
  )

  useEffect(() => {
    let cancelled = false
    let pollTimer: number | null = null
    const streamAbort = new AbortController()

    const peerAtStart = activePeerId
    const stale = () =>
      cancelled ||
      (peerAtStart !== null && useStepUpVaultStore.getState().activePeerId !== peerAtStart)

    const startIncrementalPoll = () => {
      if (stale()) return
      setStreamMode('poll')
      const tick = async () => {
        if (stale()) return
        try {
          const snap = await fetchSnapshot(peerAtStart, {
            afterSeq: lastSeqRef.current > 0 ? lastSeqRef.current : undefined,
            tail: lastSeqRef.current > 0 ? 500 : tail,
          })
          if (stale()) return
          setMeta({
            totalBuffered: snap.totalBuffered,
            capacity: snap.capacity,
            dropped: snap.dropped,
            truncated: snap.truncated,
          })
          if (snap.entries && snap.entries.length > 0) {
            lastSeqRef.current = maxLogSeq(snap.entries, lastSeqRef.current)
            setEntries((prev) => mergeLogEntries(prev, snap.entries, 5000))
          } else if (snap.nextSeq > 0 && snap.nextSeq - 1 > lastSeqRef.current) {
            lastSeqRef.current = snap.nextSeq - 1
          }
          setError('')
        } catch (err) {
          if (!stale()) {
            setError(err instanceof Error ? err.message : String(err))
          }
        } finally {
          if (!stale()) {
            pollTimer = window.setTimeout(() => void tick(), 2500)
          }
        }
      }
      pollTimer = window.setTimeout(() => void tick(), 2500)
    }

    const run = async () => {
      setLoading(true)
      setError('')
      setEntries([])
      lastSeqRef.current = 0
      try {
        const snap = await fetchSnapshot(peerAtStart, { tail })
        if (stale()) return
        const initial = snap.entries || []
        lastSeqRef.current = maxLogSeq(initial, snap.nextSeq > 0 ? snap.nextSeq - 1 : 0)
        setEntries(initial)
        setMeta({
          totalBuffered: snap.totalBuffered,
          capacity: snap.capacity,
          dropped: snap.dropped,
          truncated: snap.truncated,
        })
      } catch (err) {
        if (stale()) return
        setError(err instanceof Error ? err.message : String(err))
        setLoading(false)
        return
      }
      if (stale()) return
      setLoading(false)

      if (!live) {
        setStreamMode('paused')
        return
      }

      if (peerAtStart) {
        // Synchronous Cluster Proxy supports snapshots + afterSeq polling (follow=true returns 501).
        startIncrementalPoll()
        return
      }

      setStreamMode('stream')
      const client = getClient(peerAtStart)
      const streamParams = {
        afterSeq: lastSeqRef.current > 0 ? lastSeqRef.current : undefined,
        tail: 0,
      }
      const onEntry = (entry: LogEntry) => {
        if (stale()) return
        if (entry.seq > lastSeqRef.current) lastSeqRef.current = entry.seq
        setEntries((prev) => mergeLogEntries(prev, [entry], 5000))
        setMeta((prev) => ({
          ...prev,
          totalBuffered: prev.capacity > 0 ? Math.min(prev.capacity, prev.totalBuffered + 1) : prev.totalBuffered + 1,
        }))
      }
      try {
        if (source.kind === 'node') {
          await client.streamNodeLogs(streamParams, streamAbort.signal, onEntry)
        } else {
          await client.streamInstanceLogs(source.path, streamParams, streamAbort.signal, onEntry)
        }
        if (!stale() && !streamAbort.signal.aborted) {
          startIncrementalPoll()
        }
      } catch (err) {
        if (stale() || streamAbort.signal.aborted) return
        if (err instanceof StreamingNotSupportedError) {
          startIncrementalPoll()
          return
        }
        // Gracefully degrade to incremental polling on transient stream disconnects.
        startIncrementalPoll()
      }
    }

    void run()

    return () => {
      cancelled = true
      streamAbort.abort()
      if (pollTimer !== null) window.clearTimeout(pollTimer)
    }
  }, [sourceKey, source, activePeerId, tail, live, reloadNonce, fetchSnapshot, getClient])

  const components = useMemo(() => extractLogComponents(entries, 8), [entries])

  const filtered = useMemo(
    () =>
      filterLogEntriesClient(entries, {
        level,
        component: componentFilter,
        q: query,
      }),
    [entries, level, componentFilter, query],
  )

  const rowVirt = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 28,
    overscan: 25,
  })

  useEffect(() => {
    if (autoFollow && filtered.length > 0) {
      rowVirt.scrollToIndex(filtered.length - 1, { align: 'end' })
    }
  }, [filtered.length, autoFollow, rowVirt])

  const handleDownloadText = () => {
    const text = filtered.map(formatLogEntryText).join('\n') + (filtered.length > 0 ? '\n' : '')
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const baseName = source.kind === 'node' ? 'nexxara-node' : source.path.replace(/[^a-zA-Z0-9._-]+/g, '_')
    a.href = url
    a.download = `${baseName}.log`
    a.click()
    URL.revokeObjectURL(url)
  }

  const modeBadge =
    !live || streamMode === 'paused'
      ? { dot: 'bg-zinc-400', text: zh ? '已暂停' : 'Paused' }
      : streamMode === 'poll'
        ? { dot: 'animate-pulse bg-amber-400', text: zh ? '增量轮询 (afterSeq)' : 'Incremental Poll' }
        : { dot: 'animate-pulse bg-emerald-400', text: zh ? '实时流 (NDJSON)' : 'Live Stream' }

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', !compact && 'nx-card overflow-hidden rounded-xl')}>
      {/* Filter & Action Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--subtle)]/50 px-3.5 py-2.5">
        {/* Level pills */}
        <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5 text-[11px]">
          {LEVEL_OPTIONS.map((opt) => (
            <button
              key={opt.value || 'all'}
              type="button"
              onClick={() => setLevel(opt.value)}
              className={cn(
                'nx-mono cursor-pointer rounded-md px-2 py-0.5 font-medium transition',
                level === opt.value
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Component input */}
        <input
          type="text"
          value={componentFilter}
          onChange={(e) => setComponentFilter(e.target.value)}
          placeholder={zh ? '组件 (如 cluster, api)' : 'Component (cluster, api)'}
          className="nx-input nx-mono h-7 w-40 rounded-lg px-2.5 text-[11.5px]"
        />

        {/* Keyword search */}
        <div className="relative min-w-[160px] flex-1">
          <Search className="pointer-events-none absolute top-1.5 left-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={zh ? '搜索消息或属性键值…' : 'Search message or attrs…'}
            className="nx-input h-7 w-full rounded-lg py-1 pr-2.5 pl-8 text-[12px]"
          />
        </div>

        {/* Tail selector */}
        <select
          value={tail}
          onChange={(e) => setTail(Number(e.target.value))}
          className="nx-input nx-mono h-7 rounded-lg px-2 text-[11.5px]"
          title={zh ? '初始加载行数 (tail)' : 'Initial tail lines'}
        >
          <option value={200}>tail 200</option>
          <option value={500}>tail 500</option>
          <option value={1000}>tail 1000</option>
          <option value={2000}>tail 2000</option>
        </select>

        {/* Live & Controls */}
        <div className="flex items-center gap-1">
          <Button size="sm" variant={live ? 'secondary' : 'primary'} onClick={() => setLive((v) => !v)}>
            {live ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {live ? (zh ? '暂停' : 'Pause') : zh ? '恢复' : 'Live'}
          </Button>
          <Button
            size="sm"
            variant={autoFollow ? 'primary' : 'secondary'}
            onClick={() => setAutoFollow((v) => !v)}
            title={zh ? '自动滚动到底部' : 'Auto-scroll to bottom'}
          >
            <ArrowDownToLine className="h-3 w-3" />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setReloadNonce((n) => n + 1)}
            title={zh ? '重新拉取快照' : 'Reload snapshot'}
          >
            <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={filtered.length === 0}
            onClick={handleDownloadText}
            title={zh ? '导出当前日志为文本 (.log)' : 'Download visible logs (.log)'}
          >
            <Download className="h-3 w-3" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={entries.length === 0}
            onClick={() => {
              setEntries([])
              setSelectedEntry(null)
            }}
            title={zh ? '清空当前视图' : 'Clear view'}
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        </div>
      </div>

      {/* Ring Buffer Telemetry + Quick Component Chips */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-[11px] text-[var(--fg-muted)]">
        <div className="nx-mono flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-[var(--fg-secondary)]">
            <span className={cn('h-1.5 w-1.5 rounded-full', modeBadge.dot)} />
            {modeBadge.text}
          </span>
          <span>
            {zh ? '显示' : 'Showing'} <strong className="text-[var(--fg)]">{filtered.length}</strong> / {entries.length}
          </span>
          {meta.capacity > 0 && (
            <span>
              {zh ? '环形缓存' : 'Ring'} {meta.totalBuffered} / {meta.capacity}
            </span>
          )}
          {meta.dropped > 0 && (
            <Badge tone="warn" className="px-1.5 py-0 text-[10px]">
              {zh ? `已淘汰 ${meta.dropped}` : `dropped ${meta.dropped}`}
            </Badge>
          )}
          {meta.truncated && (
            <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">
              truncated
            </Badge>
          )}
        </div>

        {components.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {components.map((c) => {
              const active = componentFilter.toLowerCase() === c.toLowerCase()
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setComponentFilter(active ? '' : c)}
                  className={cn(
                    'nx-mono cursor-pointer rounded border px-1.5 py-0 text-[10px] transition',
                    active
                      ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]'
                      : 'border-[var(--border)] bg-[var(--subtle)] text-[var(--fg-muted)] hover:text-[var(--fg)]',
                  )}
                >
                  {c}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {error && (
        <div className="border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-[12px] text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {/* Virtualized Structured Log Rows */}
      <div
        ref={scrollRef}
        className="nx-mono min-h-[260px] flex-1 overflow-auto bg-[var(--bg)]/60 text-[11.5px]"
      >
        {loading && entries.length === 0 ? (
          <div className="py-12 text-center text-[12px] text-[var(--fg-muted)]">
            {zh ? '正在读取结构化日志缓冲区…' : 'Loading structured log buffer…'}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-[12px] text-[var(--fg-muted)]">
            {zh ? '当前筛选条件下暂无日志记录' : 'No matching log entries'}
          </div>
        ) : (
          <div style={{ height: `${rowVirt.getTotalSize()}px`, position: 'relative' }}>
            {rowVirt.getVirtualItems().map((v) => {
              const e = filtered[v.index]
              const st = logLevelStyle(e.level)
              const isSel = selectedEntry && selectedEntry.seq === e.seq && selectedEntry.time === e.time
              const attrPairs = e.attrs ? Object.entries(e.attrs) : []
              return (
                <div
                  key={`${e.seq}-${v.index}`}
                  onClick={() => setSelectedEntry(isSel ? null : e)}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${v.size}px`,
                    transform: `translateY(${v.start}px)`,
                  }}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 border-b border-[var(--border)]/45 px-3 leading-7 transition hover:bg-[var(--elevated)]/70',
                    st.row,
                    isSel && 'bg-[var(--elevated)]',
                  )}
                >
                  <span className="w-[82px] shrink-0 text-[10.5px] text-[var(--fg-muted)] tabular-nums" title={e.time}>
                    {formatLogTime(e.time)}
                  </span>
                  <span
                    className={cn(
                      'inline-flex w-[48px] shrink-0 justify-center rounded border px-1 py-0 text-[9.5px] font-semibold leading-4',
                      st.badge,
                    )}
                  >
                    {e.level}
                  </span>
                  {e.component && (
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation()
                        setComponentFilter((cur) => (cur === e.component ? '' : e.component || ''))
                      }}
                      title={zh ? '按此组件筛选' : 'Filter by component'}
                      className="max-w-[110px] shrink-0 cursor-pointer truncate rounded bg-[var(--subtle)] px-1.5 py-0 text-[10px] leading-4 text-[var(--fg-secondary)] hover:bg-[var(--elevated)]"
                    >
                      {e.component}
                    </button>
                  )}
                  <span className="min-w-0 flex-1 truncate text-[var(--fg)]" title={e.msg}>
                    {e.msg}
                  </span>
                  {attrPairs.length > 0 && (
                    <span className="hidden max-w-[38%] shrink-0 truncate text-[10.5px] text-[var(--fg-muted)] lg:inline">
                      {attrPairs.map(([k, val]) => `${k}=${val}`).join(' ')}
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Selected Log Entry Detail Inspector Strip */}
      {selectedEntry && (
        <div className="border-t border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="nx-mono flex flex-wrap items-center gap-2">
              <span className={cn('rounded border px-1.5 py-0.5 text-[10px] font-semibold', logLevelStyle(selectedEntry.level).badge)}>
                {selectedEntry.level}
              </span>
              {selectedEntry.component && <Badge tone="neutral">{selectedEntry.component}</Badge>}
              <span className="text-[11px] text-[var(--fg-muted)]">
                #{selectedEntry.seq} · {selectedEntry.time}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <CopyButton text={formatLogEntryText(selectedEntry)} />
              <Button size="sm" variant="ghost" onClick={() => setSelectedEntry(null)}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <div className="nx-mono mt-2 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--subtle)] px-3 py-2 text-[11.5px] text-[var(--fg)]">
            {selectedEntry.msg}
          </div>
          {selectedEntry.attrs && Object.keys(selectedEntry.attrs).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {Object.entries(selectedEntry.attrs).map(([k, val]) => (
                <span
                  key={k}
                  className="nx-mono inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--subtle)] px-2 py-0.5 text-[10.5px]"
                >
                  <span className="text-[var(--fg-muted)]">{k}=</span>
                  <span className="break-all text-[var(--fg)]">{val}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
