import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  Check,
  ChevronDown,
  KeyRound,
  Lock,
  Network,
  Server,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react'
import { useNavigate } from 'react-router'
import type { ClusterNodeView, TargetProfile } from '../api/types'
import { cn, formatCountdown, shortPeerId } from '../lib/format'
import { useConnectionStore } from '../stores/connectionStore'
import { STEP_UP_IDLE_PRESETS_MIN, useStepUpVaultStore } from '../stores/stepUpVaultStore'
import { useUIStore } from '../stores/uiStore'
import { Badge, Button, PasswordInput } from './primitives'

export interface HeaderContextSwitcherProps {
  targetLabel: string
  onExitStepUp: () => void
}

export function HeaderContextSwitcher({ targetLabel, onExitStepUp }: HeaderContextSwitcherProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const zh = useUIStore((s) => s.lang === 'zh')
  const notify = useUIStore((s) => s.notify)

  const {
    hostMeta,
    mode,
    profileId,
    profiles,
    connected,
    hasExtension,
    getClient,
    connectHubProfile,
    connectHubProfileWithPassword,
    connectEmbeddedWithToken,
  } = useConnectionStore()

  const { activePeerId, activeNodeLabel, targetAuthHeader, remainingSec, enterContext } = useStepUpVaultStore()

  const [open, setOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState('')

  // Inline session login for saved hub profile
  const [sessionProfile, setSessionProfile] = useState<TargetProfile | null>(null)
  const [sessionUser, setSessionUser] = useState('admin')
  const [sessionPass, setSessionPass] = useState('')

  // Inline Step-Up takeover for cluster peer
  const [stepUpPeer, setStepUpPeer] = useState<ClusterNodeView | null>(null)
  const [stepUpAuthMode, setStepUpAuthMode] = useState<'token' | 'password'>('token')
  const [stepUpToken, setStepUpToken] = useState('')
  const [stepUpUser, setStepUpUser] = useState('admin')
  const [stepUpPass, setStepUpPass] = useState('')
  const [stepUpIdleMin, setStepUpIdleMin] = useState<number>(15)

  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const resetPrompts = () => {
    setErrMsg('')
    setSessionProfile(null)
    setSessionPass('')
    setStepUpPeer(null)
    setStepUpToken('')
    setStepUpPass('')
  }

  const closeMenu = () => {
    setOpen(false)
    resetPrompts()
  }

  const clusterExt = hasExtension('cluster')
  const { data: clusterStatus } = useQuery({
    queryKey: ['header-switcher', 'cluster-status', mode, profileId],
    queryFn: () => getClient(null).clusterStatus().catch(() => null),
    enabled: open && connected && clusterExt,
    staleTime: 10_000,
  })

  const { data: clusterNodes = [] } = useQuery({
    queryKey: ['header-switcher', 'cluster-nodes', mode, profileId],
    queryFn: () => getClient(null).clusterNodes().catch(() => []),
    enabled: open && connected && clusterExt && Boolean(clusterStatus?.enabled),
    staleTime: 8_000,
  })

  const controllablePeers = clusterNodes.filter((n) => !n.isSelf && n.tier !== 'leaf' && n.state === 'online')

  const refreshAllQueries = () => {
    void queryClient.invalidateQueries()
  }

  const handleSelectLocal = async () => {
    if (mode === 'embedded' && !activePeerId) {
      closeMenu()
      return
    }
    if (mode === 'embedded' && activePeerId) {
      onExitStepUp()
      closeMenu()
      return
    }
    setBusyId('local')
    setErrMsg('')
    try {
      await connectEmbeddedWithToken('')
      refreshAllQueries()
      notify('ok', zh ? '已切换至本机节点' : 'Switched to local node')
      closeMenu()
    } catch {
      closeMenu()
      navigate('/connect')
    } finally {
      setBusyId(null)
    }
  }

  const handleSelectProfile = async (p: TargetProfile) => {
    if (mode === 'hub' && profileId === p.id && !activePeerId) {
      closeMenu()
      return
    }
    if (mode === 'hub' && profileId === p.id && activePeerId) {
      onExitStepUp()
      closeMenu()
      return
    }
    resetPrompts()
    if (p.authType === 'session') {
      setSessionProfile(p)
      setSessionUser('admin')
      return
    }
    setBusyId(p.id)
    try {
      await connectHubProfile(p)
      refreshAllQueries()
      notify('ok', zh ? `已切换至 ${p.name}` : `Switched to ${p.name}`)
      closeMenu()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const handleSubmitProfileSession = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sessionProfile || !sessionPass) return
    setBusyId(sessionProfile.id)
    setErrMsg('')
    try {
      await connectHubProfileWithPassword(sessionProfile, sessionUser, sessionPass)
      refreshAllQueries()
      notify('ok', zh ? `已切换至 ${sessionProfile.name}` : `Switched to ${sessionProfile.name}`)
      closeMenu()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const handleSubmitStepUp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!stepUpPeer) return
    const cred =
      stepUpAuthMode === 'password'
        ? { username: stepUpUser.trim() || 'admin', password: stepUpPass }
        : stepUpToken.trim()
    if (typeof cred === 'string' && !cred) return
    if (typeof cred !== 'string' && !cred.password) return

    setBusyId(stepUpPeer.peerId)
    setErrMsg('')
    try {
      const prevPeer = activePeerId
      const prevHdr = targetAuthHeader
      const exchanged = await getClient(null).exchangeStepUpCredential(stepUpPeer.peerId, cred, stepUpIdleMin)
      if (prevPeer && prevPeer !== stepUpPeer.peerId && prevHdr) {
        void getClient(null).stepUpLogout(prevPeer, prevHdr).catch(() => {})
      }
      void queryClient.cancelQueries()
      const label = stepUpPeer.nodeName || shortPeerId(stepUpPeer.peerId)
      enterContext(stepUpPeer.peerId, label, exchanged.authHeader, exchanged.ttlMs)
      notify('info', zh ? `已接管远端节点 ${label}` : `Controlling remote peer ${label}`)
      closeMenu()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const hostOf = (rawUrl?: string) => {
    if (!rawUrl) return ''
    try {
      return new URL(rawUrl).host || rawUrl
    } catch {
      return rawUrl
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        data-tour="node-switcher"
        type="button"
        onClick={() => {
          setOpen((v) => !v)
          if (open) resetPrompts()
        }}
        className={cn(
          'inline-flex h-8 max-w-[260px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition sm:max-w-[360px]',
          activePeerId
            ? 'border-amber-500/45 bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300'
            : 'border-[var(--border)] bg-[var(--subtle)] text-[var(--fg)] hover:border-[var(--border-strong)] hover:bg-[var(--elevated)]',
        )}
      >
        <span
          className={cn(
            'h-1.5 w-1.5 shrink-0 rounded-full',
            activePeerId ? 'bg-amber-400' : connected ? 'bg-emerald-400' : 'bg-zinc-500',
          )}
        />
        <Server className="h-3.5 w-3.5 shrink-0 opacity-75" />
        <span className="truncate">{targetLabel}</span>
        {activePeerId && (
          <>
            <ArrowRight className="h-3 w-3 shrink-0 opacity-70" />
            <span className="nx-mono truncate font-semibold">{activeNodeLabel}</span>
            <span className="nx-mono hidden shrink-0 text-[10.5px] opacity-75 sm:inline">
              {formatCountdown(remainingSec)}
            </span>
          </>
        )}
        <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 opacity-70 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={closeMenu} />
          <div className="nx-card absolute left-0 z-40 mt-1.5 w-[320px] max-w-[92vw] overflow-hidden rounded-xl shadow-2xl sm:w-[360px]">
            {/* Return to Primary Banner when in Step-Up */}
            {activePeerId && (
              <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px]">
                <div className="min-w-0">
                  <div className="font-medium text-amber-700 dark:text-amber-300">
                    {zh ? '当前处于 Step-Up 远端上下文' : 'Active Step-Up Context'}
                  </div>
                  <div className="nx-mono truncate text-[11px] text-[var(--fg-muted)]">
                    {activeNodeLabel} · {formatCountdown(remainingSec)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onExitStepUp()
                    closeMenu()
                  }}
                >
                  <Lock className="h-3 w-3" />
                  {zh ? '返回主控' : 'Return'}
                </Button>
              </div>
            )}

            <div className="max-h-[70vh] space-y-3 overflow-y-auto p-2.5">
              {/* Section 1: Primary Control Nodes (Local + Saved Hub Profiles) */}
              <div className="space-y-1">
                <div className="px-2 text-[10px] font-semibold tracking-[0.06em] uppercase text-[var(--fg-muted)]">
                  {zh ? '主控制目标' : 'Primary Control Targets'}
                </div>

                {hostMeta?.embeddedNode && (
                  <button
                    type="button"
                    disabled={busyId === 'local'}
                    onClick={() => void handleSelectLocal()}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] transition hover:bg-[var(--elevated)]',
                      mode === 'embedded' && !activePeerId && 'bg-[var(--elevated)]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--fg)]">{zh ? '本机托管节点' : 'Local Embedded Node'}</div>
                        <div className="nx-mono truncate text-[10.5px] text-[var(--fg-muted)]">embedded</div>
                      </div>
                    </div>
                    {mode === 'embedded' && !activePeerId && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                  </button>
                )}

                {profiles.map((p) => {
                  const isCurrent = mode === 'hub' && profileId === p.id && !activePeerId
                  return (
                    <div key={p.id} className="space-y-1.5">
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => void handleSelectProfile(p)}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] transition hover:bg-[var(--elevated)]',
                          isCurrent && 'bg-[var(--elevated)]',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium text-[var(--fg)]">{p.name}</span>
                            <Badge tone="neutral" className="px-1 py-0 text-[9.5px]">
                              {p.authType === 'session' ? (zh ? '账密' : 'pass') : p.authType}
                            </Badge>
                          </div>
                          <div className="nx-mono truncate text-[10.5px] text-[var(--fg-muted)]">{hostOf(p.baseUrl)}</div>
                        </div>
                        {isCurrent && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                      </button>

                      {sessionProfile?.id === p.id && (
                        <form onSubmit={handleSubmitProfileSession} className="nx-subtle space-y-2 rounded-lg p-2.5">
                          <div className="text-[11px] font-medium text-[var(--fg-secondary)]">
                            {zh ? `登录 ${p.name}` : `Sign in to ${p.name}`}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={sessionUser}
                              onChange={(e) => setSessionUser(e.target.value)}
                              placeholder="admin"
                              className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px]"
                              required
                            />
                            <PasswordInput
                              value={sessionPass}
                              onChange={(e) => setSessionPass(e.target.value)}
                              placeholder={zh ? '密码' : 'Password'}
                              className="nx-input rounded-md px-2 py-1 text-[11.5px]"
                              autoFocus
                              required
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <Button type="button" size="sm" variant="ghost" onClick={resetPrompts}>
                              {zh ? '取消' : 'Cancel'}
                            </Button>
                            <Button type="submit" size="sm" variant="primary" disabled={busyId === p.id}>
                              {busyId === p.id ? '...' : zh ? '切换' : 'Switch'}
                            </Button>
                          </div>
                        </form>
                      )}
                    </div>
                  )
                })}

                {!hostMeta?.embeddedNode && profiles.length === 0 && (
                  <div className="px-2.5 py-1.5 text-[11.5px] text-[var(--fg-muted)]">
                    {zh ? '当前使用临时直连会话' : 'Active ad-hoc connection'}
                  </div>
                )}
              </div>

              {/* Section 2: Cluster Online Peers (Step-Up Quick Takeover) */}
              {clusterExt && clusterStatus?.enabled && (
                <div className="space-y-1 border-t border-[var(--border)] pt-2.5">
                  <div className="flex items-center justify-between px-2 text-[10px] font-semibold tracking-[0.06em] uppercase text-[var(--fg-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <Network className="h-3 w-3" />
                      {zh ? '集群在线对端 (Step-Up)' : 'Cluster Peers (Step-Up)'}
                    </span>
                    <span className="nx-mono font-normal">{controllablePeers.length}</span>
                  </div>

                  {controllablePeers.length === 0 ? (
                    <div className="px-2.5 py-1.5 text-[11.5px] text-[var(--fg-muted)]">
                      {zh ? '暂无可接管的在线骨干节点' : 'No online backbone peers available'}
                    </div>
                  ) : (
                    controllablePeers.map((peer) => {
                      const isActive = activePeerId === peer.peerId
                      const label = peer.nodeName || shortPeerId(peer.peerId)
                      return (
                        <div key={peer.peerId} className="space-y-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (isActive) {
                                closeMenu()
                                return
                              }
                              resetPrompts()
                              setStepUpPeer(peer)
                            }}
                            className={cn(
                              'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] transition hover:bg-[var(--elevated)]',
                              isActive && 'bg-amber-500/10',
                            )}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                                <span className="nx-mono truncate font-medium text-[var(--fg)]">{label}</span>
                                <Badge tone={peer.tier === 'seed' ? 'info' : 'neutral'} className="px-1 py-0 text-[9.5px]">
                                  {peer.tier || 'member'}
                                </Badge>
                              </div>
                              <div className="nx-mono mt-0.5 truncate pl-3 text-[10.5px] text-[var(--fg-muted)]">
                                {peer.reachability || '—'}
                                {peer.rttMs ? ` · ${peer.rttMs}ms` : ''}
                              </div>
                            </div>
                            {isActive ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            ) : (
                              <KeyRound className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                            )}
                          </button>

                          {stepUpPeer?.peerId === peer.peerId && (
                            <form onSubmit={handleSubmitStepUp} className="nx-subtle space-y-2 rounded-lg p-2.5">
                              <div className="flex items-center justify-between gap-1 text-[11px]">
                                <span className="font-medium text-[var(--fg-secondary)]">
                                  {zh ? `Step-Up 验证 · ${label}` : `Step-Up Auth · ${label}`}
                                </span>
                                <div className="inline-flex rounded border border-[var(--border)] p-0.5 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => setStepUpAuthMode('token')}
                                    className={cn(
                                      'cursor-pointer rounded px-1.5 py-0.5',
                                      stepUpAuthMode === 'token' ? 'bg-[var(--surface)] font-medium text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                                    )}
                                  >
                                    Token
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setStepUpAuthMode('password')}
                                    className={cn(
                                      'cursor-pointer rounded px-1.5 py-0.5',
                                      stepUpAuthMode === 'password' ? 'bg-[var(--surface)] font-medium text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                                    )}
                                  >
                                    {zh ? '账密' : 'User'}
                                  </button>
                                </div>
                              </div>

                              {stepUpAuthMode === 'token' ? (
                                <PasswordInput
                                  value={stepUpToken}
                                  onChange={(e) => setStepUpToken(e.target.value)}
                                  placeholder={zh ? '目标节点令牌' : 'Target token'}
                                  className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px]"
                                  autoFocus
                                  required
                                />
                              ) : (
                                <div className="grid grid-cols-2 gap-1.5">
                                  <input
                                    type="text"
                                    value={stepUpUser}
                                    onChange={(e) => setStepUpUser(e.target.value)}
                                    placeholder="admin"
                                    className="nx-input nx-mono rounded-md px-2 py-1 text-[11.5px]"
                                    required
                                  />
                                  <PasswordInput
                                    value={stepUpPass}
                                    onChange={(e) => setStepUpPass(e.target.value)}
                                    placeholder={zh ? '密码' : 'Password'}
                                    className="nx-input rounded-md px-2 py-1 text-[11.5px]"
                                    autoFocus
                                    required
                                  />
                                </div>
                              )}

                              <div className="flex items-center justify-between gap-2">
                                <div className="inline-flex items-center gap-1.5 text-[10.5px] text-[var(--fg-muted)]">
                                  <span>{zh ? '空闲锁定' : 'Idle'}</span>
                                  <select
                                    value={stepUpIdleMin}
                                    onChange={(e) => setStepUpIdleMin(Number(e.target.value) || 15)}
                                    className="nx-input nx-mono rounded px-1.5 py-0.5 text-[10.5px]"
                                  >
                                    {STEP_UP_IDLE_PRESETS_MIN.map((m) => (
                                      <option key={m} value={m}>
                                        {m}m
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="flex gap-1.5">
                                  <Button type="button" size="sm" variant="ghost" onClick={resetPrompts}>
                                    {zh ? '取消' : 'Cancel'}
                                  </Button>
                                  <Button type="submit" size="sm" variant="primary" disabled={busyId === peer.peerId}>
                                    {busyId === peer.peerId ? '...' : zh ? '接管' : 'Enter'}
                                  </Button>
                                </div>
                              </div>
                            </form>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              )}

              {errMsg && (
                <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-500 dark:text-red-400">
                  {errMsg}
                </div>
              )}
            </div>

            {/* Footer Shortcuts */}
            <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--subtle)]/70 px-2.5 py-2">
              <button
                type="button"
                onClick={() => {
                  closeMenu()
                  navigate('/connect')
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium text-[var(--fg-secondary)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
              >
                <SlidersHorizontal className="h-3 w-3" />
                {zh ? '连接与档案管理' : 'Manage Connections'}
              </button>
              <button
                type="button"
                onClick={() => {
                  closeMenu()
                  navigate('/ops')
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium text-[var(--fg-secondary)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
              >
                <Wrench className="h-3 w-3" />
                {zh ? 'SSH 运维' : 'SSH Ops'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
