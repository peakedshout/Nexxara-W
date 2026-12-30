import { KeyRound, ScrollText } from 'lucide-react'
import { Button, HelpTip, PasswordInput } from '../../design-system/primitives'

export interface OpsModalsProps {
  zh: boolean
  serviceName?: string
  logsModal: string | null
  onCloseLogs: () => void
  tunnelOpen: boolean
  onCloseTunnel: () => void
  tunnelScheme: 'http' | 'https'
  setTunnelScheme: (v: 'http' | 'https') => void
  tunnelAddrInput: string
  setTunnelAddrInput: (v: string) => void
  tunnelInsecureTls: boolean
  setTunnelInsecureTls: (v: boolean) => void
  tunnelAuthMode: 'password' | 'token' | 'none'
  setTunnelAuthMode: (v: 'password' | 'token' | 'none') => void
  tunnelUser: string
  setTunnelUser: (v: string) => void
  tunnelPass: string
  setTunnelPass: (v: string) => void
  tunnelToken: string
  setTunnelToken: (v: string) => void
  tunnelErr: string
  tunnelBusy: boolean
  onSubmitTunnel: (e: React.FormEvent) => void
}

export function OpsModals({
  zh,
  serviceName,
  logsModal,
  onCloseLogs,
  tunnelOpen,
  onCloseTunnel,
  tunnelScheme,
  setTunnelScheme,
  tunnelAddrInput,
  setTunnelAddrInput,
  tunnelInsecureTls,
  setTunnelInsecureTls,
  tunnelAuthMode,
  setTunnelAuthMode,
  tunnelUser,
  setTunnelUser,
  tunnelPass,
  setTunnelPass,
  tunnelToken,
  setTunnelToken,
  tunnelErr,
  tunnelBusy,
  onSubmitTunnel,
}: OpsModalsProps) {
  return (
    <>
      {/* Logs Modal */}
      {logsModal !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="nx-card flex max-h-[82vh] w-full max-w-3xl flex-col rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold">
                <ScrollText className="h-4 w-4" />
                <span>journalctl -u {serviceName}</span>
              </div>
              <Button size="sm" variant="ghost" onClick={onCloseLogs}>
                {zh ? '关闭' : 'Close'}
              </Button>
            </div>
            <pre className="nx-subtle nx-mono flex-1 overflow-auto rounded-xl p-3.5 text-[11.5px] leading-relaxed whitespace-pre-wrap">
              {logsModal}
            </pre>
          </div>
        </div>
      )}

      {/* SSH Tunnel to Control Plane Modal */}
      {tunnelOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form onSubmit={onSubmitTunnel} className="nx-card max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold">
                <KeyRound className="h-4 w-4" />
                <span>{zh ? '通过 SSH 隧道进入控制面' : 'Open Control Plane via SSH Tunnel'}</span>
                <HelpTip term="ssh_tunnel_cp" size="xs" />
              </div>
              <Button type="button" size="sm" variant="ghost" onClick={onCloseTunnel}>
                {zh ? '取消' : 'Cancel'}
              </Button>
            </div>
            <p className="text-[12px] text-[var(--fg-muted)]">
              {zh
                ? '直接复用当前 SSH 会话转发访问远端回环管理端口（如 127.0.0.1:5202），无需防火墙对外开放。'
                : 'Reuses this SSH connection to reach loopback API ports (e.g. 127.0.0.1:5202) without exposing firewall ports.'}
            </p>
            <div className="grid grid-cols-12 gap-2">
              <select
                value={tunnelScheme}
                onChange={(e) => setTunnelScheme(e.target.value as 'http' | 'https')}
                className="nx-input col-span-4 rounded-lg px-2.5 py-2 text-[12.5px]"
              >
                <option value="http">http://</option>
                <option value="https">https://</option>
              </select>
              <input
                required
                value={tunnelAddrInput}
                onChange={(e) => setTunnelAddrInput(e.target.value)}
                placeholder="127.0.0.1:5202"
                className="nx-input nx-mono col-span-8 rounded-lg px-3 py-2 text-[12.5px]"
              />
            </div>
            {tunnelScheme === 'https' && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[var(--fg-muted)]">
                <input
                  type="checkbox"
                  checked={tunnelInsecureTls}
                  onChange={(e) => setTunnelInsecureTls(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--fg)]"
                />
                <span>{zh ? '跳过隧道内自签 TLS 证书校验（外层已由 SSH 加密）' : 'Skip inner self-signed TLS verify (SSH-encrypted)'}</span>
              </label>
            )}
            <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5">
              {(
                [
                  ['password', zh ? '账号密码' : 'Password'],
                  ['token', zh ? '访问令牌' : 'Token'],
                  ['none', zh ? '无鉴权' : 'No Auth'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setTunnelAuthMode(m)}
                  className={`rounded-md px-3 py-1 text-[12px] ${
                    tunnelAuthMode === m ? 'bg-[var(--fg)] font-medium text-[var(--bg)]' : 'text-[var(--fg-muted)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {tunnelAuthMode === 'password' && (
              <div className="space-y-2">
                <input
                  value={tunnelUser}
                  onChange={(e) => setTunnelUser(e.target.value)}
                  placeholder="admin"
                  className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
                />
                <PasswordInput
                  value={tunnelPass}
                  onChange={(e) => setTunnelPass(e.target.value)}
                  placeholder={zh ? '节点 API 密码' : 'Node API password'}
                  className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]"
                />
              </div>
            )}
            {tunnelAuthMode === 'token' && (
              <PasswordInput
                value={tunnelToken}
                onChange={(e) => setTunnelToken(e.target.value)}
                placeholder="Bearer token"
                className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
              />
            )}
            {tunnelErr && <p className="text-[12px] text-[var(--danger)]">{tunnelErr}</p>}
            <Button type="submit" variant="primary" disabled={tunnelBusy} className="w-full">
              {tunnelBusy ? (zh ? '正在打通隧道…' : 'Opening Tunnel…') : zh ? '进入控制面' : 'Enter Control Plane'}
            </Button>
          </form>
        </div>
      )}
    </>
  )
}
