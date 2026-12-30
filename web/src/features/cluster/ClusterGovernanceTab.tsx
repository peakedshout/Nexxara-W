import { useEffect, useState } from 'react'
import { KeyRound, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import type {
  ClusterACLRule,
  ClusterCapabilityGrant,
  ClusterPolicyView,
  ClusterStatusView,
} from '../../api/types'
import { Badge, Button, HelpTip } from '../../design-system/primitives'
import { splitCsv } from '../../lib/clusterRuntimeForm'
import { shortPeerId } from '../../lib/format'
import { useConnectionStore } from '../../stores/connectionStore'
import { useUIStore } from '../../stores/uiStore'
import { ClusterInvitesPanel } from './ClusterInvitesPanel'

export interface ClusterGovernanceTabProps {
  zh: boolean
  activePeerId: string | null
  status: ClusterStatusView
  clusterPolicy: ClusterPolicyView | null | undefined
  activeGrant: ClusterCapabilityGrant | null | undefined
  onPolicySaved: () => Promise<void>
}

export function ClusterGovernanceTab({
  zh,
  activePeerId,
  status,
  clusterPolicy,
  activeGrant,
  onPolicySaved,
}: ClusterGovernanceTabProps) {
  const { notify } = useUIStore()
  const { getClient } = useConnectionStore()

  const [aclRules, setAclRules] = useState<ClusterACLRule[]>([])
  const [aclDirty, setAclDirty] = useState(false)
  const [aclSaving, setAclSaving] = useState(false)

  useEffect(() => {
    setAclDirty(false)
  }, [activePeerId])

  useEffect(() => {
    if (!clusterPolicy || aclDirty) return
    setAclRules(clusterPolicy.acls || [])
  }, [clusterPolicy, aclDirty])

  const updateAclRule = (idx: number, patch: Partial<ClusterACLRule>) => {
    setAclDirty(true)
    setAclRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  }

  const addAclRule = () => {
    setAclDirty(true)
    setAclRules((prev) => [
      ...prev,
      {
        id: `rule-${prev.length + 1}`,
        subjectTags: ['dev'],
        allowExports: ['egress:*'],
        allowHops: ['*'],
        allowTempExport: false,
      },
    ])
  }

  const handleSavePolicy = async () => {
    setAclSaving(true)
    try {
      const res = await getClient().clusterUpdatePolicy(aclRules)
      setAclDirty(false)
      await onPolicySaved()
      notify(
        'ok',
        zh
          ? `ACL 策略已签发 (v${res.policyVersion ?? (status.policyVersion || 0) + 1})`
          : `Policy signed (v${res.policyVersion ?? ''})`,
      )
    } catch (err) {
      notify('err', zh ? '策略更新失败' : 'Policy update failed', err instanceof Error ? err.message : String(err))
    } finally {
      setAclSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      {status.tier === 'seed' && <ClusterInvitesPanel zh={zh} />}

      {status.tier === 'seed' && (
        <div className="nx-card space-y-4 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-[14px] font-semibold">
                <ShieldCheck className="h-4 w-4 text-sky-400" />
                <span>{zh ? '集群 ACL 治理策略（Seed 签发）' : 'Cluster ACL Policy (Seed Signed)'}</span>
                <HelpTip term="acl_policy" size="xs" />
                <Badge tone="info">v{clusterPolicy?.version ?? status.policyVersion ?? 0}</Badge>
                {aclDirty && (
                  <Badge tone="warn" dot>
                    {zh ? '未签发' : 'Modified'}
                  </Badge>
                )}
              </div>
              <div className="mt-1 text-[12px] text-[var(--fg-muted)]">
                {zh
                  ? '实时同步自 GET /api/v1/cluster/policy；控制叶端裁剪路由视图、短期能力票据签发范围与协调器 Pairwise ACL。'
                  : 'Loaded live from GET /api/v1/cluster/policy; governs leaf scoped route views, short-lived grants, and Pairwise ACLs.'}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {aclDirty && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setAclRules(clusterPolicy?.acls || [])
                    setAclDirty(false)
                  }}
                >
                  {zh ? '放弃更改' : 'Discard'}
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={addAclRule}>
                <Plus className="h-3.5 w-3.5" /> {zh ? '添加规则' : 'Add Rule'}
              </Button>
              <Button size="sm" variant="primary" disabled={aclSaving} onClick={() => void handleSavePolicy()}>
                {aclSaving ? '...' : zh ? '签发并同步策略' : 'Sign & Push Policy'}
              </Button>
            </div>
          </div>

          {aclRules.length === 0 ? (
            <div className="nx-subtle rounded-xl p-6 text-center text-[12px] text-[var(--fg-muted)]">
              {zh
                ? '当前无 ACL 规则（默认拒绝所有未授权叶端接入）。点击「添加规则」开始配置。'
                : 'No ACL rules configured (fail-closed for leaves). Click Add Rule to start.'}
            </div>
          ) : (
            <div className="space-y-3">
              {aclRules.map((rule, idx) => (
                <div key={idx} className="nx-subtle space-y-3 rounded-xl p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="nx-label">{zh ? '规则 ID' : 'Rule ID'}</span>
                      <input
                        type="text"
                        value={rule.id || ''}
                        onChange={(e) => updateAclRule(idx, { id: e.target.value })}
                        className="nx-input nx-mono w-48 rounded-md px-2 py-1 text-[12px]"
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setAclDirty(true)
                        setAclRules((prev) => prev.filter((_, i) => i !== idx))
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '主体节点 (subjectPeers)' : 'Subject Peers'}</label>
                      <input
                        type="text"
                        value={(rule.subjectPeers || []).join(', ')}
                        onChange={(e) => updateAclRule(idx, { subjectPeers: splitCsv(e.target.value) })}
                        placeholder="peerId, nodeName, *"
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '主体标签 (subjectTags)' : 'Subject Tags'}</label>
                      <input
                        type="text"
                        value={(rule.subjectTags || []).join(', ')}
                        onChange={(e) => updateAclRule(idx, { subjectTags: splitCsv(e.target.value) })}
                        placeholder="dev, guest"
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 flex items-center gap-1">
                        <span>{zh ? '允许出口 (allowExports)' : 'Allow Exports'}</span>
                        <HelpTip term="exports" size="xs" />
                      </label>
                      <input
                        type="text"
                        value={(rule.allowExports || []).join(', ')}
                        onChange={(e) => updateAclRule(idx, { allowExports: splitCsv(e.target.value) })}
                        placeholder="egress:hk, service:nas, *"
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 flex items-center gap-1">
                        <span>{zh ? '允许跳板 (allowHops)' : 'Allow Hops'}</span>
                        <HelpTip term="allow_hops" size="xs" />
                      </label>
                      <input
                        type="text"
                        value={(rule.allowHops || []).join(', ')}
                        onChange={(e) => updateAclRule(idx, { allowHops: splitCsv(e.target.value) })}
                        placeholder="tag:sg, *"
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '限定信令落点 (allowSignals)' : 'Allow Signals'}</label>
                      <input
                        type="text"
                        value={(rule.allowSignals || []).join(', ')}
                        onChange={(e) => updateAclRule(idx, { allowSignals: splitCsv(e.target.value) })}
                        placeholder={zh ? '留空表示任意健康信令锚点' : 'Empty = any healthy signal peer'}
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '配额标签 (quota)' : 'Quota Profile'}</label>
                      <input
                        type="text"
                        value={rule.quota || ''}
                        onChange={(e) => updateAclRule(idx, { quota: e.target.value || undefined })}
                        placeholder="std-100m"
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                      />
                    </div>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[12px]">
                    <input
                      type="checkbox"
                      checked={Boolean(rule.allowTempExport)}
                      onChange={(e) => updateAclRule(idx, { allowTempExport: e.target.checked })}
                    />
                    <span>{zh ? '允许叶端通过上游代理临时暴露服务 (allowTempExport)' : 'Allow proxy-endorsed temporary leaf exports'}</span>
                    <HelpTip term="allow_temp_export" size="xs" />
                  </label>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {status.tier === 'member' && (
        <div className="nx-card space-y-4 rounded-xl p-5">
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span>{zh ? '成员节点锚定状态与已同步 ACL（只读）' : 'Member Anchor & Synced ACL Policy (Read-Only)'}</span>
            <Badge tone={status.degraded ? 'warn' : 'ok'} dot>
              {status.degraded ? (zh ? '失锚降级' : 'Degraded') : zh ? 'Seed 脉冲锚定正常' : 'Seed Anchored'}
            </Badge>
            <Badge tone="info">v{clusterPolicy?.version ?? status.policyVersion ?? 0}</Badge>
          </div>
          {(clusterPolicy?.acls || []).length > 0 ? (
            <div className="space-y-2">
              {(clusterPolicy?.acls || []).map((rule, idx) => (
                <div
                  key={rule.id || idx}
                  className="nx-subtle flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-2.5 text-[12px]"
                >
                  <div className="flex items-center gap-2">
                    <span className="nx-mono font-medium">{rule.id || `rule-${idx + 1}`}</span>
                    {(rule.subjectTags || []).map((t) => (
                      <Badge key={t}>#{t}</Badge>
                    ))}
                    {(rule.subjectPeers || []).map((p) => (
                      <Badge key={p}>{shortPeerId(p, 8, 4)}</Badge>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(rule.allowExports || []).map((e) => (
                      <Badge key={e} tone="ok">
                        {e}
                      </Badge>
                    ))}
                    {rule.quota && <Badge tone="info">{rule.quota}</Badge>}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[12.5px] text-[var(--fg-muted)]">
              {zh ? '当前无已同步 ACL 规则（仅 seed 席位可签发策略）。' : 'No synced ACL rules (only seed peers may author policies).'}
            </div>
          )}
        </div>
      )}

      {(status.tier === 'leaf' || activeGrant) && (
        <div className="nx-card space-y-4 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[14px] font-semibold">
              <KeyRound className="h-4 w-4 text-amber-400" />
              <span>{zh ? '叶端短期能力票据 (Capability Grant)' : 'Leaf Capability Grant'}</span>
              <HelpTip term="capability_grant" size="xs" />
            </div>
            {activeGrant && (
              <Badge tone="ok" dot>
                v{activeGrant.policyVersion ?? 0}
              </Badge>
            )}
          </div>
          {activeGrant ? (
            <div className="space-y-3 text-[12px]">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="nx-subtle rounded-lg p-3">
                  <div className="nx-label">{zh ? '签发 Seed' : 'Issuer Seed'}</div>
                  <div className="nx-mono mt-1">{shortPeerId(activeGrant.issuerPeerId, 10, 6)}</div>
                </div>
                <div className="nx-subtle rounded-lg p-3">
                  <div className="nx-label">{zh ? '签发时间' : 'Issued At'}</div>
                  <div className="nx-mono mt-1">{new Date(activeGrant.issuedAt).toLocaleString()}</div>
                </div>
                <div className="nx-subtle rounded-lg p-3">
                  <div className="nx-label">{zh ? '过期时间' : 'Expires At'}</div>
                  <div className="nx-mono mt-1">{new Date(activeGrant.expiresAt).toLocaleString()}</div>
                </div>
                <div className="nx-subtle rounded-lg p-3">
                  <div className="nx-label">{zh ? '配额' : 'Quota'}</div>
                  <div className="nx-mono mt-1">{activeGrant.quota || '—'}</div>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="nx-label">{zh ? '授权出口清单 (allowExports)' : 'Authorized Exports'}</div>
                <div className="flex flex-wrap gap-1.5">
                  {(activeGrant.allowExports || []).length > 0 ? (
                    (activeGrant.allowExports || []).map((e, i) => (
                      <Badge key={i} tone={e.kind === 'egress' ? 'ok' : 'info'}>
                        {e.kind}:{e.name} @ {shortPeerId(e.peerId, 6, 4)}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-[var(--fg-muted)]">—</span>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="nx-label">{zh ? '授权跳板 (allowHops)' : 'Authorized Hops'}</div>
                <div className="flex flex-wrap gap-1.5">
                  {(activeGrant.allowHops || []).length > 0 ? (
                    (activeGrant.allowHops || []).map((h) => <Badge key={h}>{shortPeerId(h, 8, 6)}</Badge>)
                  ) : (
                    <span className="text-[var(--fg-muted)]">—</span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-[12px] text-[var(--fg-muted)]">
              {zh ? '当前尚未持有有效 Seed 签名能力票据。' : 'No active seed-signed capability grant held.'}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
