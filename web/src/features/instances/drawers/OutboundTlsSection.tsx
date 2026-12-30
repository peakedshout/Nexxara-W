import { useEffect, useState } from 'react'
import { Fingerprint, Plus, Radar, ShieldCheck, Trash2 } from 'lucide-react'
import { bffApi } from '../../../api/client'
import type { CertAssetMeta, TLSProbeResult } from '../../../api/types'
import { Button } from '../../../design-system/primitives'
import { CERT_USAGES, TLS_VERSIONS, UTLS_FINGERPRINTS, type AnyObj } from '../../../lib/xraySchemas'
import { useConnectionStore } from '../../../stores/connectionStore'
import { useUIStore } from '../../../stores/uiStore'
import { BufferedCsvInput, Field } from './shared'

export interface OutboundTlsSectionProps {
  open: boolean
  stream: AnyObj
  zh: boolean
  remoteAddress?: string
  remotePort?: number
  setStreamField: (fn: (st: AnyObj) => void) => void
}

export function OutboundTlsSection({
  open,
  stream,
  zh,
  remoteAddress = '',
  remotePort = 443,
  setStreamField,
}: OutboundTlsSectionProps) {
  const { getClient } = useConnectionStore()
  const { notify } = useUIStore()
  const [managedCerts, setManagedCerts] = useState<CertAssetMeta[]>([])
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [probing, setProbing] = useState(false)
  const [probeResult, setProbeResult] = useState<TLSProbeResult | null>(null)

  useEffect(() => {
    if (open) {
      setProbeResult(null)
      getClient()
        .listCerts()
        .then(setManagedCerts)
        .catch(() => setManagedCerts([]))
    }
  }, [open, getClient])

  const tls = (stream.tlsSettings as AnyObj | undefined) || {}
  const certs = (tls.certificates as AnyObj[] | undefined) || []
  const legacyPinnedChain = (tls.pinnedPeerCertificateChainSha256 as string[] | undefined) || []

  const patchTls = (fn: (t: AnyObj) => void) => {
    setStreamField((st) => {
      const next = structuredClone((st.tlsSettings as AnyObj) || {})
      fn(next)
      st.tlsSettings = next
    })
  }

  return (
    <div className="nx-subtle space-y-3.5 rounded-xl p-3.5">
      {/* Core Outbound TLS */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="SNI (serverName)" tip="sni">
          <input
            type="text"
            value={String(tls.serverName || '')}
            onChange={(e) => patchTls((t) => { t.serverName = e.target.value || undefined })}
            placeholder="example.com"
            className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
          />
        </Field>
        <Field label={zh ? 'uTLS 客户端指纹 (fingerprint)' : 'uTLS Fingerprint'} tip="fingerprint">
          <select
            value={String(tls.fingerprint || '')}
            onChange={(e) => patchTls((t) => { t.fingerprint = e.target.value || undefined })}
            className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
          >
            {UTLS_FINGERPRINTS.map((fp) => (
              <option key={fp || 'none'} value={fp}>{fp || (zh ? '无（Go 原生 TLS）' : 'None (Go TLS)')}</option>
            ))}
          </select>
        </Field>
        <Field label="ALPN" tip="alpn">
          <BufferedCsvInput
            value={(tls.alpn as string[] | undefined) || []}
            onCommit={(arr) => patchTls((t) => { t.alpn = arr.length ? arr : undefined })}
            placeholder="h2, http/1.1"
          />
        </Field>
        <Field label={zh ? 'TLS 版本范围 (min / max)' : 'TLS Version (min / max)'}>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={String(tls.minVersion || '')}
              onChange={(e) => patchTls((t) => { t.minVersion = e.target.value || undefined })}
              className="nx-input rounded-md px-2 py-1.5 text-[12px]"
            >
              {TLS_VERSIONS.map((v) => (
                <option key={v || 'auto'} value={v}>{v ? `min ${v}` : (zh ? '最低: 默认' : 'min: default')}</option>
              ))}
            </select>
            <select
              value={String(tls.maxVersion || '')}
              onChange={(e) => patchTls((t) => { t.maxVersion = e.target.value || undefined })}
              className="nx-input rounded-md px-2 py-1.5 text-[12px]"
            >
              {TLS_VERSIONS.map((v) => (
                <option key={v || 'auto'} value={v}>{v ? `max ${v}` : (zh ? '最高: 默认' : 'max: default')}</option>
              ))}
            </select>
          </div>
        </Field>
      </div>

      {/* Certificate Pinning & Peer Verification */}
      <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--fg-secondary)]">
            <Fingerprint className="h-3.5 w-3.5 text-sky-400" />
            {zh ? '服务端证书指纹固定与校验' : 'Peer Certificate Pinning & Verification'}
          </span>
          <div className="flex items-center gap-2.5">
            <Button
              size="sm"
              variant="secondary"
              disabled={probing || !remoteAddress.trim()}
              title={remoteAddress.trim() ? `${remoteAddress}:${remotePort || 443}` : (zh ? '请先填写上方服务器地址' : 'Enter server address first')}
              onClick={async () => {
                const host = remoteAddress.trim()
                if (!host) return
                const port = remotePort > 0 ? remotePort : 443
                const hostPort = host.includes(':') && !host.startsWith('[') ? `[${host}]:${port}` : `${host}:${port}`
                const sni = String(tls.serverName || '').trim() || host
                setProbing(true)
                try {
                  const res = await bffApi.probeTLS(`https://${hostPort}`, sni)
                  setProbeResult(res)
                  patchTls((t) => {
                    t.pinnedPeerCertSha256 = res.sha256Fingerprint
                    if (!t.serverName && res.dnsNames && res.dnsNames.length > 0) {
                      t.serverName = res.dnsNames[0]
                    }
                  })
                  notify('ok', zh ? '已探测并填入服务端证书 SHA-256 指纹' : 'Probed & filled server SHA-256 fingerprint', res.subject)
                } catch (err) {
                  notify('err', zh ? '主动探测证书失败' : 'TLS probe failed', err instanceof Error ? err.message : String(err))
                } finally {
                  setProbing(false)
                }
              }}
            >
              <Radar className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
              {probing ? (zh ? '探测中...' : 'Probing...') : (zh ? '主动获取服务端指纹' : 'Probe Server Cert')}
            </Button>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px]">
              <input
                type="checkbox"
                checked={Boolean(tls.allowInsecure)}
                onChange={(e) => patchTls((t) => { t.allowInsecure = e.target.checked || undefined })}
              />
              <span>allowInsecure</span>
            </label>
          </div>
        </div>

        {probeResult && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/8 px-2.5 py-2 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-1 text-emerald-400">
              <span className="font-medium">
                {zh ? '已获取远端证书' : 'Probed Certificate'} · {probeResult.host}
                {probeResult.selfSigned ? (zh ? '（自签）' : ' (Self-Signed)') : ''}
              </span>
              <span className="nx-mono text-[10.5px] opacity-85">{zh ? '有效期至' : 'Exp'} {probeResult.notAfter.slice(0, 10)}</span>
            </div>
            <div className="mt-0.5 truncate text-[var(--fg-muted)]">
              {probeResult.subject}
              {probeResult.dnsNames && probeResult.dnsNames.length > 0 ? ` · SAN: ${probeResult.dnsNames.join(', ')}` : ''}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Field label={zh ? '证书 SHA-256 指纹固定 (pinnedPeerCertSha256)' : 'Pinned Cert SHA-256 (pinnedPeerCertSha256)'}>
            <input
              type="text"
              value={String(tls.pinnedPeerCertSha256 || '')}
              onChange={(e) => patchTls((t) => { t.pinnedPeerCertSha256 = e.target.value.trim() || undefined })}
              placeholder={zh ? '64 位 Hex 指纹（可填自签证书 SHA-256）' : '64-hex SHA-256 fingerprint'}
              className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
            />
          </Field>
          <Field label={zh ? '证书名称校验 (verifyPeerCertByName)' : 'Verify Peer Cert Name (verifyPeerCertByName)'}>
            <input
              type="text"
              value={String(tls.verifyPeerCertByName || '')}
              onChange={(e) => patchTls((t) => { t.verifyPeerCertByName = e.target.value.trim() || undefined })}
              placeholder="example.com, alt.example.com"
              className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
            />
          </Field>
        </div>

        {managedCerts.some((m) => Boolean(m.sha256)) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[var(--fg-muted)]">{zh ? '快速填入本机托管证书指纹：' : 'Fill SHA-256 from managed cert:'}</span>
            {managedCerts
              .filter((m) => Boolean(m.sha256))
              .map((m) => (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => patchTls((t) => { t.pinnedPeerCertSha256 = m.sha256 })}
                  className="nx-mono cursor-pointer rounded border border-[var(--border)] bg-[var(--subtle)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--fg)] hover:text-[var(--fg)]"
                  title={m.sha256}
                >
                  {m.name} ({m.sha256.slice(0, 8)}…)
                </button>
              ))}
          </div>
        )}

        {legacyPinnedChain.length > 0 && (
          <Field label="pinnedPeerCertificateChainSha256 (Legacy)">
            <BufferedCsvInput
              value={legacyPinnedChain}
              onCommit={(arr) => patchTls((t) => { t.pinnedPeerCertificateChainSha256 = arr.length ? arr : undefined })}
            />
          </Field>
        )}
      </div>

      {/* Outbound Certificates (mTLS Client Cert / Custom Root CA) */}
      <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--fg-secondary)]">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            {zh ? `客户端证书 / 自定义根 CA (${certs.length})` : `Client Cert / Custom CA (${certs.length})`}
          </span>
          <div className="flex items-center gap-1">
            {managedCerts.length > 0 && (
              <select
                value=""
                onChange={(e) => {
                  const mc = managedCerts.find((m) => m.name === e.target.value)
                  if (!mc) return
                  patchTls((t) => {
                    const cur = Array.isArray(t.certificates) ? [...(t.certificates as AnyObj[])] : []
                    cur.push({
                      certificateFile: mc.certFile,
                      ...(mc.hasKey ? { keyFile: mc.keyFile, usage: 'encipherment' } : { usage: 'verify' }),
                    })
                    t.certificates = cur
                  })
                }}
                className="nx-input nx-mono rounded-md px-2 py-1 text-[11px]"
              >
                <option value="">{zh ? '+ 选用托管证书…' : '+ Bind Managed Cert...'}</option>
                {managedCerts.map((m) => (
                  <option key={m.name} value={m.name}>{m.name}</option>
                ))}
              </select>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                patchTls((t) => {
                  const cur = Array.isArray(t.certificates) ? [...(t.certificates as AnyObj[])] : []
                  cur.push({ certificateFile: '', keyFile: '', usage: 'verify' })
                  t.certificates = cur
                })
              }
            >
              <Plus className="h-3 w-3" /> {zh ? '添加路径' : 'Add'}
            </Button>
          </div>
        </div>

        {certs.map((c, idx) => (
          <div key={idx} className="grid grid-cols-1 gap-2 rounded-md bg-[var(--subtle)] p-2 sm:grid-cols-12">
            <input
              type="text"
              value={String(c.certificateFile || '')}
              onChange={(e) =>
                patchTls((t) => {
                  const cur = [...((t.certificates as AnyObj[]) || [])]
                  cur[idx] = { ...cur[idx], certificateFile: e.target.value }
                  t.certificates = cur
                })
              }
              placeholder="certs/ca.crt"
              className="nx-input nx-mono rounded-md px-2 py-1 text-[11px] sm:col-span-5"
            />
            <input
              type="text"
              value={String(c.keyFile || '')}
              onChange={(e) =>
                patchTls((t) => {
                  const cur = [...((t.certificates as AnyObj[]) || [])]
                  const next = { ...cur[idx] }
                  if (e.target.value.trim()) next.keyFile = e.target.value
                  else delete next.keyFile
                  cur[idx] = next
                  t.certificates = cur
                })
              }
              placeholder={zh ? '私钥路径（CA 验证可留空）' : 'keyFile (optional for CA)'}
              className="nx-input nx-mono rounded-md px-2 py-1 text-[11px] sm:col-span-4"
            />
            <select
              value={String(c.usage || 'verify')}
              onChange={(e) =>
                patchTls((t) => {
                  const cur = [...((t.certificates as AnyObj[]) || [])]
                  cur[idx] = { ...cur[idx], usage: e.target.value }
                  t.certificates = cur
                })
              }
              className="nx-input rounded-md px-1.5 py-1 text-[11px] sm:col-span-2"
            >
              {CERT_USAGES.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                patchTls((t) => {
                  const cur = ((t.certificates as AnyObj[]) || []).filter((_, i) => i !== idx)
                  t.certificates = cur.length ? cur : undefined
                })
              }
              className="flex cursor-pointer items-center justify-center text-red-500 sm:col-span-1"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* Advanced Outbound TLS (ECH / CipherSuites / SessionResumption / SystemRoot) */}
      <div>
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="cursor-pointer text-[11px] text-sky-400 hover:underline"
        >
          {showAdvanced ? (zh ? '收起高级 TLS / ECH 参数' : 'Hide Advanced TLS / ECH') : (zh ? '展开高级 TLS / ECH / 密码套件' : 'Advanced TLS / ECH / Ciphers')}
        </button>
        {showAdvanced && (
          <div className="mt-2 grid grid-cols-1 gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-2">
            <Field label={zh ? 'ECH 配置列表 (echConfigList)' : 'ECH Config List'}>
              <input
                type="text"
                value={String(tls.echConfigList || '')}
                onChange={(e) => patchTls((t) => { t.echConfigList = e.target.value.trim() || undefined })}
                placeholder="dns.alidns.com+https://... 或 Base64 ECHConfigList"
                className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
              />
            </Field>
            <Field label={zh ? 'ECH DNS 查询策略 (echForceQuery)' : 'ECH Force Query'}>
              <select
                value={String(tls.echForceQuery || '')}
                onChange={(e) => patchTls((t) => { t.echForceQuery = e.target.value || undefined })}
                className="nx-input w-full rounded-md px-2 py-1.5 text-[11.5px]"
              >
                <option value="">{zh ? '默认 (none)' : 'default (none)'}</option>
                <option value="none">none</option>
                <option value="half">half</option>
                <option value="full">full</option>
              </select>
            </Field>
            <div className="sm:col-span-2">
              <Field label={zh ? '密码套件 (cipherSuites)' : 'Cipher Suites'}>
                <input
                  type="text"
                  value={String(tls.cipherSuites || '')}
                  onChange={(e) => patchTls((t) => { t.cipherSuites = e.target.value.trim() || undefined })}
                  placeholder="TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384:..."
                  className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                />
              </Field>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px]">
              <input
                type="checkbox"
                checked={Boolean(tls.disableSystemRoot)}
                onChange={(e) => patchTls((t) => { t.disableSystemRoot = e.target.checked || undefined })}
              />
              <span>disableSystemRoot</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px]">
              <input
                type="checkbox"
                checked={Boolean(tls.enableSessionResumption)}
                onChange={(e) => patchTls((t) => { t.enableSessionResumption = e.target.checked || undefined })}
              />
              <span>enableSessionResumption</span>
            </label>
          </div>
        )}
      </div>
    </div>
  )
}
