import React, { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  Box,
  ChevronLeft,
  ChevronRight,
  Compass,
  Database,
  GitBranch,
  HelpCircle,
  Languages,
  Lock,
  LogOut,
  Menu,
  Moon,
  Network,
  Radio,
  RefreshCw,
  ScrollText,
  Search,
  Sun,
  Wrench,
  X,
} from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router'
import { cn, formatCountdown } from '../lib/format'
import { useConnectionStore } from '../stores/connectionStore'
import { useStepUpVaultStore } from '../stores/stepUpVaultStore'
import { useUIStore } from '../stores/uiStore'
import { CommandPalette } from './CommandPalette'
import { HeaderContextSwitcher } from './HeaderContextSwitcher'
import { OnboardingGuide } from './OnboardingGuide'
import { Button, HelpTip, PasswordInput } from './primitives'

export function AppShell({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const {
    theme,
    lang,
    sidebarCollapsed,
    setSidebarCollapsed,
    setCommandOpen,
    startTour,
    toggleTheme,
    toggleLang,
    notify,
  } = useUIStore()

  const { mode, profileId, directBaseURL, profiles, connected, hasExtension, getClient, disconnect } = useConnectionStore()
  const { activePeerId, activeNodeLabel, targetAuthHeader, remainingSec, expiredContext, enterContext, touchTTL, lock, clearExpired } =
    useStepUpVaultStore()
  const [helpMenuOpen, setHelpMenuOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [reunlockOpen, setReunlockOpen] = useState(false)
  const [reunlockToken, setReunlockToken] = useState('')
  const [reunlockBusy, setReunlockBusy] = useState(false)

  useEffect(() => {
    setMobileNavOpen(false)
  }, [location.pathname])

  // Sudo-style sliding TTL: renew strictly on active user input (throttled to 30s in store), NEVER on background polling.
  useEffect(() => {
    if (!activePeerId) return
    const onActivity = () => touchTTL()
    window.addEventListener('pointerdown', onActivity, { passive: true })
    window.addEventListener('keydown', onActivity, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', onActivity)
      window.removeEventListener('keydown', onActivity)
    }
  }, [activePeerId, touchTTL])

  // Auto-invalidate active queries for the NEW activePeerId strictly AFTER React commits,
  // preventing old-context queryKeys from ever being refetched with new-context credentials.
  const prevPeerRef = useRef(activePeerId)
  useEffect(() => {
    if (prevPeerRef.current !== activePeerId) {
      prevPeerRef.current = activePeerId
      void queryClient.invalidateQueries({
        predicate: (q) => q.queryKey[q.queryKey.length - 1] === activePeerId,
      })
    }
  }, [activePeerId, queryClient])

  const activeProfile = profiles.find((p) => p.id === profileId)
  const directDisplayHost = (() => {
    if (!directBaseURL) return profileId
    try {
      return new URL(directBaseURL).host || directBaseURL
    } catch {
      return directBaseURL
    }
  })()
  const targetLabel =
    mode === 'embedded'
      ? lang === 'zh'
        ? '本机节点'
        : 'Local'
      : mode === 'hub'
        ? activeProfile?.name || (profileId.startsWith('ephemeral-') ? directDisplayHost : profileId)
        : directDisplayHost

  const hasFlowsExt = hasExtension('xray') || hasExtension('forward') || hasExtension('proxy')
  const navGroups = [
    {
      id: 'observe',
      label: lang === 'zh' ? '观测' : 'OBSERVE',
      items: [
        { to: '/dashboard', label: lang === 'zh' ? '总览' : 'Overview', icon: <Activity className="h-4 w-4 shrink-0" />, show: true },
        { to: '/topology', label: lang === 'zh' ? '拓扑' : 'Topology', icon: <GitBranch className="h-4 w-4 shrink-0" />, show: hasExtension('graph') },
        { to: '/flows', label: lang === 'zh' ? '流量' : 'Flows', icon: <Radio className="h-4 w-4 shrink-0" />, show: hasFlowsExt },
        { to: '/logs', label: lang === 'zh' ? '日志' : 'Logs', icon: <ScrollText className="h-4 w-4 shrink-0" />, show: true },
      ].filter((x) => x.show),
    },
    {
      id: 'control',
      label: lang === 'zh' ? '控制' : 'CONTROL',
      items: [
        { to: '/instances', label: lang === 'zh' ? '实例' : 'Instances', icon: <Box className="h-4 w-4 shrink-0" />, show: true },
        { to: '/assets', label: lang === 'zh' ? '资产' : 'Assets', icon: <Database className="h-4 w-4 shrink-0" />, show: true },
        { to: '/cluster', label: lang === 'zh' ? '集群' : 'Cluster', icon: <Network className="h-4 w-4 shrink-0" />, show: hasExtension('cluster') },
      ].filter((x) => x.show),
    },
  ].filter((g) => g.items.length > 0)

  const handleReload = async () => {
    try {
      await getClient().nodeReload()
      notify('ok', lang === 'zh' ? '已重载' : 'Reloaded')
    } catch (err) {
      notify('err', lang === 'zh' ? '重载失败' : 'Reload failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleDisconnect = async () => {
    await disconnect()
    navigate('/connect')
  }

  const handleExitStepUp = () => {
    const pid = activePeerId
    const hdr = targetAuthHeader
    if (pid && hdr) {
      // Immediately revoke the short-lived nxs1.* Step-Up session token on the target Core node.
      void getClient().stepUpLogout(pid, hdr).catch(() => {})
    }
    void queryClient.cancelQueries()
    lock()
    notify('info', lang === 'zh' ? '已退出远程控制并注销临时会话' : 'Exited remote control & revoked session')
  }

  const handleReunlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!expiredContext || !reunlockToken.trim()) return
    setReunlockBusy(true)
    try {
      const exchanged = await getClient().exchangeStepUpCredential(
        expiredContext.peerId,
        reunlockToken,
        Math.max(1, Math.round(expiredContext.ttlMs / 60_000)),
      )
      void queryClient.cancelQueries()
      enterContext(expiredContext.peerId, expiredContext.nodeLabel, exchanged.authHeader, exchanged.ttlMs)
      setReunlockOpen(false)
      setReunlockToken('')
      notify('ok', lang === 'zh' ? `已重新解锁 ${expiredContext.nodeLabel}` : `Unlocked ${expiredContext.nodeLabel}`)
    } catch (err) {
      notify('err', lang === 'zh' ? '认证失败' : 'Authentication failed', err instanceof Error ? err.message : String(err))
    } finally {
      setReunlockBusy(false)
    }
  }

  return (
    <div className="nx-bg flex h-screen w-screen overflow-hidden">
      {/* Desktop / Tablet Sidebar (>= md) */}
      <aside
        className={cn(
          'hidden shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] transition-[width] duration-150 md:flex',
          sidebarCollapsed ? 'w-14' : 'w-52',
        )}
      >
        <div className="flex h-13 items-center justify-between border-b border-[var(--border)] px-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent-bg)] text-[var(--accent-fg)]">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M5 19V5l14 14V5" />
              </svg>
            </div>
            {!sidebarCollapsed && <span className="text-[14px] font-semibold tracking-[-0.02em]">Nexxara</span>}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
          >
            {sidebarCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto p-2.5">
          {navGroups.map((group) => (
            <div key={group.id} className="space-y-0.5">
              {!sidebarCollapsed && (
                <div className="px-2.5 pb-1 text-[10px] font-semibold tracking-[0.08em] text-[var(--fg-muted)]">
                  {group.label}
                </div>
              )}
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      'relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition',
                      isActive
                        ? 'bg-[var(--elevated)] text-[var(--fg)] shadow-[inset_2px_0_0_var(--brand)]'
                        : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]',
                      sidebarCollapsed && 'justify-center px-0',
                    )
                  }
                >
                  {item.icon}
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="space-y-1 border-t border-[var(--border)] p-2">
          <NavLink
            to="/access"
            title={lang === 'zh' ? '客户端接入与二维码' : 'Client Access & QR'}
            className={({ isActive }) =>
              cn(
                'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition',
                isActive
                  ? 'bg-[var(--elevated)] font-medium text-[var(--fg)]'
                  : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]',
                sidebarCollapsed && 'justify-center px-0',
              )
            }
          >
            <Compass className="h-3.5 w-3.5 shrink-0" />
            {!sidebarCollapsed && <span className="truncate font-medium">{lang === 'zh' ? '客户端接入' : 'Client Access'}</span>}
          </NavLink>
          <button
            type="button"
            onClick={() => navigate('/ops')}
            title={lang === 'zh' ? 'SSH 运维模式 (manager.yaml)' : 'SSH Ops Mode'}
            className={cn(
              'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--fg-muted)] transition hover:bg-[var(--elevated)] hover:text-[var(--fg)]',
              sidebarCollapsed && 'justify-center px-0',
            )}
          >
            <Wrench className="h-3.5 w-3.5 shrink-0" />
            {!sidebarCollapsed && <span className="truncate font-medium">{lang === 'zh' ? 'SSH 运维模式' : 'SSH Ops Mode'}</span>}
          </button>
          <button
            type="button"
            onClick={() => navigate('/connect')}
            title={targetLabel}
            className={cn(
              'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12px] text-[var(--fg-secondary)] transition hover:bg-[var(--elevated)]',
              sidebarCollapsed && 'justify-center px-0',
            )}
          >
            <span className={cn('h-2 w-2 shrink-0 rounded-full', connected ? 'bg-emerald-500' : 'bg-zinc-500')} />
            {!sidebarCollapsed && <span className="truncate font-medium">{targetLabel}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Over Navigation Drawer (< md) */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <aside className="flex h-full w-60 max-w-[82vw] flex-col border-r border-[var(--border)] bg-[var(--surface)] shadow-2xl">
            <div className="flex h-13 items-center justify-between border-b border-[var(--border)] px-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent-bg)] text-[var(--accent-fg)]">
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="M5 19V5l14 14V5" />
                  </svg>
                </div>
                <span className="text-[14px] font-semibold tracking-[-0.02em]">Nexxara</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label={lang === 'zh' ? '关闭导航' : 'Close navigation'}
                className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-3 overflow-y-auto p-2.5">
              {navGroups.map((group) => (
                <div key={group.id} className="space-y-0.5">
                  <div className="px-3 pb-1 text-[10px] font-semibold tracking-[0.08em] text-[var(--fg-muted)]">
                    {group.label}
                  </div>
                  {group.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileNavOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13.5px] font-medium transition',
                          isActive
                            ? 'bg-[var(--elevated)] text-[var(--fg)] shadow-[inset_2px_0_0_var(--brand)]'
                            : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]',
                        )
                      }
                    >
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              ))}
            </nav>
            <div className="space-y-1 border-t border-[var(--border)] p-2">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false)
                  navigate('/access')
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[12.5px] text-[var(--fg-muted)] transition hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
              >
                <Compass className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-medium">{lang === 'zh' ? '客户端接入' : 'Client Access'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false)
                  navigate('/ops')
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[12.5px] text-[var(--fg-muted)] transition hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
              >
                <Wrench className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-medium">{lang === 'zh' ? 'SSH 运维模式' : 'SSH Ops Mode'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false)
                  navigate('/connect')
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[12.5px] text-[var(--fg-secondary)] transition hover:bg-[var(--elevated)]"
              >
                <span className={cn('h-2 w-2 shrink-0 rounded-full', connected ? 'bg-emerald-500' : 'bg-zinc-500')} />
                <span className="truncate font-medium">{targetLabel}</span>
              </button>
            </div>
          </aside>
          <div className="flex-1 bg-black/50 backdrop-blur-[2px]" onClick={() => setMobileNavOpen(false)} />
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setMobileNavOpen(true)}
              aria-label={lang === 'zh' ? '打开导航菜单' : 'Open menu'}
              className="px-2 md:hidden"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <HeaderContextSwitcher targetLabel={targetLabel} onExitStepUp={handleExitStepUp} />
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="nx-subtle hidden cursor-pointer items-center gap-2 rounded-md px-2.5 py-1 text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--fg)] sm:flex"
            >
              <Search className="h-3 w-3" />
              <kbd className="nx-mono text-[10px]">⌘K</kbd>
            </button>
            <div className="relative">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setHelpMenuOpen((v) => !v)}
                title={lang === 'zh' ? '交互式操作引导' : 'Interactive Tour'}
              >
                <HelpCircle className="h-3.5 w-3.5" />
              </Button>
              {helpMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setHelpMenuOpen(false)} />
                  <div className="nx-card absolute right-0 z-40 mt-1.5 w-52 overflow-hidden rounded-xl p-1.5 shadow-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setHelpMenuOpen(false)
                        startTour('full')
                      }}
                      className="flex w-full cursor-pointer flex-col rounded-lg px-3 py-2 text-left transition hover:bg-[var(--elevated)]"
                    >
                      <span className="text-[12.5px] font-medium">{lang === 'zh' ? '全站操作引导' : 'Full Walkthrough'}</span>
                      <span className="text-[11px] text-[var(--fg-muted)]">{lang === 'zh' ? '6 步高亮带你熟悉核心功能' : '6-step guided tour'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHelpMenuOpen(false)
                        startTour('topology')
                      }}
                      className="flex w-full cursor-pointer flex-col rounded-lg px-3 py-2 text-left transition hover:bg-[var(--elevated)]"
                    >
                      <span className="text-[12.5px] font-medium">{lang === 'zh' ? '拓扑编排教学' : 'Topology Walkthrough'}</span>
                      <span className="text-[11px] text-[var(--fg-muted)]">{lang === 'zh' ? '5 步手把手学会画布连线' : '5-step canvas guide'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
            <Button size="sm" variant="ghost" onClick={() => void handleReload()} title={lang === 'zh' ? '重载' : 'Reload'}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="ghost" onClick={toggleLang}>
              <Languages className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="ghost" onClick={toggleTheme}>
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void handleDisconnect()} title={lang === 'zh' ? '退出' : 'Sign out'}>
              <LogOut className="h-3.5 w-3.5" />
            </Button>
          </div>
        </header>

        {/* Remote Control Context Strip (clean, high-contrast, zero jargon) */}
        {activePeerId && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[12px] text-amber-600 sm:px-5 dark:text-amber-300">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
              <span className="truncate">{lang === 'zh' ? '正在控制远端节点' : 'Controlling remote node'}</span>
              <span className="nx-mono truncate font-semibold">{activeNodeLabel}</span>
              <span
                className="nx-mono shrink-0 tabular-nums text-[11px] opacity-80"
                title={
                  lang === 'zh'
                    ? '类似 sudo 滑动有效期：操作期间自动续期，闲置满 15 分钟自动销毁内存凭证'
                    : 'Sliding sudo-style TTL: extends on activity, locks automatically after 15m idle'
                }
              >
                {formatCountdown(remainingSec)}
              </span>
              <HelpTip term="step_up" size="xs" />
            </div>
            <Button size="sm" variant="secondary" onClick={handleExitStepUp}>
              <Lock className="h-3 w-3" />
              {lang === 'zh' ? '退出' : 'Exit'}
            </Button>
          </div>
        )}

        {/* Graceful Expired Step-Up Lock Strip (RAM credentials wiped; offers calm inline re-unlock) */}
        {!activePeerId && expiredContext && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-strong)] bg-[var(--subtle)] px-3 py-1.5 text-[12px] text-[var(--fg-secondary)] sm:px-5">
            <div className="flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 text-amber-500" />
              <span>
                {lang === 'zh'
                  ? `远端节点 ${expiredContext.nodeLabel} 临时提权已超时锁定（已切回本机视角）`
                  : `Step-Up session for ${expiredContext.nodeLabel} expired and locked (returned to local view)`}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {reunlockOpen ? (
                <form onSubmit={handleReunlock} className="flex items-center gap-1.5">
                  <PasswordInput
                    value={reunlockToken}
                    onChange={(e) => setReunlockToken(e.target.value)}
                    placeholder={lang === 'zh' ? '目标节点令牌' : 'Target token'}
                    wrapperClassName="w-44"
                    className="nx-input nx-mono h-7 rounded-md pl-2 text-[11.5px]"
                    autoFocus
                    required
                  />
                  <Button size="sm" variant="primary" type="submit" disabled={reunlockBusy}>
                    {reunlockBusy ? '...' : lang === 'zh' ? '解锁' : 'Unlock'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setReunlockOpen(false)}>
                    <X className="h-3 w-3" />
                  </Button>
                </form>
              ) : (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setReunlockOpen(true)}>
                    {lang === 'zh' ? '重新解锁' : 'Re-unlock'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={clearExpired}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        <main className="min-h-0 flex-1 overflow-auto p-3 sm:p-5 lg:p-6">
          <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col">{children}</div>
        </main>
      </div>

      <CommandPalette />
      <OnboardingGuide />
    </div>
  )
}
