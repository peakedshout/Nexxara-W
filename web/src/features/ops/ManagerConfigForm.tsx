import React, { useState } from 'react'
import { KeyRound, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import { opsApi } from '../../api/opsApi'
import { Button, HelpTip, PasswordInput } from '../../design-system/primitives'
import type { GlossaryKey } from '../../lib/glossary'
import type { CertBindTarget } from './CertsPanel'
import type {
  ManagerAdmissionEntry,
  ManagerClusterCapabilities,
  ManagerConfigDoc,
  ManagerListenEndpoint,
} from './managerConfigTypes'

export type ManagerSectionKey =
  | 'general'
  | 'identity'
  | 'api'
  | 'cluster'
  | 'admission'
  | 'logger'

interface Props {
  section: ManagerSectionKey
  doc: ManagerConfigDoc
  onChange: (next: ManagerConfigDoc) => void
  onOpenCerts?: (target: CertBindTarget) => void
  onOpenClusterRuntime?: () => void
  zh: boolean
}

function genRandomHex(bytes = 24): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')
}

function parseCSV(v: string): string[] | undefined {
  const items = v
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
  return items.length > 0 ? items : undefined
}

function joinCSV(arr?: string[]): string {
  return (arr || []).join(', ')
}

function Field({
  label,
  hint,
  helpTerm,
  children,
  className = '',
}: {
  label: string
  hint?: string
  helpTerm?: GlossaryKey
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <label className="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-[var(--fg-muted)]">
        <span>{label}</span>
        {helpTerm && <HelpTip term={helpTerm} size="xs" />}
      </label>
      {children}
      {hint && <p className="mt-1 text-[11px] text-[var(--fg-subtle)]">{hint}</p>}
    </div>
  )
}

function Toggle({
  label,
  desc,
  checked,
  disabled = false,
  onChange,
}: {
  label: string
  desc?: string
  checked: boolean
  disabled?: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <label className={`nx-subtle flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 ${disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}`}>
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium">{label}</div>
        {desc && <div className="text-[11px] text-[var(--fg-muted)]">{desc}</div>}
      </div>
      <input
        type="checkbox"
        disabled={disabled}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-[var(--fg)] disabled:cursor-not-allowed"
      />
    </label>
  )
}

function MultiChipToggle({
  label,
  hint,
  options,
  value,
  disabled = false,
  onChange,
}: {
  label: string
  hint?: string
  options: { value: string; label: string }[]
  value: string[]
  disabled?: boolean
  onChange: (next: string[] | undefined) => void
}) {
  const set = new Set(value)
  const toggle = (v: string) => {
    if (disabled) return
    const next = new Set(set)
    if (next.has(v)) next.delete(v)
    else next.add(v)
    const arr = Array.from(next)
    onChange(arr.length > 0 ? arr : undefined)
  }
  return (
    <Field label={label} hint={hint}>
      <div className={`flex flex-wrap gap-2 ${disabled ? 'opacity-50' : ''}`}>
        {options.map((opt) => {
          const active = set.has(opt.value)
          return (
            <button
              key={opt.value}
              type="button"
              disabled={disabled}
              onClick={() => toggle(opt.value)}
              className={`rounded-md border px-2.5 py-1 text-[12px] transition disabled:cursor-not-allowed ${
                active
                  ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]'
                  : 'border-[var(--border)] bg-transparent text-[var(--fg-muted)] hover:border-[var(--fg-muted)]'
              }`}
            >
              {opt.label}
            </button>
          )
        })}
      </div>
    </Field>
  )
}

export function ManagerConfigForm({ section, doc, onChange, onOpenCerts, onOpenClusterRuntime, zh }: Props) {
  const [rawPass, setRawPass] = useState('')
  const [passAlgo, setPassAlgo] = useState<'argon2id' | 'bcrypt' | 'plain'>('argon2id')
  const [passBusy, setPassBusy] = useState(false)
  const [passErr, setPassErr] = useState('')

  const [rawBearer, setRawBearer] = useState('')
  const [bearerAlgo, setBearerAlgo] = useState<'sha256' | 'argon2id' | 'plain'>('sha256')
  const [bearerBusy, setBearerBusy] = useState(false)

  const patch = (partial: Partial<ManagerConfigDoc>) => onChange({ ...doc, ...partial })

  const patchIdentity = (partial: Partial<NonNullable<ManagerConfigDoc['identity']>>) =>
    onChange({ ...doc, identity: { ...(doc.identity || {}), ...partial } })

  const patchAPI = (partial: Partial<NonNullable<ManagerConfigDoc['api']>>) =>
    onChange({ ...doc, api: { ...(doc.api || {}), ...partial } })

  const patchCluster = (partial: Partial<NonNullable<ManagerConfigDoc['cluster']>>) =>
    onChange({ ...doc, cluster: { ...(doc.cluster || {}), ...partial } })

  const patchAdmission = (partial: Partial<NonNullable<ManagerConfigDoc['admission']>>) =>
    onChange({ ...doc, admission: { ...(doc.admission || {}), ...partial } })

  const patchLogger = (partial: Partial<NonNullable<ManagerConfigDoc['logger']>>) =>
    onChange({ ...doc, logger: { ...(doc.logger || {}), ...partial } })

  const applyPasswordHash = async () => {
    if (!rawPass) return
    setPassBusy(true)
    setPassErr('')
    try {
      const res = await opsApi.hashSecret(passAlgo, rawPass)
      patchAPI({ password: res.hashed })
      setRawPass('')
    } catch (e) {
      setPassErr(e instanceof Error ? e.message : String(e))
    } finally {
      setPassBusy(false)
    }
  }

  const applyBearerHash = async (overrideRaw?: string) => {
    const secret = overrideRaw ?? rawBearer
    if (!secret) return
    setBearerBusy(true)
    try {
      const res = await opsApi.hashSecret(bearerAlgo, secret)
      patchAPI({ bearerToken: res.hashed })
      if (!overrideRaw) setRawBearer('')
    } finally {
      setBearerBusy(false)
    }
  }

  if (section === 'general') {
    const isSubprocess = (typeof doc.linkMode === 'number' ? doc.linkMode : 0) === 1
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={zh ? '工作目录 (localDir)' : 'Workspace Directory (localDir)'} hint={zh ? '存放 service/*.yaml 与证书的工作目录' : 'Root dir for service/*.yaml and certs'}>
            <input
              value={doc.localDir || ''}
              onChange={(e) => patch({ localDir: e.target.value })}
              placeholder="/etc/nexxara"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>

          <Field label={zh ? '运行模式 (linkMode)' : 'Servant Link Mode (linkMode)'} helpTerm="mgr_link_mode">
            <select
              value={typeof doc.linkMode === 'number' ? doc.linkMode : 0}
              onChange={(e) => patch({ linkMode: Number(e.target.value) })}
              className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]"
            >
              <option value={0}>{zh ? '0 — 进程内直调 (Builtin, 推荐)' : '0 — In-process builtin (Recommended)'}</option>
              <option value={1}>{zh ? '1 — 子进程隔离 (Subprocess)' : '1 — Subprocess isolation'}</option>
            </select>
          </Field>
        </div>

        <div className={`nx-subtle space-y-3 rounded-xl p-3.5 transition ${isSubprocess ? '' : 'opacity-60'}`}>
          <div className="text-[11.5px] font-medium text-[var(--fg-muted)]">
            {isSubprocess
              ? (zh ? '子进程隔离模式参数（linkMode = 1；注：使用共享集群总线 backend: cluster 的实例需 linkMode = 0）' : 'Subprocess Mode Settings (linkMode = 1; note: shared cluster bus requires linkMode = 0)')
              : (zh ? '子进程参数（当前为内置模式 linkMode = 0，无需配置）' : 'Subprocess Settings (not used when linkMode = 0)')}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={zh ? '子进程二进制路径 (servantBin)' : 'Servant Binary (servantBin)'} hint={zh ? '留空自动复用当前二进制' : 'Optional; reuses current binary if empty'}>
              <input
                disabled={!isSubprocess}
                value={doc.servantBin || ''}
                onChange={(e) => patch({ servantBin: e.target.value || undefined })}
                placeholder="/usr/local/bin/nexxara"
                className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px] disabled:cursor-not-allowed"
              />
            </Field>

            <Field label={zh ? '管理链路监听地址 (addr)' : 'Link Handle Addr (addr)'} hint={zh ? '子进程内部 RPC 地址' : 'Internal link-handle listen address'}>
              <input
                disabled={!isSubprocess}
                value={doc.addr || ''}
                onChange={(e) => patch({ addr: e.target.value || undefined })}
                placeholder="127.0.0.1:0"
                className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px] disabled:cursor-not-allowed"
              />
            </Field>

            <Field label={zh ? '内部链路密钥 (key)' : 'Link Handle Key (key)'}>
              <div className="flex gap-2">
                <div className="flex-1">
                  <PasswordInput
                    disabled={!isSubprocess}
                    value={doc.key || ''}
                    onChange={(e) => patch({ key: e.target.value || undefined })}
                    placeholder={zh ? '可选，留空自动协商' : 'Optional'}
                    className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px] disabled:cursor-not-allowed"
                  />
                </div>
                <Button size="sm" variant="secondary" disabled={!isSubprocess} onClick={() => patch({ key: genRandomHex(16) })}>
                  <Sparkles className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Field>

            <Field label={zh ? '链路超时毫秒 (timeout)' : 'Link Timeout ms (timeout)'}>
              <input
                type="number"
                min={0}
                disabled={!isSubprocess}
                value={doc.timeout ?? ''}
                onChange={(e) => patch({ timeout: e.target.value ? Number(e.target.value) : undefined })}
                placeholder="3000"
                className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px] disabled:cursor-not-allowed"
              />
            </Field>
          </div>
        </div>
      </div>
    )
  }

  if (section === 'identity') {
    const id = doc.identity || {}
    const isNonSeedCluster = Boolean(doc.cluster?.enable && doc.cluster?.tier && doc.cluster.tier !== 'seed')
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--fg)]">
            <span>{zh ? '统一节点身份与 TrustStore (identity)' : 'Unified Node Identity & TrustStore (identity)'}</span>
            <HelpTip term="mgr_identity" size="xs" />
          </div>
          {onOpenCerts && (
            <Button size="sm" variant="secondary" onClick={() => onOpenCerts('cluster')}>
              <ShieldCheck className="h-3.5 w-3.5" />
              {zh ? '打开证书助手（生成 Cluster CA / 签发）' : 'Cluster PKI Assistant'}
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={zh ? '节点 Ed25519 私钥 (identity.keyPath)' : 'Node Ed25519 Key (identity.keyPath)'}
            hint={zh ? '64 位十六进制 Ed25519 种子文件，永不离开本机' : '64-char hex Ed25519 seed file (never leaves host)'}
          >
            <input
              value={id.keyPath || ''}
              onChange={(e) => patchIdentity({ keyPath: e.target.value || undefined })}
              placeholder="certs/node.key"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>

          <Field
            label={zh ? '节点证书 (identity.certPath)' : 'Node Certificate (identity.certPath)'}
            hint={zh ? '由 Cluster CA 签发，内置 clusterId 与 tier 声明' : 'Cluster CA-signed node cert binding clusterId & tier'}
          >
            <input
              value={id.certPath || ''}
              onChange={(e) => patchIdentity({ certPath: e.target.value || undefined })}
              placeholder="certs/node.crt"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>

          <Field
            label={zh ? '集群根证书 (identity.caCertPath)' : 'Cluster CA Cert (identity.caCertPath)'}
            hint={zh ? '集群内所有节点共享同一份 ca.crt' : 'Shared ca.crt trusted across all peers in the cluster'}
          >
            <input
              value={id.caCertPath || ''}
              onChange={(e) => patchIdentity({ caCertPath: e.target.value || undefined })}
              placeholder="certs/ca.crt"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>

          <Field
            label={zh ? 'CA 签发私钥 · Seed 专用 (identity.caKeyPath)' : 'CA Signing Key · Seed Only (identity.caKeyPath)'}
            helpTerm="cluster_join_token"
            hint={
              isNonSeedCluster
                ? (zh ? `当前节点层级为 ${doc.cluster?.tier}，非 Seed 节点不应存放 CA 私钥` : `Current tier is ${doc.cluster?.tier}; only seed peers should hold CA signing keys`)
                : (zh ? '仅当需要在 Seed 上启用 Join Token 在线入网时配置；严格离线 CA 场景留空' : 'Optional on Seed to enable online Join Token enrollment; omit for strict offline CA')
            }
          >
            <input
              disabled={isNonSeedCluster}
              value={id.caKeyPath || ''}
              onChange={(e) => patchIdentity({ caKeyPath: e.target.value || undefined })}
              placeholder="certs/ca.key"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px] disabled:cursor-not-allowed disabled:opacity-55"
            />
          </Field>

          <Field
            label={zh ? '吊销列表文件 (identity.crlPath)' : 'Signed CRL Path (identity.crlPath)'}
            hint={zh ? 'CRDT 同步到新版 SignedCRL 时自动落盘，控制面与数据面毫秒内踢断' : 'Persists latest synced SignedCRL for instant control & data revocation'}
          >
            <input
              value={id.crlPath || ''}
              onChange={(e) => patchIdentity({ crlPath: e.target.value || undefined })}
              placeholder="certs/ca.crl"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>

          <Field
            label={zh ? '开发共享令牌 (identity.clusterToken)' : 'Dev Cluster Token (identity.clusterToken)'}
            hint={zh ? '仅无 CA 证书时的开发调试回退；生产环境请使用上方 PKI' : 'Dev-mode shared secret fallback when CA is not configured'}
          >
            <PasswordInput
              value={id.clusterToken || ''}
              onChange={(e) => patchIdentity({ clusterToken: e.target.value || undefined })}
              placeholder={zh ? '可选' : 'Optional'}
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>
        </div>
      </div>
    )
  }

  if (section === 'api') {
    const api = doc.api || {}
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={zh ? 'API 监听地址 (api.listenAddr)' : 'Listen Address (api.listenAddr)'} hint={zh ? '默认 127.0.0.1:5202（仅本机回环安全，可配合 SSH 隧道访问）' : 'Default 127.0.0.1:5202'}>
            <input
              value={api.listenAddr || ''}
              onChange={(e) => patchAPI({ listenAddr: e.target.value || undefined })}
              placeholder="127.0.0.1:5202"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>

          <Field label={zh ? '管理员用户名 (api.username)' : 'Username (api.username)'}>
            <input
              value={api.username || ''}
              onChange={(e) => patchAPI({ username: e.target.value || undefined })}
              placeholder="admin"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>
        </div>

        {/* Password + Argon2id hash generator */}
        <div className="nx-subtle space-y-3 rounded-xl p-3.5">
          <Field
            label={zh ? '密码配置值 (api.password)' : 'Stored Password (api.password)'}
            helpTerm="mgr_api_auth"
            hint={zh ? '支持 argon2id:/bcrypt:/sha256:/plain: 前缀；建议下方输入新明文后点击「哈希并填入」' : 'Supports argon2id:/bcrypt:/sha256:/plain: prefixes'}
          >
            <PasswordInput
              value={api.password || ''}
              onChange={(e) => patchAPI({ password: e.target.value || undefined })}
              placeholder="argon2id:$argon2id$..."
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12px]"
            />
          </Field>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <PasswordInput
                value={rawPass}
                onChange={(e) => setRawPass(e.target.value)}
                placeholder={zh ? '输入新明文密码（不落盘，生成哈希后自动清空）' : 'Enter raw password to hash'}
                className="nx-input w-full rounded-lg px-3 py-1.5 text-[12px]"
              />
            </div>
            <select
              value={passAlgo}
              onChange={(e) => setPassAlgo(e.target.value as 'argon2id' | 'bcrypt' | 'plain')}
              className="nx-input rounded-lg px-2.5 py-1.5 text-[12px] sm:col-span-3"
            >
              <option value="argon2id">argon2id ({zh ? '推荐' : 'Rec'})</option>
              <option value="bcrypt">bcrypt</option>
              <option value="plain">plain</option>
            </select>
            <Button
              size="sm"
              variant="secondary"
              disabled={!rawPass || passBusy}
              onClick={() => void applyPasswordHash()}
              className="sm:col-span-3"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {passBusy ? (zh ? '计算中…' : 'Hashing…') : zh ? '哈希并填入' : 'Hash & Set'}
            </Button>
          </div>
          {passErr && <p className="text-[11.5px] text-[var(--danger)]">{passErr}</p>}
        </div>

        {/* Bearer Token + Hash generator */}
        <div className="nx-subtle space-y-3 rounded-xl p-3.5">
          <Field
            label={zh ? '访问令牌 (api.bearerToken)' : 'Bearer Token (api.bearerToken)'}
            hint={zh ? '用于自动化/API 鉴权，建议存储 sha256: 或 argon2id: 哈希' : 'Static API bearer token (hashed recommended)'}
          >
            <PasswordInput
              value={api.bearerToken || ''}
              onChange={(e) => patchAPI({ bearerToken: e.target.value || undefined })}
              placeholder="sha256:..."
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12px]"
            />
          </Field>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <PasswordInput
                value={rawBearer}
                onChange={(e) => setRawBearer(e.target.value)}
                placeholder={zh ? '输入或随机生成原始 Token' : 'Raw bearer token'}
                className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12px]"
              />
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setRawBearer(`nxt_${genRandomHex(24)}`)}
              className="sm:col-span-2"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {zh ? '随机' : 'Gen'}
            </Button>
            <select
              value={bearerAlgo}
              onChange={(e) => setBearerAlgo(e.target.value as 'sha256' | 'argon2id' | 'plain')}
              className="nx-input rounded-lg px-2.5 py-1.5 text-[12px] sm:col-span-2"
            >
              <option value="sha256">sha256</option>
              <option value="argon2id">argon2id</option>
              <option value="plain">plain</option>
            </select>
            <Button
              size="sm"
              variant="secondary"
              disabled={!rawBearer || bearerBusy}
              onClick={() => void applyBearerHash()}
              className="sm:col-span-3"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {zh ? '哈希并填入' : 'Hash & Set'}
            </Button>
          </div>
        </div>

        {/* TLS & Sessions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--fg-muted)]">
            <span>{zh ? 'HTTPS 与会话配置' : 'HTTPS & Session'}</span>
            <HelpTip term="mgr_api_tls" size="xs" />
          </div>
          {onOpenCerts && (
            <Button size="sm" variant="ghost" onClick={() => onOpenCerts('api')}>
              <ShieldCheck className="h-3.5 w-3.5" />
              {zh ? '打开证书助手（上传 / 生成）' : 'Cert Assistant'}
            </Button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Toggle
            label={zh ? '启用 HTTPS (api.tls)' : 'Enable HTTPS (api.tls)'}
            desc={zh ? '对外监听时强烈建议启用 TLS' : 'Recommended for non-loopback API'}
            checked={!!api.tls}
            onChange={(v) => patchAPI({ tls: v })}
          />
          <Field label={zh ? '会话签名密钥 (api.sessionSecret)' : 'Session Secret (api.sessionSecret)'}>
            <div className="flex gap-2">
              <div className="flex-1">
                <PasswordInput
                  value={api.sessionSecret || ''}
                  onChange={(e) => patchAPI({ sessionSecret: e.target.value || undefined })}
                  placeholder={zh ? '留空每次重启自动随机生成' : 'Auto-generated if empty'}
                  className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12px]"
                />
              </div>
              <Button size="sm" variant="secondary" onClick={() => patchAPI({ sessionSecret: genRandomHex(32) })}>
                <Sparkles className="h-3.5 w-3.5" />
              </Button>
            </div>
          </Field>

          <Field label={zh ? 'TLS 证书路径 (api.certFile)' : 'TLS Cert File (api.certFile)'} hint={!api.tls ? (zh ? '开启上方 api.tls 后生效' : 'Requires api.tls enabled') : undefined}>
            <input
              disabled={!api.tls}
              value={api.certFile || ''}
              onChange={(e) => patchAPI({ certFile: e.target.value || undefined })}
              placeholder="certs/api.crt"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px] disabled:cursor-not-allowed disabled:opacity-55"
            />
          </Field>

          <Field label={zh ? 'TLS 私钥路径 (api.keyFile)' : 'TLS Key File (api.keyFile)'} hint={!api.tls ? (zh ? '开启上方 api.tls 后生效' : 'Requires api.tls enabled') : undefined}>
            <input
              disabled={!api.tls}
              value={api.keyFile || ''}
              onChange={(e) => patchAPI({ keyFile: e.target.value || undefined })}
              placeholder="certs/api.key"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px] disabled:cursor-not-allowed disabled:opacity-55"
            />
          </Field>

          <Field label={zh ? '会话最大有效期（分钟, sessionTtlMinutes）' : 'Session Max TTL min (sessionTtlMinutes)'}>
            <input
              type="number"
              min={0}
              value={api.sessionTtlMinutes ?? ''}
              onChange={(e) => patchAPI({ sessionTtlMinutes: e.target.value ? Number(e.target.value) : undefined })}
              placeholder="720"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>

          <Field label={zh ? '会话空闲过期（分钟, sessionIdleMinutes）' : 'Session Idle Timeout min (sessionIdleMinutes)'}>
            <input
              type="number"
              min={0}
              value={api.sessionIdleMinutes ?? ''}
              onChange={(e) => patchAPI({ sessionIdleMinutes: e.target.value ? Number(e.target.value) : undefined })}
              placeholder="60"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>
        </div>

        <Field
          label={zh ? '允许的 CORS 来源 (api.corsOrigins，逗号或换行分隔)' : 'CORS Origins (api.corsOrigins)'}
        >
          <input
            value={joinCSV(api.corsOrigins)}
            onChange={(e) => patchAPI({ corsOrigins: parseCSV(e.target.value) })}
            placeholder="https://panel.example.com, http://127.0.0.1:8080"
            className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Toggle
            label={zh ? '公开 /metrics 端点 (api.metricsPublic)' : 'Public /metrics (api.metricsPublic)'}
            desc={zh ? '允许 Prometheus 无需鉴权抓取 /metrics' : 'Allow unauthenticated /metrics scraping'}
            checked={!!api.metricsPublic}
            onChange={(v) => patchAPI({ metricsPublic: v })}
          />
          <Toggle
            label={zh ? '允许非回环无鉴权 (api.allowInsecureNoAuth)' : 'Allow Insecure No-Auth (api.allowInsecureNoAuth)'}
            desc={zh ? '高危：仅限受信任隔离内网调试使用' : 'Danger: only for isolated dev networks'}
            checked={!!api.allowInsecureNoAuth}
            onChange={(v) => patchAPI({ allowInsecureNoAuth: v })}
          />
        </div>
      </div>
    )
  }

  if (section === 'cluster') {
    const cl = doc.cluster || {}
    const listenList = cl.listen || []
    const caps = cl.capabilities || {}
    const sigCap = caps.signal || {}
    const relCap = caps.relay || {}
    const isLeaf = cl.tier === 'leaf'
    const cannotListen = isLeaf

    const patchCaps = (partial: Partial<ManagerClusterCapabilities>) =>
      patchCluster({ capabilities: { ...caps, ...partial } })

    const updateListenItem = (idx: number, next: Partial<ManagerListenEndpoint>) => {
      const list = [...listenList]
      list[idx] = { ...list[idx], ...next }
      patchCluster({ listen: list })
    }
    const updateAuxProbe = (idx: number, next: Partial<ManagerListenEndpoint>) => {
      const list = [...(sigCap.auxProbe || [])]
      list[idx] = { ...list[idx], ...next }
      patchCaps({ signal: { ...sigCap, auxProbe: list } })
    }
    const updateRelayListen = (idx: number, next: Partial<ManagerListenEndpoint>) => {
      const list = [...(relCap.listen || [])]
      list[idx] = { ...list[idx], ...next }
      patchCaps({ relay: { ...relCap, listen: list } })
    }

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/25 bg-sky-500/5 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[var(--fg-secondary)]">
          <span>
            {zh
              ? 'manager.yaml 仅保留启动级不可变配置（身份、层级、监听端口、MPTCP、signal/relay 基础设施开关）。动态字段（hop、seeds、tags、reachability、exports、mux、中继限速、visibility、trustAdminCert、ACLs、心跳 TTL 等）统一存放在 runtime/cluster.yaml。'
              : 'manager.yaml only holds immutable boot fields (cluster/node name, tier, listeners, MPTCP, signal/relay boot capabilities). Mutable settings (hop, seeds, tags, reachability, exports, mux, relay limits, visibility, trustAdminCert, ACLs, timers) live in runtime/cluster.yaml.'}
          </span>
          {onOpenClusterRuntime && (
            <Button size="sm" variant="secondary" onClick={onOpenClusterRuntime}>
              {zh ? '编辑 runtime/cluster.yaml' : 'Edit runtime/cluster.yaml'}
            </Button>
          )}
        </div>

        <Toggle
          label={zh ? '启用集群联邦 (cluster.enable)' : 'Enable Cluster Federation (cluster.enable)'}
          checked={!!cl.enable}
          onChange={(v) => patchCluster({ enable: v })}
        />

        {!cl.enable && (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--subtle)] px-3 py-2 text-[11.5px] text-[var(--fg-muted)]">
            {zh ? '集群联邦当前未启用；开启上方 cluster.enable 后以下配置才会生效。' : 'Cluster federation is currently disabled; enable cluster.enable above to activate these settings.'}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label={zh ? '集群名 (clusterName)' : 'Cluster Name'}>
            <input
              value={cl.clusterName || ''}
              onChange={(e) => patchCluster({ clusterName: e.target.value || undefined })}
              placeholder="mesh-prod"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>
          <Field label={zh ? '节点名 (nodeName)' : 'Node Name'}>
            <input
              value={cl.nodeName || ''}
              onChange={(e) => patchCluster({ nodeName: e.target.value || undefined })}
              placeholder="hk-exit-01"
              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
            />
          </Field>
          <Field label={zh ? '信任层级 (tier)' : 'Trust Tier'} helpTerm="mgr_cluster_tier">
            <select
              value={cl.tier || ''}
              onChange={(e) => {
                const nextTier = (e.target.value || undefined) as ManagerClusterConfigTier
                if (nextTier === 'leaf') {
                  patchCluster({ tier: 'leaf', listen: undefined, capabilities: undefined })
                } else {
                  patchCluster({ tier: nextTier })
                }
              }}
              className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]"
            >
              <option value="">{zh ? '默认 (member)' : 'Default (member)'}</option>
              <option value="seed">seed ({zh ? '主权种子' : 'Seed'})</option>
              <option value="member">member ({zh ? '骨干成员' : 'Member'})</option>
              <option value="leaf">leaf ({zh ? '叶子节点' : 'Leaf'})</option>
            </select>
          </Field>
        </div>

        {/* URL Listen Endpoints (cluster.listen) */}
        <div className={`nx-subtle space-y-2.5 rounded-xl p-3.5 ${cannotListen ? 'opacity-60' : ''}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
              <span>{zh ? 'URL 集群监听列表 (cluster.listen)' : 'URL Cluster Listeners (cluster.listen)'}</span>
              <HelpTip term="mgr_cluster_listen" size="xs" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="secondary" disabled={cannotListen} onClick={() => patchCluster({ listen: [...listenList, { addr: 'tcp://0.0.0.0:5203' }] })}>
                <Plus className="h-3.5 w-3.5" /> TCP :5203
              </Button>
              <Button size="sm" variant="secondary" disabled={cannotListen} onClick={() => patchCluster({ listen: [...listenList, { addr: 'udp://0.0.0.0:5203' }] })}>
                <Plus className="h-3.5 w-3.5" /> UDP :5203
              </Button>
            </div>
          </div>
          {cannotListen ? (
            <p className="text-[11.5px] text-[var(--fg-muted)]">
              {zh ? 'Leaf 节点不可对外监听集群端口（由 Seed/Signal 接管连接）。' : 'Leaf peers cannot bind cluster listeners.'}
            </p>
          ) : listenList.length === 0 ? (
            <p className="text-[11.5px] text-[var(--fg-muted)]">
              {zh ? '未配置 cluster.listen（仅出站节点或 Leaf 可留空；Seed / 公网节点建议配置 tcp:// 与 udp://）。' : 'No URL listeners configured (leave empty for outbound_only/leaf).'}
            </p>
          ) : (
            listenList.map((ep, i) => (
              <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  value={ep.addr || ''}
                  onChange={(e) => updateListenItem(i, { addr: e.target.value })}
                  placeholder="tcp://0.0.0.0:5203"
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-6"
                />
                <input
                  value={ep.advertise || ''}
                  onChange={(e) => updateListenItem(i, { advertise: e.target.value || undefined })}
                  placeholder={i === 0 ? (zh ? 'advertise（如 seed.example.com）' : 'advertise (e.g. seed.example.com)') : (zh ? '留空顺位继承上一条主机名' : 'empty inherits prior host')}
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-5"
                />
                <Button size="sm" variant="ghost" onClick={() => patchCluster({ listen: listenList.filter((_, idx) => idx !== i) })} className="sm:col-span-1">
                  <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                </Button>
              </div>
            ))
          )}
        </div>

        {/* Cluster MPTCP */}
        <Toggle
          label={zh ? '启用多路径 TCP (cluster.mptcp)' : 'Enable Multipath TCP (cluster.mptcp)'}
          desc={
            zh
              ? '在集群 TCP 监听与拨号上启用 MPTCP（内核不支持时自动透明回落到普通 TCP）。'
              : 'Enable Linux/Go Multipath TCP on cluster TCP listeners & dialers (falls back transparently to TCP).'
          }
          checked={!!cl.mptcp}
          onChange={(v) => patchCluster({ mptcp: v || undefined })}
        />

        {/* Boot-time Infrastructure Capabilities (signal / relay) */}
        <div className={`nx-subtle space-y-3 rounded-xl p-3.5 ${isLeaf ? 'opacity-60' : ''}`}>
          <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
            <span>{zh ? '基础设施监听能力开关 (cluster.capabilities)' : 'Boot Infrastructure Capabilities (cluster.capabilities)'}</span>
            <HelpTip term="mgr_cluster_capabilities" size="xs" />
          </div>
          {isLeaf ? (
            <p className="text-[11.5px] text-[var(--fg-muted)]">
              {zh ? 'Leaf 层级节点不允许提供 signal / relay 基础设施能力。' : 'Leaf peers cannot advertise signal or relay infrastructure capabilities.'}
            </p>
          ) : (
            <p className="text-[11px] text-[var(--fg-muted)]">
              {zh
                ? '注意：启用的 signal / relay 能力必须同时签入本节点 CA 证书的 infra 授权，否则 CRDT 路由合并将拒绝启动；hop（多跳）与 relay 限速/Mux 档位可在「集群 → 运行配置」热修改。'
                : 'Note: enabled signal/relay capabilities must be authorized in the node CA certificate or CRDT merge rejects startup; hop and relay rate/mux limits are hot-configured in Cluster → Runtime Config.'}
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Toggle
              label={zh ? '信令与探测 (signal)' : 'Signaling (signal)'}
              desc={cannotListen ? (zh ? 'Leaf 不可提供信令服务' : 'Not allowed on leaf') : (zh ? '协调 P2P 连接与地址反射' : 'Coordinate P2P & NAT reflection')}
              checked={!!sigCap.enable}
              disabled={cannotListen}
              onChange={(v) => patchCaps({ signal: { ...sigCap, enable: v } })}
            />
            <Toggle
              label={zh ? '独立中继 (relay)' : 'Relay (relay)'}
              desc={cannotListen ? (zh ? 'Leaf 不可提供中继服务' : 'Not allowed on leaf') : (zh ? '独立连接 E2EE 数据转发' : 'Independent E2EE data relay')}
              checked={!!relCap.enable}
              disabled={cannotListen}
              onChange={(v) => patchCaps({ relay: { ...relCap, enable: v } })}
            />
          </div>

          {sigCap.enable && (
            <div className="space-y-2 rounded-lg border border-[var(--border)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-[var(--fg-muted)]">
                  {zh ? '辅助 NAT 探测端口 (signal.auxProbe，建议同时配置 TCP 与 UDP)' : 'Auxiliary NAT Probe URLs (signal.auxProbe, add both TCP & UDP)'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => patchCaps({ signal: { ...sigCap, auxProbe: [...(sigCap.auxProbe || []), { addr: 'tcp://0.0.0.0:5205' }] } })}>
                    <Plus className="h-3.5 w-3.5" /> TCP :5205
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => patchCaps({ signal: { ...sigCap, auxProbe: [...(sigCap.auxProbe || []), { addr: 'udp://0.0.0.0:5205' }] } })}>
                    <Plus className="h-3.5 w-3.5" /> UDP :5205
                  </Button>
                </div>
              </div>
              {(sigCap.auxProbe || []).map((ep, i) => (
                <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input value={ep.addr || ''} onChange={(e) => updateAuxProbe(i, { addr: e.target.value })} placeholder="tcp://0.0.0.0:5205 / udp://0.0.0.0:5205" className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-6" />
                  <input value={ep.advertise || ''} onChange={(e) => updateAuxProbe(i, { advertise: e.target.value || undefined })} placeholder={zh ? '留空继承 cluster.listen 主机' : 'empty inherits listen host'} className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-5" />
                  <Button size="sm" variant="ghost" onClick={() => patchCaps({ signal: { ...sigCap, auxProbe: (sigCap.auxProbe || []).filter((_, idx) => idx !== i) } })} className="sm:col-span-1">
                    <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {relCap.enable && (
            <div className="space-y-2 rounded-lg border border-[var(--border)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-[var(--fg-muted)]">
                  {zh ? '独立中继监听 URL (relay.listen，留空默认复用主端口 ALPN)' : 'Dedicated Relay URLs (empty reuses cluster.listen ALPN)'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => patchCaps({ relay: { ...relCap, listen: [...(relCap.listen || []), { addr: 'tcp://0.0.0.0:5206' }] } })}>
                    <Plus className="h-3.5 w-3.5" /> TCP :5206
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => patchCaps({ relay: { ...relCap, listen: [...(relCap.listen || []), { addr: 'udp://0.0.0.0:5206' }] } })}>
                    <Plus className="h-3.5 w-3.5" /> UDP :5206
                  </Button>
                </div>
              </div>
              {(relCap.listen || []).map((ep, i) => (
                <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input value={ep.addr || ''} onChange={(e) => updateRelayListen(i, { addr: e.target.value })} placeholder="tcp://0.0.0.0:5206 / udp://0.0.0.0:5206" className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-6" />
                  <input value={ep.advertise || ''} onChange={(e) => updateRelayListen(i, { advertise: e.target.value || undefined })} placeholder={zh ? '留空继承 cluster.listen 主机' : 'empty inherits listen host'} className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-5" />
                  <Button size="sm" variant="ghost" onClick={() => patchCaps({ relay: { ...relCap, listen: (relCap.listen || []).filter((_, idx) => idx !== i) } })} className="sm:col-span-1">
                    <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  if (section === 'admission') {
    const ad = doc.admission || {}
    const renderEntryList = (key: 'blacklist' | 'whitelist', title: string) => {
      const list = ad[key] || []
      const update = (idx: number, next: Partial<ManagerAdmissionEntry>) => {
        const copy = [...list]
        copy[idx] = { ...copy[idx], ...next }
        patchAdmission({ [key]: copy })
      }
      return (
        <div className="nx-subtle space-y-2.5 rounded-xl p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-medium">{title}</span>
            <Button size="sm" variant="secondary" onClick={() => patchAdmission({ [key]: [...list, { peerId: '' }] })}>
              <Plus className="h-3.5 w-3.5" /> {zh ? '添加条目' : 'Add Entry'}
            </Button>
          </div>
          {list.map((entry, i) => (
            <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <input value={entry.peerId} onChange={(e) => update(i, { peerId: e.target.value })} placeholder="peerId" className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-4" />
              <input value={entry.reason || ''} onChange={(e) => update(i, { reason: e.target.value || undefined })} placeholder="reason" className="nx-input rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3" />
              <input value={entry.expiresAt || ''} onChange={(e) => update(i, { expiresAt: e.target.value || undefined })} placeholder="expiresAt (RFC3339)" className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-4" />
              <Button size="sm" variant="ghost" onClick={() => patchAdmission({ [key]: list.filter((_, idx) => idx !== i) })} className="sm:col-span-1">
                <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
              </Button>
            </div>
          ))}
        </div>
      )
    }

    return (
      <div className="space-y-4">
        <Toggle
          label={zh ? '启用动态入网准入插件 (admission.enable)' : 'Enable Peer Admission Plugin (admission.enable)'}
          checked={!!ad.enable}
          onChange={(v) => patchAdmission({ enable: v })}
        />
        {!ad.enable && (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--subtle)] px-3 py-2 text-[11.5px] text-[var(--fg-muted)]">
            {zh ? '准入插件未启用；开启上方 admission.enable 后以下策略与黑白名单才会生效。' : 'Admission plugin is disabled; enable admission.enable above to enforce rules below.'}
          </div>
        )}
        <div className={`space-y-4 ${ad.enable ? '' : 'pointer-events-none opacity-55'}`}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={zh ? '准入模式 (admission.mode)' : 'Mode (admission.mode)'}>
              <select value={ad.mode || ''} onChange={(e) => patchAdmission({ mode: (e.target.value || undefined) as 'denylist' | 'allowlist' | undefined })} className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]">
                <option value="">{zh ? '默认 (denylist)' : 'Default (denylist)'}</option>
                <option value="denylist">denylist ({zh ? '黑名单模式' : 'Denylist'})</option>
                <option value="allowlist">allowlist ({zh ? '白名单模式' : 'Allowlist'})</option>
              </select>
            </Field>
            <Field label={zh ? '持久化文件路径 (admission.filePath)' : 'Persistence File (admission.filePath)'}>
              <input value={ad.filePath || ''} onChange={(e) => patchAdmission({ filePath: e.target.value || undefined })} placeholder="runtime/admission.json" className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]" />
            </Field>
          </div>
          <MultiChipToggle
            label={zh ? '作用层级过滤 (scopeTiers，留空表示全部层级)' : 'Scope Tiers (empty = all tiers)'}
            options={[
              { value: 'seed', label: 'seed' },
              { value: 'member', label: 'member' },
              { value: 'leaf', label: 'leaf' },
            ]}
            value={ad.scopeTiers || []}
            onChange={(next) => patchAdmission({ scopeTiers: next })}
          />
          {renderEntryList('blacklist', zh ? '静态黑名单 (blacklist)' : 'Static Blacklist (blacklist)')}
          {renderEntryList('whitelist', zh ? '静态白名单 (whitelist)' : 'Static Whitelist (whitelist)')}
        </div>
      </div>
    )
  }

  // logger
  const lg = doc.logger || {}
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label={zh ? '日志级别 (logLevel)' : 'Log Level (logLevel)'}>
          <select value={lg.logLevel || ''} onChange={(e) => patchLogger({ logLevel: e.target.value || undefined })} className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]">
            <option value="">{zh ? '默认 (INFO)' : 'Default (INFO)'}</option>
            <option value="DEBUG">DEBUG</option>
            <option value="INFO">INFO</option>
            <option value="WARN">WARN</option>
            <option value="ERROR">ERROR</option>
          </select>
        </Field>
        <Field label={zh ? '日志格式 (format)' : 'Format (format)'}>
          <select value={lg.format || ''} onChange={(e) => patchLogger({ format: e.target.value || undefined })} className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]">
            <option value="">{zh ? '默认 (text)' : 'Default (text)'}</option>
            <option value="text">text</option>
            <option value="json">json</option>
          </select>
        </Field>
        <Field
          label={zh ? '日志文件路径 (logFile)' : 'Log File (logFile)'}
          hint={zh ? '按大小自动轮转（0600 权限）；留空仅输出 stdout 与内存环形缓冲' : 'Auto-rotated (0600); empty = stdout + memory ring only'}
        >
          <input value={lg.logFile || ''} onChange={(e) => patchLogger({ logFile: e.target.value || undefined })} placeholder={zh ? '留空输出到 stdout' : 'Empty = stdout'} className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]" />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field
          label={zh ? '轮转大小阈值 MB (maxSizeMb)' : 'Rotate Max Size MB (maxSizeMb)'}
          hint={zh ? '默认 20 MB，最大 1024 MB' : 'Default 20 MB, max 1024 MB'}
        >
          <input
            type="number"
            min={1}
            max={1024}
            value={lg.maxSizeMb ?? ''}
            onChange={(e) => patchLogger({ maxSizeMb: e.target.value ? Number(e.target.value) : undefined })}
            placeholder="20"
            className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
          />
        </Field>
        <Field
          label={zh ? '保留历史备份数 (maxBackups)' : 'Max Backups (maxBackups)'}
          hint={zh ? '如 .1 .. .5，默认 5，最大 50' : 'Rotated files (.1..N), default 5, max 50'}
        >
          <input
            type="number"
            min={0}
            max={50}
            value={lg.maxBackups ?? ''}
            onChange={(e) => patchLogger({ maxBackups: e.target.value !== '' ? Number(e.target.value) : undefined })}
            placeholder="5"
            className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
          />
        </Field>
        <Field
          label={zh ? '内存环形缓冲条数 (bufferLines)' : 'Ring Buffer Lines (bufferLines)'}
          hint={zh ? '供 /api/v1/logs 查询，节点默认 2000' : 'In-memory ring for /api/v1/logs, default 2000'}
        >
          <input
            type="number"
            min={1}
            max={50000}
            value={lg.bufferLines ?? ''}
            onChange={(e) => patchLogger({ bufferLines: e.target.value ? Number(e.target.value) : undefined })}
            placeholder="2000"
            className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
          />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Toggle label={zh ? '启动清空旧日志 (clear)' : 'Clear Old Log (clear)'} checked={!!lg.clear} onChange={(v) => patchLogger({ clear: v })} />
        <Toggle label={zh ? '打印调用栈 (needStack)' : 'Include Stack (needStack)'} checked={!!lg.needStack} onChange={(v) => patchLogger({ needStack: v })} />
        <Toggle label={zh ? '彩色输出 (needColor)' : 'ANSI Color (needColor)'} checked={!!lg.needColor} onChange={(v) => patchLogger({ needColor: v })} />
      </div>
    </div>
  )
}

type ManagerClusterConfigTier = 'seed' | 'member' | 'leaf' | undefined
