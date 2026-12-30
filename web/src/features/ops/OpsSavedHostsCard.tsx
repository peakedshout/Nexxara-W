import { Shield, Trash2 } from 'lucide-react'
import type { SSHHostProfile } from '../../api/opsApi'
import { Badge, Button } from '../../design-system/primitives'

export interface OpsSavedHostsColumnProps {
  zh: boolean
  profiles: SSHHostProfile[]
  connecting: boolean
  onQuickConnect: (p: SSHHostProfile) => void
  onEdit: (p: SSHHostProfile) => void
  onDelete: (id: string) => void
}

export function OpsSavedHostsColumn({
  zh,
  profiles,
  connecting,
  onQuickConnect,
  onEdit,
  onDelete,
}: OpsSavedHostsColumnProps) {
  return (
    <div className="space-y-4 lg:col-span-4">
      <div className="nx-card rounded-2xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[13.5px] font-semibold">{zh ? '已保存运维主机' : 'Saved SSH Hosts'}</h2>
          <Badge tone="neutral">{profiles.length}</Badge>
        </div>
        {profiles.length === 0 ? (
          <p className="text-[12px] leading-relaxed text-[var(--fg-muted)]">
            {zh
              ? '暂无保存的主机。你可以直接在右侧临时直连（零落盘），或勾选「保存到加密主机簿」以便下次一键连接。'
              : 'No saved SSH hosts yet. Connect directly (RAM-only) or check Save to encrypted vault.'}
          </p>
        ) : (
          <div className="space-y-2.5">
            {profiles.map((p) => (
              <div key={p.id} className="nx-subtle rounded-xl p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium">{p.name}</div>
                    <div className="nx-mono truncate text-[11.5px] text-[var(--fg-muted)]">
                      {p.username}@{p.host}:{p.port}
                    </div>
                  </div>
                  <Badge tone="neutral">{p.authType}</Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[10.5px] text-[var(--fg-muted)]">
                  {p.useSudo && <Badge tone="warn">sudo</Badge>}
                  {p.jumpHost?.enable && <Badge tone="info">Jump: {p.jumpHost.host}</Badge>}
                  {p.proxy?.type && p.proxy.type !== 'none' && <Badge tone="info">{p.proxy.type}</Badge>}
                  {p.pinnedHostKey && <Badge tone="ok">TOFU</Badge>}
                </div>
                <div className="mt-2.5 flex items-center gap-1.5">
                  <Button size="sm" variant="primary" disabled={connecting} onClick={() => onQuickConnect(p)}>
                    {zh ? '连接' : 'Connect'}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => onEdit(p)}>
                    {zh ? '编辑' : 'Edit'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onDelete(p.id)}>
                    <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="nx-card rounded-2xl p-5 text-[12px] leading-relaxed text-[var(--fg-muted)]">
        <div className="mb-2 flex items-center gap-1.5 font-medium text-[var(--fg)]">
          <Shield className="h-3.5 w-3.5" />
          {zh ? '运维安全边界' : 'Ops Security Model'}
        </div>
        <ul className="list-disc space-y-1 pl-4">
          <li>{zh ? '首次连接强制校验 SSH Host Key 指纹（TOFU），防止中间人劫持。' : 'Strict TOFU SSH Host Key verification on every connection.'}</li>
          <li>{zh ? '保存 manager.yaml 前支持远端 nexxara config check 预检，写入自动保留 .bak 备份并维持原属主与 0600 权限。' : 'Pre-save remote config check + automatic .bak backup preserving owner & 0600 mode.'}</li>
          <li>{zh ? '支持通过当前 SSH 会话直接隧道接入 127.0.0.1:5202 控制面，无需对外暴露管理端口。' : 'Built-in SSH tunnel to manage loopback 127.0.0.1:5202 nodes without exposing firewall ports.'}</li>
        </ul>
      </div>
    </div>
  )
}
