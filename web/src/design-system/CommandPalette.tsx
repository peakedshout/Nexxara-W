import { useEffect } from 'react'
import { Command } from 'cmdk'
import {
  Activity,
  Box,
  Compass,
  Database,
  GitBranch,
  Languages,
  Lock,
  Moon,
  Network,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  Sun,
  Wrench,
} from 'lucide-react'
import { useNavigate } from 'react-router'
import { useConnectionStore } from '../stores/connectionStore'
import { useStepUpVaultStore } from '../stores/stepUpVaultStore'
import { useUIStore } from '../stores/uiStore'

export function CommandPalette() {
  const navigate = useNavigate()
  const { commandOpen, setCommandOpen, toggleTheme, toggleLang, theme, lang, notify } = useUIStore()
  const { connected, hasExtension, getClient } = useConnectionStore()
  const { activePeerId, lock } = useStepUpVaultStore()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandOpen(!commandOpen)
      } else if (e.key === 'Escape' && commandOpen) {
        setCommandOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [commandOpen, setCommandOpen])

  if (!commandOpen) return null

  const go = (to: string) => {
    setCommandOpen(false)
    navigate(to)
  }

  const runReload = async () => {
    setCommandOpen(false)
    try {
      await getClient().nodeReload()
      notify('ok', lang === 'zh' ? '配置已重载' : 'Reloaded')
    } catch (err) {
      notify('err', lang === 'zh' ? '重载失败' : 'Reload failed', err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[15vh] backdrop-blur-[2px]"
      onClick={() => setCommandOpen(false)}
    >
      <div className="nx-card w-full max-w-lg overflow-hidden rounded-xl shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <Command className="w-full">
          <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-3.5 py-2.5">
            <Search className="h-4 w-4 text-[var(--fg-muted)]" />
            <Command.Input
              autoFocus
              placeholder={lang === 'zh' ? '搜索页面或操作...' : 'Search pages or actions...'}
              className="w-full bg-transparent text-[13px] text-[var(--fg)] placeholder-[var(--fg-muted)] outline-none"
            />
            <kbd className="nx-subtle nx-mono rounded px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">ESC</kbd>
          </div>
          <Command.List className="max-h-72 overflow-auto p-1.5">
            <Command.Empty className="py-6 text-center text-xs text-[var(--fg-muted)]">
              {lang === 'zh' ? '无匹配结果' : 'No results'}
            </Command.Empty>

            <Item icon={<Activity className="h-3.5 w-3.5" />} label={lang === 'zh' ? '总览 (Overview)' : 'Overview'} onSelect={() => go('/dashboard')} />
            {hasExtension('graph') && (
              <Item icon={<GitBranch className="h-3.5 w-3.5" />} label={lang === 'zh' ? '实时拓扑 (Topology)' : 'Topology'} onSelect={() => go('/topology')} />
            )}
            <Item icon={<Activity className="h-3.5 w-3.5" />} label={lang === 'zh' ? '实时流量 (Flows)' : 'Live Flows'} onSelect={() => go('/flows')} />
            <Item icon={<ScrollText className="h-3.5 w-3.5" />} label={lang === 'zh' ? '结构化日志 (Logs)' : 'Structured Logs'} onSelect={() => go('/logs')} />
            <Item icon={<Box className="h-3.5 w-3.5" />} label={lang === 'zh' ? '实例与隧道 (Instances)' : 'Instances'} onSelect={() => go('/instances')} />
            <Item icon={<Database className="h-3.5 w-3.5" />} label={lang === 'zh' ? '节点资产 (Assets · Geo / TLS)' : 'Node Assets (Geo / TLS)'} onSelect={() => go('/assets')} />
            {hasExtension('cluster') && (
              <Item icon={<Network className="h-3.5 w-3.5" />} label={lang === 'zh' ? '集群治理 (Cluster)' : 'Cluster'} onSelect={() => go('/cluster')} />
            )}
            <Item icon={<Compass className="h-3.5 w-3.5" />} label={lang === 'zh' ? '客户端接入与二维码 (Access)' : 'Client Access & QR'} onSelect={() => go('/access')} />
            <Item icon={<Server className="h-3.5 w-3.5" />} label={lang === 'zh' ? '切换节点' : 'Switch Node'} onSelect={() => go('/connect')} />
            <Item icon={<Wrench className="h-3.5 w-3.5" />} label={lang === 'zh' ? 'SSH 运维模式 (manager.yaml)' : 'SSH Ops Mode (manager.yaml)'} onSelect={() => go('/ops')} />

            {connected && (
              <Item icon={<RefreshCw className="h-3.5 w-3.5" />} label={lang === 'zh' ? '重载配置' : 'Reload Config'} onSelect={() => void runReload()} />
            )}
            {activePeerId && (
              <Item
                icon={<Lock className="h-3.5 w-3.5" />}
                label={lang === 'zh' ? '退出远端接管' : 'Exit Remote Control'}
                onSelect={() => {
                  lock()
                  setCommandOpen(false)
                }}
              />
            )}
            <Item
              icon={theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              label={lang === 'zh' ? '切换深色 / 浅色主题' : 'Toggle Theme'}
              onSelect={() => {
                toggleTheme()
                setCommandOpen(false)
              }}
            />
            <Item
              icon={<Languages className="h-3.5 w-3.5" />}
              label={lang === 'zh' ? '切换语言 (ZH / EN)' : 'Switch Language'}
              onSelect={() => {
                toggleLang()
                setCommandOpen(false)
              }}
            />
          </Command.List>
        </Command>
      </div>
    </div>
  )
}

function Item({ icon, label, onSelect }: { icon: React.ReactNode; label: string; onSelect: () => void }) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] text-[var(--fg)] aria-selected:bg-[var(--elevated)]"
    >
      <span className="text-[var(--fg-muted)]">{icon}</span>
      <span>{label}</span>
    </Command.Item>
  )
}
