import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  FolderOpen,
  Languages,
  Moon,
  Plus,
  Server,
  Sun,
  Trash2,
  Wifi,
  Wrench,
} from 'lucide-react'
import { useNavigate } from 'react-router'
import { bffApi, NexxaraApiClient } from '../../api/client'
import type { TargetProfile, TLSProbeResult, UpsertProfileInput } from '../../api/types'
import { Badge, Button, PasswordInput } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import { normalizeEndpointURL, validateEndpointURL } from '../../lib/url'
import { useConnectionStore } from '../../stores/connectionStore'
import { useUIStore } from '../../stores/uiStore'
import { ConnectDirectRemoteForm } from './ConnectDirectRemoteForm'
import { ConnectProfileDrawer } from './ConnectProfileDrawer'

type PrimaryMode = 'local' | 'remote'
type RemoteSub = 'saved' | 'direct'

export function ConnectPage() {
  const navigate = useNavigate()
  const { notify, lang, theme, toggleLang, toggleTheme } = useUIStore()
  const {
    hostMeta,
    hostChecked,
    mode,
    profiles,
    connected,
    principal,
    profileId,
    directBaseURL,
    lastError,
    initHost,
    refreshProfiles,
    setupLocalNode,
    stopLocalNode,
    connectEmbeddedWithPassword,
    connectEmbeddedWithToken,
    connectHubProfile,
    connectHubProfileWithPassword,
    connectDirect,
  } = useConnectionStore()

  const localCapable = Boolean(hostMeta?.localNodeCapable)
  const localRunning = Boolean(hostMeta?.embeddedNode)

  const [primaryMode, setPrimaryMode] = useState<PrimaryMode>('local')
  const [remoteSub, setRemoteSub] = useState<RemoteSub>('saved')
  const [showInit, setShowInit] = useState(false)
  const [localAuthState, setLocalAuthState] = useState<'checking' | 'none' | 'required'>('checking')
  const [forceLoginForm, setForceLoginForm] = useState(false)
  const syncedRef = useRef(false)

  useEffect(() => {
    if (!hostChecked || syncedRef.current) return
    syncedRef.current = true
    if (!hostMeta) {
      setPrimaryMode('remote')
      setRemoteSub('direct')
      return
    }
    const preferRemote =
      mode === 'hub' ||
      mode === 'direct' ||
      !hostMeta.localNodeCapable ||
      (!hostMeta.embeddedNode && profiles.length > 0)
    setPrimaryMode(preferRemote ? 'remote' : 'local')
    setRemoteSub(hostMeta.hubEnabled ? 'saved' : 'direct')
    if (hostMeta.localNode?.workDir) setWorkDir(hostMeta.localNode.workDir)
    if (hostMeta.listenLoopback === false) setEnableLocalAuth(true)
  }, [hostChecked, hostMeta, mode, profiles.length])

  useEffect(() => {
    if (!localRunning) {
      setLocalAuthState('checking')
      setForceLoginForm(false)
      return
    }
    if (connected && mode === 'embedded' && principal) {
      setLocalAuthState(principal.method === 'none' ? 'none' : 'required')
      return
    }
    let cancelled = false
    setLocalAuthState('checking')
    new NexxaraApiClient({ mode: 'embedded' })
      .me()
      .then(() => {
        if (!cancelled) setLocalAuthState('none')
      })
      .catch(() => {
        if (!cancelled) setLocalAuthState('required')
      })
    return () => {
      cancelled = true
    }
  }, [localRunning, connected, mode, principal])

  // Login credentials
  const [authTab, setAuthTab] = useState<'password' | 'token'>('password')
  const [directAuthMode, setDirectAuthMode] = useState<'password' | 'token' | 'none'>('password')
  const [directFetchFailed, setDirectFetchFailed] = useState(false)
  const [directTlsProbe, setDirectTlsProbe] = useState<TLSProbeResult | null>(null)
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [remoteUrl, setRemoteUrl] = useState(directBaseURL || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Inline password prompt for saved Hub profiles with authType === 'session'
  const [sessionPromptProfileId, setSessionPromptProfileId] = useState<string | null>(null)
  const [sessionUser, setSessionUser] = useState('admin')
  const [sessionPass, setSessionPass] = useState('')

  // Local Init
  const [initType, setInitType] = useState<'new' | 'existing'>('new')
  const [workDir, setWorkDir] = useState('./workspace')
  const [existingPath, setExistingPath] = useState('')
  const [preset, setPreset] = useState<'client_proxy' | 'empty'>('client_proxy')
  const [socksPort, setSocksPort] = useState(5208)
  const [httpPort, setHttpPort] = useState(5209)
  const [enableLocalAuth, setEnableLocalAuth] = useState(false)
  const [initUser, setInitUser] = useState('admin')
  const [initPass, setInitPass] = useState('')

  // Console access gate (only when server requires login)
  const [gateUser, setGateUser] = useState('admin')
  const [gatePass, setGatePass] = useState('')

  // Remote Profile Drawer
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerError, setDrawerError] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pName, setPName] = useState('')
  const [pUrl, setPUrl] = useState('https://')
  const [pAuthType, setPAuthType] = useState<'none' | 'bearer' | 'session'>('bearer')
  const [pSecret, setPSecret] = useState('')
  const [pSessionUser, setPSessionUser] = useState('admin')
  const [pSessionPass, setPSessionPass] = useState('')
  const [pPinSha, setPPinSha] = useState('')
  const [pCaPem, setPCaPem] = useState('')
  const [pInsecure, setPInsecure] = useState(false)
  const [probeRes, setProbeRes] = useState<TLSProbeResult | null>(null)
  const [probing, setProbing] = useState(false)

  const needsGate = Boolean(hostMeta?.bffAuthRequired && !hostMeta?.bffAuthenticated)
  const zh = lang === 'zh'

  const handleGateLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await bffApi.loginHub(gateUser, gatePass)
      await initHost()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleInitSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (initType === 'existing') {
        await setupLocalNode({ configPath: existingPath })
        navigate('/dashboard')
      } else {
        await setupLocalNode({
          workDir,
          preset,
          socksPort,
          httpPort,
          enableAuth: enableLocalAuth,
          username: enableLocalAuth ? initUser : undefined,
          password: enableLocalAuth ? initPass : undefined,
        })
        navigate(preset === 'client_proxy' ? '/access' : '/dashboard')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleEnterLocalDirect = async () => {
    setBusy(true)
    setError('')
    try {
      if (connected && mode === 'embedded') {
        navigate('/dashboard')
        return
      }
      await connectEmbeddedWithToken('')
      navigate('/dashboard')
    } catch (err) {
      setLocalAuthState('required')
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleLocalLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (authTab === 'password') {
        await connectEmbeddedWithPassword(username, password)
      } else {
        await connectEmbeddedWithToken(token)
      }
      navigate('/dashboard')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const isBrowserFetchNetworkErr = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message : String(err)
    return /failed to fetch|networkerror|load failed|cors|err_cert|err_connection/i.test(msg)
  }

  const isTlsCertErr = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message : String(err)
    return /x509:|certificate|unknown authority|self[- ]signed|tls:/i.test(msg)
  }

  const runDirectConnect = async (pinnedSha256?: string) => {
    setError('')
    setDirectFetchFailed(false)
    if (!pinnedSha256) setDirectTlsProbe(null)
    const validated = validateEndpointURL(remoteUrl)
    if (!validated.ok) {
      setError(
        zh
          ? '请输入有效的服务地址（例如 http://192.168.1.10:5202 或 https://node.example.com）'
          : 'Enter a valid endpoint URL (e.g. http://192.168.1.10:5202 or https://node.example.com)',
      )
      return
    }
    const normalized = validated.url
    if (normalized !== remoteUrl) setRemoteUrl(normalized)
    setBusy(true)
    try {
      const creds =
        directAuthMode === 'password'
          ? { username, password }
          : directAuthMode === 'token'
            ? { token }
            : {}
      await connectDirect(
        normalized,
        creds,
        pinnedSha256 ? { pinnedCertSha256: pinnedSha256 } : undefined,
      )
      setDirectTlsProbe(null)
      navigate('/dashboard')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      setDirectFetchFailed(!hostMeta && isBrowserFetchNetworkErr(err))
      if (hostMeta && normalized.startsWith('https://') && isTlsCertErr(err) && !pinnedSha256) {
        try {
          const probe = await bffApi.probeTLS(normalized)
          setDirectTlsProbe(probe)
        } catch {
          // ignore probe error, keep original message
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const handleDirectLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    await runDirectConnect()
  }

  const handleConnectProfile = async (p: TargetProfile, forcePrompt = false) => {
    if (!forcePrompt && connected && mode === 'hub' && profileId === p.id) {
      navigate('/dashboard')
      return
    }
    if (p.authType === 'session') {
      setSessionPromptProfileId(p.id)
      setSessionPass('')
      setError('')
      return
    }
    setBusy(true)
    setError('')
    try {
      await connectHubProfile(p)
      navigate('/dashboard')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleSessionProfileLogin = async (e: React.FormEvent, p: TargetProfile) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await connectHubProfileWithPassword(p, sessionUser, sessionPass)
      setSessionPromptProfileId(null)
      setSessionPass('')
      navigate('/dashboard')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const openProfileDrawer = (p?: TargetProfile) => {
    setEditingId(p?.id || null)
    setDrawerError('')
    setPName(p?.name || '')
    setPUrl(p?.baseUrl || 'http://')
    setPAuthType(p?.authType === 'none' || p?.authType === 'session' ? p.authType : 'bearer')
    setPSecret('')
    setPSessionUser('admin')
    setPSessionPass('')
    setPPinSha(p?.tls?.pinnedCertSha256 || '')
    setPCaPem(p?.tls?.caCertPem || '')
    setPInsecure(Boolean(p?.tls?.insecureSkipVerify))
    setProbeRes(null)
    setDrawerOpen(true)
  }

  const saveProfileCore = async (andConnect: boolean) => {
    setDrawerError('')
    if (!pName.trim()) {
      const msg = zh ? '请填写节点名称' : 'Node name is required'
      setDrawerError(msg)
      notify('err', msg)
      return
    }
    const validated = validateEndpointURL(pUrl)
    if (!validated.ok) {
      const msg = zh
        ? '请填写有效的服务地址（例如 http://192.168.1.10:5202 或 https://node.example.com）'
        : 'Enter a valid endpoint URL (e.g. http://192.168.1.10:5202 or https://node.example.com)'
      setDrawerError(msg)
      notify('err', msg)
      return
    }
    if (!editingId && pAuthType === 'bearer' && !pSecret.trim()) {
      const msg = zh
        ? '请填写访问令牌（Bearer Token），或将认证方式切换为「账号密码登录」/「无鉴权」'
        : 'Bearer Token is required for new profiles (or switch Auth Mode)'
      setDrawerError(msg)
      notify('err', msg)
      return
    }
    const normalizedUrl = validated.url
    if (normalizedUrl !== pUrl) setPUrl(normalizedUrl)
    setBusy(true)
    setError('')
    try {
      const payload: UpsertProfileInput = {
        name: pName.trim(),
        kind: 'node_http',
        baseUrl: normalizedUrl,
        authType: pAuthType,
        authSecret: pAuthType === 'bearer' ? pSecret || undefined : undefined,
        tls: {
          pinnedCertSha256: pPinSha || undefined,
          caCertPem: pCaPem || undefined,
          insecureSkipVerify: pInsecure,
        },
      }
      const saved = editingId
        ? await bffApi.updateProfile(editingId, payload)
        : await bffApi.createProfile(payload)
      // Bind editingId immediately so retrying "Save & Connect" updates this profile instead of creating duplicates.
      setEditingId(saved.id)
      await refreshProfiles()
      if (andConnect) {
        if (pAuthType === 'session') {
          if (!pSessionUser.trim() || !pSessionPass) {
            setDrawerOpen(false)
            setRemoteSub('saved')
            setSessionPromptProfileId(saved.id)
            notify('ok', zh ? '已保存节点，请输入账密连接' : 'Saved — enter credentials to connect')
            return
          }
          await connectHubProfileWithPassword(saved, pSessionUser, pSessionPass)
        } else {
          await connectHubProfile(saved)
        }
        setDrawerOpen(false)
        navigate('/dashboard')
        return
      }
      setDrawerOpen(false)
      setRemoteSub('saved')
      notify('ok', zh ? '节点已保存' : 'Node saved')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setDrawerError(msg)
      notify('err', zh ? '连接或保存失败' : 'Save / connect failed', msg)
    } finally {
      setBusy(false)
    }
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    await saveProfileCore(true)
  }

  const handleDeleteProfile = async (p: TargetProfile) => {
    if (!window.confirm(zh ? `删除「${p.name}」？` : `Delete "${p.name}"?`)) return
    try {
      await bffApi.deleteProfile(p.id)
      if (sessionPromptProfileId === p.id) setSessionPromptProfileId(null)
      await refreshProfiles()
      notify('info', zh ? `已删除 ${p.name}` : `Deleted ${p.name}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      notify('err', zh ? '删除失败' : 'Delete failed', msg)
    }
  }

  const handleProbeTLS = async () => {
    const normalized = normalizeEndpointURL(pUrl)
    if (!normalized) return
    setProbing(true)
    setProbeRes(null)
    setDrawerError('')
    try {
      setProbeRes(await bffApi.probeTLS(normalized))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setDrawerError(msg)
      notify('err', zh ? '证书获取失败' : 'Certificate fetch failed', msg)
    } finally {
      setProbing(false)
    }
  }

  return (
    <div className="nx-bg flex h-screen w-screen flex-col overflow-auto">
      {/* Minimal Corner Controls */}
      <header className="flex h-14 shrink-0 items-center justify-between px-6">
        <div className="flex items-center gap-2">
          {connected && (
            <Button size="sm" variant="ghost" onClick={() => navigate('/dashboard')}>
              <ArrowLeft className="h-3.5 w-3.5" />
              {zh ? '返回控制面' : 'Dashboard'}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {hostMeta !== null && !needsGate && (
            <Button size="sm" variant="secondary" onClick={() => navigate('/ops')}>
              <Wrench className="h-3.5 w-3.5" />
              {zh ? 'SSH 运维模式' : 'SSH Ops'}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={toggleLang}>
            <Languages className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={toggleTheme}>
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </header>

      {/* Centered Monochrome Auth Card */}
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-[420px] space-y-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent-bg)] text-[var(--accent-fg)]">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M5 19V5l14 14V5" />
              </svg>
            </div>
            <h1 className="text-[20px] font-semibold tracking-[-0.03em]">Nexxara</h1>
          </div>

          {needsGate ? (
            <form onSubmit={handleGateLogin} className="nx-card space-y-4 rounded-2xl p-6">
              <div className="space-y-3">
                <div>
                  <label className="nx-label mb-1 block">{zh ? '用户名' : 'Username'}</label>
                  <input
                    type="text"
                    value={gateUser}
                    onChange={(e) => setGateUser(e.target.value)}
                    className="nx-input w-full rounded-lg px-3 py-2 text-[13px]"
                    required
                  />
                </div>
                <div>
                  <label className="nx-label mb-1 block">{zh ? '密码' : 'Password'}</label>
                  <PasswordInput
                    value={gatePass}
                    onChange={(e) => setGatePass(e.target.value)}
                    className="nx-input rounded-lg px-3 py-2 text-[13px]"
                    required
                  />
                </div>
              </div>
              {error && <div className="text-[12px] text-red-500">{error}</div>}
              <Button type="submit" variant="primary" disabled={busy} className="h-9 w-full">
                {zh ? '登录' : 'Sign in'}
              </Button>
            </form>
          ) : (
            <div className="nx-card overflow-hidden rounded-2xl">
              {/* Clean 2-Way Switch: Local vs Remote */}
              <div className="grid grid-cols-2 border-b border-[var(--border)] bg-[var(--subtle)] p-1">
                <button
                  type="button"
                  disabled={!localCapable}
                  onClick={() => {
                    setPrimaryMode('local')
                    setError('')
                  }}
                  className={cn(
                    'flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium transition',
                    primaryMode === 'local' ? 'bg-[var(--surface)] text-[var(--fg)] shadow-xs' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                    !localCapable && 'cursor-not-allowed opacity-40',
                  )}
                >
                  <Server className="h-3.5 w-3.5" />
                  <span>{zh ? '本地管理' : 'Local'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrimaryMode('remote')
                    setError('')
                  }}
                  className={cn(
                    'flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium transition',
                    primaryMode === 'remote' ? 'bg-[var(--surface)] text-[var(--fg)] shadow-xs' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                  )}
                >
                  <Wifi className="h-3.5 w-3.5" />
                  <span>{zh ? '远程连接' : 'Remote'}</span>
                </button>
              </div>

              <div className="p-6">
                {primaryMode === 'local' ? (
                  !localRunning ? (
                    !showInit ? (
                      <div className="space-y-4 py-3 text-center">
                        <div className="text-[13px] text-[var(--fg-secondary)]">
                          {zh ? '本地节点尚未初始化' : 'Local node is not initialized'}
                        </div>
                        <div className="flex flex-col gap-2">
                          <Button variant="primary" className="h-9 w-full" onClick={() => { setInitType('new'); setShowInit(true) }}>
                            {zh ? '初始化本地节点' : 'Initialize Local Node'}
                          </Button>
                          <Button variant="secondary" className="h-9 w-full" onClick={() => { setInitType('existing'); setShowInit(true) }}>
                            <FolderOpen className="h-3.5 w-3.5" />
                            {zh ? '导入已有配置' : 'Load Existing Config'}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={handleInitSubmit} className="space-y-3.5">
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => setShowInit(false)}
                            className="flex cursor-pointer items-center gap-1 text-[12px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                            {zh ? '返回' : 'Back'}
                          </button>
                          <div className="nx-subtle inline-flex rounded-md p-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => setInitType('new')}
                              className={cn('cursor-pointer rounded px-2 py-0.5', initType === 'new' && 'bg-[var(--surface)] font-medium text-[var(--fg)]')}
                            >
                              {zh ? '新建' : 'New'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setInitType('existing')}
                              className={cn('cursor-pointer rounded px-2 py-0.5', initType === 'existing' && 'bg-[var(--surface)] font-medium text-[var(--fg)]')}
                            >
                              {zh ? '已有配置' : 'Existing'}
                            </button>
                          </div>
                        </div>

                        {initType === 'existing' ? (
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '配置文件路径' : 'Config File Path'}</label>
                            <input
                              type="text"
                              value={existingPath}
                              onChange={(e) => setExistingPath(e.target.value)}
                              placeholder="/path/to/manager.yaml"
                              className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
                              required
                            />
                          </div>
                        ) : (
                          <>
                            <div>
                              <label className="nx-label mb-1 block">{zh ? '初始模式' : 'Mode'}</label>
                              <select
                                value={preset}
                                onChange={(e) => setPreset(e.target.value as 'client_proxy' | 'empty')}
                                className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]"
                              >
                                <option value="client_proxy">{zh ? '客户端入网（SOCKS5 + HTTP）' : 'Client Access (SOCKS5 + HTTP)'}</option>
                                <option value="empty">{zh ? '空白实例' : 'Empty'}</option>
                              </select>
                            </div>

                            {preset === 'client_proxy' && (
                              <div className="grid grid-cols-2 gap-2.5">
                                <div>
                                  <label className="nx-label mb-1 block">SOCKS5</label>
                                  <input
                                    type="number"
                                    value={socksPort}
                                    onChange={(e) => setSocksPort(Number(e.target.value) || 10808)}
                                    className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]"
                                  />
                                </div>
                                <div>
                                  <label className="nx-label mb-1 block">HTTP</label>
                                  <input
                                    type="number"
                                    value={httpPort}
                                    onChange={(e) => setHttpPort(Number(e.target.value) || 10809)}
                                    className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]"
                                  />
                                </div>
                              </div>
                            )}

                            <div>
                              <label className="nx-label mb-1 block">{zh ? '数据目录' : 'Directory'}</label>
                              <input
                                type="text"
                                value={workDir}
                                onChange={(e) => setWorkDir(e.target.value)}
                                className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]"
                                required
                              />
                            </div>

                            <label className="flex cursor-pointer items-center justify-between pt-1 text-[12.5px]">
                              <span className="text-[var(--fg-secondary)]">{zh ? '启用访问密码' : 'Enable Password'}</span>
                              <input
                                type="checkbox"
                                checked={enableLocalAuth}
                                disabled={hostMeta?.listenLoopback === false}
                                onChange={(e) => setEnableLocalAuth(e.target.checked)}
                                className="accent-zinc-900 dark:accent-zinc-100"
                              />
                            </label>

                            {enableLocalAuth && (
                              <div className="grid grid-cols-2 gap-2.5">
                                <input
                                  type="text"
                                  value={initUser}
                                  onChange={(e) => setInitUser(e.target.value)}
                                  placeholder={zh ? '用户名' : 'Username'}
                                  className="nx-input rounded-lg px-3 py-1.5 text-[12.5px]"
                                  required
                                />
                                <PasswordInput
                                  value={initPass}
                                  onChange={(e) => setInitPass(e.target.value)}
                                  placeholder={zh ? '密码' : 'Password'}
                                  minLength={4}
                                  className="nx-input rounded-lg px-3 py-1.5 text-[12.5px]"
                                  required
                                />
                              </div>
                            )}
                          </>
                        )}

                        {error && <div className="text-[12px] text-red-500">{error}</div>}

                        <Button type="submit" variant="primary" disabled={busy} className="h-9 w-full">
                          {busy ? '...' : zh ? '启动并进入' : 'Start'}
                        </Button>
                      </form>
                    )
                  ) : (localAuthState === 'none' || (connected && mode === 'embedded')) && !forceLoginForm ? (
                    /* Local Node Running & No Password Required (or Already Authenticated) */
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <Badge tone="ok" dot>{zh ? '运行中' : 'Running'}</Badge>
                        <div className="flex items-center gap-2.5">
                          {localAuthState !== 'none' && (
                            <button
                              type="button"
                              onClick={() => setForceLoginForm(true)}
                              className="cursor-pointer text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
                            >
                              {zh ? '切换账号' : 'Switch'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void stopLocalNode()}
                            className="cursor-pointer text-[11.5px] text-red-500 hover:underline"
                          >
                            {zh ? '停止' : 'Stop'}
                          </button>
                        </div>
                      </div>

                      <div className="nx-subtle rounded-xl px-3.5 py-3 text-[12.5px] text-[var(--fg-secondary)]">
                        {localAuthState === 'none'
                          ? zh
                            ? '本地节点已就绪，可直接进入。'
                            : 'Local node is ready.'
                          : zh
                            ? `当前账号：${principal?.username || 'admin'}`
                            : `Signed in as ${principal?.username || 'admin'}`}
                      </div>

                      {error && <div className="text-[12px] text-red-500">{error}</div>}

                      <Button
                        type="button"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void handleEnterLocalDirect()}
                        className="h-9 w-full"
                      >
                        {busy ? '...' : zh ? '进入控制台' : 'Continue'}
                      </Button>
                    </div>
                  ) : localAuthState === 'checking' ? (
                    <div className="py-8 text-center text-[12.5px] text-[var(--fg-muted)]">
                      {zh ? '正在连接本地节点...' : 'Checking local node...'}
                    </div>
                  ) : (
                    /* Local Node Running -> Auth Required */
                    <form onSubmit={handleLocalLogin} className="space-y-3.5">
                      <div className="flex items-center justify-between">
                        <Badge tone="ok" dot>{zh ? '运行中' : 'Running'}</Badge>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setAuthTab(authTab === 'password' ? 'token' : 'password')}
                            className="cursor-pointer text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
                          >
                            {authTab === 'password' ? (zh ? '令牌 / 免密' : 'Token') : zh ? '账号密码' : 'Password'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void stopLocalNode()}
                            className="cursor-pointer text-[11.5px] text-red-500 hover:underline"
                          >
                            {zh ? '停止' : 'Stop'}
                          </button>
                        </div>
                      </div>

                      {authTab === 'password' ? (
                        <>
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '用户名' : 'Username'}</label>
                            <input
                              type="text"
                              value={username}
                              onChange={(e) => setUsername(e.target.value)}
                              className="nx-input w-full rounded-lg px-3 py-2 text-[13px]"
                              required
                            />
                          </div>
                          <div>
                            <label className="nx-label mb-1 block">{zh ? '密码' : 'Password'}</label>
                            <PasswordInput
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              className="nx-input rounded-lg px-3 py-2 text-[13px]"
                              required
                            />
                          </div>
                        </>
                      ) : (
                        <div>
                          <label className="nx-label mb-1 block">{zh ? '访问令牌' : 'Access Token'}</label>
                          <PasswordInput
                            value={token}
                            onChange={(e) => setToken(e.target.value)}
                            placeholder={zh ? '未设密码可留空' : 'Optional if no password'}
                            className="nx-input nx-mono rounded-lg px-3 py-2 text-[12.5px]"
                          />
                        </div>
                      )}

                      {(error || lastError) && <div className="text-[12px] text-red-500">{error || lastError}</div>}

                      <Button type="submit" variant="primary" disabled={busy} className="h-9 w-full">
                        {busy ? '...' : zh ? '进入控制台' : 'Continue'}
                      </Button>
                    </form>
                  )
                ) : (
                  /* ==================== REMOTE MODE ==================== */
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="nx-subtle inline-flex rounded-md p-0.5 text-[11.5px]">
                        {hostMeta?.hubEnabled && (
                          <button
                            type="button"
                            onClick={() => {
                              setRemoteSub('saved')
                              setError('')
                            }}
                            className={cn(
                              'cursor-pointer rounded px-2.5 py-1 font-medium',
                              remoteSub === 'saved' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                            )}
                          >
                            {zh ? '已保存' : 'Saved'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setRemoteSub('direct')
                            setSessionPromptProfileId(null)
                            setError('')
                          }}
                          className={cn(
                            'cursor-pointer rounded px-2.5 py-1 font-medium',
                            remoteSub === 'direct' ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                          )}
                        >
                          {zh ? '直连地址' : 'Direct'}
                        </button>
                      </div>
                      {remoteSub === 'saved' && hostMeta?.hubEnabled && (
                        <Button size="sm" variant="secondary" onClick={() => openProfileDrawer()}>
                          <Plus className="h-3.5 w-3.5" />
                          {zh ? '新增' : 'Add'}
                        </Button>
                      )}
                    </div>

                    {remoteSub === 'saved' && hostMeta?.hubEnabled ? (
                      profiles.length === 0 ? (
                        <div className="py-6 text-center">
                          <div className="text-[12.5px] text-[var(--fg-muted)]">
                            {zh ? '暂无已保存的远程节点' : 'No saved remote nodes'}
                          </div>
                          <Button size="sm" variant="primary" onClick={() => openProfileDrawer()} className="mt-3">
                            <Plus className="h-3.5 w-3.5" />
                            {zh ? '添加远程节点' : 'Add Node'}
                          </Button>
                        </div>
                      ) : (
                        <div className="max-h-80 space-y-2 overflow-auto">
                          {profiles.map((p) => {
                            const isCurrent = connected && mode === 'hub' && profileId === p.id
                            const isPromptOpen = sessionPromptProfileId === p.id
                            return (
                              <div
                                key={p.id}
                                className={cn(
                                  'nx-subtle space-y-2.5 rounded-xl px-3 py-2.5',
                                  isCurrent && 'border-emerald-500/45',
                                )}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="truncate text-[13px] font-medium">{p.name}</span>
                                      {isCurrent && <Badge tone="ok" dot>{zh ? '已连接' : 'Active'}</Badge>}
                                      {p.authType === 'session' && (
                                        <Badge tone="neutral">{zh ? '账密' : 'Password'}</Badge>
                                      )}
                                      {p.authType === 'bearer' && (
                                        <Badge tone="neutral">{zh ? '令牌' : 'Token'}</Badge>
                                      )}
                                    </div>
                                    <div className="nx-mono truncate text-[11px] text-[var(--fg-muted)]">
                                      {p.baseUrl}
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <Button size="sm" variant="ghost" onClick={() => openProfileDrawer(p)}>
                                      {zh ? '编辑' : 'Edit'}
                                    </Button>
                                    <Button size="sm" variant="ghost" onClick={() => void handleDeleteProfile(p)}>
                                      <Trash2 className="h-3 w-3 text-red-500" />
                                    </Button>
                                    {!isPromptOpen && (
                                      <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleConnectProfile(p)}>
                                        {isCurrent ? (zh ? '进入' : 'Open') : zh ? '连接' : 'Connect'}
                                      </Button>
                                    )}
                                  </div>
                                </div>

                                {isPromptOpen && (
                                  <form
                                    onSubmit={(ev) => void handleSessionProfileLogin(ev, p)}
                                    className="space-y-2 border-t border-[var(--border)] pt-2"
                                  >
                                    <div className="grid grid-cols-2 gap-2">
                                      <input
                                        type="text"
                                        value={sessionUser}
                                        onChange={(e) => {
                                          setSessionUser(e.target.value)
                                          setError('')
                                        }}
                                        placeholder={zh ? '用户名' : 'Username'}
                                        className="nx-input h-8 rounded-lg px-2.5 text-[12px]"
                                        required
                                      />
                                      <PasswordInput
                                        value={sessionPass}
                                        onChange={(e) => {
                                          setSessionPass(e.target.value)
                                          setError('')
                                        }}
                                        placeholder={zh ? '密码' : 'Password'}
                                        className="nx-input h-8 rounded-lg px-2.5 text-[12px]"
                                        autoFocus
                                        required
                                      />
                                    </div>
                                    {error && (
                                      <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11.5px] text-red-500 dark:text-red-400">
                                        {error}
                                      </div>
                                    )}
                                    <div className="flex justify-end gap-1.5">
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => {
                                          setSessionPromptProfileId(null)
                                          setError('')
                                        }}
                                      >
                                        {zh ? '取消' : 'Cancel'}
                                      </Button>
                                      <Button size="sm" variant="primary" type="submit" disabled={busy}>
                                        {busy ? '...' : zh ? '登录并连接' : 'Sign in'}
                                      </Button>
                                    </div>
                                  </form>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )
                    ) : (
                      <ConnectDirectRemoteForm
                        zh={zh}
                        hasHostMeta={Boolean(hostMeta)}
                        busy={busy}
                        remoteUrl={remoteUrl}
                        setRemoteUrl={setRemoteUrl}
                        directAuthMode={directAuthMode}
                        setDirectAuthMode={setDirectAuthMode}
                        username={username}
                        setUsername={setUsername}
                        password={password}
                        setPassword={setPassword}
                        token={token}
                        setToken={setToken}
                        directTlsProbe={directTlsProbe}
                        clearDirectTlsProbe={() => {
                          setDirectFetchFailed(false)
                          setDirectTlsProbe(null)
                        }}
                        directFetchFailed={directFetchFailed}
                        error={error}
                        onSubmit={handleDirectLogin}
                        onTrustAndConnect={(sha) => void runDirectConnect(sha)}
                      />
                    )}

                    {remoteSub === 'saved' && !sessionPromptProfileId && error && (
                      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-[12px] text-red-500 dark:text-red-400">
                        {error}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      <ConnectProfileDrawer
        zh={zh}
        open={drawerOpen}
        editingId={editingId}
        busy={busy}
        pName={pName}
        setPName={setPName}
        pUrl={pUrl}
        setPUrl={setPUrl}
        probing={probing}
        probeRes={probeRes}
        pPinSha={pPinSha}
        setPPinSha={setPPinSha}
        pCaPem={pCaPem}
        setPCaPem={setPCaPem}
        pInsecure={pInsecure}
        setPInsecure={setPInsecure}
        pAuthType={pAuthType}
        setPAuthType={setPAuthType}
        pSecret={pSecret}
        setPSecret={setPSecret}
        pSessionUser={pSessionUser}
        setPSessionUser={setPSessionUser}
        pSessionPass={pSessionPass}
        setPSessionPass={setPSessionPass}
        drawerError={drawerError}
        clearDrawerError={() => setDrawerError('')}
        onClose={() => setDrawerOpen(false)}
        onProbeTLS={() => void handleProbeTLS()}
        onSubmit={handleSaveProfile}
        onSaveOnly={() => void saveProfileCore(false)}
      />
    </div>
  )
}
