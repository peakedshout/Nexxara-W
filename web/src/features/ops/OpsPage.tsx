import React, { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  ExternalLink,
  FileDiff,
  History,
  Languages,
  Moon,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScrollText,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Square,
  Sun,
  Terminal,
  Unplug,
  Wrench,
  X,
} from 'lucide-react'
import { useNavigate } from 'react-router'
import {
  opsApi,
  SSHHostKeyUntrustedError,
  type OpsManagerConfigResponse,
  type OpsProbeInfo,
  type OpsServiceResult,
  type OpsValidationResult,
  type OpsVerifyReport,
  type SSHConnectInput,
  type SSHHostKeyChallenge,
  type SSHHostProfile,
  type SSHSessionSummary,
} from '../../api/opsApi'
import { Badge, Button, HelpTip, PasswordInput } from '../../design-system/primitives'
import { useConnectionStore } from '../../stores/connectionStore'
import { useUIStore } from '../../stores/uiStore'
import { CertsPanel, type CertBindTarget } from './CertsPanel'
import { ClusterRuntimeOpsPanel } from './ClusterRuntimeOpsPanel'
import { ManagerConfigForm, type ManagerSectionKey } from './ManagerConfigForm'
import { OpsModals } from './OpsModals'
import { OpsSavedHostsColumn } from './OpsSavedHostsCard'
import { OpsVerifyReportBanners } from './OpsVerifyReport'
import {
  computeLineDiff,
  parseManagerYAML,
  serializeManagerYAML,
  type ManagerConfigDoc,
} from './managerConfigTypes'

type ViewTab = ManagerSectionKey | 'cluster_runtime' | 'certs' | 'yaml' | 'diff' | 'backups'

const FORM_SECTIONS: { key: ManagerSectionKey; zh: string; en: string }[] = [
  { key: 'general', zh: '基础运行', en: 'General' },
  { key: 'identity', zh: '统一身份 (Identity)', en: 'Node Identity' },
  { key: 'api', zh: '管理接口 (API)', en: 'Management API' },
  { key: 'cluster', zh: '集群联邦 (Cluster)', en: 'Cluster Federation' },
  { key: 'admission', zh: '入网准入 (Admission)', en: 'Admission' },
  { key: 'logger', zh: '日志配置 (Logger)', en: 'Logger' },
]

function normalizeTunnelAddr(listenAddr?: string): string {
  const raw = (listenAddr || '').trim()
  if (!raw) return '127.0.0.1:5202'
  if (raw.startsWith(':')) return `127.0.0.1${raw}`
  if (raw.startsWith('0.0.0.0:')) return `127.0.0.1:${raw.slice('0.0.0.0:'.length)}`
  if (raw.startsWith('[::]:')) return `127.0.0.1:${raw.slice('[::]:'.length)}`
  return raw
}

export function OpsPage() {
  const navigate = useNavigate()
  const { lang, toggleLang, theme, toggleTheme } = useUIStore()
  const zh = lang === 'zh'
  const { hostMeta, connected, connectViaEphemeralTarget } = useConnectionStore()

  // Saved profiles & active sessions
  const [profiles, setProfiles] = useState<SSHHostProfile[]>([])
  const [sessions, setSessions] = useState<SSHSessionSummary[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string>('')
  const [showConnectForm, setShowConnectForm] = useState(true)

  // SSH connect form state
  const [editingProfileId, setEditingProfileId] = useState<string>('')
  const [profileName, setProfileName] = useState('')
  const [saveProfile, setSaveProfile] = useState(false)
  const [host, setHost] = useState('')
  const [port, setPort] = useState(22)
  const [username, setUsername] = useState('root')
  const [authType, setAuthType] = useState<'key' | 'password' | 'agent'>('key')
  const [keySource, setKeySource] = useState<'path' | 'pem'>('path')
  const [privateKeyPath, setPrivateKeyPath] = useState('~/.ssh/id_ed25519')
  const [privateKeyPem, setPrivateKeyPem] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [password, setPassword] = useState('')
  const [useSudo, setUseSudo] = useState(false)
  const [sudoPassword, setSudoPassword] = useState('')
  const [pinnedHostKey, setPinnedHostKey] = useState('')

  // Advanced SSH tunnel / bastion / proxy options
  const [advOpen, setAdvOpen] = useState(false)
  const [connectTimeoutSec, setConnectTimeoutSec] = useState(10)
  const [keepAliveSec, setKeepAliveSec] = useState(30)
  const [serviceName, setServiceName] = useState('nexxara')
  const [configPathOverride, setConfigPathOverride] = useState('')
  const [tunnelRemoteAddr, setTunnelRemoteAddr] = useState('127.0.0.1:5202')
  // Proxy
  const [proxyType, setProxyType] = useState<'none' | 'socks5' | 'http'>('none')
  const [proxyAddr, setProxyAddr] = useState('')
  const [proxyUser, setProxyUser] = useState('')
  const [proxyPass, setProxyPass] = useState('')
  // Jump host
  const [jumpEnable, setJumpEnable] = useState(false)
  const [jumpHost, setJumpHost] = useState('')
  const [jumpPort, setJumpPort] = useState(22)
  const [jumpUser, setJumpUser] = useState('root')
  const [jumpAuthType, setJumpAuthType] = useState<'inherit' | 'key' | 'password' | 'agent'>('inherit')
  const [jumpPassword, setJumpPassword] = useState('')
  const [jumpKeyPath, setJumpKeyPath] = useState('~/.ssh/id_ed25519')
  const [jumpKeyPem, setJumpKeyPem] = useState('')
  const [jumpPassphrase, setJumpPassphrase] = useState('')
  const [jumpPinnedKey, setJumpPinnedKey] = useState('')

  // Connection progress & TOFU challenge
  const [connecting, setConnecting] = useState(false)
  const [connectError, setConnectError] = useState('')
  const [hostKeyChallenge, setHostKeyChallenge] = useState<SSHHostKeyChallenge | null>(null)
  const [pendingConnectProfileId, setPendingConnectProfileId] = useState<string>('')

  // Workbench state for active SSH session
  const [probe, setProbe] = useState<OpsProbeInfo | null>(null)
  const [probeLoading, setProbeLoading] = useState(false)
  const [configPath, setConfigPath] = useState('/etc/nexxara/manager.yaml')
  const [configResp, setConfigResp] = useState<OpsManagerConfigResponse | null>(null)
  const [origRawYaml, setOrigRawYaml] = useState('')
  const [rawYaml, setRawYaml] = useState('')
  const [doc, setDoc] = useState<ManagerConfigDoc | null>(null)
  const [yamlParseErr, setYamlParseErr] = useState('')
  const [activeTab, setActiveTab] = useState<ViewTab>('general')

  const [actionBusy, setActionBusy] = useState(false)
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err' | 'warn'; text: string } | null>(null)
  const [validation, setValidation] = useState<OpsValidationResult | null>(null)
  const [verifyReport, setVerifyReport] = useState<OpsVerifyReport | null>(null)
  const [certTarget, setCertTarget] = useState<CertBindTarget>('api')
  const [serviceResult, setServiceResult] = useState<OpsServiceResult | null>(null)
  const [logsModal, setLogsModal] = useState<string | null>(null)

  // SSH Tunnel modal state
  const [tunnelOpen, setTunnelOpen] = useState(false)
  const [tunnelAddrInput, setTunnelAddrInput] = useState('127.0.0.1:5202')
  const [tunnelScheme, setTunnelScheme] = useState<'http' | 'https'>('http')
  const [tunnelAuthMode, setTunnelAuthMode] = useState<'password' | 'token' | 'none'>('password')
  const [tunnelUser, setTunnelUser] = useState('admin')
  const [tunnelPass, setTunnelPass] = useState('')
  const [tunnelToken, setTunnelToken] = useState('')
  const [tunnelInsecureTls, setTunnelInsecureTls] = useState(true)
  const [tunnelBusy, setTunnelBusy] = useState(false)
  const [tunnelErr, setTunnelErr] = useState('')

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId],
  )
  const isDirty = rawYaml !== origRawYaml
  const diffLines = useMemo(() => computeLineDiff(origRawYaml, rawYaml), [origRawYaml, rawYaml])

  const refreshLists = async () => {
    try {
      const [profs, sess] = await Promise.all([
        opsApi.listProfiles().catch(() => []),
        opsApi.listSessions().catch(() => []),
      ])
      setProfiles(profs)
      setSessions(sess)
      if (!activeSessionId && sess.length > 0) {
        setActiveSessionId(sess[0].id)
        setShowConnectForm(false)
      }
    } catch {
      // ignore if BFF unavailable
    }
  }

  useEffect(() => {
    void refreshLists()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadSessionWorkspace = async (sess: SSHSessionSummary, overrideCfgPath?: string) => {
    setProbeLoading(true)
    setBanner(null)
    setValidation(null)
    setVerifyReport(null)
    setServiceResult(null)
    try {
      const info = await opsApi.probe(sess.id, {
        service: sess.serviceName,
        configPath: overrideCfgPath || sess.configPath || undefined,
      })
      setProbe(info)
      const targetPath = overrideCfgPath || info.detectedConfig || '/etc/nexxara/manager.yaml'
      setConfigPath(targetPath)
      const cfg = await opsApi.readManagerConfig(sess.id, targetPath)
      setConfigResp(cfg)
      setOrigRawYaml(cfg.rawYaml)
      setRawYaml(cfg.rawYaml)
      const parsed = parseManagerYAML(cfg.rawYaml)
      setDoc(parsed.doc)
      setYamlParseErr(parsed.error)
      if (parsed.doc?.api) {
        setTunnelAddrInput(normalizeTunnelAddr(parsed.doc.api.listenAddr))
        setTunnelScheme(parsed.doc.api.tls ? 'https' : 'http')
        if (parsed.doc.api.username) setTunnelUser(parsed.doc.api.username)
        if (!parsed.doc.api.username && !parsed.doc.api.password && !parsed.doc.api.bearerToken) {
          setTunnelAuthMode('none')
        }
      } else if (sess.tunnelRemoteAddr) {
        setTunnelAddrInput(sess.tunnelRemoteAddr)
      }
    } catch (e) {
      setBanner({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setProbeLoading(false)
    }
  }

  useEffect(() => {
    if (activeSession && !showConnectForm) {
      void loadSessionWorkspace(activeSession)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId, showConnectForm])

  const buildConnectPayload = (overrides?: Partial<SSHConnectInput>): SSHConnectInput => ({
    name: profileName.trim() || `${username.trim() || 'root'}@${host.trim()}`,
    host: host.trim(),
    port: Number(port) || 22,
    username: username.trim() || 'root',
    authType,
    ...(authType === 'password' ? { password } : {}),
    ...(authType === 'key' && keySource === 'path' ? { privateKeyPath: privateKeyPath.trim(), passphrase: passphrase || undefined } : {}),
    ...(authType === 'key' && keySource === 'pem' ? { privateKeyPem: privateKeyPem.trim(), passphrase: passphrase || undefined } : {}),
    useSudo: username.trim() !== 'root' ? useSudo : false,
    ...(useSudo && sudoPassword ? { sudoPassword } : {}),
    ...(pinnedHostKey.trim() ? { pinnedHostKey: pinnedHostKey.trim() } : {}),
    connectTimeoutSec: Number(connectTimeoutSec) || 10,
    keepAliveSec: Number(keepAliveSec) || 0,
    serviceName: serviceName.trim() || 'nexxara',
    ...(configPathOverride.trim() ? { configPath: configPathOverride.trim() } : {}),
    ...(tunnelRemoteAddr.trim() ? { tunnelRemoteAddr: tunnelRemoteAddr.trim() } : {}),
    ...(proxyType !== 'none' && proxyAddr.trim()
      ? { proxy: { type: proxyType, address: proxyAddr.trim(), username: proxyUser.trim() || undefined, password: proxyPass || undefined } }
      : {}),
    ...(jumpEnable && jumpHost.trim()
      ? {
          jumpHost: {
            enable: true,
            host: jumpHost.trim(),
            port: Number(jumpPort) || 22,
            username: jumpUser.trim() || username.trim() || 'root',
            authType: jumpAuthType,
            ...(jumpAuthType === 'password' ? { password: jumpPassword } : {}),
            ...(jumpAuthType === 'key' ? { privateKeyPath: jumpKeyPath.trim() || undefined, privateKeyPem: jumpKeyPem.trim() || undefined, passphrase: jumpPassphrase || undefined } : {}),
            ...(jumpPinnedKey.trim() ? { pinnedHostKey: jumpPinnedKey.trim() } : {}),
          },
        }
      : {}),
    ...overrides,
  })

  const populateFormFromProfile = (p: SSHHostProfile) => {
    setEditingProfileId(p.id)
    setProfileName(p.name)
    setSaveProfile(true)
    setHost(p.host)
    setPort(p.port || 22)
    setUsername(p.username || 'root')
    setAuthType(p.authType || 'key')
    setKeySource(p.hasPrivateKey && !p.privateKeyPath ? 'pem' : 'path')
    setPrivateKeyPath(p.privateKeyPath || '~/.ssh/id_ed25519')
    setPrivateKeyPem('')
    setPassphrase('')
    setPassword('')
    setUseSudo(!!p.useSudo)
    setSudoPassword('')
    setPinnedHostKey(p.pinnedHostKey || '')
    setConnectTimeoutSec(p.connectTimeoutSec || 10)
    setKeepAliveSec(p.keepAliveSec ?? 30)
    setServiceName(p.serviceName || 'nexxara')
    setConfigPathOverride(p.configPath || '')
    setTunnelRemoteAddr(p.tunnelRemoteAddr || '127.0.0.1:5202')
    if (p.proxy && p.proxy.type && p.proxy.type !== 'none') {
      setProxyType(p.proxy.type)
      setProxyAddr(p.proxy.address || '')
      setProxyUser(p.proxy.username || '')
      setProxyPass('')
      setAdvOpen(true)
    } else {
      setProxyType('none')
      setProxyAddr('')
    }
    if (p.jumpHost && p.jumpHost.enable) {
      setJumpEnable(true)
      setJumpHost(p.jumpHost.host || '')
      setJumpPort(p.jumpHost.port || 22)
      setJumpUser(p.jumpHost.username || 'root')
      setJumpAuthType(p.jumpHost.authType || 'inherit')
      setJumpKeyPath(p.jumpHost.privateKeyPath || '~/.ssh/id_ed25519')
      setJumpPinnedKey(p.jumpHost.pinnedHostKey || '')
      setAdvOpen(true)
    } else {
      setJumpEnable(false)
      setJumpHost('')
    }
    setConnectError('')
    setHostKeyChallenge(null)
    setShowConnectForm(true)
  }

  const executeConnect = async (input: SSHConnectInput, profileId?: string) => {
    setConnecting(true)
    setConnectError('')
    setHostKeyChallenge(null)
    try {
      let targetProfileId = profileId || ''
      if (saveProfile && Object.keys(input).length > 0) {
        if (editingProfileId) {
          const saved = await opsApi.updateProfile(editingProfileId, input)
          targetProfileId = saved.id
        } else if (!targetProfileId) {
          const saved = await opsApi.createProfile(input)
          targetProfileId = saved.id
          setEditingProfileId(saved.id)
        }
      }
      const sess = await opsApi.connectSession(
        targetProfileId ? { ...input, profileId: targetProfileId } : input,
      )
      await refreshLists()
      setActiveSessionId(sess.id)
      setShowConnectForm(false)
      setPendingConnectProfileId('')
    } catch (err) {
      if (err instanceof SSHHostKeyUntrustedError) {
        setHostKeyChallenge(err.challenge)
        setPendingConnectProfileId(profileId || '')
      } else {
        setConnectError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setConnecting(false)
    }
  }

  const handleSubmitConnect = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!host.trim()) {
      setConnectError(zh ? '请填写目标主机地址 (Host / IP)' : 'Host / IP is required')
      return
    }
    if (!username.trim()) {
      setConnectError(zh ? '请填写 SSH 用户名' : 'SSH username is required')
      return
    }
    setPendingConnectProfileId('')
    await executeConnect(buildConnectPayload(), editingProfileId || undefined)
  }

  const handleTrustHostKeyAndRetry = async () => {
    if (!hostKeyChallenge) return
    const fp = hostKeyChallenge.fingerprint
    if (hostKeyChallenge.target === 'jump') {
      setJumpPinnedKey(fp)
      if (pendingConnectProfileId) {
        await executeConnect({ jumpHost: { pinnedHostKey: fp } }, pendingConnectProfileId)
      } else {
        const payload = buildConnectPayload()
        if (payload.jumpHost) payload.jumpHost.pinnedHostKey = fp
        await executeConnect(payload, editingProfileId || undefined)
      }
    } else {
      setPinnedHostKey(fp)
      if (pendingConnectProfileId) {
        await executeConnect({ pinnedHostKey: fp }, pendingConnectProfileId)
      } else {
        await executeConnect(buildConnectPayload({ pinnedHostKey: fp }), editingProfileId || undefined)
      }
    }
  }

  const handleQuickConnectSaved = async (p: SSHHostProfile) => {
    setPendingConnectProfileId(p.id)
    await executeConnect({}, p.id)
  }

  const handleDeleteSaved = async (id: string) => {
    await opsApi.deleteProfile(id)
    if (editingProfileId === id) setEditingProfileId('')
    await refreshLists()
  }

  const resetWorkspaceState = () => {
    setProbe(null)
    setConfigResp(null)
    setRawYaml('')
    setOrigRawYaml('')
    setDoc(null)
    setYamlParseErr('')
    setValidation(null)
    setVerifyReport(null)
    setServiceResult(null)
    setBanner(null)
  }

  const handleDisconnect = async (id: string) => {
    await opsApi.disconnectSession(id).catch(() => {})
    const remaining = sessions.filter((s) => s.id !== id)
    setSessions(remaining)
    if (activeSessionId === id) {
      const nextId = remaining[0]?.id || ''
      setActiveSessionId(nextId)
      if (remaining.length === 0) {
        resetWorkspaceState()
        setShowConnectForm(true)
      }
    }
  }

  const handleDisconnectAllAndExit = async () => {
    const ids = sessions.map((s) => s.id)
    await Promise.all(ids.map((id) => opsApi.disconnectSession(id).catch(() => {})))
    setSessions([])
    setActiveSessionId('')
    resetWorkspaceState()
    setShowConnectForm(true)
    navigate(connected ? '/dashboard' : '/connect')
  }

  const handleFormDocChange = (nextDoc: ManagerConfigDoc) => {
    setDoc(nextDoc)
    setRawYaml(serializeManagerYAML(nextDoc))
    setYamlParseErr('')
  }

  const handleRawYamlChange = (nextRaw: string) => {
    setRawYaml(nextRaw)
    const parsed = parseManagerYAML(nextRaw)
    setDoc(parsed.doc)
    setYamlParseErr(parsed.error)
  }

  const handleValidate = async () => {
    if (!activeSession) return
    setActionBusy(true)
    setBanner(null)
    try {
      const res = await opsApi.validateManagerConfig(activeSession.id, rawYaml, configPath)
      setValidation(res)
      setBanner({
        tone: res.ok ? 'ok' : 'err',
        text: res.ok
          ? zh
            ? `配置校验通过${res.remoteRan ? '（已通过远端 nexxara config check）' : '（本地 Schema 校验）'}`
            : `Validation passed${res.remoteRan ? ' (remote nexxara config check OK)' : ''}`
          : zh
            ? '配置校验发现错误，请查看下方详情'
            : 'Validation found errors — see details below',
      })
    } catch (e) {
      setBanner({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleSave = async () => {
    if (!activeSession) return
    setActionBusy(true)
    setBanner(null)
    try {
      const res = await opsApi.saveManagerConfig(activeSession.id, {
        path: configPath,
        rawYaml,
        expectedEtag: configResp?.exists ? configResp.etag : undefined,
        createBackup: true,
      })
      setOrigRawYaml(rawYaml)
      setConfigResp((prev) => ({
        configPath: res.configPath,
        exists: true,
        etag: res.etag,
        rawYaml,
        config: doc,
        clusterRuntime: prev?.clusterRuntime,
        backups: res.backups || prev?.backups || [],
      }))
      setProbe((prev) => (prev ? { ...prev, configExists: true, backups: res.backups || prev.backups } : prev))
      setBanner({
        tone: 'ok',
        text: zh
          ? `已保存 ${res.configPath}${res.backupPath ? `（已自动备份 ${res.backupPath.split('/').pop()}）` : ''}；重启服务后生效`
          : `Saved ${res.configPath}. Restart service to apply.`,
      })
    } catch (e) {
      setBanner({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleRestoreBackup = async (backupPath: string) => {
    if (!activeSession) return
    setActionBusy(true)
    setBanner(null)
    try {
      const resp = await opsApi.restoreBackup(activeSession.id, configPath, backupPath)
      setConfigResp(resp)
      setOrigRawYaml(resp.rawYaml)
      setRawYaml(resp.rawYaml)
      const parsed = parseManagerYAML(resp.rawYaml)
      setDoc(parsed.doc)
      setYamlParseErr(parsed.error)
      setBanner({
        tone: 'ok',
        text: zh ? `已回滚至 ${backupPath.split('/').pop()}，请重启服务使其生效` : `Restored ${backupPath}. Restart service to apply.`,
      })
    } catch (e) {
      setBanner({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleServiceAction = async (action: 'status' | 'start' | 'stop' | 'restart') => {
    if (!activeSession) return
    setActionBusy(true)
    setBanner(null)
    try {
      const res = await opsApi.serviceAction(activeSession.id, action, probe?.serviceName || activeSession.serviceName)
      setServiceResult(res)
      setProbe((prev) => (prev ? { ...prev, serviceActive: res.serviceActive } : prev))
      setBanner({
        tone: res.ok ? 'ok' : 'err',
        text: res.ok
          ? zh
            ? `服务 ${res.serviceName} 执行 ${action} 成功（当前状态：${res.serviceActive}）`
            : `Service ${res.serviceName} ${action} succeeded (${res.serviceActive})`
          : zh
            ? `服务 ${res.serviceName} 执行 ${action} 异常（当前状态：${res.serviceActive}），可查看日志或回滚备份`
            : `Service ${res.serviceName} ${action} failed (${res.serviceActive})`,
      })
    } catch (e) {
      setBanner({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleViewLogs = async () => {
    if (!activeSession) return
    setActionBusy(true)
    try {
      const text = await opsApi.serviceLogs(activeSession.id, {
        service: probe?.serviceName || activeSession.serviceName,
        lines: 80,
      })
      setLogsModal(text || (zh ? '暂无日志输出' : 'No log output'))
    } catch (e) {
      setBanner({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleVerifyEffective = async () => {
    if (!activeSession) return
    setActionBusy(true)
    setBanner(null)
    try {
      const rep = await opsApi.verifyEffective(activeSession.id, {
        serviceName: probe?.serviceName || activeSession.serviceName,
        configPath,
      })
      setVerifyReport(rep)
      setBanner({
        tone: rep.failed > 0 ? 'err' : rep.warnings > 0 ? 'warn' : 'ok',
        text:
          rep.failed > 0
            ? zh
              ? `生效检测发现 ${rep.failed} 项异常、${rep.warnings} 项提醒，请查看下方清单`
              : `Verification: ${rep.failed} failed, ${rep.warnings} warnings`
            : rep.warnings > 0
              ? zh
                ? `核心运行正常，但有 ${rep.warnings} 项提醒（例如配置尚未重启生效）`
                : `Verification passed with ${rep.warnings} warning(s)`
              : zh
                ? `全部 ${rep.passed} 项生效检测通过，配置已在远端正常运行`
                : `All ${rep.passed} live effectiveness checks passed`,
      })
    } catch (e) {
      setBanner({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleOpenControlPlaneViaTunnel = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeSession) return
    setTunnelBusy(true)
    setTunnelErr('')
    try {
      const prof = await opsApi.createTunnelTarget(activeSession.id, {
        remoteAddr: tunnelAddrInput.trim() || '127.0.0.1:5202',
        scheme: tunnelScheme,
        authType: tunnelAuthMode === 'password' ? 'session' : tunnelAuthMode === 'token' ? 'bearer' : 'none',
        authSecret: tunnelAuthMode === 'token' ? tunnelToken.trim() : undefined,
        tls: tunnelScheme === 'https' && tunnelInsecureTls ? { insecureSkipVerify: true } : undefined,
      })
      await connectViaEphemeralTarget(prof.id, prof.baseUrl || tunnelAddrInput, {
        username: tunnelAuthMode === 'password' ? tunnelUser : undefined,
        password: tunnelAuthMode === 'password' ? tunnelPass : undefined,
        token: tunnelAuthMode === 'token' ? tunnelToken : undefined,
      })
      setTunnelOpen(false)
      navigate('/dashboard')
    } catch (err) {
      setTunnelErr(err instanceof Error ? err.message : String(err))
    } finally {
      setTunnelBusy(false)
    }
  }

  if (hostMeta === null) {
    return (
      <div className="nx-bg flex h-screen w-screen items-center justify-center overflow-y-auto p-6">
        <div className="nx-card max-w-md space-y-3 rounded-2xl p-6 text-center">
          <Wrench className="mx-auto h-7 w-7 text-[var(--fg-muted)]" />
          <h1 className="text-[16px] font-semibold">{zh ? 'SSH 运维模式需要 Nexxara-W 后端' : 'SSH Ops Mode requires Nexxara-W BFF'}</h1>
          <p className="text-[12.5px] text-[var(--fg-muted)]">
            {zh ? '浏览器无法直接发起 SSH TCP 连接，请通过单二进制 ./bin/nexxara-w 启动访问。' : 'Browsers cannot open raw SSH TCP sockets; run the nexxara-w single binary.'}
          </p>
          <Button onClick={() => navigate('/connect')}>{zh ? '返回连接页' : 'Back to Connect'}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="nx-bg flex h-screen w-screen flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="z-20 flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2 sm:px-6">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent-bg)] text-[var(--accent-fg)]">
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M5 19V5l14 14V5" />
            </svg>
          </div>
          {connected ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => navigate('/dashboard')}>
                <ArrowLeft className="h-3.5 w-3.5" />
                {zh ? '返回控制面' : 'Dashboard'}
              </Button>
              <span className="h-3.5 w-px bg-[var(--border)]" />
              <Button size="sm" variant="ghost" onClick={() => navigate('/connect')}>
                {zh ? '连接页' : 'Connect'}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => navigate('/connect')}>
              <ArrowLeft className="h-3.5 w-3.5" />
              {zh ? '返回连接页' : 'Connect'}
            </Button>
          )}
          <div className="h-4 w-px bg-[var(--border)]" />
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4" />
            <span className="text-[14px] font-semibold tracking-tight">
              {zh ? 'SSH 运维模式' : 'SSH Ops Mode'}
            </span>
            <HelpTip term="ssh_ops_mode" size="xs" />
            <Badge tone="info">manager.yaml</Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Active SSH session switcher with inline close */}
          {sessions.map((s) => {
            const isActive = !showConnectForm && activeSessionId === s.id
            return (
              <div
                key={s.id}
                className={`inline-flex items-center rounded-lg border text-[12px] transition ${
                  isActive
                    ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--bg)]'
                    : 'border-[var(--border)] text-[var(--fg-muted)] hover:border-[var(--fg-muted)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveSessionId(s.id)
                    setShowConnectForm(false)
                  }}
                  className="flex cursor-pointer items-center gap-1.5 py-1 pl-2.5 pr-1.5"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <span className="nx-mono">{s.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisconnect(s.id)}
                  title={zh ? `断开 ${s.name}` : `Disconnect ${s.name}`}
                  aria-label={zh ? `断开 ${s.name}` : `Disconnect ${s.name}`}
                  className={`mr-1 cursor-pointer rounded p-0.5 transition ${
                    isActive
                      ? 'hover:bg-[var(--bg)]/15'
                      : 'hover:bg-[var(--elevated)] hover:text-[var(--danger)]'
                  }`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )
          })}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setEditingProfileId('')
              setShowConnectForm(true)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            {zh ? '连接机器' : 'New SSH'}
          </Button>
          {sessions.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void handleDisconnectAllAndExit()}
              title={zh ? '断开所有 SSH 会话并退出运维模式' : 'Disconnect all SSH sessions and exit Ops Mode'}
              className="text-[var(--danger)] hover:text-[var(--danger)]"
            >
              <Unplug className="h-3.5 w-3.5" />
              {zh ? '断开并退出' : 'Disconnect & Exit'}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={toggleLang} aria-label={zh ? '切换语言' : 'Toggle language'}>
            <Languages className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <div data-ops-scroll className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <main className="mx-auto w-full max-w-[1380px] p-4 pb-16 sm:p-6">
        {showConnectForm || !activeSession ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <OpsSavedHostsColumn
              zh={zh}
              profiles={profiles}
              connecting={connecting}
              onQuickConnect={(p) => void handleQuickConnectSaved(p)}
              onEdit={populateFormFromProfile}
              onDelete={(id) => void handleDeleteSaved(id)}
            />

            {/* Right: SSH Connection & Tunnel Config Form */}
            <form onSubmit={handleSubmitConnect} noValidate className="nx-card space-y-5 rounded-2xl p-5 sm:p-6 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold">
                    {editingProfileId
                      ? zh
                        ? '编辑并连接 SSH 主机'
                        : 'Edit & Connect SSH Host'
                      : zh
                        ? 'SSH 连接远程节点机器'
                        : 'Connect Remote Machine via SSH'}
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
                    {zh ? '支持私钥/密码/Agent、sudo 提权、跳板机、SOCKS5/HTTP 代理与 SSH 隧道。' : 'Supports key/password/agent, sudo, jump host, SOCKS5/HTTP proxy & SSH tunnel.'}
                  </p>
                </div>
                {editingProfileId && (
                  <Button size="sm" variant="ghost" onClick={() => setEditingProfileId('')}>
                    {zh ? '切换为新建' : 'New Host'}
                  </Button>
                )}
              </div>

              {/* Host / Port / User */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-6">
                  <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">{zh ? '主机地址 (Host / IP)' : 'Host / IP'}</label>
                  <input
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="198.51.100.10"
                    className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[13px]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">{zh ? '端口' : 'Port'}</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(Number(e.target.value))}
                    className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[13px]"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">{zh ? '用户名' : 'Username'}</label>
                  <input
                    required
                    autoComplete="off"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value)
                      if (e.target.value.trim() !== 'root' && e.target.value.trim() !== '') setUseSudo(true)
                    }}
                    placeholder="root"
                    className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[13px]"
                  />
                </div>
              </div>

              {/* Auth Mode Tabs */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11.5px] text-[var(--fg-muted)]">{zh ? '认证方式' : 'Auth Method'}</span>
                  <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5">
                    {(
                      [
                        ['key', zh ? 'SSH 私钥' : 'Private Key'],
                        ['password', zh ? '密码' : 'Password'],
                        ['agent', 'SSH Agent'],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setAuthType(k)}
                        className={`rounded-md px-3 py-1 text-[12px] transition ${
                          authType === k ? 'bg-[var(--fg)] text-[var(--bg)] font-medium' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {authType === 'key' && (
                  <div className="nx-subtle space-y-3 rounded-xl p-3.5">
                    <div className="flex items-center gap-3 text-[12px]">
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input type="radio" checked={keySource === 'path'} onChange={() => setKeySource('path')} />
                        <span>{zh ? '本机私钥路径' : 'Local Key File'}</span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input type="radio" checked={keySource === 'pem'} onChange={() => setKeySource('pem')} />
                        <span>{zh ? '直接粘贴私钥 PEM' : 'Paste PEM'}</span>
                      </label>
                    </div>
                    {keySource === 'path' ? (
                      <input
                        value={privateKeyPath}
                        onChange={(e) => setPrivateKeyPath(e.target.value)}
                        placeholder="~/.ssh/id_ed25519"
                        className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12.5px]"
                      />
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--fg-muted)]">
                          <span>{zh ? '支持 OpenSSH / RSA / ECDSA / Ed25519 PEM（仅内存传输）' : 'OpenSSH / RSA / ECDSA / Ed25519 PEM'}</span>
                          <label className="cursor-pointer rounded-md border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--fg)] hover:border-[var(--fg-muted)]">
                            {zh ? '选择私钥文件' : 'Load Key File'}
                            <input
                              type="file"
                              className="hidden"
                              onChange={async (e) => {
                                const f = e.target.files?.[0]
                                if (f) setPrivateKeyPem(await f.text())
                                e.target.value = ''
                              }}
                            />
                          </label>
                        </div>
                        <textarea
                          rows={4}
                          value={privateKeyPem}
                          onChange={(e) => setPrivateKeyPem(e.target.value)}
                          placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                          className="nx-input nx-mono w-full rounded-lg px-3 py-2 text-[12px]"
                        />
                      </div>
                    )}
                    <PasswordInput
                      autoComplete="new-password"
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      placeholder={zh ? '私钥口令 Passphrase（无口令可留空）' : 'Key passphrase (optional)'}
                      className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]"
                    />
                  </div>
                )}

                {authType === 'password' && (
                  <PasswordInput
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={editingProfileId ? (zh ? '留空沿用已保存密码' : 'Leave blank to keep saved') : zh ? '输入 SSH 登录密码' : 'SSH password'}
                    className="nx-input w-full rounded-lg px-3 py-2 text-[13px]"
                  />
                )}

                {authType === 'agent' && (
                  <p className="nx-subtle rounded-lg px-3 py-2 text-[12px] text-[var(--fg-muted)]">
                    {zh ? '将使用当前运行 Nexxara-W 进程的环境变量 SSH_AUTH_SOCK。' : 'Uses SSH_AUTH_SOCK from the local Nexxara-W process environment.'}
                  </p>
                )}
              </div>

              {/* Sudo Elevation (when non-root) */}
              {username.trim() !== 'root' && (
                <div className="nx-subtle space-y-2.5 rounded-xl p-3.5">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-[12.5px]">
                    <span>{zh ? '使用 sudo 提权读写 /etc/nexxara/manager.yaml 与重启服务' : 'Use sudo for privileged config write & systemctl'}</span>
                    <input type="checkbox" checked={useSudo} onChange={(e) => setUseSudo(e.target.checked)} className="h-4 w-4 accent-[var(--fg)]" />
                  </label>
                  {useSudo && (
                    <PasswordInput
                      autoComplete="new-password"
                      value={sudoPassword}
                      onChange={(e) => setSudoPassword(e.target.value)}
                      placeholder={zh ? 'sudo 密码（若远端已配置 NOPASSWD 可留空）' : 'sudo password (optional if NOPASSWD)'}
                      className="nx-input w-full rounded-lg px-3 py-2 text-[12.5px]"
                    />
                  )}
                </div>
              )}

              {/* Collapsible Advanced Tunnel / JumpHost / Proxy / Service Options */}
              <div className="rounded-xl border border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setAdvOpen(!advOpen)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--fg-muted)] hover:text-[var(--fg)]"
                >
                  <span>{zh ? '隧道与高级选项（跳板机 / 代理 / 保活 / 自定义服务与路径）' : 'Tunnel & Advanced (Jump Host / Proxy / KeepAlive / Service & Path)'}</span>
                  {advOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
                {advOpen && (
                  <div className="space-y-4 border-t border-[var(--border)] p-3.5">
                    {/* Proxy */}
                    <div className="space-y-2">
                      <div className="text-[12px] font-medium">{zh ? '出站代理（连接海外 VPS 可选）' : 'Outbound Proxy'}</div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                        <select value={proxyType} onChange={(e) => setProxyType(e.target.value as 'none' | 'socks5' | 'http')} className="nx-input rounded-lg px-2.5 py-1.5 text-[12px] sm:col-span-3">
                          <option value="none">{zh ? '不使用代理' : 'Direct'}</option>
                          <option value="socks5">SOCKS5</option>
                          <option value="http">HTTP CONNECT</option>
                        </select>
                        {proxyType !== 'none' && (
                          <>
                            <input value={proxyAddr} onChange={(e) => setProxyAddr(e.target.value)} placeholder="127.0.0.1:10808" className="nx-input nx-mono rounded-lg px-2.5 py-1.5 text-[12px] sm:col-span-4" />
                            <input value={proxyUser} onChange={(e) => setProxyUser(e.target.value)} placeholder={zh ? '代理用户(可选)' : 'User'} className="nx-input rounded-lg px-2.5 py-1.5 text-[12px] sm:col-span-2" />
                            <div className="sm:col-span-3">
                              <PasswordInput value={proxyPass} onChange={(e) => setProxyPass(e.target.value)} placeholder={zh ? '密码(可选)' : 'Pass'} className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]" />
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Jump Host */}
                    <div className="space-y-2.5">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] font-medium">
                        <input type="checkbox" checked={jumpEnable} onChange={(e) => setJumpEnable(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--fg)]" />
                        <span>{zh ? '通过跳板机中转 (ProxyJump / Bastion)' : 'Use Jump Host (ProxyJump)'}</span>
                      </label>
                      {jumpEnable && (
                        <div className="nx-subtle space-y-2.5 rounded-lg p-3">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                            <input value={jumpHost} onChange={(e) => setJumpHost(e.target.value)} placeholder="bastion.example.com" className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-5" />
                            <input type="number" value={jumpPort} onChange={(e) => setJumpPort(Number(e.target.value))} placeholder="22" className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-2" />
                            <input value={jumpUser} onChange={(e) => setJumpUser(e.target.value)} placeholder="root" className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3" />
                            <select value={jumpAuthType} onChange={(e) => setJumpAuthType(e.target.value as 'inherit' | 'key' | 'password' | 'agent')} className="nx-input rounded-md px-2 py-1.5 text-[12px] sm:col-span-2">
                              <option value="inherit">{zh ? '同主认证' : 'Inherit'}</option>
                              <option value="key">Key</option>
                              <option value="password">Pass</option>
                              <option value="agent">Agent</option>
                            </select>
                          </div>
                          {jumpAuthType === 'password' && (
                            <PasswordInput value={jumpPassword} onChange={(e) => setJumpPassword(e.target.value)} placeholder={zh ? '跳板机密码' : 'Jump password'} className="nx-input w-full rounded-md px-2.5 py-1.5 text-[12px]" />
                          )}
                          {jumpAuthType === 'key' && (
                            <div className="space-y-2">
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <input value={jumpKeyPath} onChange={(e) => setJumpKeyPath(e.target.value)} placeholder="~/.ssh/id_ed25519" className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px]" />
                                <PasswordInput value={jumpPassphrase} onChange={(e) => setJumpPassphrase(e.target.value)} placeholder="Passphrase" className="nx-input w-full rounded-md px-2.5 py-1.5 text-[12px]" />
                              </div>
                              <textarea
                                rows={2}
                                value={jumpKeyPem}
                                onChange={(e) => setJumpKeyPem(e.target.value)}
                                placeholder={zh ? '或直接粘贴跳板机私钥 PEM（留空则读取上方路径）' : 'Or paste Jump Host private key PEM (optional)'}
                                className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                              />
                            </div>
                          )}
                          <input value={jumpPinnedKey} onChange={(e) => setJumpPinnedKey(e.target.value)} placeholder={zh ? '跳板机 HostKey 指纹（首次自动引导确认）' : 'Jump HostKey SHA256 (auto TOFU)'} className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]" />
                        </div>
                      )}
                    </div>

                    {/* Timeouts, Service, Paths, Pinned HostKey */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">{zh ? '连接超时 (秒)' : 'Timeout (s)'}</label>
                        <input type="number" min={3} max={120} value={connectTimeoutSec} onChange={(e) => setConnectTimeoutSec(Number(e.target.value))} className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">{zh ? 'KeepAlive 心跳 (秒)' : 'KeepAlive (s)'}</label>
                        <input type="number" min={0} max={300} value={keepAliveSec} onChange={(e) => setKeepAliveSec(Number(e.target.value))} className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">{zh ? 'Systemd 服务名' : 'Systemd Service'}</label>
                        <input value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder="nexxara" className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">{zh ? 'manager.yaml 路径（留空自动探测）' : 'Config Path (auto)'}</label>
                        <input value={configPathOverride} onChange={(e) => setConfigPathOverride(e.target.value)} placeholder="/etc/nexxara/manager.yaml" className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">{zh ? '隧道目标控制面地址' : 'Tunnel Remote Addr'}</label>
                        <input value={tunnelRemoteAddr} onChange={(e) => setTunnelRemoteAddr(e.target.value)} placeholder="127.0.0.1:5202" className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]" />
                      </div>
                      <div>
                        <label className="mb-1 flex items-center gap-1 text-[11px] text-[var(--fg-muted)]">
                          <span>{zh ? '固定 HostKey 指纹 (SHA256)' : 'Pinned HostKey'}</span>
                          <HelpTip term="ssh_tofu" size="xs" />
                        </label>
                        <input value={pinnedHostKey} onChange={(e) => setPinnedHostKey(e.target.value)} placeholder="SHA256:..." className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[11.5px]" />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Save profile option */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px]">
                  <input type="checkbox" checked={saveProfile} onChange={(e) => setSaveProfile(e.target.checked)} className="h-4 w-4 accent-[var(--fg)]" />
                  <span>{zh ? '保存到本地加密主机簿' : 'Save to encrypted host vault'}</span>
                </label>
                {saveProfile && (
                  <input
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    placeholder={zh ? '主机别名（如 HK-Seed-01）' : 'Host alias (e.g. HK-Seed-01)'}
                    className="nx-input rounded-lg px-3 py-1.5 text-[12.5px] sm:w-64"
                  />
                )}
              </div>

              {/* TOFU Host Key Confirmation Banner */}
              {hostKeyChallenge && (
                <div className="rounded-xl border border-[var(--warn)]/60 bg-[var(--warn)]/10 p-4 text-[12.5px]">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn)]" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="font-semibold">
                        {hostKeyChallenge.expected
                          ? zh
                            ? '警告：SSH 主机指纹与已固定值不一致！'
                            : 'WARNING: SSH Host Key Mismatch!'
                          : zh
                            ? `首次连接确认 ${hostKeyChallenge.target === 'jump' ? '跳板机' : '目标主机'} SSH 指纹 (TOFU)`
                            : `Verify ${hostKeyChallenge.target} SSH Host Key Fingerprint (TOFU)`}
                      </div>
                      <div className="nx-mono space-y-0.5 break-all text-[11.5px] text-[var(--fg-muted)]">
                        <div>Address: {hostKeyChallenge.address}</div>
                        <div>Type: {hostKeyChallenge.keyType}</div>
                        <div className="text-[var(--fg)]">Fingerprint: {hostKeyChallenge.fingerprint}</div>
                        {hostKeyChallenge.expected && <div>Expected: {hostKeyChallenge.expected}</div>}
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button size="sm" variant="primary" disabled={connecting} onClick={() => void handleTrustHostKeyAndRetry()}>
                          {zh ? '信任此指纹并继续连接' : 'Trust Fingerprint & Connect'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setHostKeyChallenge(null)}>
                          {zh ? '取消' : 'Cancel'}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {connectError && (
                <div className="space-y-1.5 rounded-xl border border-[var(--danger)]/50 bg-[var(--danger)]/10 px-3.5 py-3 text-[12.5px] text-[var(--danger)]">
                  <div className="nx-mono break-all">{connectError}</div>
                  {connectError.includes('unable to authenticate') && (
                    <div className="text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                      {zh ? (
                        <>
                          握手与主机指纹已通过，但远端 <code className="nx-mono">sshd</code> 拒绝了认证。常见原因：
                          ① 用户名或密码有误（点密码框右侧眼睛核对）；
                          ② 服务器默认禁用 <code className="nx-mono">root</code> 密码登录（<code className="nx-mono">PermitRootLogin prohibit-password</code>），请改用 <b>SSH 私钥</b> 或用普通用户 + <code className="nx-mono">sudo</code>；
                          ③ 远端仅允许密钥登录。
                        </>
                      ) : (
                        <>
                          Handshake succeeded, but remote <code className="nx-mono">sshd</code> rejected auth. Common causes: wrong username/password, <code className="nx-mono">PermitRootLogin prohibit-password</code> (use SSH key or non-root + sudo), or key-only server policy.
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                {sessions.length > 0 && (
                  <Button type="button" variant="ghost" onClick={() => setShowConnectForm(false)}>
                    {zh ? '返回当前会话' : 'Back to Session'}
                  </Button>
                )}
                <Button type="submit" variant="primary" disabled={connecting}>
                  <Terminal className="h-3.5 w-3.5" />
                  {connecting ? (zh ? '正在建立 SSH 连接…' : 'Connecting SSH…') : zh ? '建立 SSH 运维会话' : 'Open SSH Ops Session'}
                </Button>
              </div>
            </form>
          </div>
        ) : (
          /* Connected Ops Workbench */
          <div className="space-y-4">
            {/* Remote Host Status & Action Bar */}
            <div className="nx-card space-y-3 rounded-2xl p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Server className="h-4 w-4 text-[var(--fg-muted)]" />
                  <span className="nx-mono text-[14px] font-semibold">
                    {probe?.hostname || activeSession.host}
                  </span>
                  <span className="nx-mono text-[12px] text-[var(--fg-muted)]">
                    {activeSession.username}@{activeSession.host}:{activeSession.port}
                  </span>
                  {probe?.osArch && <Badge tone="neutral">{probe.osArch}</Badge>}
                  {probe?.nexxaraVersion && <Badge tone="info">{probe.nexxaraVersion}</Badge>}
                  <Badge
                    tone={
                      probe?.serviceActive === 'active'
                        ? 'ok'
                        : probe?.serviceActive === 'failed'
                          ? 'err'
                          : 'warn'
                    }
                    dot
                  >
                    {probe?.serviceName || activeSession.serviceName}: {probe?.serviceActive || '…'}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="secondary" disabled={actionBusy} onClick={() => void handleValidate()}>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {zh ? '预检' : 'Check'}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={actionBusy || !rawYaml}
                    onClick={() => void handleSave()}
                  >
                    <Save className="h-3.5 w-3.5" />
                    {zh ? (isDirty ? '保存配置 *' : '保存配置') : isDirty ? 'Save *' : 'Save'}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={actionBusy} onClick={() => void handleServiceAction('restart')}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    {zh ? '重启服务' : 'Restart'}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={actionBusy} onClick={() => void handleVerifyEffective()}>
                    <Activity className="h-3.5 w-3.5" />
                    {zh ? '检测生效' : 'Verify'}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={actionBusy} onClick={() => void handleServiceAction('start')} title="Start">
                    <Play className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" disabled={actionBusy} onClick={() => void handleServiceAction('stop')} title="Stop">
                    <Square className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" disabled={actionBusy} onClick={() => void handleViewLogs()}>
                    <ScrollText className="h-3.5 w-3.5" />
                    {zh ? '日志' : 'Logs'}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setTunnelOpen(true)}>
                    <ExternalLink className="h-3.5 w-3.5" />
                    {zh ? 'SSH 隧道进入控制面' : 'Open via SSH Tunnel'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleDisconnect(activeSession.id)}
                    title={zh ? '断开当前 SSH 运维会话' : 'Disconnect current SSH session'}
                    className="text-[var(--danger)] hover:text-[var(--danger)]"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    {zh ? '断开 SSH' : 'Disconnect'}
                  </Button>
                </div>
              </div>

              {/* Config path bar */}
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                <span className="text-[11.5px] text-[var(--fg-muted)]">{zh ? '配置文件路径' : 'Config Path'}</span>
                <input
                  value={configPath}
                  onChange={(e) => setConfigPath(e.target.value)}
                  className="nx-input nx-mono min-w-[240px] flex-1 rounded-lg px-2.5 py-1.5 text-[12px]"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={probeLoading}
                  onClick={() => void loadSessionWorkspace(activeSession, configPath)}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${probeLoading ? 'animate-spin' : ''}`} />
                  {zh ? '重新读取' : 'Reload'}
                </Button>
                {configResp && !configResp.exists && (
                  <Badge tone="warn">{zh ? '文件尚不存在（保存后将新建）' : 'New file (not yet on disk)'}</Badge>
                )}
                {probe?.configPermissions && (
                  <span className="nx-mono text-[11px] text-[var(--fg-muted)]">{probe.configPermissions}</span>
                )}
              </div>
            </div>

            {/* Feedback Banner */}
            {banner && (
              <div
                className={`rounded-xl border px-4 py-2.5 text-[12.5px] ${
                  banner.tone === 'ok'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                    : banner.tone === 'warn'
                      ? 'border-[var(--warn)]/50 bg-[var(--warn)]/10 text-[var(--warn)]'
                      : 'border-[var(--danger)]/50 bg-[var(--danger)]/10 text-[var(--danger)]'
                }`}
              >
                {banner.text}
              </div>
            )}

            {/* Validation Details */}
            {validation && (!validation.ok || validation.issues.length > 0 || validation.remoteOutput) && (
              <div className="nx-card space-y-2 rounded-2xl p-4 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="font-medium">
                    {zh ? '配置预检报告' : 'Validation Report'}
                  </span>
                  <button type="button" onClick={() => setValidation(null)} className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]">
                    {zh ? '收起' : 'Dismiss'}
                  </button>
                </div>
                {validation.issues.map((iss, i) => (
                  <div key={i} className={`flex items-start gap-2 ${iss.severity === 'error' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'}`}>
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="nx-mono">
                      {iss.field ? `[${iss.field}] ` : ''}
                      {iss.message}
                    </span>
                  </div>
                ))}
                {validation.remoteOutput && (
                  <pre className="nx-subtle nx-mono max-h-48 overflow-auto rounded-lg p-3 text-[11.5px] whitespace-pre-wrap">
                    {validation.remoteOutput}
                  </pre>
                )}
              </div>
            )}

            <OpsVerifyReportBanners
              zh={zh}
              verifyReport={verifyReport}
              serviceResult={serviceResult}
              actionBusy={actionBusy}
              latestBackup={configResp?.backups?.[0]}
              onDismissVerify={() => setVerifyReport(null)}
              onDismissServiceResult={() => setServiceResult(null)}
              onRestartService={() => void handleServiceAction('restart')}
              onRollbackLatest={(b) => void handleRestoreBackup(b)}
            />

            {/* Main 2-Column Editor Layout */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Left Vertical Nav */}
              <aside className="nx-card h-fit rounded-2xl p-2.5 lg:col-span-3">
                <div className="space-y-1">
                  {FORM_SECTIONS.map((sec) => (
                    <button
                      key={sec.key}
                      type="button"
                      onClick={() => setActiveTab(sec.key)}
                      className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-[12.5px] transition ${
                        activeTab === sec.key
                          ? 'bg-[var(--elevated)] font-medium text-[var(--fg)] shadow-[inset_2px_0_0_var(--brand)]'
                          : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]'
                      }`}
                    >
                      <span>{zh ? sec.zh : sec.en}</span>
                    </button>
                  ))}
                  <div className="my-2 border-t border-[var(--border)]" />
                  <button
                    type="button"
                    onClick={() => setActiveTab('cluster_runtime')}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-[12.5px] transition ${
                      activeTab === 'cluster_runtime'
                        ? 'bg-[var(--elevated)] font-medium text-[var(--fg)] shadow-[inset_2px_0_0_var(--brand)]'
                        : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Sliders className="h-3.5 w-3.5" />
                      {zh ? '运行态 (cluster.yaml)' : 'Runtime (cluster.yaml)'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('certs')}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-[12.5px] transition ${
                      activeTab === 'certs'
                        ? 'bg-[var(--elevated)] font-medium text-[var(--fg)] shadow-[inset_2px_0_0_var(--brand)]'
                        : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]'
                    }`}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{zh ? '证书管理' : 'Certificates'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('yaml')}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-[12.5px] transition ${
                      activeTab === 'yaml'
                        ? 'bg-[var(--elevated)] font-medium text-[var(--fg)] shadow-[inset_2px_0_0_var(--brand)]'
                        : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]'
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>{zh ? 'YAML 原文' : 'Raw YAML'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('diff')}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-[12.5px] transition ${
                      activeTab === 'diff'
                        ? 'bg-[var(--elevated)] font-medium text-[var(--fg)] shadow-[inset_2px_0_0_var(--brand)]'
                        : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <FileDiff className="h-3.5 w-3.5" />
                      {zh ? '变更 Diff' : 'Diff Preview'}
                    </span>
                    {isDirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('backups')}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-[12.5px] transition ${
                      activeTab === 'backups'
                        ? 'bg-[var(--elevated)] font-medium text-[var(--fg)] shadow-[inset_2px_0_0_var(--brand)]'
                        : 'text-[var(--fg-muted)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <History className="h-3.5 w-3.5" />
                      {zh ? '备份与回滚' : 'Backups'}
                    </span>
                    <span className="nx-mono text-[11px] opacity-75">{configResp?.backups?.length || 0}</span>
                  </button>
                </div>
              </aside>

              {/* Right Editor Pane */}
              <section className="nx-card rounded-2xl p-5 lg:col-span-9">
                {probeLoading ? (
                  <div className="py-12 text-center text-[13px] text-[var(--fg-muted)]">
                    {zh ? '正在通过 SSH 读取远端环境与 manager.yaml…' : 'Loading remote environment and manager.yaml via SSH…'}
                  </div>
                ) : activeTab === 'cluster_runtime' ? (
                  <ClusterRuntimeOpsPanel
                    sessionId={activeSession.id}
                    configPath={configPath}
                    tier={doc?.cluster?.tier}
                    zh={zh}
                    onSaved={(rtCfg) => {
                      setConfigResp((prev) =>
                        prev
                          ? {
                              ...prev,
                              clusterRuntime: rtCfg
                                ? {
                                    hop: rtCfg.hop,
                                    reachability: rtCfg.reachability,
                                  }
                                : null,
                            }
                          : prev,
                      )
                    }}
                  />
                ) : activeTab === 'certs' ? (
                  <CertsPanel
                    sessionId={activeSession.id}
                    remoteHost={activeSession.host}
                    configPath={configPath}
                    doc={doc}
                    clusterRuntimeHop={Boolean(configResp?.clusterRuntime?.hop?.enable)}
                    initialTarget={certTarget}
                    onApplyPaths={(patcher, note) => {
                      const next = patcher(doc || { _nexxara: 'manager', linkMode: 0 })
                      handleFormDocChange(next)
                      setBanner({ tone: 'ok', text: note })
                    }}
                    zh={zh}
                  />
                ) : activeTab === 'yaml' ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[13.5px] font-semibold">{zh ? 'manager.yaml 原文编辑' : 'Raw manager.yaml'}</h3>
                      {yamlParseErr && <Badge tone="err">{yamlParseErr}</Badge>}
                    </div>
                    <textarea
                      rows={24}
                      spellCheck={false}
                      value={rawYaml}
                      onChange={(e) => handleRawYamlChange(e.target.value)}
                      className="nx-input nx-mono w-full rounded-xl p-3.5 text-[12.5px] leading-relaxed"
                    />
                  </div>
                ) : activeTab === 'diff' ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[13.5px] font-semibold">{zh ? '保存前 Diff 预览' : 'Pre-save Diff'}</h3>
                      {!isDirty && <Badge tone="ok">{zh ? '无未保存改动' : 'No changes'}</Badge>}
                    </div>
                    <div className="nx-subtle nx-mono max-h-[540px] overflow-auto rounded-xl p-3 text-[12px] leading-6">
                      {diffLines.map((ln, idx) => (
                        <div
                          key={idx}
                          className={`whitespace-pre px-2 ${
                            ln.kind === 'add'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : ln.kind === 'del'
                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                : 'text-[var(--fg-muted)]'
                          }`}
                        >
                          {ln.kind === 'add' ? '+ ' : ln.kind === 'del' ? '- ' : '  '}
                          {ln.text}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : activeTab === 'backups' ? (
                  <div className="space-y-3">
                    <h3 className="text-[13.5px] font-semibold">{zh ? '历史备份与一键回滚' : 'Backups & Rollback'}</h3>
                    {!configResp?.backups?.length ? (
                      <p className="text-[12.5px] text-[var(--fg-muted)]">
                        {zh ? '当前目录暂无 .bak.* 备份文件，每次保存都会自动生成带时间戳的备份。' : 'No backups yet. Every save automatically creates a timestamped .bak file.'}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {configResp.backups.map((bak) => (
                          <div key={bak} className="nx-subtle flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5">
                            <span className="nx-mono text-[12px] break-all">{bak}</span>
                            <Button size="sm" variant="secondary" disabled={actionBusy} onClick={() => void handleRestoreBackup(bak)}>
                              <RotateCcw className="h-3.5 w-3.5" />
                              {zh ? '回滚此版本' : 'Restore'}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : doc ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[14px] font-semibold">
                        {zh
                          ? FORM_SECTIONS.find((s) => s.key === activeTab)?.zh
                          : FORM_SECTIONS.find((s) => s.key === activeTab)?.en}
                      </h3>
                      {activeTab === 'admission' && <HelpTip term="mgr_admission" size="xs" />}
                    </div>
                    <ManagerConfigForm
                      section={activeTab}
                      doc={doc}
                      onChange={handleFormDocChange}
                      onOpenCerts={(target) => {
                        setCertTarget(target)
                        setActiveTab('certs')
                      }}
                      onOpenClusterRuntime={() => setActiveTab('cluster_runtime')}
                      zh={zh}
                    />
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="text-[13px] text-[var(--danger)]">
                      {zh ? `YAML 语法解析失败：${yamlParseErr}，请切换到「YAML 原文」修复。` : `YAML parse error: ${yamlParseErr}. Fix in Raw YAML tab.`}
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => setActiveTab('yaml')}>
                      {zh ? '前往 YAML 原文修复' : 'Open Raw YAML'}
                    </Button>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
        </main>
      </div>

      <OpsModals
        zh={zh}
        serviceName={probe?.serviceName || activeSession?.serviceName}
        logsModal={logsModal}
        onCloseLogs={() => setLogsModal(null)}
        tunnelOpen={Boolean(tunnelOpen && activeSession)}
        onCloseTunnel={() => setTunnelOpen(false)}
        tunnelScheme={tunnelScheme}
        setTunnelScheme={setTunnelScheme}
        tunnelAddrInput={tunnelAddrInput}
        setTunnelAddrInput={setTunnelAddrInput}
        tunnelInsecureTls={tunnelInsecureTls}
        setTunnelInsecureTls={setTunnelInsecureTls}
        tunnelAuthMode={tunnelAuthMode}
        setTunnelAuthMode={setTunnelAuthMode}
        tunnelUser={tunnelUser}
        setTunnelUser={setTunnelUser}
        tunnelPass={tunnelPass}
        setTunnelPass={setTunnelPass}
        tunnelToken={tunnelToken}
        setTunnelToken={setTunnelToken}
        tunnelErr={tunnelErr}
        tunnelBusy={tunnelBusy}
        onSubmitTunnel={handleOpenControlPlaneViaTunnel}
      />
    </div>
  )
}
