import { Button, Drawer, HelpTip, PasswordInput } from '../../design-system/primitives'

export interface ProbeTlsResult {
  subject: string
  sha256Fingerprint: string
}

export interface ConnectProfileDrawerProps {
  zh: boolean
  open: boolean
  editingId: string | null
  busy: boolean
  pName: string
  setPName: (v: string) => void
  pUrl: string
  setPUrl: (v: string) => void
  probing: boolean
  probeRes: ProbeTlsResult | null
  pPinSha: string
  setPPinSha: (v: string) => void
  pCaPem: string
  setPCaPem: (v: string) => void
  pInsecure: boolean
  setPInsecure: (v: boolean) => void
  pAuthType: 'none' | 'bearer' | 'session'
  setPAuthType: (v: 'none' | 'bearer' | 'session') => void
  pSecret: string
  setPSecret: (v: string) => void
  pSessionUser: string
  setPSessionUser: (v: string) => void
  pSessionPass: string
  setPSessionPass: (v: string) => void
  drawerError: string
  clearDrawerError: () => void
  onClose: () => void
  onProbeTLS: () => void
  onSubmit: (e: React.FormEvent) => void
  onSaveOnly: () => void
}

export function ConnectProfileDrawer({
  zh,
  open,
  editingId,
  busy,
  pName,
  setPName,
  pUrl,
  setPUrl,
  probing,
  probeRes,
  pPinSha,
  setPPinSha,
  pCaPem,
  setPCaPem,
  pInsecure,
  setPInsecure,
  pAuthType,
  setPAuthType,
  pSecret,
  setPSecret,
  pSessionUser,
  setPSessionUser,
  pSessionPass,
  setPSessionPass,
  drawerError,
  clearDrawerError,
  onClose,
  onProbeTLS,
  onSubmit,
  onSaveOnly,
}: ConnectProfileDrawerProps) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={editingId ? (zh ? '编辑远程节点' : 'Edit Node') : zh ? '添加远程节点' : 'Add Remote Node'}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <div>
          <label className="nx-label mb-1 block">{zh ? '节点名称' : 'Node Name'}</label>
          <input
            type="text"
            value={pName}
            onChange={(e) => {
              setPName(e.target.value)
              clearDrawerError()
            }}
            placeholder="HK-01"
            className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]"
            required
          />
        </div>

        <div>
          <label className="nx-label mb-1 block">{zh ? '服务地址' : 'Endpoint URL'}</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={pUrl}
              onChange={(e) => {
                setPUrl(e.target.value)
                clearDrawerError()
              }}
              placeholder="http://192.168.1.10:5202"
              className="nx-input nx-mono flex-1 rounded-lg px-3 py-2 text-[12px]"
              required
            />
            {pUrl.trim().toLowerCase().startsWith('https://') && (
              <Button variant="secondary" disabled={probing} onClick={onProbeTLS}>
                {probing ? '...' : zh ? '获取指纹' : 'Fetch Cert'}
              </Button>
            )}
          </div>
        </div>

        {probeRes && (
          <div className="nx-subtle space-y-1.5 rounded-xl p-3 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-medium">{probeRes.subject}</span>
              <Button size="sm" variant="primary" onClick={() => setPPinSha(probeRes.sha256Fingerprint)}>
                {zh ? '信任此指纹' : 'Trust'}
              </Button>
            </div>
            <div className="nx-mono break-all text-[var(--fg-muted)]">{probeRes.sha256Fingerprint}</div>
          </div>
        )}

        <details className="nx-subtle rounded-xl p-3 text-[12px]">
          <summary className="cursor-pointer font-medium text-[var(--fg-secondary)]">
            {zh ? '证书选项（自签名证书）' : 'Certificate Options'}
          </summary>
          <div className="mt-3 space-y-2.5">
            <div>
              <label className="nx-label mb-1 flex items-center gap-1">
                <span>{zh ? '证书指纹 (SHA-256)' : 'Pinned SHA-256'}</span>
                <HelpTip term="tls_pinning" size="xs" />
              </label>
              <input
                type="text"
                value={pPinSha}
                onChange={(e) => setPPinSha(e.target.value)}
                className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[11.5px]"
              />
            </div>
            <div>
              <label className="nx-label mb-1 block">{zh ? '自定义根证书' : 'Custom CA'}</label>
              <textarea
                rows={3}
                value={pCaPem}
                onChange={(e) => setPCaPem(e.target.value)}
                className="nx-input nx-mono w-full rounded-lg p-2 text-[11px]"
              />
            </div>
            <label className="flex items-center gap-2 text-[12px] text-[var(--fg-muted)]">
              <input type="checkbox" checked={pInsecure} onChange={(e) => setPInsecure(e.target.checked)} />
              {zh ? '忽略证书校验' : 'Ignore certificate errors'}
            </label>
          </div>
        </details>

        <div className="space-y-3">
          <div>
            <label className="nx-label mb-1 block">{zh ? '认证方式' : 'Auth Mode'}</label>
            <select
              value={pAuthType}
              onChange={(e) => {
                setPAuthType(e.target.value as 'none' | 'bearer' | 'session')
                clearDrawerError()
              }}
              className="nx-input w-full rounded-lg px-3 py-2 text-[12px]"
            >
              <option value="bearer">{zh ? '访问令牌 (Bearer Token)' : 'Bearer Token'}</option>
              <option value="session">{zh ? '账号密码登录（短时会话）' : 'Username & Password (Session)'}</option>
              <option value="none">{zh ? '无鉴权' : 'None'}</option>
            </select>
          </div>

          {pAuthType === 'bearer' && (
            <div>
              <label className="nx-label mb-1 block">{zh ? '访问令牌' : 'Token'}</label>
              <PasswordInput
                value={pSecret}
                onChange={(e) => {
                  setPSecret(e.target.value)
                  clearDrawerError()
                }}
                placeholder={editingId ? (zh ? '留空保持不变' : 'Leave blank to keep') : ''}
                className="nx-input nx-mono rounded-lg px-3 py-2 text-[12px]"
              />
            </div>
          )}

          {pAuthType === 'session' && (
            <div className="nx-subtle space-y-2 rounded-xl p-3">
              <div className="text-[11px] text-[var(--fg-muted)]">
                {zh
                  ? '可选填写用于「保存并连接」立即登录（密码仅用于换取短期会话令牌，不落盘保存）。'
                  : 'Optional credentials for immediate "Save & Connect" (password is never persisted to disk).'}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={pSessionUser}
                  onChange={(e) => setPSessionUser(e.target.value)}
                  placeholder={zh ? '用户名' : 'Username'}
                  className="nx-input rounded-lg px-2.5 py-1.5 text-[12px]"
                />
                <PasswordInput
                  value={pSessionPass}
                  onChange={(e) => setPSessionPass(e.target.value)}
                  placeholder={zh ? '密码' : 'Password'}
                  className="nx-input rounded-lg px-2.5 py-1.5 text-[12px]"
                />
              </div>
            </div>
          )}
        </div>

        {drawerError && (
          <div role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-[12px] text-red-500 dark:text-red-400">
            {drawerError}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            {zh ? '取消' : 'Cancel'}
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onSaveOnly}>
            {zh ? '仅保存' : 'Save Only'}
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? '...' : zh ? '保存并连接' : 'Save & Connect'}
          </Button>
        </div>
      </form>
    </Drawer>
  )
}
