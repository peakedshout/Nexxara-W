import { useEffect, useState } from 'react'
import { FileKey2, Fingerprint, Plus, ShieldCheck, Sparkles, Trash2, Upload } from 'lucide-react'
import { APIRequestError } from '../../../api/client'
import type { CertAssetMeta } from '../../../api/types'
import { Badge, Button, CopyButton, HelpTip } from '../../../design-system/primitives'
import { CERT_USAGES, TLS_VERSIONS, UTLS_FINGERPRINTS, type AnyObj } from '../../../lib/xraySchemas'
import { useConnectionStore } from '../../../stores/connectionStore'
import { useUIStore } from '../../../stores/uiStore'
import { BufferedCsvInput, Field } from './shared'

export interface InboundTlsCertSectionProps {
  open: boolean
  stream: AnyObj
  zh: boolean
  setStreamField: (fn: (st: AnyObj) => void) => void
}

export function InboundTlsCertSection({
  open,
  stream,
  zh,
  setStreamField,
}: InboundTlsCertSectionProps) {
  const { notify } = useUIStore()
  const { getClient } = useConnectionStore()

  const [certTab, setCertTab] = useState<'paste' | 'selfsigned' | 'managed'>('managed')
  const [certName, setCertName] = useState('server-tls')
  const [certPem, setCertPem] = useState('')
  const [keyPem, setKeyPem] = useState('')
  const [selfDomain, setSelfDomain] = useState('example.com')
  const [selfTtlDays, setSelfTtlDays] = useState(365)
  const [managedCerts, setManagedCerts] = useState<CertAssetMeta[]>([])
  const [certBusy, setCertBusy] = useState(false)
  const [showAdvancedTls, setShowAdvancedTls] = useState(false)

  useEffect(() => {
    if (open) {
      setCertPem('')
      setKeyPem('')
      getClient()
        .listCerts()
        .then(setManagedCerts)
        .catch(() => setManagedCerts([]))
    }
  }, [open, getClient])

  const tlsSettings = (stream.tlsSettings as AnyObj | undefined) || {}
  const certs = (tlsSettings.certificates as AnyObj[] | undefined) || []

  const patchTls = (fn: (tls: AnyObj) => void) => {
    setStreamField((st) => {
      const next = structuredClone((st.tlsSettings as AnyObj) || {})
      fn(next)
      st.tlsSettings = next
    })
  }

  const upsertPrimaryCert = (entry: AnyObj, append = false) => {
    patchTls((tls) => {
      const cur = Array.isArray(tls.certificates) ? [...(tls.certificates as AnyObj[])] : []
      if (append && cur.length > 0) {
        cur.push(entry)
        tls.certificates = cur
      } else if (cur.length > 1) {
        cur[0] = entry
        tls.certificates = cur
      } else {
        tls.certificates = [entry]
      }
    })
  }

  const findManagedMeta = (certEntry: AnyObj): CertAssetMeta | undefined => {
    const cf = String(certEntry.certificateFile || '')
    if (!cf) return undefined
    return managedCerts.find((m) => m.certFile === cf || cf.endsWith(`/${m.name}.crt`))
  }

  return (
    <div className="nx-subtle space-y-3.5 rounded-xl p-3.5">
      {/* Core TLS Handshake Fields */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="SNI (serverName)" tip="sni">
          <input
            type="text"
            value={String(tlsSettings.serverName || '')}
            onChange={(e) => patchTls((t) => { t.serverName = e.target.value || undefined })}
            placeholder="example.com"
            className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
          />
        </Field>
        <Field label="ALPN" tip="alpn">
          <BufferedCsvInput
            value={(tlsSettings.alpn as string[] | undefined) || []}
            onCommit={(arr) => patchTls((t) => { t.alpn = arr.length ? arr : undefined })}
            placeholder="h2, http/1.1"
          />
        </Field>
        <Field label={zh ? 'TLS 最低 / 最高版本' : 'Min / Max TLS Version'}>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={String(tlsSettings.minVersion || '')}
              onChange={(e) => patchTls((t) => { t.minVersion = e.target.value || undefined })}
              className="nx-input rounded-md px-2 py-1.5 text-[12px]"
            >
              {TLS_VERSIONS.map((v) => (
                <option key={v || 'auto'} value={v}>{v ? `min ${v}` : (zh ? '最低: 默认 (1.2)' : 'min: default')}</option>
              ))}
            </select>
            <select
              value={String(tlsSettings.maxVersion || '')}
              onChange={(e) => patchTls((t) => { t.maxVersion = e.target.value || undefined })}
              className="nx-input rounded-md px-2 py-1.5 text-[12px]"
            >
              {TLS_VERSIONS.map((v) => (
                <option key={v || 'auto'} value={v}>{v ? `max ${v}` : (zh ? '最高: 默认 (1.3)' : 'max: default')}</option>
              ))}
            </select>
          </div>
        </Field>
        <Field label={zh ? 'TLS 指纹 (fingerprint)' : 'TLS Fingerprint'} tip="fingerprint">
          <select
            value={String(tlsSettings.fingerprint || '')}
            onChange={(e) => patchTls((t) => { t.fingerprint = e.target.value || undefined })}
            className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
          >
            {UTLS_FINGERPRINTS.map((fp) => (
              <option key={fp || 'none'} value={fp}>{fp || (zh ? '默认 (Go TLS)' : 'default (Go TLS)')}</option>
            ))}
          </select>
        </Field>
      </div>

      {/* Advanced TLS / mTLS / ECH / Cert Pinning toggle */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(tlsSettings.rejectUnknownSni)}
                onChange={(e) => patchTls((t) => { t.rejectUnknownSni = e.target.checked || undefined })}
              />
              <span>{zh ? '拒绝未知 SNI (rejectUnknownSni)' : 'rejectUnknownSni'}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(tlsSettings.enableSessionResumption)}
                onChange={(e) => patchTls((t) => { t.enableSessionResumption = e.target.checked || undefined })}
              />
              <span>{zh ? '会话恢复 (SessionResumption)' : 'Session Resumption'}</span>
            </label>
          </div>
          <button
            type="button"
            onClick={() => setShowAdvancedTls((v) => !v)}
            className="cursor-pointer text-[11px] text-sky-400 hover:underline"
          >
            {showAdvancedTls ? (zh ? '收起高级 TLS 参数' : 'Hide Advanced TLS') : (zh ? '展开高级 TLS / mTLS 指纹 / ECH' : 'Advanced TLS / mTLS / ECH')}
          </button>
        </div>

        {showAdvancedTls && (
          <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-2">
            <Field label={zh ? '客户端证书 SHA-256 指纹固定 (mTLS pinnedPeerCertSha256)' : 'Client Cert SHA-256 Pin (mTLS)'}>
              <input
                type="text"
                value={String(tlsSettings.pinnedPeerCertSha256 || '')}
                onChange={(e) => patchTls((t) => { t.pinnedPeerCertSha256 = e.target.value.trim() || undefined })}
                placeholder="64-hex SHA-256"
                className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
              />
            </Field>
            <Field label={zh ? '密码套件 (cipherSuites)' : 'Cipher Suites'}>
              <input
                type="text"
                value={String(tlsSettings.cipherSuites || '')}
                onChange={(e) => patchTls((t) => { t.cipherSuites = e.target.value.trim() || undefined })}
                placeholder="TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384:..."
                className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label={zh ? 'ECH 服务端密钥 (echServerKeys · Base64 PEM)' : 'ECH Server Keys (echServerKeys)'}>
                <input
                  type="text"
                  value={String(tlsSettings.echServerKeys || '')}
                  onChange={(e) => patchTls((t) => { t.echServerKeys = e.target.value.trim() || undefined })}
                  placeholder="-----BEGIN ECH KEYS-----..."
                  className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                />
              </Field>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px]">
              <input
                type="checkbox"
                checked={Boolean(tlsSettings.disableSystemRoot)}
                onChange={(e) => patchTls((t) => { t.disableSystemRoot = e.target.checked || undefined })}
              />
              <span>disableSystemRoot</span>
            </label>
          </div>
        )}
      </div>

      {/* Bound Certificates List (Multi-cert support + SHA-256 Fingerprint copy) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] font-medium text-[var(--fg-secondary)]">
            {zh ? `已绑定 TLS 证书 (${certs.length})` : `Bound TLS Certificates (${certs.length})`}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              patchTls((t) => {
                const cur = Array.isArray(t.certificates) ? [...(t.certificates as AnyObj[])] : []
                cur.push({ certificateFile: '', keyFile: '', usage: 'encipherment' })
                t.certificates = cur
              })
            }
          >
            <Plus className="h-3 w-3" /> {zh ? '新增空证书项' : 'Add Cert Slot'}
          </Button>
        </div>

        {certs.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-300">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>{zh ? '尚未绑定 TLS 证书，请在下方选用托管证书、上传 PEM 或一键生成自签证书。' : 'No TLS certificate bound yet.'}</span>
          </div>
        ) : (
          <div className="space-y-2">
            {certs.map((certEntry, idx) => {
              const hasFile = Boolean(certEntry.certificateFile || certEntry.keyFile)
              const hasInline = Array.isArray(certEntry.certificate) && certEntry.certificate.length > 0
              const meta = findManagedMeta(certEntry)
              return (
                <div key={idx} className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-[11.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <ShieldCheck className={`h-4 w-4 shrink-0 ${hasFile || hasInline ? 'text-emerald-400' : 'text-[var(--fg-muted)]'}`} />
                      <span className="nx-mono truncate font-medium">
                        {hasFile
                          ? String(certEntry.certificateFile || '(no certFile)')
                          : hasInline
                            ? zh ? `内联 PEM 证书 #${idx + 1}` : `Inline PEM #${idx + 1}`
                            : zh ? `待填写证书 #${idx + 1}` : `Empty Slot #${idx + 1}`}
                      </span>
                      <Badge tone={hasFile || hasInline ? 'ok' : 'warn'}>
                        {hasFile ? (zh ? '文件' : 'File') : hasInline ? 'PEM' : (zh ? '未配置' : 'Empty')}
                      </Badge>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        patchTls((t) => {
                          const cur = ((t.certificates as AnyObj[]) || []).filter((_, i) => i !== idx)
                          t.certificates = cur.length ? cur : undefined
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    </Button>
                  </div>

                  {meta?.sha256 && (
                    <div className="flex items-center justify-between gap-2 rounded-md bg-[var(--subtle)] px-2.5 py-1.5 text-[11px]">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <Fingerprint className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                        <span className="text-[var(--fg-muted)]">SHA-256:</span>
                        <span className="nx-mono truncate">{meta.sha256}</span>
                      </span>
                      <CopyButton text={meta.sha256} label={zh ? '复制指纹' : 'Copy'} />
                    </div>
                  )}

                  {!hasInline && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        value={String(certEntry.certificateFile || '')}
                        onChange={(e) =>
                          patchTls((t) => {
                            const cur = [...((t.certificates as AnyObj[]) || [])]
                            cur[idx] = { ...cur[idx], certificateFile: e.target.value }
                            t.certificates = cur
                          })
                        }
                        placeholder="certs/server.crt"
                        className="nx-input nx-mono rounded-md px-2 py-1 text-[11px]"
                      />
                      <input
                        type="text"
                        value={String(certEntry.keyFile || '')}
                        onChange={(e) =>
                          patchTls((t) => {
                            const cur = [...((t.certificates as AnyObj[]) || [])]
                            cur[idx] = { ...cur[idx], keyFile: e.target.value }
                            t.certificates = cur
                          })
                        }
                        placeholder="certs/server.key"
                        className="nx-input nx-mono rounded-md px-2 py-1 text-[11px]"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={String(certEntry.usage || 'encipherment')}
                      onChange={(e) =>
                        patchTls((t) => {
                          const cur = [...((t.certificates as AnyObj[]) || [])]
                          cur[idx] = { ...cur[idx], usage: e.target.value }
                          t.certificates = cur
                        })
                      }
                      title="usage"
                      className="nx-input rounded-md px-2 py-1 text-[11px]"
                    >
                      {CERT_USAGES.map((u) => (
                        <option key={u} value={u}>usage: {u}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      value={certEntry.ocspStapling !== undefined ? Number(certEntry.ocspStapling) : ''}
                      onChange={(e) =>
                        patchTls((t) => {
                          const cur = [...((t.certificates as AnyObj[]) || [])]
                          const next = { ...cur[idx] }
                          if (e.target.value !== '') next.ocspStapling = Number(e.target.value)
                          else delete next.ocspStapling
                          cur[idx] = next
                          t.certificates = cur
                        })
                      }
                      placeholder="ocspStapling (s)"
                      className="nx-input nx-mono rounded-md px-2 py-1 text-[11px]"
                    />
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={Boolean(certEntry.oneTimeLoading)}
                        onChange={(e) =>
                          patchTls((t) => {
                            const cur = [...((t.certificates as AnyObj[]) || [])]
                            const next = { ...cur[idx] }
                            if (e.target.checked) next.oneTimeLoading = true
                            else delete next.oneTimeLoading
                            cur[idx] = next
                            t.certificates = cur
                          })
                        }
                      />
                      <span>oneTimeLoading</span>
                    </label>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Web-Native Cert Input Mode Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--surface)] p-1 text-[11.5px]">
        {(
          [
            ['managed', zh ? `已托管证书 (${managedCerts.length})` : `Managed (${managedCerts.length})`],
            ['selfsigned', zh ? '一键自签证书' : 'Self-Signed'],
            ['paste', zh ? '粘贴 / 上传 PEM' : 'Paste / Upload'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setCertTab(id)}
            className={`flex-1 cursor-pointer rounded-md px-2.5 py-1 font-medium transition ${
              certTab === id ? 'bg-[var(--elevated)] text-[var(--fg)]' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
            }`}
          >
            {label}
          </button>
        ))}
        <HelpTip term="sandbox_cert" size="xs" className="mx-1" />
      </div>

      {certTab === 'managed' && (
        <div className="space-y-2">
          {managedCerts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2.5 text-[11.5px] text-[var(--fg-muted)]">
              {zh ? '当前节点尚未托管 TLS 证书，可切换至「一键自签证书」或「粘贴 / 上传 PEM」。' : 'No managed certificates found on this node.'}
            </div>
          ) : (
            <div className="space-y-1.5">
              {managedCerts.map((mc) => (
                <div
                  key={mc.name}
                  className="space-y-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[11.5px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="nx-mono font-medium">{mc.name}</div>
                      <div className="truncate text-[10.5px] text-[var(--fg-muted)]">
                        {mc.dnsNames?.join(', ') || mc.ipAddresses?.join(', ') || mc.subject} · {mc.notAfter.slice(0, 10)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          upsertPrimaryCert({ certificateFile: mc.certFile, keyFile: mc.keyFile, usage: 'encipherment' }, false)
                          notify('ok', zh ? `已选用主证书 ${mc.name}` : `Bound ${mc.name}`)
                        }}
                      >
                        {zh ? '设为主证书' : 'Use'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          upsertPrimaryCert({ certificateFile: mc.certFile, keyFile: mc.keyFile, usage: 'encipherment' }, true)
                          notify('ok', zh ? `已追加证书 ${mc.name}` : `Appended ${mc.name}`)
                        }}
                      >
                        + {zh ? '追加' : 'Add'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title={zh ? '删除证书' : 'Delete cert'}
                        onClick={async () => {
                          try {
                            await getClient().deleteCert(mc.name)
                            setManagedCerts((prev) => prev.filter((x) => x.name !== mc.name))
                            notify('ok', zh ? `已删除 ${mc.name}` : `Deleted ${mc.name}`)
                          } catch (err) {
                            if (err instanceof APIRequestError && err.status === 409) {
                              notify('err', zh ? '证书正在被实例引用，无法删除' : 'Certificate is in use', err.message)
                            } else {
                              notify('err', zh ? '删除失败' : 'Delete failed', err instanceof Error ? err.message : String(err))
                            }
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    </div>
                  </div>
                  {mc.sha256 && (
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--fg-muted)]">
                      <span className="nx-mono truncate">SHA-256: {mc.sha256}</span>
                      <CopyButton text={mc.sha256} label={zh ? '复制指纹' : 'SHA256'} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {certTab === 'selfsigned' && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <input
            type="text"
            value={selfDomain}
            onChange={(e) => setSelfDomain(e.target.value)}
            placeholder={zh ? '域名或 IP（逗号分隔，如 example.com, 1.2.3.4）' : 'Domains or IPs (comma-separated)'}
            className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-6"
          />
          <input
            type="number"
            min={1}
            max={3650}
            value={selfTtlDays}
            onChange={(e) => setSelfTtlDays(Number(e.target.value) || 365)}
            placeholder="365"
            title={zh ? '有效天数' : 'TTL Days'}
            className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-2"
          />
          <Button
            size="sm"
            variant="primary"
            disabled={certBusy}
            className="sm:col-span-4"
            onClick={async () => {
              setCertBusy(true)
              try {
                const items = selfDomain
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
                const dnsNames: string[] = []
                const ipAddresses: string[] = []
                for (const item of items.length ? items : ['localhost']) {
                  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(item) || item.includes(':')) ipAddresses.push(item)
                  else dnsNames.push(item)
                }
                const firstHost = dnsNames[0] || ipAddresses[0] || 'self-signed'
                const safeSlug = firstHost.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'self-signed'
                const res = await getClient().keygen({
                  type: 'self_signed_tls',
                  dnsNames: dnsNames.length ? dnsNames : undefined,
                  ipAddresses: ipAddresses.length ? ipAddresses : undefined,
                  ttlDays: Math.max(1, selfTtlDays || 365),
                  saveAs: `self-${safeSlug}`,
                })
                if (res.savedCert) {
                  const m = res.savedCert
                  patchTls((t) => {
                    if (!t.serverName && dnsNames[0]) t.serverName = dnsNames[0]
                  })
                  upsertPrimaryCert({ certificateFile: m.certFile, keyFile: m.keyFile, usage: 'encipherment' }, false)
                  setManagedCerts(await getClient().listCerts().catch(() => managedCerts))
                  notify('ok', zh ? `已生成并关联自签证书 (${m.name})` : `Generated ${m.name}`, m.sha256 ? `SHA-256: ${m.sha256}` : undefined)
                } else if (res.certPem && res.keyPem) {
                  patchTls((t) => {
                    if (!t.serverName && dnsNames[0]) t.serverName = dnsNames[0]
                  })
                  upsertPrimaryCert({
                    certificate: res.certPem.trim().split(/\r?\n/),
                    key: res.keyPem.trim().split(/\r?\n/),
                    usage: 'encipherment',
                  }, false)
                  notify('ok', zh ? '已生成自签证书并内联绑定' : 'Generated inline self-signed cert')
                }
              } catch (err) {
                notify('err', zh ? '生成失败' : 'Failed', err instanceof Error ? err.message : String(err))
              } finally {
                setCertBusy(false)
              }
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {certBusy ? '...' : zh ? '生成并立即关联' : 'Generate & Bind'}
          </Button>
        </div>
      )}

      {certTab === 'paste' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <input
              type="text"
              value={certName}
              onChange={(e) => setCertName(e.target.value)}
              placeholder={zh ? '证书标识名（如 my-domain）' : 'Certificate name'}
              className="nx-input nx-mono flex-1 rounded-md px-2.5 py-1 text-[11.5px]"
            />
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] hover:border-[var(--fg)]">
              <Upload className="h-3 w-3" /> {zh ? '选证书 .crt' : '.crt'}
              <input
                type="file"
                accept=".crt,.pem,.cer"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    setCertPem(await f.text())
                    setCertName(f.name.replace(/\.(crt|pem|cer)$/i, ''))
                  }
                }}
              />
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] hover:border-[var(--fg)]">
              <FileKey2 className="h-3 w-3" /> {zh ? '选私钥 .key' : '.key'}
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
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--fg-muted)]">
              {zh ? '校验匹配后受控保存为工作区证书文件（0600 权限，自动计算 SHA-256 指纹）。' : 'Validates & stores as a managed 0600 file with SHA-256.'}
            </span>
            <Button
              size="sm"
              variant="primary"
              disabled={certBusy || !certPem.trim() || !keyPem.trim()}
              onClick={async () => {
                setCertBusy(true)
                try {
                  try {
                    const meta = await getClient().uploadCert({
                      name: certName.trim() || 'tls-cert',
                      certPem,
                      keyPem,
                    })
                    upsertPrimaryCert({ certificateFile: meta.certFile, keyFile: meta.keyFile, usage: 'encipherment' }, false)
                    setCertPem('')
                    setKeyPem('')
                    setManagedCerts(await getClient().listCerts().catch(() => managedCerts))
                    notify('ok', zh ? `证书已保存并关联 (${meta.name})` : `Saved & bound ${meta.name}`, meta.sha256 ? `SHA-256: ${meta.sha256}` : undefined)
                  } catch (uploadErr) {
                    if (uploadErr instanceof APIRequestError && uploadErr.status === 404) {
                      upsertPrimaryCert({
                        certificate: certPem.trim().split(/\r?\n/),
                        key: keyPem.trim().split(/\r?\n/),
                        usage: 'encipherment',
                      }, false)
                      setCertPem('')
                      setKeyPem('')
                      notify('ok', zh ? '已以内联 PEM 绑定到当前配置' : 'Bound as inline PEM')
                    } else {
                      throw uploadErr
                    }
                  }
                } catch (err) {
                  notify('err', zh ? '证书绑定失败' : 'Cert binding failed', err instanceof Error ? err.message : String(err))
                } finally {
                  setCertBusy(false)
                }
              }}
            >
              {certBusy ? '...' : zh ? '校验保存并关联' : 'Save & Bind'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
