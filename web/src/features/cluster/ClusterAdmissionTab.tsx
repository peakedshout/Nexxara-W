import { useEffect, useMemo, useState } from 'react'
import { Ban, ShieldAlert, UserCheck } from 'lucide-react'
import type { AdmissionPolicyView, ClusterLeafSessionView, ClusterNodeView } from '../../api/types'
import { Badge, Button, EmptyState, HelpTip } from '../../design-system/primitives'
import { cn, shortPeerId } from '../../lib/format'
import { useConnectionStore } from '../../stores/connectionStore'
import { useUIStore } from '../../stores/uiStore'
import { AdmissionListCard } from './AdmissionListCard'

export interface ClusterAdmissionTabProps {
  zh: boolean
  activePeerId: string | null
  admissionPolicy: AdmissionPolicyView | null | undefined
  nodes: ClusterNodeView[]
  leaves: ClusterLeafSessionView[]
  onRefresh: () => Promise<void>
}

export function ClusterAdmissionTab({
  zh,
  activePeerId,
  admissionPolicy,
  nodes,
  leaves,
  onRefresh,
}: ClusterAdmissionTabProps) {
  const { notify } = useUIStore()
  const { getClient } = useConnectionStore()

  const [admMode, setAdmMode] = useState<'denylist' | 'allowlist'>('denylist')
  const [admScopeTiers, setAdmScopeTiers] = useState<('seed' | 'member' | 'leaf')[]>([])
  const [admDirty, setAdmDirty] = useState(false)
  const [admSaving, setAdmSaving] = useState(false)
  const [blPeer, setBlPeer] = useState('')
  const [blReason, setBlReason] = useState('')
  const [blTtl, setBlTtl] = useState('0')
  const [wlPeer, setWlPeer] = useState('')
  const [wlReason, setWlReason] = useState('')
  const [wlTtl, setWlTtl] = useState('0')
  const [importingWl, setImportingWl] = useState(false)

  useEffect(() => {
    setAdmDirty(false)
  }, [activePeerId])

  useEffect(() => {
    if (!admissionPolicy || admDirty) return
    setAdmMode(admissionPolicy.mode)
    setAdmScopeTiers(admissionPolicy.scopeTiers || [])
  }, [admissionPolicy, admDirty])

  const importableOnlinePeers = useMemo(() => {
    const existing = new Set((admissionPolicy?.whitelist || []).map((e) => e.peerId))
    const scope = new Set(admScopeTiers)
    const matchTier = (t?: string) => scope.size === 0 || (t ? scope.has(t as 'seed' | 'member' | 'leaf') : false)
    const out: { peerId: string; label: string }[] = []
    const seen = new Set<string>()
    for (const n of nodes) {
      if (n.isSelf || existing.has(n.peerId) || seen.has(n.peerId) || !matchTier(n.tier)) continue
      seen.add(n.peerId)
      out.push({ peerId: n.peerId, label: n.nodeName || shortPeerId(n.peerId) })
    }
    for (const lf of leaves) {
      if (existing.has(lf.peerId) || seen.has(lf.peerId) || !matchTier('leaf')) continue
      seen.add(lf.peerId)
      out.push({ peerId: lf.peerId, label: lf.nodeName || shortPeerId(lf.peerId) })
    }
    return out
  }, [admissionPolicy?.whitelist, admScopeTiers, leaves, nodes])

  const handleSaveAdmissionMode = async () => {
    setAdmSaving(true)
    try {
      await getClient().admissionUpdatePolicy({ mode: admMode, scopeTiers: admScopeTiers })
      setAdmDirty(false)
      await onRefresh()
      notify('ok', zh ? `准入模式已更新 (${admMode})` : `Admission policy updated (${admMode})`)
    } catch (err) {
      notify('err', zh ? '准入策略更新失败' : 'Admission update failed', err instanceof Error ? err.message : String(err))
    } finally {
      setAdmSaving(false)
    }
  }

  const handleAddBlacklist = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!blPeer.trim()) return
    try {
      const res = await getClient().admissionAddBlacklist({
        peerId: blPeer.trim(),
        reason: blReason.trim() || undefined,
        ttlSeconds: Math.max(0, Number(blTtl) || 0),
      })
      setBlPeer('')
      setBlReason('')
      setBlTtl('0')
      await onRefresh()
      notify('ok', zh ? `已加入黑名单${res.kicked ? '并踢线' : ''}` : `Added to blacklist${res.kicked ? ' (kicked)' : ''}`)
    } catch (err) {
      notify('err', zh ? '添加黑名单失败' : 'Add blacklist failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleRemoveBlacklist = async (peerId: string) => {
    try {
      await getClient().admissionRemoveBlacklist(peerId)
      await onRefresh()
      notify('ok', zh ? '已移出黑名单' : 'Removed from blacklist')
    } catch (err) {
      notify('err', zh ? '移除失败' : 'Remove failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleAddWhitelist = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!wlPeer.trim()) return
    try {
      await getClient().admissionAddWhitelist({
        peerId: wlPeer.trim(),
        reason: wlReason.trim() || undefined,
        ttlSeconds: Math.max(0, Number(wlTtl) || 0),
      })
      setWlPeer('')
      setWlReason('')
      setWlTtl('0')
      await onRefresh()
      notify('ok', zh ? '已加入白名单' : 'Added to whitelist')
    } catch (err) {
      notify('err', zh ? '添加白名单失败' : 'Add whitelist failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleRemoveWhitelist = async (peerId: string) => {
    try {
      const res = await getClient().admissionRemoveWhitelist(peerId)
      await onRefresh()
      notify('ok', zh ? `已移出白名单${res.kicked ? '并断开连接' : ''}` : `Removed from whitelist${res.kicked ? ' (kicked)' : ''}`)
    } catch (err) {
      notify('err', zh ? '移除失败' : 'Remove failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleRemoveBlacklistBatch = async (peerIds: string[]) => {
    try {
      for (const pid of peerIds) {
        await getClient().admissionRemoveBlacklist(pid)
      }
      await onRefresh()
      notify('ok', zh ? `已批量撤销 ${peerIds.length} 条黑名单` : `Unbanned ${peerIds.length} peers`)
    } catch (err) {
      notify('err', zh ? '批量撤销失败' : 'Batch unban failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleRemoveWhitelistBatch = async (peerIds: string[]) => {
    try {
      for (const pid of peerIds) {
        await getClient().admissionRemoveWhitelist(pid)
      }
      await onRefresh()
      notify('ok', zh ? `已批量移出 ${peerIds.length} 条白名单` : `Removed ${peerIds.length} peers from whitelist`)
    } catch (err) {
      notify('err', zh ? '批量移出失败' : 'Batch remove failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleImportOnlineToWhitelist = async () => {
    if (importableOnlinePeers.length === 0) return
    setImportingWl(true)
    try {
      for (const p of importableOnlinePeers) {
        await getClient().admissionAddWhitelist({
          peerId: p.peerId,
          reason: `online peer (${p.label})`,
          ttlSeconds: 0,
        })
      }
      await onRefresh()
      notify(
        'ok',
        zh ? `已导入 ${importableOnlinePeers.length} 个在线节点至白名单` : `Imported ${importableOnlinePeers.length} online peers to whitelist`,
      )
    } catch (err) {
      notify('err', zh ? '批量导入失败' : 'Import failed', err instanceof Error ? err.message : String(err))
    } finally {
      setImportingWl(false)
    }
  }

  if (!admissionPolicy?.enabled) {
    return (
      <EmptyState
        icon={<ShieldAlert className="h-6 w-6" />}
        title={
          zh
            ? '动态准入控制插件未启用（需在 manager.yaml 开启 admission.enable: true）'
            : 'Peer Admission disabled (set admission.enable: true in manager.yaml)'
        }
      />
    )
  }

  return (
    <div className="space-y-4">
      <div className="nx-card space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            <span>{zh ? '节点动态准入策略 (Peer Admission)' : 'Peer Admission Policy'}</span>
            <Badge tone={admissionPolicy.mode === 'allowlist' ? 'warn' : 'info'}>{admissionPolicy.mode}</Badge>
            {admDirty && (
              <Badge tone="warn" dot>
                {zh ? '未保存' : 'Modified'}
              </Badge>
            )}
          </div>
          <Button size="sm" variant="primary" disabled={admSaving || !admDirty} onClick={() => void handleSaveAdmissionMode()}>
            {admSaving ? '...' : zh ? '保存模式' : 'Save Mode'}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="nx-label mb-1.5 flex items-center gap-1">
              <span>{zh ? '默认准入模式' : 'Admission Mode'}</span>
              <HelpTip term="admission_mode" size="xs" />
            </label>
            <div className="flex gap-2">
              {(['denylist', 'allowlist'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setAdmMode(m)
                    setAdmDirty(true)
                  }}
                  className={cn(
                    'flex-1 cursor-pointer rounded-lg border px-3 py-2 text-left text-[12px] transition',
                    admMode === m
                      ? 'border-sky-500/60 bg-sky-500/10 text-[var(--fg)]'
                      : 'border-[var(--border)] bg-[var(--subtle)] text-[var(--fg-secondary)]',
                  )}
                >
                  <div className="nx-mono font-semibold">{m}</div>
                  <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                    {m === 'denylist'
                      ? zh
                        ? '默认放行，拦截黑名单节点'
                        : 'Allow by default, block blacklisted peers'
                      : zh
                        ? '默认拒绝，仅放行白名单节点'
                        : 'Deny by default, allow whitelisted peers only'}
                  </div>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="nx-label mb-1.5 flex items-center gap-1">
              <span>{zh ? '生效席位范围 (scopeTiers，留空表示全部席位)' : 'Scope Tiers (empty = all tiers)'}</span>
              <HelpTip term="admission_scope" size="xs" />
            </label>
            <div className="flex flex-wrap gap-2 pt-1">
              {(['seed', 'member', 'leaf'] as const).map((tier) => {
                const checked = admScopeTiers.includes(tier)
                return (
                  <label
                    key={tier}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px]',
                      checked ? 'border-sky-500/60 bg-sky-500/10 text-sky-400' : 'border-[var(--border)] bg-[var(--subtle)]',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setAdmDirty(true)
                        setAdmScopeTiers((prev) =>
                          e.target.checked ? Array.from(new Set([...prev, tier])) : prev.filter((t) => t !== tier),
                        )
                      }}
                    />
                    <span className="nx-mono">{tier}</span>
                  </label>
                )
              })}
            </div>
          </div>
        </div>

        {admMode === 'allowlist' &&
          (admissionPolicy.whitelist.length === 0 || (admScopeTiers.length === 0 && importableOnlinePeers.length > 0)) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/8 px-4 py-3 text-[12px]">
              <div className="min-w-0 flex-1 text-amber-700 dark:text-amber-300">
                {admScopeTiers.length === 0
                  ? zh
                    ? '防自锁提示：白名单模式当前作用于全部席位，未加入白名单的骨干与叶端在重连时将被拒绝。建议仅限定叶端（leaf）或先导入当前在线节点。'
                    : 'Lockout guard: allowlist currently applies to all tiers. Unlisted backbone & leaf peers will be rejected on reconnect — scope to leaf or import online peers first.'
                  : zh
                    ? '当前白名单为空，生效席位内的新接入与重连将被全部拒绝。'
                    : 'Whitelist is empty; all new connections and reconnects in the selected tiers will be denied.'}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {(admScopeTiers.length === 0 || admScopeTiers.some((t) => t !== 'leaf')) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setAdmScopeTiers(['leaf'])
                      setAdmDirty(true)
                    }}
                  >
                    {zh ? '仅限定叶端 (leaf)' : 'Scope to Leaf Only'}
                  </Button>
                )}
                {importableOnlinePeers.length > 0 && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={importingWl}
                    onClick={() => void handleImportOnlineToWhitelist()}
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    {importingWl
                      ? '...'
                      : zh
                        ? `导入在线节点 (${importableOnlinePeers.length})`
                        : `Import Online (${importableOnlinePeers.length})`}
                  </Button>
                )}
              </div>
            </div>
          )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <AdmissionListCard
          zh={zh}
          kind="blacklist"
          icon={<Ban className="h-4 w-4 text-rose-400" />}
          title={zh ? '黑名单 (Blacklist)' : 'Blacklist'}
          hint={zh ? '加入后立即踢断活跃连接' : 'Instant kick on add'}
          emptyText={zh ? '黑名单为空' : 'No blacklisted peers'}
          reasonPlaceholder={zh ? '封禁原因' : 'Reason'}
          removeLabel={zh ? '撤销拉黑' : 'Unban'}
          batchRemoveLabel={zh ? '批量撤销拉黑' : 'Unban selected'}
          entries={admissionPolicy.blacklist}
          peerValue={blPeer}
          setPeerValue={setBlPeer}
          reasonValue={blReason}
          setReasonValue={setBlReason}
          ttlValue={blTtl}
          setTtlValue={setBlTtl}
          onAdd={handleAddBlacklist}
          onRemoveOne={handleRemoveBlacklist}
          onRemoveBatch={handleRemoveBlacklistBatch}
        />
        <AdmissionListCard
          zh={zh}
          kind="whitelist"
          icon={<UserCheck className="h-4 w-4 text-emerald-400" />}
          title={zh ? '白名单 (Whitelist)' : 'Whitelist'}
          hint={zh ? 'allowlist 模式下移除即踢线' : 'Remove kicks in allowlist mode'}
          emptyText={zh ? '白名单为空' : 'No whitelisted peers'}
          reasonPlaceholder={zh ? '备注' : 'Note'}
          removeLabel={zh ? '移出' : 'Remove'}
          batchRemoveLabel={zh ? '批量移出' : 'Remove selected'}
          entries={admissionPolicy.whitelist}
          peerValue={wlPeer}
          setPeerValue={setWlPeer}
          reasonValue={wlReason}
          setReasonValue={setWlReason}
          ttlValue={wlTtl}
          setTtlValue={setWlTtl}
          onAdd={handleAddWhitelist}
          onRemoveOne={handleRemoveWhitelist}
          onRemoveBatch={handleRemoveWhitelistBatch}
        />
      </div>
    </div>
  )
}
