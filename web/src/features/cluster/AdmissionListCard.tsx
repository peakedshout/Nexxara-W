import React, { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Plus, Search, Trash2 } from 'lucide-react'
import type { AdmissionEntry } from '../../api/types'
import { Badge, Button } from '../../design-system/primitives'

export function AdmissionListCard({
  zh,
  kind,
  icon,
  title,
  hint,
  emptyText,
  reasonPlaceholder,
  removeLabel,
  batchRemoveLabel,
  entries,
  peerValue,
  setPeerValue,
  reasonValue,
  setReasonValue,
  ttlValue,
  setTtlValue,
  onAdd,
  onRemoveOne,
  onRemoveBatch,
}: {
  zh: boolean
  kind: 'blacklist' | 'whitelist'
  icon: React.ReactNode
  title: string
  hint: string
  emptyText: string
  reasonPlaceholder: string
  removeLabel: string
  batchRemoveLabel: string
  entries: AdmissionEntry[]
  peerValue: string
  setPeerValue: (v: string) => void
  reasonValue: string
  setReasonValue: (v: string) => void
  ttlValue: string
  setTtlValue: (v: string) => void
  onAdd: (e: React.FormEvent) => Promise<void>
  onRemoveOne: (peerId: string) => Promise<void>
  onRemoveBatch: (peerIds: string[]) => Promise<void>
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [filter, setFilter] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return entries
    return entries.filter(
      (e) =>
        e.peerId.toLowerCase().includes(q) ||
        (e.reason || '').toLowerCase().includes(q),
    )
  }, [entries, filter])

  const entryIdSet = useMemo(() => new Set(entries.map((e) => e.peerId)), [entries])
  const activeSelected = useMemo(() => selectedIds.filter((id) => entryIdSet.has(id)), [selectedIds, entryIdSet])
  const visibleIds = useMemo(() => filtered.map((e) => e.peerId), [filtered])
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => activeSelected.includes(id))

  const toggleOne = (peerId: string) => {
    setSelectedIds((prev) => (prev.includes(peerId) ? prev.filter((id) => id !== peerId) : [...prev, peerId]))
  }

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)))
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])))
    }
  }

  const handleBatch = async () => {
    if (activeSelected.length === 0) return
    setBatchBusy(true)
    try {
      await onRemoveBatch(activeSelected)
      setSelectedIds([])
    } finally {
      setBatchBusy(false)
    }
  }

  return (
    <div className="nx-card space-y-3 rounded-xl p-4 sm:p-5">
      {/* Header with Collapse Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="inline-flex cursor-pointer items-center gap-2 rounded-md py-0.5 text-left text-[13.5px] font-semibold transition hover:opacity-80"
          aria-expanded={!collapsed}
        >
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          )}
          {icon}
          <span>{title}</span>
          <Badge tone={kind === 'blacklist' ? 'err' : 'ok'}>{entries.length}</Badge>
        </button>
        <span className="text-[11px] text-[var(--fg-muted)]">{hint}</span>
      </div>

      {!collapsed && (
        <>
          <form onSubmit={onAdd} className="grid grid-cols-12 items-center gap-2">
            <input
              type="text"
              value={peerValue}
              onChange={(e) => setPeerValue(e.target.value)}
              placeholder="PeerID"
              className="nx-input nx-mono col-span-12 h-8 rounded-lg px-2.5 text-[12px] sm:col-span-5"
              required
            />
            <input
              type="text"
              value={reasonValue}
              onChange={(e) => setReasonValue(e.target.value)}
              placeholder={reasonPlaceholder}
              className="nx-input col-span-6 h-8 rounded-lg px-2.5 text-[12px] sm:col-span-4"
            />
            <input
              type="number"
              min={0}
              value={ttlValue}
              onChange={(e) => setTtlValue(e.target.value)}
              placeholder="TTL(s)"
              title={zh ? '过期秒数（0=永久）' : 'TTL seconds (0=permanent)'}
              className="nx-input nx-mono col-span-4 h-8 rounded-lg px-2 text-[12px] sm:col-span-2"
            />
            <Button
              size="sm"
              variant={kind === 'blacklist' ? 'danger' : 'primary'}
              type="submit"
              className="col-span-2 h-8 justify-center px-0 sm:col-span-1"
              title={zh ? '添加条目' : 'Add entry'}
            >
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </form>

          {/* Always-visible Multi-Select & Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[var(--border)] py-2 text-[11.5px]">
            <label
              className={`inline-flex items-center gap-1.5 ${
                entries.length === 0 ? 'cursor-not-allowed text-[var(--fg-muted)] opacity-60' : 'cursor-pointer text-[var(--fg-secondary)]'
              }`}
            >
              <input
                type="checkbox"
                checked={allVisibleSelected}
                disabled={entries.length === 0}
                onChange={toggleAllVisible}
                className="accent-zinc-900 dark:accent-zinc-100"
              />
              <span>
                {zh
                  ? activeSelected.length > 0
                    ? `已选 ${activeSelected.length} / ${entries.length}`
                    : `全选 (${filtered.length})`
                  : activeSelected.length > 0
                    ? `${activeSelected.length} / ${entries.length} selected`
                    : `Select all (${filtered.length})`}
              </span>
            </label>

            <div className="flex flex-1 flex-wrap items-center justify-end gap-2 sm:flex-initial">
              {entries.length > 0 && (
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="pointer-events-none absolute top-2 left-2 h-3 w-3 text-[var(--fg-muted)]" />
                  <input
                    type="text"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder={zh ? '筛选 PeerID / 备注...' : 'Filter PeerID / note...'}
                    className="nx-input h-7 w-full rounded-md pr-2 pl-6 text-[11px] sm:w-40"
                  />
                </div>
              )}
              {activeSelected.length > 0 && (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={batchBusy}
                  onClick={() => void handleBatch()}
                  className="h-7 whitespace-nowrap"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{batchBusy ? '...' : `${batchRemoveLabel} (${activeSelected.length})`}</span>
                </Button>
              )}
            </div>
          </div>

          <div className="max-h-72 space-y-1.5 overflow-auto pr-0.5">
            {entries.length === 0 ? (
              <div className="nx-subtle rounded-lg px-3 py-4 text-center text-[12px] text-[var(--fg-muted)]">
                {emptyText}
              </div>
            ) : filtered.length === 0 ? (
              <div className="nx-subtle rounded-lg px-3 py-4 text-center text-[12px] text-[var(--fg-muted)]">
                {zh ? '无匹配条目' : 'No matching entries'}
              </div>
            ) : (
              filtered.map((entry) => {
                const checked = activeSelected.includes(entry.peerId)
                return (
                  <div
                    key={entry.peerId}
                    className={`nx-subtle flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-[12px] transition ${
                      checked ? 'border-sky-500/40 bg-sky-500/5' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOne(entry.peerId)}
                        className="shrink-0 cursor-pointer accent-zinc-900 dark:accent-zinc-100"
                      />
                      <div className="min-w-0">
                        <div className="nx-mono truncate font-medium">{entry.peerId}</div>
                        <div className="truncate text-[11px] text-[var(--fg-muted)]">
                          {entry.reason || '—'} ·{' '}
                          {entry.expiresAt ? new Date(entry.expiresAt).toLocaleString() : zh ? '永久' : 'Permanent'}
                        </div>
                      </div>
                    </div>
                    <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => void onRemoveOne(entry.peerId)}>
                      <Trash2 className="h-3 w-3" />
                      <span>{removeLabel}</span>
                    </Button>
                  </div>
                )
              })
            )}
          </div>
        </>
      )}
    </div>
  )
}
