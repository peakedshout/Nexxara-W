import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, FileKey2, Fingerprint, Lock, Radar, RefreshCw, ShieldCheck, Sparkles, Trash2, Upload } from 'lucide-react'
import { useNavigate } from 'react-router'
import { APIRequestError, bffApi } from '../../api/client'
import type { CertAssetMeta, TLSProbeResult } from '../../api/types'
import { Badge, Button, ConfirmModal, CopyButton } from '../../design-system/primitives'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'

type ProtectedCertRole = 'cluster_ca' | 'node_identity' | 'api_tls' | 'system_protected'

function normalizeCertBaseName(p: unknown): string {
  if (typeof p !== 'string' || !p.trim()) return ''
  const norm = p.trim().replace(/\\/g, '/')
  const base = norm.split('/').pop() || ''
  return base.replace(/\.(crt|pem|cer|key)$/i, '')
}

function collectProtectedCertRoles(nodeCfg: Record<string, unknown> | null): Map<string, ProtectedCertRole> {
  const map = new Map<string, ProtectedCertRole>()
  if (!nodeCfg || typeof nodeCfg !== 'object') return map
  const id = (nodeCfg.identity as Record<string, unknown> | undefined) || {}
  for (const k of ['caCertPath', 'caKeyPath']) {
    const n = normalizeCertBaseName(id[k])
    if (n) map.set(n.toLowerCase(), 'cluster_ca')
  }
  for (const k of ['certPath', 'keyPath']) {
    const n = normalizeCertBaseName(id[k])
    if (n && !map.has(n.toLowerCase())) map.set(n.toLowerCase(), 'node_identity')
  }
  const api = (nodeCfg.api as Record<string, unknown> | undefined) || {}
  const tls = (api.tls as Record<string, unknown> | undefined) || {}
  for (const raw of [api.certFile, api.keyFile, tls.certFile, tls.keyFile]) {
    const n = normalizeCertBaseName(raw)
    if (n && !map.has(n.toLowerCase())) map.set(n.toLowerCase(), 'api_tls')
  }
  return map
}

function detectProtectedRole(c: CertAssetMeta, roleMap: Map<string, ProtectedCertRole>): ProtectedCertRole | null {
  const key = c.name.toLowerCase()
  const mapped = roleMap.get(key)
  if (mapped) return mapped
  if (key === 'ca' || key === 'ca-cert' || /cluster\s*ca/i.test(c.subject || '')) {
    return 'cluster_ca'
  }
  if (c.protected) {
    return 'system_protected'
  }
  return null
}

function extractCertUsedBy(err: APIRequestError): string[] {
  const det = err.details as { usedBy?: unknown } | undefined
  if (Array.isArray(det?.usedBy)) {
    return det.usedBy.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
  }
  return []
}

function formatCertError(err: unknown, zh: boolean): string {
  const code = err instanceof APIRequestError ? err.code : ''
  const msg = err instanceof Error ? err.message : String(err)
  if (!zh) return msg
  if (code === 'SYSTEM_CERT_PROTECTED' || /SYSTEM_CERT_PROTECTED/i.test(msg)) {
    return '该证书为系统身份、管理 API TLS 或 CA 证书，受只读保护，不可在运行时删除或覆盖。'
  }
  if (/failed to find any PEM data|mismatch|invalid PEM/i.test(msg)) {
    return '证书或私钥 PEM 格式无效，或两者不匹配，请检查完整的 BEGIN/END 区块。'
  }
  if (/invalid cert name/i.test(msg)) {
    return '证书名称仅支持字母、数字及 . _ - 字符，且不能包含路径符号。'
  }
  return msg
}

export function XrayCertAssetsPanel({ zh }: { zh: boolean }) {
  const navigate = useNavigate()
  const { getClient } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)
  const { notify } = useUIStore()
  const [certs, setCerts] = useState<CertAssetMeta[]>([])
  const [nodeCfg, setNodeCfg] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [inUseConflict, setInUseConflict] = useState<{ name: string; usedBy: string[] } | null>(null)
  const [pendingDeleteCert, setPendingDeleteCert] = useState<string | null>(null)
  const [deletingCert, setDeletingCert] = useState(false)

  // Self-signed generator
  const [selfName, setSelfName] = useState('')
  const [selfHosts, setSelfHosts] = useState('example.com')
  const [selfTtl, setSelfTtl] = useState(365)

  // Upload PEM
  const [uploadName, setUploadName] = useState('')
  const [certPem, setCertPem] = useState('')
  const [keyPem, setKeyPem] = useState('')

  // REALITY X25519 keygen helper
  const [realityPair, setRealityPair] = useState<{ privateKey: string; publicKey: string; shortId: string } | null>(null)

  // Active remote TLS probe helper
  const [probeTarget, setProbeTarget] = useState('')
  const [probeSni, setProbeSni] = useState('')
  const [probing, setProbing] = useState(false)
  const [probeRes, setProbeRes] = useState<TLSProbeResult | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const cli = getClient(activePeerId)
      const [certList, cfg] = await Promise.all([
        cli.listCerts().catch(() => [] as CertAssetMeta[]),
        cli.nodeConfig().catch(() => null),
      ])
      setCerts(certList)
      setNodeCfg(cfg)
    } finally {
      setLoading(false)
    }
  }, [getClient, activePeerId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const protectedRoleMap = useMemo(() => collectProtectedCertRoles(nodeCfg), [nodeCfg])

  const isProtectedCertName = useCallback(
    (name: string) => {
      const lower = name.toLowerCase()
      return (
        lower === 'ca' ||
        protectedRoleMap.has(lower) ||
        certs.some((c) => Boolean(c.protected) && c.name.toLowerCase() === lower)
      )
    },
    [protectedRoleMap, certs],
  )

  const roleLabel = (role: ProtectedCertRole | null) => {
    if (role === 'cluster_ca') return zh ? '集群 CA · 只读' : 'Cluster CA · Protected'
    if (role === 'node_identity') return zh ? '节点身份 · 只读' : 'Node Identity · Protected'
    if (role === 'api_tls') return zh ? '管理 TLS · 只读' : 'API TLS · Protected'
    if (role === 'system_protected') return zh ? '受保护 CA / 系统 · 只读' : 'Protected CA / System'
    return zh ? '业务 TLS' : 'Service TLS'
  }

  return (
    <div className="space-y-4">
      {/* Managed TLS Certificates Table */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>{zh ? `节点证书资产列表 (${certs.length})` : `Node Certificate Inventory (${certs.length})`}</span>
            </h3>
            <p className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
              {zh
                ? '工作区 certs/ 支持并存多张业务 TLS 证书供入站/出站引用；集群 CA、节点身份及管理 API 证书自动受只读保护，不可在运行时删除或覆盖。'
                : 'Workspace certs/ holds multiple service TLS certificates for inbound/outbound use; Cluster CA, node identity, and API TLS certs are read-only protected.'}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> {zh ? '刷新' : 'Refresh'}
          </Button>
        </div>

        <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full min-w-[680px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--subtle)]/70 text-[11px] font-medium text-[var(--fg-muted)]">
                <th className="px-3.5 py-2">{zh ? '名称 / 路径' : 'Name / Path'}</th>
                <th className="px-3 py-2">{zh ? '用途' : 'Scope'}</th>
                <th className="px-3 py-2">{zh ? '域名 / 主题' : 'SAN / Subject'}</th>
                <th className="px-3 py-2">{zh ? '有效期至' : 'Expires'}</th>
                <th className="px-3 py-2">{zh ? 'SHA-256 指纹' : 'SHA-256'}</th>
                <th className="px-3 py-2 text-right">{zh ? '操作' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {certs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[12px] text-[var(--fg-muted)]">
                    {zh
                      ? '当前节点尚无证书资产，可在下方一键生成自签证书或上传自有 PEM（支持多张并存）。'
                      : 'No certificates yet. Generate a self-signed certificate or upload PEM below.'}
                  </td>
                </tr>
              ) : (
                certs.map((c) => {
                  const protectedRole = detectProtectedRole(c, protectedRoleMap)
                  const isProtected = protectedRole !== null
                  return (
                    <tr key={c.name} className="hover:bg-[var(--subtle)]/40">
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center gap-1.5">
                          {isProtected ? (
                            <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          )}
                          <span className="nx-mono font-semibold">{c.name}</span>
                          {c.hasKey && <Badge tone="ok">{zh ? '含私钥' : 'Key'}</Badge>}
                        </div>
                        <div className="nx-mono mt-0.5 text-[10.5px] text-[var(--fg-muted)]">{c.certFile}</div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone={isProtected ? 'warn' : 'info'}>{roleLabel(protectedRole)}</Badge>
                      </td>
                      <td className="max-w-[220px] truncate px-3 py-2.5 text-[11.5px] text-[var(--fg-secondary)]" title={c.dnsNames?.join(', ') || c.ipAddresses?.join(', ') || c.subject}>
                        {c.dnsNames?.join(', ') || c.ipAddresses?.join(', ') || c.subject || '—'}
                      </td>
                      <td className="nx-mono px-3 py-2.5 whitespace-nowrap text-[11px] text-[var(--fg-muted)]">
                        {c.notAfter.slice(0, 10)}
                      </td>
                      <td className="px-3 py-2.5">
                        {c.sha256 ? (
                          <div className="flex items-center gap-1.5">
                            <Fingerprint className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                            <span className="nx-mono text-[11px] text-[var(--fg-muted)]" title={c.sha256}>
                              {c.sha256.slice(0, 14)}…
                            </span>
                            <CopyButton text={c.sha256} label={zh ? '复制指纹' : 'SHA256'} />
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {isProtected ? (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] text-[var(--fg-muted)]"
                            title={zh ? '系统/集群身份证书受只读保护，请在 SSH 运维模式管理' : 'Protected system cert; manage via SSH Ops'}
                          >
                            <Lock className="h-3 w-3" /> {zh ? '受保护' : 'Locked'}
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            title={zh ? `删除证书 ${c.name}` : `Delete ${c.name}`}
                            aria-label={zh ? `删除证书 ${c.name}` : `Delete ${c.name}`}
                            onClick={() => setPendingDeleteCert(c.name)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {inUseConflict && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-700 dark:text-amber-300">
            <div className="flex flex-wrap items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {zh
                  ? `证书 ${inUseConflict.name} 正被以下实例引用，需先解除绑定后再删除：`
                  : `Certificate ${inUseConflict.name} is referenced by:`}
              </span>
              {inUseConflict.usedBy.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => navigate(`/instances?path=${encodeURIComponent(p)}`)}
                  className="nx-mono cursor-pointer rounded border border-amber-500/40 bg-[var(--surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--fg)] hover:underline"
                >
                  {p} →
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setInUseConflict(null)}
              className="cursor-pointer text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              {zh ? '关闭' : 'Dismiss'}
            </button>
          </div>
        )}
      </section>

      {/* Self-Signed Generator + REALITY Keygen */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="nx-subtle space-y-2.5 rounded-xl p-4">
          <div className="text-[12.5px] font-semibold">{zh ? '一键生成自签 TLS 证书' : 'Generate Self-Signed TLS Certificate'}</div>
          <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-12">
            <div className="sm:col-span-3">
              <label className="nx-label mb-1 block">{zh ? '证书名称' : 'Cert Name'}</label>
              <input
                type="text"
                value={selfName}
                onChange={(e) => setSelfName(e.target.value)}
                placeholder={zh ? '自动命名' : 'Auto'}
                className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="nx-label mb-1 block">{zh ? '域名 / IP (SAN)' : 'Domains / IPs'}</label>
              <input
                type="text"
                value={selfHosts}
                onChange={(e) => setSelfHosts(e.target.value)}
                placeholder="example.com, 1.2.3.4"
                className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="nx-label mb-1 block">{zh ? '天数' : 'Days'}</label>
              <input
                type="number"
                min={1}
                max={3650}
                value={selfTtl}
                onChange={(e) => setSelfTtl(Number(e.target.value) || 365)}
                className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
              />
            </div>
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              className="sm:col-span-3"
              onClick={async () => {
                const items = selfHosts.split(',').map((s) => s.trim()).filter(Boolean)
                const dnsNames: string[] = []
                const ipAddresses: string[] = []
                for (const item of items.length ? items : ['localhost']) {
                  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(item) || item.includes(':')) ipAddresses.push(item)
                  else dnsNames.push(item)
                }
                const slug = (dnsNames[0] || ipAddresses[0] || 'self').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 44)
                const existingLower = new Set(certs.map((c) => c.name.toLowerCase()))
                let saveAs = selfName.trim().replace(/\.(crt|key|pem)$/i, '')
                if (!saveAs) {
                  const base = `self-${slug}`
                  saveAs = base
                  let seq = 2
                  while (existingLower.has(saveAs.toLowerCase())) {
                    saveAs = `${base}-${seq}`
                    seq += 1
                  }
                }
                if (isProtectedCertName(saveAs)) {
                  notify('err', zh ? `禁止覆盖受保护的系统证书名称：${saveAs}` : `Cannot overwrite protected system cert: ${saveAs}`)
                  return
                }
                setBusy(true)
                try {
                  const res = await getClient(activePeerId).keygen({
                    type: 'self_signed_tls',
                    dnsNames: dnsNames.length ? dnsNames : undefined,
                    ipAddresses: ipAddresses.length ? ipAddresses : undefined,
                    ttlDays: Math.max(1, selfTtl),
                    saveAs,
                  })
                  setSelfName('')
                  notify('ok', zh ? `已生成托管证书 ${res.savedCert?.name || ''}` : 'Self-signed cert generated', res.savedCert?.sha256 ? `SHA-256: ${res.savedCert.sha256}` : undefined)
                  await refresh()
                } catch (err) {
                  notify('err', zh ? '生成失败' : 'Generation failed', formatCertError(err, zh))
                } finally {
                  setBusy(false)
                }
              }}
            >
              <Sparkles className="h-3.5 w-3.5" /> {zh ? '生成' : 'Generate'}
            </Button>
          </div>
        </section>

        <section className="nx-subtle space-y-2.5 rounded-xl p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold">{zh ? 'REALITY X25519 密钥对工具' : 'REALITY X25519 Keypair Generator'}</span>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const res = await getClient().keygen({ type: 'reality_x25519' })
                  setRealityPair({
                    privateKey: res.privateKey || '',
                    publicKey: res.publicKey || '',
                    shortId: res.shortId || '',
                  })
                } catch (err) {
                  notify('err', zh ? '生成失败' : 'Keygen failed', err instanceof Error ? err.message : String(err))
                } finally {
                  setBusy(false)
                }
              }}
            >
              <Sparkles className="h-3.5 w-3.5" /> {zh ? '生成 X25519' : 'Generate X25519'}
            </Button>
          </div>
          {realityPair ? (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2 rounded bg-[var(--surface)] px-2.5 py-1">
                <span className="nx-mono truncate"><span className="text-[var(--fg-muted)]">privateKey: </span>{realityPair.privateKey}</span>
                <CopyButton text={realityPair.privateKey} />
              </div>
              <div className="flex items-center justify-between gap-2 rounded bg-[var(--surface)] px-2.5 py-1">
                <span className="nx-mono truncate"><span className="text-emerald-400">publicKey (pbk): </span>{realityPair.publicKey}</span>
                <CopyButton text={realityPair.publicKey} />
              </div>
              {realityPair.shortId && (
                <div className="flex items-center justify-between gap-2 rounded bg-[var(--surface)] px-2.5 py-1">
                  <span className="nx-mono truncate"><span className="text-[var(--fg-muted)]">shortId: </span>{realityPair.shortId}</span>
                  <CopyButton text={realityPair.shortId} />
                </div>
              )}
            </div>
          ) : (
            <p className="text-[11.5px] text-[var(--fg-muted)]">
              {zh ? '生成服务端 privateKey、客户端 publicKey (pbk) 与随机 shortId。' : 'Generate server privateKey, client pbk, and shortId.'}
            </p>
          )}
        </section>
      </div>

      {/* Active Remote TLS Certificate Fingerprint Probe */}
      <section className="nx-subtle space-y-2.5 rounded-xl p-4">
        <div className="text-[12.5px] font-semibold">
          {zh ? '主动探测远端服务端 TLS 证书与 SHA-256 指纹' : 'Probe Remote Server TLS Certificate & SHA-256 Fingerprint'}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <input
            type="text"
            value={probeTarget}
            onChange={(e) => setProbeTarget(e.target.value)}
            placeholder="example.com:443 或 1.2.3.4:8443"
            className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-5"
          />
          <input
            type="text"
            value={probeSni}
            onChange={(e) => setProbeSni(e.target.value)}
            placeholder={zh ? '可选 SNI（留空同目标主机）' : 'Optional SNI'}
            className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-4"
          />
          <Button
            size="sm"
            variant="primary"
            disabled={probing || !probeTarget.trim()}
            className="sm:col-span-3"
            onClick={async () => {
              setProbing(true)
              try {
                const res = await bffApi.probeTLS(probeTarget.trim(), probeSni.trim() || undefined)
                setProbeRes(res)
                notify('ok', zh ? '已获取远端证书指纹' : 'Probed remote certificate')
              } catch (err) {
                notify('err', zh ? '探测失败' : 'Probe failed', err instanceof Error ? err.message : String(err))
              } finally {
                setProbing(false)
              }
            }}
          >
            <Radar className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
            {probing ? (zh ? '探测中...' : 'Probing...') : (zh ? '探测指纹' : 'Probe')}
          </Button>
        </div>
        {probeRes && (
          <div className="space-y-1.5 rounded-lg border border-emerald-500/30 bg-[var(--surface)] p-3 text-[11.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {probeRes.subject} {probeRes.selfSigned && <Badge tone="warn">{zh ? '自签' : 'Self-Signed'}</Badge>}
              </span>
              <span className="nx-mono text-[10.5px] text-[var(--fg-muted)]">
                {probeRes.host} · {zh ? '有效期至' : 'Exp'} {probeRes.notAfter.slice(0, 10)}
              </span>
            </div>
            {probeRes.dnsNames && probeRes.dnsNames.length > 0 && (
              <div className="nx-mono text-[11px] text-[var(--fg-muted)]">SAN: {probeRes.dnsNames.join(', ')}</div>
            )}
            <div className="flex items-center justify-between gap-2 rounded-md bg-[var(--subtle)] px-2.5 py-1.5 text-[11px]">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Fingerprint className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span className="nx-mono truncate">{probeRes.sha256Fingerprint}</span>
              </span>
              <CopyButton text={probeRes.sha256Fingerprint} label={zh ? '复制指纹' : 'Copy SHA-256'} />
            </div>
          </div>
        )}
      </section>

      {/* Upload Custom PEM */}
      <section className="nx-subtle space-y-2.5 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold">{zh ? '上传 / 粘贴自有 PEM 证书' : 'Upload / Paste PEM Certificate'}</span>
          <div className="flex items-center gap-1.5">
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] hover:border-[var(--fg)]">
              <Upload className="h-3 w-3" /> .crt/.pem
              <input
                type="file"
                accept=".crt,.pem,.cer"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    setCertPem(await f.text())
                    if (!uploadName) setUploadName(f.name.replace(/\.(crt|pem|cer)$/i, ''))
                  }
                }}
              />
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] hover:border-[var(--fg)]">
              <FileKey2 className="h-3 w-3" /> .key
              <input
                type="file"
                accept=".key,.pem"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) setKeyPem(await f.text())
                }}
              />
            </label>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <input
            type="text"
            value={uploadName}
            onChange={(e) => setUploadName(e.target.value)}
            placeholder={zh ? '证书名称（如 my-domain）' : 'Cert name'}
            className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-9"
          />
          <Button
            size="sm"
            variant="primary"
            className="sm:col-span-3"
            disabled={busy || !certPem.trim() || !keyPem.trim()}
            onClick={async () => {
              const targetName = (uploadName.trim() || 'tls-cert').replace(/\.(crt|key|pem)$/i, '')
              if (isProtectedCertName(targetName)) {
                notify('err', zh ? `禁止覆盖受保护的系统证书名称：${targetName}` : `Cannot overwrite protected system cert: ${targetName}`)
                return
              }
              setBusy(true)
              try {
                const meta = await getClient(activePeerId).uploadCert({
                  name: targetName,
                  certPem,
                  keyPem,
                })
                setUploadName('')
                setCertPem('')
                setKeyPem('')
                notify('ok', zh ? `证书已上传 (${meta.name})` : `Uploaded ${meta.name}`, meta.sha256 ? `SHA-256: ${meta.sha256}` : undefined)
                await refresh()
              } catch (err) {
                notify('err', zh ? '上传失败' : 'Upload failed', formatCertError(err, zh))
              } finally {
                setBusy(false)
              }
            }}
          >
            {zh ? '校验并保存' : 'Validate & Save'}
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <textarea
            rows={3}
            value={certPem}
            onChange={(e) => setCertPem(e.target.value)}
            placeholder="-----BEGIN CERTIFICATE-----"
            className="nx-input nx-mono w-full rounded-md p-2 text-[10.5px]"
          />
          <textarea
            rows={3}
            value={keyPem}
            onChange={(e) => setKeyPem(e.target.value)}
            placeholder="-----BEGIN PRIVATE KEY-----"
            className="nx-input nx-mono w-full rounded-md p-2 text-[10.5px]"
          />
        </div>
      </section>

      <ConfirmModal
        open={pendingDeleteCert !== null}
        busy={deletingCert}
        title={
          zh
            ? `确认删除业务 TLS 证书「${pendingDeleteCert || ''}」？`
            : `Delete TLS Certificate "${pendingDeleteCert || ''}"?`
        }
        description={
          zh
            ? '将同步删除节点工作区 certs/ 下对应的 .crt 证书与 .key 私钥文件，此操作不可撤销；若仍被实例引用会被服务端拦截。'
            : 'Permanently removes both the .crt certificate and .key private key from workspace certs/. Blocked if still referenced by instances.'
        }
        confirmLabel={deletingCert ? (zh ? '删除中...' : 'Deleting...') : zh ? '确认删除' : 'Delete'}
        cancelLabel={zh ? '取消' : 'Cancel'}
        onCancel={() => setPendingDeleteCert(null)}
        onConfirm={async () => {
          if (!pendingDeleteCert) return
          const name = pendingDeleteCert
          setDeletingCert(true)
          setInUseConflict(null)
          try {
            await getClient(activePeerId).deleteCert(name)
            notify('ok', zh ? `已删除证书 ${name}` : `Deleted ${name}`)
            setPendingDeleteCert(null)
            await refresh()
          } catch (err) {
            if (err instanceof APIRequestError && err.status === 409) {
              const usedBy = extractCertUsedBy(err)
              setInUseConflict({ name, usedBy })
              setPendingDeleteCert(null)
              notify('err', zh ? `无法删除 ${name}（正被实例引用）` : `Cannot delete ${name} (in use)`, usedBy.join(', ') || err.message)
            } else {
              notify('err', zh ? '删除失败' : 'Delete failed', formatCertError(err, zh))
            }
          } finally {
            setDeletingCert(false)
          }
        }}
      />
    </div>
  )
}
