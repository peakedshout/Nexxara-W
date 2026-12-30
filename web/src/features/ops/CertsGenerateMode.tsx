import { ChevronDown, ChevronRight, Download, Sparkles } from 'lucide-react'
import { Button, CopyButton, downloadTextFile, HelpTip } from '../../design-system/primitives'

export interface CertsGenerateModeProps {
  zh: boolean
  busy: boolean
  genKind: 'tls' | 'cluster'
  setGenKind: (v: 'tls' | 'cluster') => void
  tlsName: string
  setTlsName: (v: string) => void
  tlsDays: number
  setTlsDays: (v: number) => void
  tlsHosts: string
  setTlsHosts: (v: string) => void
  pkiMode: 'new_ca' | 'existing_ca'
  setPkiMode: (v: 'new_ca' | 'existing_ca') => void
  importCaCertPem: string
  setImportCaCertPem: (v: string) => void
  importCaKeyPem: string
  setImportCaKeyPem: (v: string) => void
  pkiClusterId: string
  setPkiClusterId: (v: string) => void
  pkiNodeName: string
  setPkiNodeName: (v: string) => void
  pkiTier: 'seed' | 'member' | 'leaf'
  setPkiTier: (v: 'seed' | 'member' | 'leaf') => void
  pkiInfra: string[]
  setPkiInfra: React.Dispatch<React.SetStateAction<string[]>>
  docRequiredInfra: string[]
  missingDocInfra: string[]
  pkiAdvOpen: boolean
  setPkiAdvOpen: (v: boolean) => void
  pkiDays: number
  setPkiDays: (v: number) => void
  pkiSaveCaKey: boolean
  setPkiSaveCaKey: (v: boolean) => void
  issuedCaCertPem: string
  issuedCaKeyPem: string
  onGenerateTLS: () => void
  onGenerateClusterPKI: () => void
}

export function CertsGenerateMode({
  zh,
  busy,
  genKind,
  setGenKind,
  tlsName,
  setTlsName,
  tlsDays,
  setTlsDays,
  tlsHosts,
  setTlsHosts,
  pkiMode,
  setPkiMode,
  importCaCertPem,
  setImportCaCertPem,
  importCaKeyPem,
  setImportCaKeyPem,
  pkiClusterId,
  setPkiClusterId,
  pkiNodeName,
  setPkiNodeName,
  pkiTier,
  setPkiTier,
  pkiInfra,
  setPkiInfra,
  docRequiredInfra,
  missingDocInfra,
  pkiAdvOpen,
  setPkiAdvOpen,
  pkiDays,
  setPkiDays,
  pkiSaveCaKey,
  setPkiSaveCaKey,
  issuedCaCertPem,
  issuedCaKeyPem,
  onGenerateTLS,
  onGenerateClusterPKI,
}: CertsGenerateModeProps) {
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setGenKind('tls')}
          className={`rounded-lg border px-3 py-1.5 text-[12px] transition ${
            genKind === 'tls' ? 'border-[var(--fg)] bg-[var(--fg)] font-medium text-[var(--bg)]' : 'border-[var(--border)] text-[var(--fg-muted)]'
          }`}
        >
          {zh ? 'HTTPS TLS 自签证书（API）' : 'Self-Signed HTTPS TLS (API)'}
        </button>
        <button
          type="button"
          onClick={() => setGenKind('cluster')}
          className={`rounded-lg border px-3 py-1.5 text-[12px] transition ${
            genKind === 'cluster' ? 'border-[var(--fg)] bg-[var(--fg)] font-medium text-[var(--bg)]' : 'border-[var(--border)] text-[var(--fg-muted)]'
          }`}
        >
          {zh ? '集群 mTLS PKI（Cluster CA + 节点证书）' : 'Cluster mTLS PKI (CA + Node Cert)'}
        </button>
      </div>

      {genKind === 'tls' ? (
        <div className="nx-subtle space-y-3 rounded-xl p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">{zh ? '证书名（生成 .crt / .key）' : 'Base Name'}</label>
              <input value={tlsName} onChange={(e) => setTlsName(e.target.value)} placeholder="api" className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]" />
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">{zh ? '有效期（天）' : 'Valid Days'}</label>
              <input type="number" min={1} max={3650} value={tlsDays} onChange={(e) => setTlsDays(Number(e.target.value))} className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">{zh ? '证书 SAN 域名 / IP（逗号分隔）' : 'SAN Hosts / IPs'}</label>
            <input value={tlsHosts} onChange={(e) => setTlsHosts(e.target.value)} placeholder="198.51.100.10, 127.0.0.1, localhost" className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]" />
          </div>
          <Button variant="primary" disabled={busy} onClick={onGenerateTLS}>
            <Sparkles className="h-3.5 w-3.5" />
            {busy ? (zh ? '正在签发并写入远端…' : 'Generating…') : zh ? '生成并直写远端 certs/' : 'Generate & Write Remote'}
          </Button>
        </div>
      ) : (
        <div className="nx-subtle space-y-4 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5">
              <button
                type="button"
                onClick={() => setPkiMode('new_ca')}
                className={`rounded-md px-3 py-1 text-[12px] transition ${
                  pkiMode === 'new_ca' ? 'bg-[var(--fg)] font-medium text-[var(--bg)]' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                {zh ? '① 初始化新集群 CA（首台 Seed）' : '1. Init New Cluster CA'}
              </button>
              <button
                type="button"
                onClick={() => setPkiMode('existing_ca')}
                className={`rounded-md px-3 py-1 text-[12px] transition ${
                  pkiMode === 'existing_ca' ? 'bg-[var(--fg)] font-medium text-[var(--bg)]' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                {zh ? '② 导入已有 CA 签发新节点' : '2. Sign Node with Existing CA'}
              </button>
            </div>
            <span className="text-[11px] text-[var(--fg-muted)]">
              {pkiMode === 'new_ca'
                ? zh
                  ? '生成 ca.crt + ca.key 并签发本节点证书'
                  : 'Creates new CA + signs this node'
                : zh
                  ? '在内存用已有 ca.crt + ca.key 签发，不将 ca.key 写到目标节点'
                  : 'Signs in RAM without storing ca.key on target node'}
            </span>
          </div>

          {pkiMode === 'existing_ca' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11.5px] font-medium text-[var(--fg-muted)]">
                    {zh ? '已有 CA 公钥证书 (ca.crt)' : 'Existing CA Public Cert (ca.crt)'}
                  </label>
                  <label className="cursor-pointer rounded-md border border-[var(--border)] px-2 py-0.5 text-[11px] hover:border-[var(--fg-muted)]">
                    {zh ? '选择文件' : 'Load File'}
                    <input
                      type="file"
                      accept=".crt,.pem,.cer"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0]
                        if (f) setImportCaCertPem(await f.text())
                        e.target.value = ''
                      }}
                    />
                  </label>
                </div>
                <textarea
                  rows={5}
                  spellCheck={false}
                  value={importCaCertPem}
                  onChange={(e) => setImportCaCertPem(e.target.value)}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  className="nx-input nx-mono w-full rounded-lg p-2.5 text-[11px]"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11.5px] font-medium text-[var(--fg-muted)]">
                    {zh ? '已有 CA 私钥 (ca.key，仅内存签发)' : 'Existing CA Private Key (ca.key)'}
                  </label>
                  <label className="cursor-pointer rounded-md border border-[var(--border)] px-2 py-0.5 text-[11px] hover:border-[var(--fg-muted)]">
                    {zh ? '选择文件' : 'Load File'}
                    <input
                      type="file"
                      accept=".key,.pem"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0]
                        if (f) setImportCaKeyPem(await f.text())
                        e.target.value = ''
                      }}
                    />
                  </label>
                </div>
                <textarea
                  rows={5}
                  spellCheck={false}
                  value={importCaKeyPem}
                  onChange={(e) => setImportCaKeyPem(e.target.value)}
                  placeholder="-----BEGIN PRIVATE KEY-----"
                  className="nx-input nx-mono w-full rounded-lg p-2.5 text-[11px]"
                />
              </div>
            </div>
          )}

          <div className={`grid grid-cols-1 gap-3 ${pkiMode === 'new_ca' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            {pkiMode === 'new_ca' && (
              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">{zh ? '集群名 (clusterId)' : 'Cluster ID'}</label>
                <input value={pkiClusterId} onChange={(e) => setPkiClusterId(e.target.value)} className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]" />
              </div>
            )}
            <div>
              <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">{zh ? '节点名 (nodeName)' : 'Node Name'}</label>
              <input value={pkiNodeName} onChange={(e) => setPkiNodeName(e.target.value)} className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]" />
            </div>
            <div>
              <label className="mb-1 flex items-center gap-1 text-[11.5px] text-[var(--fg-muted)]">
                <span>{zh ? '节点层级 (tier)' : 'Tier'}</span>
                <HelpTip term="mgr_cluster_tier" size="xs" />
              </label>
              <select
                value={pkiTier}
                onChange={(e) => {
                  const next = e.target.value as 'seed' | 'member' | 'leaf'
                  setPkiTier(next)
                  if (next === 'leaf') setPkiInfra([])
                }}
                className="nx-input w-full rounded-lg px-3 py-1.5 text-[12.5px]"
              >
                <option value="seed">seed ({zh ? '种子核心' : 'Seed'})</option>
                <option value="member">member ({zh ? '骨干成员' : 'Member'})</option>
                <option value="leaf">leaf ({zh ? '叶子节点' : 'Leaf'})</option>
              </select>
            </div>
          </div>

          {pkiTier !== 'leaf' && (
            <div className="space-y-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)]/40 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 text-[12px]">
                  <span className="font-medium text-[var(--fg)]">{zh ? 'CA 授权能力 (infra)' : 'CA-Authorized Infra'}</span>
                  {(['signal', 'relay', 'hop'] as const).map((cap) => {
                    const active = pkiInfra.includes(cap)
                    return (
                      <label key={cap} className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) =>
                            setPkiInfra((prev) =>
                              e.target.checked ? [...prev.filter((x) => x !== cap), cap] : prev.filter((x) => x !== cap),
                            )
                          }
                        />
                        <span className="nx-mono">{cap}</span>
                      </label>
                    )
                  })}
                </div>
                {docRequiredInfra.length > 0 && missingDocInfra.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPkiInfra(Array.from(new Set([...pkiInfra, ...docRequiredInfra])).sort())}
                    className="rounded-md border border-[var(--warn)]/50 px-2 py-0.5 text-[11px] text-[var(--warn)] hover:bg-[var(--warn)]/10"
                  >
                    {zh ? `同步当前配置 (${docRequiredInfra.join(', ')})` : `Sync from config (${docRequiredInfra.join(', ')})`}
                  </button>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--fg-muted)]">
                {zh
                  ? 'Core 会在 CRDT 路由合并时强校验 CA 证书中的 tier 与 infra 授权；启用了 signal / relay（manager.yaml）或计划在 runtime/cluster.yaml 开启 hop（多跳）的节点必须勾选对应项并签入证书。'
                  : 'Core enforces CA certificate authorization for tier and infra in CRDT RouteTable.Merge; include signal/relay (from manager.yaml) and hop if you plan to enable multi-hop in runtime/cluster.yaml.'}
              </p>
              {missingDocInfra.length > 0 && (
                <p className="text-[11px] font-medium text-[var(--warn)]">
                  {zh
                    ? `提示：当前远端配置（manager.yaml / runtime/cluster.yaml）启用了 [${missingDocInfra.join(', ')}]，但上方尚未勾选；请勾选后再签发。`
                    : `Notice: remote config (manager.yaml / runtime/cluster.yaml) enables [${missingDocInfra.join(', ')}] not yet selected above.`}
                </p>
              )}
            </div>
          )}

          <div className="rounded-lg border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setPkiAdvOpen(!pkiAdvOpen)}
              className="flex w-full items-center justify-between px-3 py-2 text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              <span>
                {zh ? '更多选项（有效期' : 'More options (validity'}
                {pkiMode === 'new_ca' ? (zh ? ' / 远端留存 ca.key' : ' / save ca.key') : ''}
                {zh ? '）' : ')'}
              </span>
              <span className="nx-mono flex items-center gap-1.5 text-[11px]">
                <span>{pkiDays}d</span>
                {pkiAdvOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </span>
            </button>
            {pkiAdvOpen && (
              <div className="space-y-3 border-t border-[var(--border)] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11.5px] text-[var(--fg-muted)]">{zh ? '有效期(天)' : 'Valid Days'}</span>
                  <input type="number" min={1} max={3650} value={pkiDays} onChange={(e) => setPkiDays(Number(e.target.value))} className="nx-input nx-mono w-20 rounded-md px-2 py-1 text-[12px]" />
                </div>
                {pkiMode === 'new_ca' && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--fg-muted)]">
                    <input type="checkbox" checked={pkiSaveCaKey} onChange={(e) => setPkiSaveCaKey(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--fg)]" />
                    <span>{zh ? '同时将 ca.key 写入远端 certs/（默认不写入，推荐下载后离线保管）' : 'Also save ca.key on remote host (default off; keep offline)'}</span>
                  </label>
                )}
              </div>
            )}
          </div>

          <div>
            <Button variant="primary" disabled={busy} onClick={onGenerateClusterPKI}>
              <Sparkles className="h-3.5 w-3.5" />
              {busy
                ? zh
                  ? '正在签发并写入远端…'
                  : 'Signing…'
                : pkiMode === 'new_ca'
                  ? zh
                    ? '初始化集群 CA 与节点证书并回填'
                    : 'Init Cluster CA & Node Cert'
                  : zh
                    ? '用此 CA 签发新节点证书并部署'
                    : 'Sign & Deploy Node Cert'}
            </Button>
          </div>

          {(issuedCaCertPem || issuedCaKeyPem) && (
            <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
              {issuedCaCertPem && (
                <div className="space-y-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-[11.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-emerald-700 dark:text-emerald-300">
                    <span>{zh ? 'CA 公钥证书 (ca.crt)' : 'CA Public Cert (ca.crt)'}</span>
                    <div className="flex items-center gap-1.5">
                      <CopyButton text={issuedCaCertPem} label={zh ? '复制' : 'Copy'} />
                      <Button size="sm" variant="secondary" onClick={() => downloadTextFile('ca.crt', issuedCaCertPem)}>
                        <Download className="h-3 w-3" />
                        <span>ca.crt</span>
                      </Button>
                    </div>
                  </div>
                  <pre className="nx-mono max-h-32 overflow-auto select-all whitespace-pre-wrap text-[10.5px] opacity-90">
                    {issuedCaCertPem}
                  </pre>
                </div>
              )}

              {issuedCaKeyPem && (
                <div className="space-y-2 rounded-xl border border-[var(--warn)]/50 bg-[var(--warn)]/10 p-3 text-[11.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-[var(--warn)]">
                    <span>{zh ? 'CA 私钥 (ca.key · 离线保管)' : 'CA Private Key (ca.key)'}</span>
                    <div className="flex items-center gap-1.5">
                      <CopyButton text={issuedCaKeyPem} label={zh ? '复制' : 'Copy'} />
                      <Button size="sm" variant="secondary" onClick={() => downloadTextFile('ca.key', issuedCaKeyPem)}>
                        <Download className="h-3 w-3" />
                        <span>ca.key</span>
                      </Button>
                    </div>
                  </div>
                  <pre className="nx-mono max-h-32 overflow-auto select-all whitespace-pre-wrap text-[10.5px] opacity-90">
                    {issuedCaKeyPem}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
