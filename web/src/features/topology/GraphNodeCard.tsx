import { useEffect, useRef, useState } from 'react'
import { Handle, Position, useNodesInitialized, useReactFlow, type Node, type NodeProps } from '@xyflow/react'
import { Copy, Crosshair, Maximize2, Trash2, Unlink } from 'lucide-react'
import { Badge, HelpTip, stateTone, TermTooltip } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import type { GlossaryKey } from '../../lib/glossary'
import type { StarNodeData } from '../../lib/graphLayout'
import { useUIStore } from '../../stores/uiStore'
import { getAccent } from './topologyModel'

function badgeGlossaryTerm(badge: string): GlossaryKey | null {
  const b = badge.trim().toLowerCase()
  if (b === 'seed') return 'seed'
  if (b === 'member') return 'member'
  if (b === 'leaf') return 'leaf'
  if (b === 'hop') return 'hop'
  if (b === 'outbound_only' || b === 'rev-rpc') return 'outbound_only'
  if (b === 'signal') return 'signal'
  if (b === 'relay') return 'relay'
  if (b.startsWith('nxrpc:') || b.startsWith('rev:')) return 'nxrpc_reverse'
  if (b === 'reality') return 'reality'
  if (b === 'hybrid' || b === 'p2p_only' || b === 'relay_only' || b === 'p2p/mesh') return 'mesh_mode'
  if (b.includes('cluster') && b.includes('tunnel')) return 'cluster_tunnel'
  return null
}

function formatDynamicChip(raw: string, zh: boolean): string {
  const instMatch = /^__instances:(\d+)$/.exec(raw)
  if (instMatch) {
    const n = Number(instMatch[1])
    return zh ? `${n} 实例` : `${n} inst`
  }
  if (raw === '__remote_inst') return zh ? '远端实例' : 'Remote'
  return raw
}

export function GraphNodeCard({ data, selected }: NodeProps<Node<StarNodeData>>) {
  const lang = useUIStore((s) => s.lang)
  const zh = lang === 'zh'
  const acc = getAccent(data.kind, data.spec)
  const Icon = acc.icon
  const roleLabel = zh ? acc.zh : acc.en
  const displayLabel = data.labelI18n ? (zh ? data.labelI18n.zh : data.labelI18n.en) : data.label
  const displaySubtitle = data.subtitleI18n ? (zh ? data.subtitleI18n.zh : data.subtitleI18n.en) : data.subtitle
  const badges = (data.badges || []).map((b) => formatDynamicChip(b, zh))
  const inputs = (data.inputs || []).map((i) => formatDynamicChip(i, zh))
  const outputs = (data.outputs || []).map((o) => formatDynamicChip(o, zh))
  const dimmed = Boolean((data as Record<string, unknown>).dimmed)
  const lineageActive = Boolean((data as Record<string, unknown>).lineageActive)
  const liveBps = Number((data as Record<string, unknown>).liveBps || 0)
  const displayMetric =
    liveBps > 0
      ? data.metricText
      : data.metricI18n
        ? zh
          ? data.metricI18n.zh
          : data.metricI18n.en
        : data.metricText

  const isClusterNode = ['node', 'cluster_seed', 'cluster_infra', 'cluster_member', 'cluster_leaf', 'coordinator', 'egress', 'transit', 'entry', 'gateway'].includes(data.kind)
  const inRowLabel = isClusterNode ? (zh ? '接入' : 'IN') : zh ? '入站' : 'IN'
  const outRowLabel = isClusterNode ? (zh ? '供给' : 'OUT') : zh ? '出站' : 'OUT'
  const handleCls =
    '!z-30 !h-3 !w-3 !cursor-crosshair !rounded-full !border-2 !border-zinc-400 dark:!border-zinc-500 !bg-white dark:!bg-[#1b1b20] shadow-xs transition-colors group-hover:!border-sky-400 hover:!border-sky-300 hover:!bg-sky-400'

  return (
    <div
      className={cn(
        'group relative w-[272px] rounded-xl border border-[var(--border-strong)]/70 bg-[var(--surface)] shadow-[0_6px_22px_rgba(0,0,0,0.08)] transition-all duration-150 dark:shadow-[0_12px_30px_rgba(0,0,0,0.52)]',
        selected
          ? cn('ring-2', acc.ring)
          : lineageActive
            ? 'border-sky-400/70 ring-1 ring-sky-400/35'
            : 'hover:border-[var(--border-strong)]',
        dimmed && 'opacity-30 saturate-50',
      )}
    >
      <Handle id="top" type="source" position={Position.Top} className={handleCls} />
      <Handle id="bottom" type="source" position={Position.Bottom} className={handleCls} />
      <Handle id="left" type="source" position={Position.Left} className={handleCls} />
      <Handle id="right" type="source" position={Position.Right} className={handleCls} />

      {/* Header Band */}
      <div className="flex items-center justify-between gap-2 rounded-t-[11px] border-b border-zinc-200/70 bg-zinc-50/90 px-3 py-2 dark:border-zinc-800 dark:bg-white/[0.03]">
        <div className="flex min-w-0 items-center gap-2">
          <div className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border', acc.iconWrap)}>
            <Icon className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="nx-mono truncate text-[12px] font-semibold leading-tight text-[var(--fg)]" title={displayLabel}>
              {displayLabel}
            </div>
            <div className="text-[10px] leading-tight text-[var(--fg-muted)]">{roleLabel}</div>
          </div>
        </div>
        {data.status && (
          <Badge tone={stateTone(data.status)} dot className="shrink-0 px-1.5 py-0 text-[9.5px]">
            {data.status}
          </Badge>
        )}
      </div>

      {/* Body: Function I/O + Footer */}
      <div className="space-y-2 px-3 py-2.5">
        {displaySubtitle && inputs.length === 0 && outputs.length === 0 && (
          <div className="nx-mono truncate text-[11px] text-[var(--fg-secondary)]">
            {displaySubtitle}
          </div>
        )}

        {(inputs.length > 0 || outputs.length > 0) && (
          <div className="space-y-1.5">
            {inputs.length > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="w-6 shrink-0 text-[10px] font-semibold text-emerald-500 dark:text-emerald-400">{inRowLabel}</span>
                <div className="flex min-w-0 items-center gap-1 overflow-hidden">
                  {inputs.slice(0, 2).map((item) => (
                    <span
                      key={item}
                      title={item}
                      className="nx-mono max-w-[138px] truncate rounded-md border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                    >
                      {item}
                    </span>
                  ))}
                  {inputs.length > 2 && (
                    <span className="nx-mono shrink-0 text-[9.5px] text-[var(--fg-muted)]">+{inputs.length - 2}</span>
                  )}
                </div>
              </div>
            )}
            {outputs.length > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="w-6 shrink-0 text-[10px] font-semibold text-violet-500 dark:text-violet-400">{outRowLabel}</span>
                <div className="flex min-w-0 items-center gap-1 overflow-hidden">
                  {outputs.slice(0, 2).map((item) => (
                    <span
                      key={item}
                      title={item}
                      className="nx-mono max-w-[138px] truncate rounded-md border border-violet-500/20 bg-violet-500/10 px-1.5 py-0.5 text-[10px] text-violet-700 dark:text-violet-300"
                    >
                      {item}
                    </span>
                  ))}
                  {outputs.length > 2 && (
                    <span className="nx-mono shrink-0 text-[9.5px] text-[var(--fg-muted)]">+{outputs.length - 2}</span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {(badges.length > 0 || displayMetric || data.drillTarget) && (
          <div className="flex flex-wrap items-center justify-between gap-1 border-t border-zinc-200/70 pt-1.5 dark:border-zinc-800">
            <div className="flex flex-wrap gap-1">
              {badges.slice(0, 3).map((b) => {
                const term = badgeGlossaryTerm(b)
                const chip = (
                  <span className="nx-mono rounded bg-zinc-100 px-1.5 py-0.5 text-[9.5px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {b}
                  </span>
                )
                return term ? (
                  <TermTooltip key={b} term={term}>
                    {chip}
                  </TermTooltip>
                ) : (
                  <span key={b}>{chip}</span>
                )
              })}
            </div>
            <div className="flex items-center gap-1.5">
              {displayMetric && (
                <span className={cn('nx-mono inline-flex items-center gap-1 text-[10px] font-medium', liveBps > 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-[var(--fg-secondary)]')}>
                  {liveBps > 0 && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
                  {displayMetric}
                </span>
              )}
              {data.drillTarget && (
                <Maximize2 className="h-3 w-3 text-[var(--fg-muted)] opacity-60 transition group-hover:opacity-100" />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function FitViewController({
  trigger,
  nodeCount,
  focusTarget,
}: {
  trigger: number
  nodeCount: number
  focusTarget: { x: number; y: number; seq: number } | null
}) {
  const { fitView, setCenter } = useReactFlow()
  const nodesInitialized = useNodesInitialized()
  const lastFittedTrigger = useRef(-1)
  const lastFocusSeq = useRef(-1)

  useEffect(() => {
    if (nodeCount === 0 || !nodesInitialized) return
    if (lastFittedTrigger.current === trigger) return
    let raf1 = 0
    let raf2 = 0
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        lastFittedTrigger.current = trigger
        void fitView({ padding: 0.08, minZoom: 0.25, maxZoom: 0.98, duration: 180 })
      })
    })
    return () => {
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
    }
  }, [trigger, nodeCount, nodesInitialized, fitView])

  useEffect(() => {
    if (!focusTarget || focusTarget.seq === lastFocusSeq.current) return
    lastFocusSeq.current = focusTarget.seq
    void setCenter(focusTarget.x + 136, focusTarget.y + 72, { zoom: 0.96, duration: 240 })
  }, [focusTarget, setCenter])

  return null
}

export function NodeContextMenu({
  menu,
  zh,
  canEdit,
  canDuplicate,
  canDelete,
  canDrill,
  onClose,
  onFocus,
  onDuplicate,
  onDisconnect,
  onDrill,
  onDelete,
}: {
  menu: { x: number; y: number; nodeId: string; label: string }
  zh: boolean
  canEdit: boolean
  canDuplicate: boolean
  canDelete: boolean
  canDrill: boolean
  onClose: () => void
  onFocus: () => void
  onDuplicate: () => void
  onDisconnect: () => void
  onDrill: () => void
  onDelete: () => void
}) {
  useEffect(() => {
    const close = () => onClose()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return (
    <div
      style={{ left: menu.x, top: menu.y }}
      onClick={(e) => e.stopPropagation()}
      className="nx-card fixed z-50 min-w-[168px] overflow-hidden rounded-xl p-1 text-[12px] shadow-2xl"
    >
      <div className="nx-mono truncate border-b border-[var(--border)] px-2.5 py-1.5 text-[10.5px] font-semibold text-[var(--fg-muted)]">
        {menu.label}
      </div>
      <button
        type="button"
        onClick={() => { onFocus(); onClose() }}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--elevated)]"
      >
        <Crosshair className="h-3.5 w-3.5 text-sky-400" />
        <span>{zh ? '聚焦居中' : 'Focus & Center'}</span>
      </button>
      {canDrill && (
        <button
          type="button"
          onClick={() => { onDrill(); onClose() }}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--elevated)]"
        >
          <Maximize2 className="h-3.5 w-3.5 text-emerald-400" />
          <span>{zh ? '下钻查看' : 'Drill Down'}</span>
        </button>
      )}
      {canDuplicate && (
        <button
          type="button"
          onClick={() => { onDuplicate(); onClose() }}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--elevated)]"
        >
          <Copy className="h-3.5 w-3.5 text-violet-400" />
          <span>{zh ? '复制节点' : 'Duplicate Node'}</span>
        </button>
      )}
      {canEdit && (
        <button
          type="button"
          onClick={() => { onDisconnect(); onClose() }}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--elevated)]"
        >
          <Unlink className="h-3.5 w-3.5 text-amber-400" />
          <span>{zh ? '断开全部连线' : 'Disconnect Edges'}</span>
        </button>
      )}
      {canDelete && (
        <button
          type="button"
          onClick={() => { onDelete(); onClose() }}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-red-500 hover:bg-red-500/10 dark:text-red-400"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{zh ? '删除节点' : 'Delete Node'}</span>
        </button>
      )}
    </div>
  )
}

export function InputField({
  label,
  tip,
  value,
  onChange,
  type = 'text',
}: {
  label: string
  tip?: GlossaryKey
  value: string
  onChange: (val: string) => void
  type?: string
}) {
  return (
    <div>
      <label className="nx-label mb-1 flex items-center gap-1">
        <span>{label}</span>
        {tip && <HelpTip term={tip} size="xs" />}
      </label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
      />
    </div>
  )
}

export function BufferedCsvField({
  resetKey,
  label,
  tip,
  value,
  placeholder,
  onCommit,
}: {
  resetKey: string
  label: string
  tip?: GlossaryKey
  value: string
  placeholder?: string
  onCommit: (raw: string) => void
}) {
  const [draft, setDraft] = useState(value)
  const focusedRef = useRef(false)

  useEffect(() => {
    setDraft(value)
  }, [resetKey])

  useEffect(() => {
    if (!focusedRef.current) setDraft(value)
  }, [value])

  return (
    <div>
      <label className="nx-label mb-1 flex items-center gap-1">
        <span>{label}</span>
        {tip && <HelpTip term={tip} size="xs" />}
      </label>
      <input
        type="text"
        value={draft}
        placeholder={placeholder}
        onFocus={() => {
          focusedRef.current = true
        }}
        onBlur={() => {
          focusedRef.current = false
          onCommit(draft)
        }}
        onChange={(e) => {
          const next = e.target.value
          setDraft(next)
          onCommit(next)
        }}
        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
      />
    </div>
  )
}
