import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { APIRequestError } from '../../api/client'
import type { ClusterInviteView } from '../../api/types'
import { Badge, Button, CopyButton, HelpTip } from '../../design-system/primitives'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'

interface Props {
  zh: boolean
}

export function ClusterInvitesPanel({ zh }: Props) {
  const { notify } = useUIStore()
  const { getClient } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const [tier, setTier] = useState<'member' | 'leaf'>('member')
  const [nodeName, setNodeName] = useState('')
  const [infra, setInfra] = useState<('signal' | 'relay' | 'hop')[]>([])
  const [tagsText, setTagsText] = useState('')
  const [ttlMin, setTtlMin] = useState('60')
  const [maxUses, setMaxUses] = useState('1')
  const [certDays, setCertDays] = useState('90')
  const [creating, setCreating] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [minted, setMinted] = useState<ClusterInviteView | null>(null)
  const [disabledHint, setDisabledHint] = useState('')

  const {
    data: invites = [],
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['cluster', 'invites', activePeerId],
    queryFn: async () => {
      try {
        const list = await getClient(activePeerId).clusterInvites()
        setDisabledHint('')
        return list
      } catch (err) {
        if (err instanceof APIRequestError && (err.status === 403 || err.status === 404)) {
          setDisabledHint(err.message)
          return []
        }
        throw err
      }
    },
    refetchInterval: 15000,
  })

  const toggleInfra = (cap: 'signal' | 'relay' | 'hop') => {
    setInfra((prev) => (prev.includes(cap) ? prev.filter((x) => x !== cap) : [...prev, cap]))
  }

  const handleMint = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreating(true)
    try {
      const tags = tagsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
      const res = await getClient(activePeerId).createClusterInvite({
        tier,
        ...(nodeName.trim() ? { nodeName: nodeName.trim() } : {}),
        ...(tier === 'member' && infra.length > 0 ? { infra } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        ttlSeconds: Math.max(60, (Number(ttlMin) || 60) * 60),
        maxUses: Math.max(1, Number(maxUses) || 1),
        certTtlDays: Math.max(1, Number(certDays) || 90),
      })
      setMinted(res)
      setDisabledHint('')
      await refetch()
      notify('ok', zh ? '已签发 Join Token 入网邀请' : 'Join Token minted')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (err instanceof APIRequestError && err.status === 403) setDisabledHint(msg)
      notify('err', zh ? '签发失败' : 'Mint failed', msg)
    } finally {
      setCreating(false)
    }
  }

  const handleRevoke = async (tokenId: string) => {
    setRevokingId(tokenId)
    try {
      await getClient(activePeerId).revokeClusterInvite(tokenId)
      if (minted?.tokenId === tokenId) setMinted(null)
      await refetch()
      notify('ok', zh ? `已吊销邀请 ${tokenId}` : `Revoked invite ${tokenId}`)
    } catch (err) {
      notify('err', zh ? '吊销失败' : 'Revoke failed', err instanceof Error ? err.message : String(err))
    } finally {
      setRevokingId(null)
    }
  }

  const joinCmd = minted?.joinToken ? `nexxara join ${minted.joinToken}` : ''

  return (
    <div className="nx-card space-y-4 rounded-xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <KeyRound className="h-4 w-4 text-emerald-400" />
            <span>{zh ? 'Join Token 在线安全入网（Seed 签发）' : 'Join Token Enrollment (Seed Issued)'}</span>
            <HelpTip term="cluster_join_token" size="xs" />
            <Badge tone="neutral">{invites.length}</Badge>
          </div>
          <div className="mt-1 text-[12px] text-[var(--fg-muted)]">
            {zh
              ? '生成短期、限次、固定 CA 指纹的入网令牌（nxj1...），新节点一条命令完成密钥生成与证书签发。'
              : 'Mint short-lived, CA-fingerprint-pinned tokens (nxj1...) so new peers enroll with one command while keeping private keys local.'}
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void refetch()}>
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      {disabledHint && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-300">
          {zh
            ? `当前 Seed 未开启在线入网签发（需在 manager.yaml 的 identity.caKeyPath 配置 CA 私钥）：${disabledHint}`
            : `Online enrollment is disabled on this Seed (configure identity.caKeyPath in manager.yaml): ${disabledHint}`}
        </div>
      )}

      {/* Mint Form */}
      <form onSubmit={handleMint} className="nx-subtle space-y-3 rounded-xl p-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-2">
            <label className="nx-label mb-1 block">{zh ? '节点席位' : 'Tier'}</label>
            <select
              value={tier}
              onChange={(e) => setTier(e.target.value as 'member' | 'leaf')}
              className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]"
            >
              <option value="member">member</option>
              <option value="leaf">leaf</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="nx-label mb-1 block">{zh ? '预设节点名 (可选)' : 'Node Name (Opt)'}</label>
            <input
              type="text"
              value={nodeName}
              onChange={(e) => setNodeName(e.target.value)}
              placeholder="worker-01"
              className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="nx-label mb-1 block">{zh ? '预设标签 (逗号分隔)' : 'Tags (CSV)'}</label>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="hk, edge"
              className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="nx-label mb-1 block">{zh ? '有效期(分)' : 'TTL(m)'}</label>
            <input
              type="text"
              inputMode="numeric"
              value={ttlMin}
              onChange={(e) => setTtlMin(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
              className="nx-input nx-mono w-full rounded-lg px-2 py-1.5 text-[12px]"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="nx-label mb-1 block">{zh ? '次数' : 'Uses'}</label>
            <input
              type="text"
              inputMode="numeric"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
              className="nx-input nx-mono w-full rounded-lg px-2 py-1.5 text-[12px]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="nx-label mb-1 block">{zh ? '证书天数' : 'Cert Days'}</label>
            <input
              type="text"
              inputMode="numeric"
              value={certDays}
              onChange={(e) => setCertDays(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
              className="nx-input nx-mono w-full rounded-lg px-2 py-1.5 text-[12px]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {tier === 'member' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--fg-muted)]">{zh ? '授予能力：' : 'Infra:'}</span>
              {(['signal', 'relay', 'hop'] as const).map((cap) => {
                const active = infra.includes(cap)
                return (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => toggleInfra(cap)}
                    className={`cursor-pointer rounded-md border px-2 py-0.5 text-[11px] transition ${
                      active
                        ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]'
                        : 'border-[var(--border)] text-[var(--fg-muted)] hover:border-[var(--fg-muted)]'
                    }`}
                  >
                    {cap}
                  </button>
                )
              })}
            </div>
          ) : (
            <span className="text-[11px] text-[var(--fg-muted)]">
              {zh ? 'leaf 节点不授予基础设施能力，受上方 ACL 策略约束。' : 'Leaf peers receive scoped ACL views and no infra capabilities.'}
            </span>
          )}
          <Button type="submit" size="sm" variant="primary" disabled={creating}>
            <Plus className="h-3.5 w-3.5" />
            {creating ? '...' : zh ? '生成 Join Token' : 'Mint Join Token'}
          </Button>
        </div>
      </form>

      {/* Newly Minted One-Time Display */}
      {minted?.joinToken && (
        <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-emerald-300">
              <span>{zh ? '新签发入网命令（Token 仅本次可见，请立即复制）' : 'New Join Command (shown once — copy now)'}</span>
              <Badge tone="ok">{minted.tier}</Badge>
            </div>
            <CopyButton text={joinCmd} label={zh ? '复制入网命令' : 'Copy Command'} />
          </div>
          <code className="nx-mono block overflow-x-auto rounded-lg bg-[var(--surface)] px-3 py-2 text-[11.5px] text-[var(--fg)]">
            {joinCmd}
          </code>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
            <span className="nx-mono truncate">
              ID: {minted.tokenId}
              {minted.caFingerprint ? ` · CA: ${minted.caFingerprint.slice(0, 18)}…` : ''}
            </span>
            <CopyButton text={minted.joinToken} label={zh ? '仅复制 Token' : 'Copy Token'} />
          </div>
        </div>
      )}

      {/* Active Invites Table */}
      {invites.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
          <table className="w-full min-w-[540px] text-left text-[12px]">
            <thead className="border-b border-[var(--border)] bg-[var(--subtle)] text-[11px] text-[var(--fg-muted)]">
              <tr>
                <th className="px-3 py-2">Token ID</th>
                <th className="px-3 py-2">{zh ? '席位 / 能力' : 'Tier / Infra'}</th>
                <th className="px-3 py-2">{zh ? '节点名 / 标签' : 'Name / Tags'}</th>
                <th className="px-3 py-2">{zh ? '剩余次数' : 'Uses'}</th>
                <th className="px-3 py-2">{zh ? '过期时间' : 'Expires'}</th>
                <th className="px-3 py-2 text-right">{zh ? '操作' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {invites.map((inv) => (
                <tr key={inv.tokenId}>
                  <td className="nx-mono px-3 py-2 text-[11.5px]">{inv.tokenId}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      <Badge tone={inv.tier === 'member' ? 'ok' : 'warn'}>{inv.tier}</Badge>
                      {(inv.infra || []).map((c) => (
                        <Badge key={c} tone="info">{c}</Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {inv.nodeName && <span className="nx-mono">{inv.nodeName}</span>}
                      {(inv.tags || []).map((t) => (
                        <Badge key={t}>#{t}</Badge>
                      ))}
                      {!inv.nodeName && !(inv.tags && inv.tags.length) && <span className="text-[var(--fg-muted)]">—</span>}
                    </div>
                  </td>
                  <td className="nx-mono px-3 py-2">
                    {inv.remainingUses} / {inv.maxUses}
                  </td>
                  <td className="nx-mono px-3 py-2 text-[11px] text-[var(--fg-muted)]">
                    {new Date(inv.expiresAt).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={revokingId === inv.tokenId}
                      onClick={() => void handleRevoke(inv.tokenId)}
                    >
                      <Trash2 className="h-3 w-3" />
                      {zh ? '吊销' : 'Revoke'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
