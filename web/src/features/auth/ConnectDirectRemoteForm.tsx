import { Globe } from 'lucide-react'
import { Button, PasswordInput } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import type { ProbeTlsResult } from './ConnectProfileDrawer'

export interface ConnectDirectRemoteFormProps {
  zh: boolean
  hasHostMeta: boolean
  busy: boolean
  remoteUrl: string
  setRemoteUrl: (v: string) => void
  directAuthMode: 'password' | 'token' | 'none'
  setDirectAuthMode: (v: 'password' | 'token' | 'none') => void
  username: string
  setUsername: (v: string) => void
  password: string
  setPassword: (v: string) => void
  token: string
  setToken: (v: string) => void
  directTlsProbe: ProbeTlsResult | null
  clearDirectTlsProbe: () => void
  directFetchFailed: boolean
  error: string
  onSubmit: (e: React.FormEvent) => void
  onTrustAndConnect: (sha256: string) => void
}

export function ConnectDirectRemoteForm({
  zh,
  hasHostMeta,
  busy,
  remoteUrl,
  setRemoteUrl,
  directAuthMode,
  setDirectAuthMode,
  username,
  setUsername,
  password,
  setPassword,
  token,
  setToken,
  directTlsProbe,
  clearDirectTlsProbe,
  directFetchFailed,
  error,
  onSubmit,
  onTrustAndConnect,
}: ConnectDirectRemoteFormProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div>
        <label className="nx-label mb-1 block">{zh ? '节点地址' : 'Server URL'}</label>
        <input
          type="text"
          value={remoteUrl}
          onChange={(e) => {
            setRemoteUrl(e.target.value)
            clearDirectTlsProbe()
          }}
          placeholder="https://host:5202"
          className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
          required
        />
        <div className="mt-1 text-[11px] text-[var(--fg-muted)]">
          {hasHostMeta
            ? zh
              ? '临时直连远端节点（经本地客户端转发，免跨域且不保存档案）。'
              : 'Ad-hoc remote connection via local client (no CORS required, RAM-only).'
            : zh
              ? '纯静态前端直连需远端配置 api.corsOrigins 并使用可信证书。'
              : 'Static browser-only mode requires remote api.corsOrigins & trusted TLS.'}
        </div>
      </div>

      <div className="nx-subtle grid grid-cols-3 rounded-lg p-0.5 text-[11.5px]">
        {(
          [
            ['password', zh ? '账号密码' : 'Password'],
            ['token', zh ? '访问令牌' : 'Token'],
            ['none', zh ? '无鉴权' : 'No Auth'],
          ] as const
        ).map(([m, lbl]) => (
          <button
            key={m}
            type="button"
            onClick={() => setDirectAuthMode(m)}
            className={cn(
              'cursor-pointer rounded-md py-1 font-medium transition',
              directAuthMode === m ? 'bg-[var(--surface)] text-[var(--fg)] shadow-xs' : 'text-[var(--fg-muted)]',
            )}
          >
            {lbl}
          </button>
        ))}
      </div>

      {directAuthMode === 'password' ? (
        <div className="grid grid-cols-2 gap-2.5">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={zh ? '用户名' : 'Username'}
            className="nx-input rounded-lg px-3 py-2 text-[12.5px]"
            required
          />
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={zh ? '密码' : 'Password'}
            className="nx-input rounded-lg px-3 py-2 text-[12.5px]"
            required
          />
        </div>
      ) : directAuthMode === 'token' ? (
        <PasswordInput
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={zh ? '访问令牌 (Bearer Token)' : 'Bearer Token'}
          className="nx-input nx-mono rounded-lg px-3 py-2 text-[12.5px]"
          required
        />
      ) : null}

      {directTlsProbe && (
        <div className="nx-subtle space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/8 p-3 text-[11.5px]">
          <div className="font-medium text-amber-600 dark:text-amber-300">
            {zh ? '检测到远端自签名 / 未受信任 HTTPS 证书' : 'Untrusted / Self-Signed HTTPS Certificate'}
          </div>
          <div className="text-[11px] text-[var(--fg-secondary)]">{directTlsProbe.subject}</div>
          <div className="nx-mono break-all text-[10.5px] text-[var(--fg-muted)]">
            SHA-256: {directTlsProbe.sha256Fingerprint}
          </div>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={busy}
            className="w-full"
            onClick={() => onTrustAndConnect(directTlsProbe.sha256Fingerprint)}
          >
            {busy ? '...' : zh ? '信任此证书并连接' : 'Trust Certificate & Connect'}
          </Button>
        </div>
      )}

      {error && !directTlsProbe && (
        <div className="space-y-2 rounded-xl border border-red-500/30 bg-red-500/8 p-3 text-[11.5px] text-red-500 dark:text-red-400">
          <div>
            {directFetchFailed
              ? zh
                ? `浏览器直连失败（${error}）：纯静态前端模式下，目标节点需在 manager.yaml 的 api.corsOrigins 中放行 ${window.location.origin} 并使用可信证书。`
                : `Browser direct fetch failed (${error}): static mode requires ${window.location.origin} in remote api.corsOrigins and a trusted TLS cert.`
              : error}
          </div>
        </div>
      )}

      <Button type="submit" variant="primary" disabled={busy} className="h-9 w-full">
        <Globe className="h-3.5 w-3.5" />
        {busy ? '...' : zh ? '连接' : 'Connect'}
      </Button>
    </form>
  )
}
