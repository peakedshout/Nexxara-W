import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw, RotateCcw, Save, Sliders } from 'lucide-react'
import type { ClusterRuntimeConfig } from '../../api/types'
import { ClusterRuntimeFormFields } from '../../components/ClusterRuntimeFormFields'
import { Badge, Button, CopyButton, EmptyState } from '../../design-system/primitives'
import { joinCsv, normalizeClusterRuntimePayload } from '../../lib/clusterRuntimeForm'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'

interface Props {
  zh: boolean
  onApplied?: () => void
}

export function ClusterRuntimeConfigTab({ zh, onApplied }: Props) {
  const { getClient } = useConnectionStore()
  const { activePeerId } = useStepUpVaultStore()
  const { notify } = useUIStore()

  const { data: cfgView, isLoading, error, refetch } = useQuery({
    queryKey: ['cluster', 'config', activePeerId],
    queryFn: () => getClient().clusterConfig(),
    retry: false,
  })

  const [draft, setDraft] = useState<ClusterRuntimeConfig | null>(null)
  const [tagsText, setTagsText] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reloading, setReloading] = useState(false)

  useEffect(() => {
    setDraft(null)
    setDirty(false)
  }, [activePeerId])

  useEffect(() => {
    if (!cfgView || dirty) return
    const rt = structuredClone(cfgView.runtime || {})
    setDraft(rt)
    setTagsText(joinCsv(rt.tags))
  }, [cfgView, dirty])

  const patchDraft = (updater: (prev: ClusterRuntimeConfig) => ClusterRuntimeConfig) => {
    setDraft((prev) => updater(prev || {}))
    setDirty(true)
  }

  const handleSave = async () => {
    if (!draft) return
    setSaving(true)
    try {
      const payload = normalizeClusterRuntimePayload(draft, tagsText)
      const updated = await getClient().putClusterConfig(payload)
      setDraft(structuredClone(updated.runtime || {}))
      setTagsText(joinCsv(updated.runtime?.tags))
      setDirty(false)
      notify('ok', zh ? '集群运行时配置已保存并热生效' : 'Cluster runtime config saved & hot-applied')
      await refetch()
      onApplied?.()
    } catch (err) {
      notify('err', zh ? '保存集群配置失败' : 'Save cluster config failed', err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleReloadDisk = async () => {
    setReloading(true)
    try {
      const updated = await getClient().reloadClusterConfig()
      setDraft(structuredClone(updated.runtime || {}))
      setTagsText(joinCsv(updated.runtime?.tags))
      setDirty(false)
      notify('ok', zh ? '已从磁盘重载 runtime/cluster.yaml' : 'Reloaded runtime/cluster.yaml from disk')
      await refetch()
      onApplied?.()
    } catch (err) {
      notify('err', zh ? '重载失败' : 'Reload failed', err instanceof Error ? err.message : String(err))
    } finally {
      setReloading(false)
    }
  }

  if (isLoading) {
    return <div className="nx-card p-6 text-[13px] text-[var(--fg-muted)]">{zh ? '正在读取集群运行时配置…' : 'Loading cluster runtime config…'}</div>
  }

  if (error || !cfgView || !draft) {
    return (
      <EmptyState
        icon={<Sliders className="h-5 w-5" />}
        title={zh ? '无法读取集群运行时配置' : 'Cluster runtime config unavailable'}
        action={
          <p className="max-w-md text-center text-[12px] text-[var(--fg-muted)]">
            {error instanceof Error ? error.message : zh ? '目标节点可能尚未升级支持 /api/v1/cluster/config' : 'Target node may not support /api/v1/cluster/config'}
          </p>
        }
      />
    )
  }

  const boot = cfgView.boot

  return (
    <div className="space-y-4">
      {/* Read-only Boot Summary */}
      <div className="nx-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold">
              {zh ? '启动引导配置（只读 · 位于 manager.yaml）' : 'Immutable Boot Config (manager.yaml)'}
            </h3>
            <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
              {zh
                ? '以下身份、席位与监听端口为启动期绑定参数，如需修改请前往「运维模式」编辑 manager.yaml 并重启服务。'
                : 'Identity, tier, and listener bindings are boot-time settings; edit manager.yaml in Ops Mode and restart to change them.'}
            </p>
          </div>
          <Badge tone="neutral">
            <span className="nx-mono">manager.yaml</span>
          </Badge>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="nx-subtle rounded-lg p-3">
            <div className="nx-label">{zh ? '集群 / 节点名' : 'Cluster / Node'}</div>
            <div className="nx-mono mt-1 truncate text-[12.5px] font-medium">
              {boot.clusterName} / {boot.nodeName}
            </div>
          </div>
          <div className="nx-subtle rounded-lg p-3">
            <div className="nx-label">{zh ? '席位 (tier)' : 'Tier'}</div>
            <div className="mt-1 flex items-center gap-1.5">
              <Badge tone={boot.tier === 'seed' ? 'info' : boot.tier === 'member' ? 'ok' : 'warn'}>{boot.tier}</Badge>
              {boot.mptcp && <Badge tone="info">MPTCP</Badge>}
            </div>
          </div>
          <div className="nx-subtle rounded-lg p-3">
            <div className="nx-label">{zh ? '引导能力' : 'Boot Capabilities'}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {boot.signalEnable && <Badge tone="neutral">signal</Badge>}
              {boot.relayEnable && <Badge tone="neutral">relay</Badge>}
              {!boot.signalEnable && !boot.relayEnable && <span className="text-[12px] text-[var(--fg-muted)]">—</span>}
            </div>
          </div>
          <div className="nx-subtle rounded-lg p-3">
            <div className="nx-label">{zh ? '集群监听 (listen)' : 'Listeners'}</div>
            <div className="nx-mono mt-1 space-y-1 text-[11.5px] text-[var(--fg-muted)]">
              {boot.listen && boot.listen.length > 0 ? (
                boot.listen.map((ep, i) => {
                  const full = ep.advertise ? `${ep.addr} → ${ep.advertise}` : ep.addr
                  return (
                    <div key={i} className="flex items-start justify-between gap-1.5">
                      <span className="break-all leading-snug" title={full}>
                        {full}
                      </span>
                      <span className="shrink-0">
                        <CopyButton text={ep.advertise || ep.addr || ''} />
                      </span>
                    </div>
                  )
                })
              ) : (
                <span>outbound_only</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Startup / Runtime Safety Warnings */}
      {cfgView.warnings && cfgView.warnings.length > 0 && (
        <div className="nx-card space-y-2 border border-amber-500/35 bg-amber-500/5 p-4 text-[12px]">
          <div className="flex items-center gap-2 font-medium text-amber-500 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{zh ? '运行态配置安全提醒' : 'Runtime Configuration Warnings'}</span>
          </div>
          <ul className="list-disc space-y-1 pl-5 leading-relaxed text-[var(--fg-secondary)]">
            {cfgView.warnings.map((w, idx) => (
              <li key={idx} className="break-words">
                {w}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Mutable Runtime Configuration */}
      <div className="nx-card space-y-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[14px] font-semibold">
                {zh ? '运行时动态配置（保存即热生效）' : 'Live Runtime Configuration (Hot-Apply)'}
              </h3>
              {cfgView.runtimeFile && (
                <Badge tone="neutral">
                  <span className="nx-mono">{cfgView.runtimeFile}</span>
                </Badge>
              )}
              {dirty && <Badge tone="warn">{zh ? '有未保存更改' : 'Unsaved'}</Badge>}
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
              {zh
                ? '修改后原子持久化到 runtime/cluster.yaml 并实时广播到集群，无需重启进程。'
                : 'Atomically persisted to runtime/cluster.yaml and hot-applied without restarting the node.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" disabled={reloading || saving} onClick={() => void handleReloadDisk()}>
              <RefreshCw className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`} />
              {zh ? '从磁盘重载' : 'Reload Disk'}
            </Button>
            {dirty && (
              <Button
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  const rt = structuredClone(cfgView.runtime || {})
                  setDraft(rt)
                  setTagsText(joinCsv(rt.tags))
                  setDirty(false)
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {zh ? '撤销' : 'Reset'}
              </Button>
            )}
            <Button size="sm" variant="primary" disabled={saving || !dirty} onClick={() => void handleSave()}>
              <Save className="h-3.5 w-3.5" />
              {saving ? (zh ? '应用中…' : 'Applying…') : zh ? '保存并热生效' : 'Save & Hot-Apply'}
            </Button>
          </div>
        </div>

        <ClusterRuntimeFormFields
          value={draft}
          onPatch={patchDraft}
          zh={zh}
          mode="online"
          tier={boot.tier}
          showRelaySection={Boolean(boot.relayEnable || draft.relay)}
          tagsText={tagsText}
          onTagsTextChange={(raw) => {
            setTagsText(raw)
            setDirty(true)
          }}
        />
      </div>
    </div>
  )
}
