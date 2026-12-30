import { Code2, Download, KeyRound, Play, Terminal } from 'lucide-react'
import type {
  GraphCompileResult,
  InstanceLinkRequest,
  InstanceLinkResult,
  MeshCompileResult,
} from '../../api/types'
import { Badge, Button, CopyButton, Drawer } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import type { AnyObj } from '../../lib/xraySchemas'
import { InboundConfigDrawer, OutboundConfigDrawer } from '../instances/ProtocolDrawers'
import { InputField } from './GraphNodeCard'

export interface PairDraftState {
  fromPath: string
  toPath: string
  linkType: InstanceLinkRequest['linkType']
  network: NonNullable<InstanceLinkRequest['network']>
  addr: string
  nodeName: string
}

export interface ExtNodeDraftState {
  name: string
  protocol: 'vless' | 'vmess' | 'trojan' | 'shadowsocks' | 'socks' | 'http'
  address: string
  port: number
  secret: string
}

export interface ExtLinkDraftState {
  fromPath: string
  targetLabel: string
  protocol: string
  address: string
  port: number
  secret: string
  outboundTag: string
  setAsDefault: boolean
  domains: string
}

export function TopologyModals({
  zh,
  pairDraft,
  setPairDraft,
  pairPreview,
  setPairPreview,
  pairPreviewTab,
  setPairPreviewTab,
  pairingBusy,
  onRunCrossInstancePair,
  protoDrawerKind,
  setProtoDrawerKind,
  selectedNodeKind,
  selectedNodeSpec,
  instanceTransports,
  instanceOutboundTags,
  onSaveNodeSpec,
  previewDrawer,
  setPreviewDrawer,
  compilePreview,
  meshBundleDrawer,
  setMeshBundleDrawer,
  meshResult,
  activeBundleId,
  setActiveBundleId,
  bundleFileTab,
  setBundleFileTab,
  onDownloadZip,
  onApplyCompiledNodeLocally,
  onNavigateCluster,
  extNodeDraft,
  setExtNodeDraft,
  onAddExternalInstance,
  extLinkDraft,
  setExtLinkDraft,
  extLinkBusy,
  onApplyExternalLink,
}: {
  zh: boolean
  pairDraft: PairDraftState | null
  setPairDraft: (v: PairDraftState | null) => void
  pairPreview: InstanceLinkResult | null
  setPairPreview: (v: InstanceLinkResult | null) => void
  pairPreviewTab: 'from' | 'to'
  setPairPreviewTab: (v: 'from' | 'to') => void
  pairingBusy: boolean
  onRunCrossInstancePair: (dryRun: boolean) => Promise<void>
  protoDrawerKind: 'inbound' | 'outbound' | null
  setProtoDrawerKind: (v: 'inbound' | 'outbound' | null) => void
  selectedNodeKind?: string
  selectedNodeSpec: AnyObj | null
  instanceTransports: { name: string; type: string }[]
  instanceOutboundTags: string[]
  onSaveNodeSpec: (spec: AnyObj) => void
  previewDrawer: boolean
  setPreviewDrawer: (v: boolean) => void
  compilePreview: GraphCompileResult | null
  meshBundleDrawer: boolean
  setMeshBundleDrawer: (v: boolean) => void
  meshResult: MeshCompileResult | null
  activeBundleId: string
  setActiveBundleId: (id: string) => void
  bundleFileTab: 'service' | 'manager' | 'runtime'
  setBundleFileTab: (v: 'service' | 'manager' | 'runtime') => void
  onDownloadZip: () => void
  onApplyCompiledNodeLocally: (nodeOut: { servicePath?: string; serviceYaml?: string }) => Promise<void>
  onNavigateCluster: () => void
  extNodeDraft: ExtNodeDraftState | null
  setExtNodeDraft: (v: ExtNodeDraftState | null) => void
  onAddExternalInstance: () => void
  extLinkDraft: ExtLinkDraftState | null
  setExtLinkDraft: (v: ExtLinkDraftState | null) => void
  extLinkBusy: boolean
  onApplyExternalLink: () => Promise<void>
}) {
  return (
    <>
      {/* Cross-Instance Atomic Pairing Dialog (L3) */}
      {pairDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setPairDraft(null)}
        >
          <div
            className="nx-card w-full max-w-2xl space-y-4 rounded-2xl p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold">{zh ? '跨实例互联配对' : 'Cross-Instance Pairing'}</h3>
              <button
                type="button"
                onClick={() => setPairDraft(null)}
                className="cursor-pointer text-[12px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
              >
                ✕
              </button>
            </div>
            <div className="nx-subtle nx-mono rounded-lg px-3 py-2 text-[11.5px]">
              {pairDraft.fromPath.replace(/^service\//, '')} → {pairDraft.toPath.replace(/^service\//, '')}
            </div>
            <div className="grid grid-cols-2 gap-3 text-[12px]">
              <div>
                <label className="nx-label mb-1 block">{zh ? '互联方式' : 'Link Type'}</label>
                <select
                  value={pairDraft.linkType}
                  onChange={(e) => {
                    setPairPreview(null)
                    setPairDraft({ ...pairDraft, linkType: e.target.value as InstanceLinkRequest['linkType'] })
                  }}
                  className="nx-input w-full rounded-lg px-2.5 py-1.5"
                >
                  <option value="nxrpc_reverse">{zh ? 'nxrpc 反向穿透' : 'nxrpc Reverse'}</option>
                  <option value="nxrpc_forward">{zh ? 'nxrpc 正向通道' : 'nxrpc Forward'}</option>
                  <option value="local_port">{zh ? '本机端口级联' : 'Local Port Cascade'}</option>
                </select>
              </div>
              {(pairDraft.linkType === 'nxrpc_reverse' || pairDraft.linkType === 'nxrpc_forward') && (
                <div>
                  <label className="nx-label mb-1 block">{zh ? '承载协议' : 'Network'}</label>
                  <select
                    value={pairDraft.network}
                    onChange={(e) => {
                      setPairPreview(null)
                      setPairDraft({ ...pairDraft, network: e.target.value as NonNullable<InstanceLinkRequest['network']> })
                    }}
                    className="nx-input w-full rounded-lg px-2.5 py-1.5"
                  >
                    <option value="tcp">tcp</option>
                    <option value="quic">quic</option>
                    <option value="tls">tls</option>
                    <option value="ws">ws</option>
                    <option value="wss">wss</option>
                  </select>
                </div>
              )}
              <InputField
                label={pairDraft.linkType === 'local_port' ? (zh ? '本机监听地址' : 'Local Addr') : zh ? '通道地址' : 'Listen Addr'}
                value={pairDraft.addr}
                onChange={(v) => {
                  setPairPreview(null)
                  setPairDraft({ ...pairDraft, addr: v })
                }}
              />
              {pairDraft.linkType === 'nxrpc_reverse' && (
                <InputField
                  label={zh ? '注册标识名' : 'Node Name'}
                  value={pairDraft.nodeName}
                  onChange={(v) => {
                    setPairPreview(null)
                    setPairDraft({ ...pairDraft, nodeName: v })
                  }}
                />
              )}
            </div>

            {pairPreview && (
              <div className="space-y-2 border-t border-[var(--border)] pt-3">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone={pairPreview.valid ? 'ok' : 'err'} dot>
                    {pairPreview.valid ? (zh ? '校验通过' : 'Valid') : zh ? '校验失败' : 'Invalid'}
                  </Badge>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant={pairPreviewTab === 'from' ? 'primary' : 'secondary'} onClick={() => setPairPreviewTab('from')}>
                      {pairPreview.from.path.replace(/^service\//, '')}
                    </Button>
                    <Button size="sm" variant={pairPreviewTab === 'to' ? 'primary' : 'secondary'} onClick={() => setPairPreviewTab('to')}>
                      {pairPreview.to.path.replace(/^service\//, '')}
                    </Button>
                  </div>
                </div>
                {pairPreview.issues && pairPreview.issues.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-[11.5px] text-red-400">
                    {pairPreview.issues.map((iss, i) => (
                      <div key={i} className="nx-mono">{iss.path}: {iss.message}</div>
                    ))}
                  </div>
                )}
                {pairPreview.valid && (
                  <pre className="nx-subtle nx-mono max-h-56 overflow-auto rounded-lg p-3 text-[11px] leading-relaxed">
                    {pairPreviewTab === 'from' ? pairPreview.from.serviceYaml : pairPreview.to.serviceYaml}
                  </pre>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => setPairDraft(null)}>{zh ? '取消' : 'Cancel'}</Button>
              <Button size="sm" variant="secondary" disabled={pairingBusy} onClick={() => void onRunCrossInstancePair(true)}>
                <Code2 className="h-3.5 w-3.5" /> {zh ? '预览' : 'Preview'}
              </Button>
              <Button size="sm" variant="primary" disabled={pairingBusy} onClick={() => void onRunCrossInstancePair(false)}>
                {pairingBusy ? '...' : zh ? '应用并重载' : 'Apply & Reload'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Full Protocol Drawers */}
      <InboundConfigDrawer
        open={protoDrawerKind === 'inbound' && selectedNodeKind === 'inbound'}
        initial={selectedNodeSpec}
        transports={instanceTransports}
        onClose={() => setProtoDrawerKind(null)}
        onSave={onSaveNodeSpec}
      />
      <OutboundConfigDrawer
        open={protoDrawerKind === 'outbound' && selectedNodeKind === 'outbound'}
        initial={selectedNodeSpec}
        transports={instanceTransports}
        otherOutboundTags={instanceOutboundTags}
        onClose={() => setProtoDrawerKind(null)}
        onSave={onSaveNodeSpec}
      />

      {/* YAML Preview Drawer */}
      <Drawer open={previewDrawer} onClose={() => setPreviewDrawer(false)} title="YAML" widthClass="max-w-2xl">
        {compilePreview && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Badge tone={compilePreview.valid ? 'ok' : 'err'} dot>{compilePreview.valid ? (zh ? '通过' : 'Valid') : zh ? '失败' : 'Invalid'}</Badge>
              {compilePreview.serviceYaml && <CopyButton text={compilePreview.serviceYaml} />}
            </div>
            {compilePreview.issues && compilePreview.issues.length > 0 && (
              <div className="space-y-1.5">
                {compilePreview.issues.map((iss, i) => {
                  const isWarn = iss.level === 'warning'
                  return (
                    <div
                      key={i}
                      className={cn(
                        'nx-mono rounded-lg border px-2.5 py-1.5 text-[11.5px]',
                        isWarn
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                          : 'border-red-500/30 bg-red-500/10 text-red-500 dark:text-red-400',
                      )}
                    >
                      {isWarn ? '[WARN] ' : ''}{iss.path ? `${iss.path}: ` : ''}{iss.message}
                    </div>
                  )
                })}
              </div>
            )}
            {compilePreview.serviceYaml && (
              <pre className="nx-subtle nx-mono max-h-[65vh] overflow-auto rounded-xl p-3.5 text-[11.5px] leading-relaxed">{compilePreview.serviceYaml}</pre>
            )}
          </div>
        )}
      </Drawer>

      {/* Mesh Output Drawer (Step 4: Local Apply + Node Bootstrap Deployment Guide) */}
      <Drawer open={meshBundleDrawer} onClose={() => setMeshBundleDrawer(false)} title={zh ? '节点配置' : 'Configs'} widthClass="max-w-2xl">
        {meshResult && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <Badge tone={meshResult.valid ? 'ok' : 'err'} dot>{meshResult.valid ? (zh ? '通过' : 'Valid') : zh ? '失败' : 'Invalid'}</Badge>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={onNavigateCluster}>
                  <KeyRound className="h-3.5 w-3.5" /> {zh ? '签发入网票据' : 'Join Tickets'}
                </Button>
                {meshResult.valid && (
                  <Button size="sm" variant="primary" onClick={onDownloadZip}>
                    <Download className="h-3.5 w-3.5" /> ZIP
                  </Button>
                )}
              </div>
            </div>
            {meshResult.issues && meshResult.issues.length > 0 && (
              <div className="space-y-1.5">
                {meshResult.issues.map((iss, i) => {
                  const isWarn = iss.level === 'warning'
                  return (
                    <div
                      key={i}
                      className={cn(
                        'nx-mono rounded-lg border px-2.5 py-1.5 text-[11.5px]',
                        isWarn
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                          : 'border-red-500/30 bg-red-500/10 text-red-500 dark:text-red-400',
                      )}
                    >
                      {isWarn ? '[WARN] ' : ''}{iss.path ? `${iss.path}: ` : ''}{iss.message}
                    </div>
                  )
                })}
              </div>
            )}
            {meshResult.nodes && Object.keys(meshResult.nodes).length > 0 && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {Object.keys(meshResult.nodes).map((id) => (
                    <Button key={id} size="sm" variant={activeBundleId === id ? 'primary' : 'secondary'} onClick={() => setActiveBundleId(id)}>
                      {id}
                    </Button>
                  ))}
                </div>
                {activeBundleId && meshResult.nodes[activeBundleId] && (() => {
                  const activeItem = meshResult.nodes[activeBundleId]
                  const hasService = Boolean(activeItem.servicePath && activeItem.serviceYaml)
                  const hasManager = Boolean(activeItem.managerClusterYaml)
                  const hasRuntime = Boolean(activeItem.clusterRuntimeYaml)
                  const effectiveTab: 'service' | 'manager' | 'runtime' =
                    bundleFileTab === 'manager' && hasManager
                      ? 'manager'
                      : bundleFileTab === 'runtime' && hasRuntime
                        ? 'runtime'
                        : bundleFileTab === 'service' && hasService
                          ? 'service'
                          : hasService
                            ? 'service'
                            : hasManager
                              ? 'manager'
                              : 'runtime'
                  const activePath =
                    effectiveTab === 'manager'
                      ? activeItem.managerPath || 'manager.yaml'
                      : effectiveTab === 'runtime'
                        ? activeItem.clusterRuntimePath || 'runtime/cluster.yaml'
                        : activeItem.servicePath || ''
                  const activeYaml =
                    effectiveTab === 'manager'
                      ? activeItem.managerClusterYaml || ''
                      : effectiveTab === 'runtime'
                        ? activeItem.clusterRuntimeYaml || ''
                        : activeItem.serviceYaml || ''
                  const deployCmd = `unzip nexxara-mesh-bundle.zip "${activeBundleId}/*" -d ./deploy && cd ./deploy/${activeBundleId} && nexxara serve --config manager.yaml`
                  return (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className="nx-subtle inline-flex rounded-lg p-0.5 text-[11px]">
                            {hasService && (
                              <button
                                type="button"
                                onClick={() => setBundleFileTab('service')}
                                className={cn(
                                  'cursor-pointer rounded-md px-2.5 py-1 font-medium',
                                  effectiveTab === 'service' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                                )}
                              >
                                {zh ? '数据面 (service)' : 'service.yaml'}
                              </button>
                            )}
                            {hasManager && (
                              <button
                                type="button"
                                onClick={() => setBundleFileTab('manager')}
                                className={cn(
                                  'cursor-pointer rounded-md px-2.5 py-1 font-medium',
                                  effectiveTab === 'manager' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                                )}
                              >
                                {zh ? '控制面 (manager)' : 'manager.yaml'}
                              </button>
                            )}
                            {hasRuntime && (
                              <button
                                type="button"
                                onClick={() => setBundleFileTab('runtime')}
                                className={cn(
                                  'cursor-pointer rounded-md px-2.5 py-1 font-medium',
                                  effectiveTab === 'runtime' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                                )}
                              >
                                {zh ? '运行态 (cluster)' : 'runtime/cluster.yaml'}
                              </button>
                            )}
                          </div>
                          <span className="nx-mono text-[11.5px] text-[var(--fg-muted)]">{activePath}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {effectiveTab === 'service' && hasService && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void onApplyCompiledNodeLocally(activeItem)}
                            >
                              <Play className="h-3 w-3" /> {zh ? '部署到本机' : 'Apply Local'}
                            </Button>
                          )}
                          <CopyButton text={activeYaml} />
                        </div>
                      </div>
                      <pre className="nx-subtle nx-mono max-h-[48vh] overflow-auto rounded-xl p-3.5 text-[11.5px] leading-relaxed">
                        {activeYaml}
                      </pre>
                      <div className="nx-subtle space-y-1.5 rounded-xl p-3 text-[11.5px]">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 font-medium text-[var(--fg)]">
                            <Terminal className="h-3.5 w-3.5 text-sky-400" />
                            {zh ? `节点 ${activeBundleId} 落地启动命令` : `Bootstrap command for ${activeBundleId}`}
                          </span>
                          <CopyButton text={deployCmd} />
                        </div>
                        <code className="nx-mono block overflow-x-auto rounded-lg bg-[var(--surface)] px-2.5 py-1.5 text-[11px] text-[var(--fg-secondary)]">
                          {deployCmd}
                        </code>
                      </div>
                    </div>
                  )
                })()}
              </>
            )}
          </div>
        )}
      </Drawer>

      {/* Add External Instance Modal (L3) */}
      {extNodeDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs" onClick={() => setExtNodeDraft(null)}>
          <div className="nx-card w-full max-w-md space-y-4 rounded-2xl p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[14px] font-semibold">{zh ? '添加外部实例' : 'Add External Endpoint'}</h3>
            <div className="grid grid-cols-2 gap-3 text-[12px]">
              <InputField label={zh ? '名称' : 'Name'} value={extNodeDraft.name} onChange={(v) => setExtNodeDraft({ ...extNodeDraft, name: v })} />
              <div>
                <label className="nx-label mb-1 block">{zh ? '协议' : 'Protocol'}</label>
                <select
                  value={extNodeDraft.protocol}
                  onChange={(e) => setExtNodeDraft({ ...extNodeDraft, protocol: e.target.value as ExtNodeDraftState['protocol'] })}
                  className="nx-input w-full rounded-lg px-2.5 py-1.5"
                >
                  {(['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http'] as const).map((p) => (
                    <option key={p} value={p}>{p.toUpperCase()}</option>
                  ))}
                </select>
              </div>
              <InputField label={zh ? '地址' : 'Host'} value={extNodeDraft.address} onChange={(v) => setExtNodeDraft({ ...extNodeDraft, address: v })} />
              <InputField label={zh ? '端口' : 'Port'} type="number" value={String(extNodeDraft.port)} onChange={(v) => setExtNodeDraft({ ...extNodeDraft, port: Number(v) || 443 })} />
              <div className="col-span-2">
                <InputField label={zh ? 'UUID / 密钥' : 'UUID / Secret'} value={extNodeDraft.secret} onChange={(v) => setExtNodeDraft({ ...extNodeDraft, secret: v })} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => setExtNodeDraft(null)}>{zh ? '取消' : 'Cancel'}</Button>
              <Button size="sm" variant="primary" onClick={onAddExternalInstance}>{zh ? '添加到画布' : 'Add'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* Link Local -> External Instance Modal (L3) */}
      {extLinkDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs" onClick={() => setExtLinkDraft(null)}>
          <div className="nx-card w-full max-w-md space-y-4 rounded-2xl p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[14px] font-semibold">{zh ? '关联外部实例' : 'Link External Endpoint'}</h3>
            <div className="nx-subtle nx-mono rounded-lg px-3 py-2 text-[11.5px]">
              {extLinkDraft.fromPath.replace(/^service\//, '')} → {extLinkDraft.targetLabel} ({extLinkDraft.protocol.toUpperCase()})
            </div>
            <div className="space-y-3 text-[12px]">
              <InputField label={zh ? '出站标签 (tag)' : 'Outbound Tag'} value={extLinkDraft.outboundTag} onChange={(v) => setExtLinkDraft({ ...extLinkDraft, outboundTag: v })} />
              <div className="grid grid-cols-2 gap-3">
                <InputField label={zh ? '地址' : 'Host'} value={extLinkDraft.address} onChange={(v) => setExtLinkDraft({ ...extLinkDraft, address: v })} />
                <InputField label={zh ? '端口' : 'Port'} type="number" value={String(extLinkDraft.port)} onChange={(v) => setExtLinkDraft({ ...extLinkDraft, port: Number(v) || 443 })} />
              </div>
              <InputField label={zh ? 'UUID / 密钥' : 'UUID / Secret'} value={extLinkDraft.secret} onChange={(v) => setExtLinkDraft({ ...extLinkDraft, secret: v })} />
              <InputField label={zh ? '分流域名 (可选，逗号分隔)' : 'Route Domains (optional)'} value={extLinkDraft.domains} onChange={(v) => setExtLinkDraft({ ...extLinkDraft, domains: v })} />
              <label className="flex cursor-pointer items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={extLinkDraft.setAsDefault}
                  onChange={(e) => setExtLinkDraft({ ...extLinkDraft, setAsDefault: e.target.checked })}
                />
                <span>{zh ? '设为默认出口（置于首位）' : 'Set as default outbound'}</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => setExtLinkDraft(null)}>{zh ? '取消' : 'Cancel'}</Button>
              <Button size="sm" variant="primary" disabled={extLinkBusy} onClick={() => void onApplyExternalLink()}>
                {extLinkBusy ? '...' : zh ? '写入并热重载' : 'Apply & Reload'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
