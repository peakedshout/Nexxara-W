import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileKey2,
  FileText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import { opsApi, type OpsRemoteCertInfo } from '../../api/opsApi'
import { Badge, Button, CopyButton, downloadTextFile, HelpTip } from '../../design-system/primitives'
import { CertsGenerateMode } from './CertsGenerateMode'
import type { ManagerConfigDoc } from './managerConfigTypes'

export type CertBindTarget = 'none' | 'api' | 'cluster'

interface Props {
  sessionId: string
  remoteHost: string
  configPath: string
  doc: ManagerConfigDoc | null
  clusterRuntimeHop?: boolean
  initialTarget?: CertBindTarget
  onApplyPaths: (patcher: (prev: ManagerConfigDoc) => ManagerConfigDoc, note: string) => void
  zh: boolean
}

type CertMode = 'list' | 'paste' | 'upload' | 'generate'

function deriveDocRequiredInfra(doc: ManagerConfigDoc | null, clusterRuntimeHop?: boolean): string[] {
  const cl = doc?.cluster
  if (!cl || cl.tier === 'leaf') return []
  const set = new Set<string>()
  if (cl.capabilities?.signal?.enable) set.add('signal')
  if (cl.capabilities?.relay?.enable) set.add('relay')
  if (clusterRuntimeHop) set.add('hop')
  return Array.from(set).sort()
}

export function CertsPanel({
  sessionId,
  remoteHost,
  configPath,
  doc,
  clusterRuntimeHop = false,
  initialTarget = 'api',
  onApplyPaths,
  zh,
}: Props) {
  const [mode, setMode] = useState<CertMode>('list')
  const [guideOpen, setGuideOpen] = useState(false)
  const [certs, setCerts] = useState<OpsRemoteCertInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<{ name: string; force: boolean } | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)

  // Paste mode
  const [pasteTarget, setPasteTarget] = useState<CertBindTarget>(initialTarget)
  const [pasteCertName, setPasteCertName] = useState('api.crt')
  const [pasteCertPem, setPasteCertPem] = useState('')
  const [pasteKeyName, setPasteKeyName] = useState('api.key')
  const [pasteKeyPem, setPasteKeyPem] = useState('')

  // File upload mode (strictly in browser memory -> SSH -> remote disk, never written locally)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [stagedFiles, setStagedFiles] = useState<{ name: string; content: string; isKey: boolean; size: number }[]>([])
  const [uploadTarget, setUploadTarget] = useState<CertBindTarget>(initialTarget)

  // Generate TLS mode
  const [genKind, setGenKind] = useState<'tls' | 'cluster'>(initialTarget === 'cluster' ? 'cluster' : 'tls')
  const [tlsName, setTlsName] = useState('api')
  const [tlsHosts, setTlsHosts] = useState(() => [remoteHost, '127.0.0.1', 'localhost'].filter(Boolean).join(', '))
  const [tlsDays, setTlsDays] = useState(365)

  // Generate Cluster PKI mode (new CA OR sign node using imported existing CA)
  const docRequiredInfra = deriveDocRequiredInfra(doc, clusterRuntimeHop)
  const [pkiMode, setPkiMode] = useState<'new_ca' | 'existing_ca'>('new_ca')
  const [pkiClusterId, setPkiClusterId] = useState(doc?.cluster?.clusterName || 'nexxara-mesh')
  const [pkiNodeName, setPkiNodeName] = useState(doc?.cluster?.nodeName || 'node-01')
  const [pkiTier, setPkiTier] = useState<'seed' | 'member' | 'leaf'>(doc?.cluster?.tier || 'seed')
  const [pkiInfra, setPkiInfra] = useState<string[]>(() => docRequiredInfra)
  const [pkiDays, setPkiDays] = useState(365)
  const [pkiSaveCaKey, setPkiSaveCaKey] = useState(false)
  const [pkiAdvOpen, setPkiAdvOpen] = useState(false)
  const [importCaCertPem, setImportCaCertPem] = useState('')
  const [importCaKeyPem, setImportCaKeyPem] = useState('')
  const [issuedCaCertPem, setIssuedCaCertPem] = useState('')
  const [issuedCaKeyPem, setIssuedCaKeyPem] = useState('')
  const pkiSyncedFromDocRef = useRef(Boolean(doc))

  useEffect(() => {
    if (!doc || pkiSyncedFromDocRef.current) return
    pkiSyncedFromDocRef.current = true
    if (doc.cluster?.clusterName) setPkiClusterId(doc.cluster.clusterName)
    if (doc.cluster?.nodeName) setPkiNodeName(doc.cluster.nodeName)
    if (doc.cluster?.tier) setPkiTier(doc.cluster.tier)
    setPkiInfra(deriveDocRequiredInfra(doc, clusterRuntimeHop))
  }, [doc, clusterRuntimeHop])

  const missingDocInfra = pkiTier === 'leaf' ? [] : docRequiredInfra.filter((cap) => !pkiInfra.includes(cap))

  useEffect(() => {
    if (initialTarget === 'cluster') {
      setGenKind('cluster')
      setPasteTarget('cluster')
      setUploadTarget('cluster')
    } else if (initialTarget === 'api') {
      setGenKind('tls')
      setTlsName('api')
      setPasteTarget('api')
      setPasteCertName('api.crt')
      setPasteKeyName('api.key')
      setUploadTarget('api')
    }
  }, [initialTarget])

  const loadCerts = async () => {
    setLoading(true)
    try {
      const list = await opsApi.listCerts(sessionId, configPath)
      setCerts(list)
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadCerts()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, configPath])

  const bindPairToDoc = (target: CertBindTarget, certRel?: string, keyRel?: string, caRel?: string, caKeyRel?: string) => {
    if (target === 'none') return
    if (target === 'api') {
      onApplyPaths(
        (prev) => ({
          ...prev,
          api: {
            ...(prev.api || {}),
            tls: true,
            ...(certRel ? { certFile: certRel } : {}),
            ...(keyRel ? { keyFile: keyRel } : {}),
          },
        }),
        zh ? '已回填至管理接口 (api.tls / certFile / keyFile)，记得点击顶部「保存配置」' : 'Filled into api.tls — remember to Save.',
      )
    } else if (target === 'cluster') {
      onApplyPaths(
        (prev) => ({
          ...prev,
          identity: {
            ...(prev.identity || {}),
            ...(caRel ? { caCertPath: caRel } : {}),
            ...(certRel ? { certPath: certRel } : {}),
            ...(keyRel ? { keyPath: keyRel } : {}),
            ...(caKeyRel ? { caKeyPath: caKeyRel } : {}),
          },
        }),
        zh ? '已回填至顶层统一身份 (identity.*)，记得点击顶部「保存配置」' : 'Filled into top-level identity.* — remember to Save.',
      )
    }
  }

  const handlePasteUpload = async () => {
    const files: { name: string; content: string; isKey?: boolean }[] = []
    if (pasteCertPem.trim()) {
      files.push({ name: pasteCertName.trim() || 'cert.crt', content: pasteCertPem.trim(), isKey: false })
    }
    if (pasteKeyPem.trim()) {
      files.push({ name: pasteKeyName.trim() || 'cert.key', content: pasteKeyPem.trim(), isKey: true })
    }
    if (files.length === 0) {
      setMsg({ tone: 'err', text: zh ? '请至少粘贴一份证书或私钥文本' : 'Paste at least one cert or key PEM' })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await opsApi.uploadCerts(sessionId, configPath, files)
      const certFile = res.files.find((f) => f.kind === 'cert')
      const keyFile = res.files.find((f) => f.kind === 'key')
      if (pasteTarget !== 'none') {
        bindPairToDoc(pasteTarget, certFile?.relPath, keyFile?.relPath)
      }
      setPasteCertPem('')
      setPasteKeyPem('')
      setMsg({
        tone: 'ok',
        text: zh
          ? `已直接写入远端 ${res.files.map((f) => f.relPath).join(', ')}（未在本地落盘）`
          : `Written directly to remote ${res.files.map((f) => f.relPath).join(', ')} (zero local writes)`,
      })
      await loadCerts()
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const handlePickFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    const loaded: { name: string; content: string; isKey: boolean; size: number }[] = []
    for (const file of Array.from(fileList).slice(0, 8)) {
      const text = await file.text()
      const lower = file.name.toLowerCase()
      const isKey = lower.endsWith('.key') || text.includes('PRIVATE KEY')
      loaded.push({ name: file.name, content: text, isKey, size: file.size })
    }
    setStagedFiles((prev) => [...prev, ...loaded].slice(0, 8))
  }

  const handleUploadStaged = async () => {
    if (stagedFiles.length === 0) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await opsApi.uploadCerts(
        sessionId,
        configPath,
        stagedFiles.map((f) => ({ name: f.name, content: f.content, isKey: f.isKey })),
      )
      const caFile = res.files.find((f) => f.isCa || f.name.toLowerCase().includes('ca'))
      const certFile = res.files.find((f) => f.kind === 'cert' && f !== caFile) || caFile
      const keyFile = res.files.find((f) => f.kind === 'key')
      if (uploadTarget !== 'none') {
        bindPairToDoc(uploadTarget, certFile?.relPath, keyFile?.relPath, uploadTarget === 'cluster' ? caFile?.relPath : undefined)
      }
      setStagedFiles([])
      setMsg({
        tone: 'ok',
        text: zh
          ? `已从浏览器内存直传 ${res.files.length} 个文件到远端 certs/ 目录`
          : `Uploaded ${res.files.length} file(s) directly to remote certs/`,
      })
      await loadCerts()
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const handleGenerateTLS = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const hosts = tlsHosts
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
      const res = await opsApi.generateTLS(sessionId, {
        configPath,
        name: tlsName.trim() || 'api',
        hosts,
        validDays: Number(tlsDays) || 365,
      })
      bindPairToDoc('api', res.certRelPath, res.keyRelPath)
      setMsg({
        tone: 'ok',
        text: zh
          ? `已生成自签 TLS 证书并直写远端 ${res.certRelPath} & ${res.keyRelPath}，已自动回填表单`
          : `Generated self-signed TLS ${res.certRelPath} & ${res.keyRelPath} directly on remote host`,
      })
      await loadCerts()
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const handleDownloadPublicCert = async (name: string) => {
    setBusy(true)
    setMsg(null)
    try {
      const pem = await opsApi.readPublicCert(sessionId, configPath, name)
      downloadTextFile(name, pem)
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteCert = async (name: string, force = false) => {
    setBusy(true)
    setMsg(null)
    try {
      await opsApi.deleteCert(sessionId, configPath, name, force)
      setConfirmDelete(null)
      setMsg({
        tone: 'ok',
        text: zh ? `已从远端移除 certs/${name}` : `Removed certs/${name} from remote host`,
      })
      await loadCerts()
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e)
      if (!force && errMsg.includes('CERT_IN_USE')) {
        setConfirmDelete({ name, force: true })
        setMsg({
          tone: 'err',
          text: zh
            ? `certs/${name} 当前正被远端 manager.yaml 引用，如需仍要移除请点击「强制移除」`
            : errMsg,
        })
      } else {
        setMsg({ tone: 'err', text: errMsg })
      }
    } finally {
      setBusy(false)
    }
  }

  const handleGenerateClusterPKI = async () => {
    if (pkiMode === 'existing_ca' && (!importCaCertPem.trim() || !importCaKeyPem.trim())) {
      setMsg({
        tone: 'err',
        text: zh ? '使用已有 CA 签发时，请同时提供 CA 公钥证书 (ca.crt) 与 CA 私钥 (ca.key)' : 'Provide both CA cert (ca.crt) and CA private key (ca.key) to sign with existing CA',
      })
      return
    }
    setBusy(true)
    setMsg(null)
    setIssuedCaCertPem('')
    setIssuedCaKeyPem('')
    try {
      const res = await opsApi.generateClusterPKI(sessionId, {
        configPath,
        clusterId: pkiClusterId.trim() || 'nexxara-mesh',
        nodeName: pkiNodeName.trim() || 'node-01',
        tier: pkiTier,
        infra: pkiTier === 'leaf' ? [] : pkiInfra,
        validDays: Number(pkiDays) || 365,
        saveCaKey: pkiSaveCaKey,
        ...(pkiMode === 'existing_ca'
          ? { caCertPem: importCaCertPem.trim(), caKeyPem: importCaKeyPem.trim() }
          : {}),
      })
      if (res.caCertPem) setIssuedCaCertPem(res.caCertPem)
      if (res.caKeyPem) setIssuedCaKeyPem(res.caKeyPem)
      if (pkiMode === 'existing_ca') {
        setImportCaKeyPem('') // wipe CA private key from browser form memory after signing
      }
      bindPairToDoc('cluster', res.certRelPath, res.keyRelPath, res.caCertPath, res.caKeyRelPath)
      setMsg({
        tone: 'ok',
        text: res.usedExistingCa
          ? zh
            ? `已用导入的集群 CA（${res.clusterId}）签发节点证书 (${res.peerId}) 并部署到远端 certs/，已自动回填顶层 identity 路径`
            : `Signed node cert (${res.peerId}) with existing Cluster CA (${res.clusterId}) and filled top-level identity.*`
          : zh
            ? `已初始化新集群 CA 与节点证书 (${res.peerId}) 并直写远端 certs/，已回填顶层 identity 路径；请在下方复制或下载 ca.crt 与 ca.key 离线保管`
            : `Initialized Cluster CA & node cert (${res.peerId}); filled top-level identity.* — save ca.crt & ca.key below`,
      })
      await loadCerts()
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-[14px] font-semibold">{zh ? '远端证书助手' : 'Remote Certificates'}</h3>
          <HelpTip term="ops_certs" size="xs" />
          <Badge tone="neutral">{zh ? '纯内存直传 · 不落本地' : 'Zero local writes'}</Badge>
        </div>
        <button
          type="button"
          onClick={() => setGuideOpen(!guideOpen)}
          className="inline-flex items-center gap-1 text-[12px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span>{zh ? '证书配置指南' : 'Setup Guide'}</span>
          {guideOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Collapsible Concise Setup Guide */}
      {guideOpen && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="nx-subtle rounded-xl p-3 text-[11.5px] leading-relaxed">
            <div className="mb-1 font-medium text-[var(--fg)]">{zh ? '① 仅回环 + SSH 隧道（最省心）' : '1. Loopback + SSH Tunnel'}</div>
            <p className="text-[var(--fg-muted)]">
              {zh ? '保持 api.listenAddr 为 127.0.0.1:5202 且 api.tls=false，通过顶栏「SSH 隧道进入控制面」访问，完全不需要配置 HTTPS 证书。' : 'Keep api.listenAddr=127.0.0.1:5202 with api.tls=false and use SSH Tunnel — no HTTPS cert needed.'}
            </p>
          </div>
          <div className="nx-subtle rounded-xl p-3 text-[11.5px] leading-relaxed">
            <div className="mb-1 font-medium text-[var(--fg)]">{zh ? '② 公网 HTTPS（API 控制面）' : '2. Public HTTPS (API Control Plane)'}</div>
            <p className="text-[var(--fg-muted)]">
              {zh ? '无域名可直接点「一键生成」签发自签 ECDSA 证书（Nexxara-W 支持 TOFU 固定指纹）；有 ACME/商用证书可通过「文本粘贴」或「文件上传」直写远端。' : 'Generate a self-signed ECDSA cert (TOFU-pinned by W) or paste/upload your ACME cert directly to remote certs/.'}
            </p>
          </div>
          <div className="nx-subtle rounded-xl p-3 text-[11.5px] leading-relaxed">
            <div className="mb-1 font-medium text-[var(--fg)]">{zh ? '③ 集群 mTLS PKI（多节点互联）' : '3. Cluster mTLS PKI'}</div>
            <p className="text-[var(--fg-muted)]">
              {zh ? '同集群所有节点共享同一份 ca.crt，各自持有由该 CA 签发的独立节点证书与私钥；可在此一键初始化 Seed 节点的 CA 与证书，并离线妥善保管 CA 私钥。' : 'All cluster peers share ca.crt while holding individual CA-signed certs; generate CA + seed cert here and keep CA key offline.'}
            </p>
          </div>
        </div>
      )}

      {/* Clean Segmented Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-lg border border-[var(--border)] p-0.5">
          {(
            [
              ['list', zh ? `远端已有 (${certs.length})` : `Remote (${certs.length})`, ShieldCheck],
              ['paste', zh ? '文本粘贴写入' : 'Paste PEM', FileText],
              ['upload', zh ? '文件上传' : 'Upload Files', Upload],
              ['generate', zh ? '一键生成' : 'Generate', Sparkles],
            ] as const
          ).map(([k, label, Icon]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMode(k)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] transition ${
                mode === k ? 'bg-[var(--fg)] text-[var(--bg)] font-medium' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        {mode === 'list' && (
          <Button size="sm" variant="ghost" disabled={loading} onClick={() => void loadCerts()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {zh ? '刷新' : 'Refresh'}
          </Button>
        )}
      </div>

      {msg && (
        <div
          className={`rounded-xl border px-3.5 py-2 text-[12px] ${
            msg.tone === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
              : 'border-[var(--danger)]/50 bg-[var(--danger)]/10 text-[var(--danger)]'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Mode 1: Remote certs list */}
      {mode === 'list' && (
        <div className="space-y-2">
          {certs.length === 0 ? (
            <div className="nx-subtle rounded-xl p-6 text-center text-[12.5px] text-[var(--fg-muted)]">
              {zh
                ? '远端 certs/ 目录暂无证书文件。你可以使用「文本粘贴写入」「文件上传」或「一键生成」直接部署到远端。'
                : 'No files in remote certs/ yet. Paste, upload, or generate directly onto the remote host.'}
            </div>
          ) : (
            certs.map((c) => {
              const pairKey =
                c.kind === 'cert'
                  ? certs.find((k) => k.kind === 'key' && k.name.replace(/\.key$/i, '') === c.name.replace(/\.(crt|pem|cer)$/i, ''))
                  : undefined
              return (
                <div key={c.fullPath} className="nx-subtle flex flex-wrap items-center justify-between gap-3 rounded-xl p-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileKey2 className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                      <span className="nx-mono text-[12.5px] font-medium">{c.relPath}</span>
                      <Badge tone={c.kind === 'key' ? 'warn' : c.isCa ? 'info' : 'neutral'}>
                        {c.isCa ? 'CA' : c.kind}
                      </Badge>
                      {c.mode && <span className="nx-mono text-[11px] text-[var(--fg-muted)]">{c.mode}</span>}
                      {c.expired && <Badge tone="err">{zh ? '已过期' : 'Expired'}</Badge>}
                      {!c.expired && c.notAfter && typeof c.daysLeft === 'number' && (
                        <Badge tone={c.daysLeft <= 14 ? 'warn' : 'ok'}>
                          {zh ? `剩余 ${c.daysLeft} 天` : `${c.daysLeft}d left`}
                        </Badge>
                      )}
                      {c.clusterClaims?.tier && <Badge tone="info">tier:{c.clusterClaims.tier}</Badge>}
                    </div>
                    {(c.subject || c.dnsNames?.length || c.ipAddresses?.length) && (
                      <div className="nx-mono truncate text-[11px] text-[var(--fg-muted)]">
                        {c.subject}
                        {[...(c.dnsNames || []), ...(c.ipAddresses || [])].length > 0 &&
                          ` · SAN: ${[...(c.dnsNames || []), ...(c.ipAddresses || [])].join(', ')}`}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyButton text={c.relPath} />
                    {c.kind === 'cert' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void handleDownloadPublicCert(c.name)}
                        title={zh ? '下载公钥证书' : 'Download public cert'}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {c.kind === 'cert' && !c.isCa && (
                      <Button size="sm" variant="secondary" onClick={() => bindPairToDoc('api', c.relPath, pairKey?.relPath)}>
                        {zh ? '用于 API' : 'Use API'}
                      </Button>
                    )}
                    {c.isCa && (
                      <Button size="sm" variant="secondary" onClick={() => bindPairToDoc('cluster', undefined, undefined, c.relPath)}>
                        {zh ? '设为 Cluster CA' : 'Set Cluster CA'}
                      </Button>
                    )}
                    {confirmDelete?.name === c.name ? (
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busy}
                          onClick={() => void handleDeleteCert(c.name, confirmDelete.force)}
                        >
                          {confirmDelete.force ? (zh ? '强制移除' : 'Force Delete') : zh ? '确认移除' : 'Confirm'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
                          {zh ? '取消' : 'Cancel'}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirmDelete({ name: c.name, force: false })}
                        title={zh ? '从远端移除此文件' : 'Delete from remote host'}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                      </Button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* Mode 2: Direct PEM Text Paste */}
      {mode === 'paste' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11.5px] text-[var(--fg-muted)]">{zh ? '证书文件名 (certs/...)' : 'Cert Filename'}</label>
                <input
                  value={pasteCertName}
                  onChange={(e) => setPasteCertName(e.target.value)}
                  className="nx-input nx-mono w-40 rounded-md px-2 py-1 text-[12px]"
                />
              </div>
              <textarea
                rows={7}
                spellCheck={false}
                value={pasteCertPem}
                onChange={(e) => setPasteCertPem(e.target.value)}
                placeholder="-----BEGIN CERTIFICATE-----"
                className="nx-input nx-mono w-full rounded-xl p-2.5 text-[11.5px]"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11.5px] text-[var(--fg-muted)]">{zh ? '私钥文件名 (自动 0600)' : 'Key Filename (0600)'}</label>
                <input
                  value={pasteKeyName}
                  onChange={(e) => setPasteKeyName(e.target.value)}
                  className="nx-input nx-mono w-40 rounded-md px-2 py-1 text-[12px]"
                />
              </div>
              <textarea
                rows={7}
                spellCheck={false}
                value={pasteKeyPem}
                onChange={(e) => setPasteKeyPem(e.target.value)}
                placeholder="-----BEGIN PRIVATE KEY-----"
                className="nx-input nx-mono w-full rounded-xl p-2.5 text-[11.5px]"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[12px]">
              <span className="text-[var(--fg-muted)]">{zh ? '写入后自动回填到' : 'Auto-fill into'}</span>
              <select
                value={pasteTarget}
                onChange={(e) => setPasteTarget(e.target.value as CertBindTarget)}
                className="nx-input rounded-lg px-2.5 py-1.5 text-[12px]"
              >
                <option value="api">API TLS (api.certFile / keyFile)</option>
                <option value="cluster">Identity / Cluster PKI</option>
                <option value="none">{zh ? '仅写入远端，不回填' : 'Upload only'}</option>
              </select>
            </div>
            <Button variant="primary" disabled={busy || (!pasteCertPem.trim() && !pasteKeyPem.trim())} onClick={() => void handlePasteUpload()}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              {busy ? (zh ? '正在直写远端…' : 'Writing…') : zh ? '直写远端 certs/' : 'Write to Remote'}
            </Button>
          </div>
        </div>
      )}

      {/* Mode 3: Browser Memory File Upload (never touches local Nexxara-W disk) */}
      {mode === 'upload' && (
        <div className="space-y-3">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              void handlePickFiles(e.dataTransfer.files)
            }}
            onClick={() => fileInputRef.current?.click()}
            className="nx-subtle flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] p-8 text-center transition hover:border-[var(--fg-muted)]"
          >
            <Upload className="h-5 w-5 text-[var(--fg-muted)]" />
            <div className="text-[13px] font-medium">
              {zh ? '点击选择或拖入本地证书/私钥文件（.crt / .pem / .key / .json）' : 'Click or drop cert/key files (.crt / .pem / .key)'}
            </div>
            <div className="text-[11.5px] text-[var(--fg-muted)]">
              {zh ? '文件仅在浏览器内存中读取并经 SSH 直传远端目录，不在本机留存副本' : 'Read strictly in memory and streamed over SSH — zero local disk storage'}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".crt,.pem,.cer,.key,.json,.crl"
              className="hidden"
              onChange={(e) => {
                void handlePickFiles(e.target.files)
                e.target.value = ''
              }}
            />
          </div>

          {stagedFiles.length > 0 && (
            <div className="space-y-2">
              {stagedFiles.map((f, i) => (
                <div key={`${f.name}-${i}`} className="nx-subtle flex items-center justify-between rounded-lg px-3 py-2 text-[12px]">
                  <div className="flex items-center gap-2">
                    <span className="nx-mono">{f.name}</span>
                    <Badge tone={f.isKey ? 'warn' : 'info'}>{f.isKey ? 'key (0600)' : 'cert (0644)'}</Badge>
                    <span className="nx-mono text-[11px] text-[var(--fg-muted)]">{f.size} B</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStagedFiles((prev) => prev.filter((_, idx) => idx !== i))}
                    className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--danger)]"
                  >
                    {zh ? '移除' : 'Remove'}
                  </button>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="text-[var(--fg-muted)]">{zh ? '上传后自动回填到' : 'Auto-fill into'}</span>
                  <select value={uploadTarget} onChange={(e) => setUploadTarget(e.target.value as CertBindTarget)} className="nx-input rounded-lg px-2.5 py-1.5 text-[12px]">
                    <option value="api">API TLS</option>
                    <option value="cluster">Identity / Cluster PKI</option>
                    <option value="none">{zh ? '仅上传，不回填' : 'Upload only'}</option>
                  </select>
                </div>
                <Button variant="primary" disabled={busy} onClick={() => void handleUploadStaged()}>
                  <Upload className="h-3.5 w-3.5" />
                  {busy ? (zh ? '正在直传远端…' : 'Uploading…') : zh ? `直传 ${stagedFiles.length} 个文件到远端` : `Upload ${stagedFiles.length} File(s)`}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'generate' && (
        <CertsGenerateMode
          zh={zh}
          busy={busy}
          genKind={genKind}
          setGenKind={setGenKind}
          tlsName={tlsName}
          setTlsName={setTlsName}
          tlsDays={tlsDays}
          setTlsDays={setTlsDays}
          tlsHosts={tlsHosts}
          setTlsHosts={setTlsHosts}
          pkiMode={pkiMode}
          setPkiMode={setPkiMode}
          importCaCertPem={importCaCertPem}
          setImportCaCertPem={setImportCaCertPem}
          importCaKeyPem={importCaKeyPem}
          setImportCaKeyPem={setImportCaKeyPem}
          pkiClusterId={pkiClusterId}
          setPkiClusterId={setPkiClusterId}
          pkiNodeName={pkiNodeName}
          setPkiNodeName={setPkiNodeName}
          pkiTier={pkiTier}
          setPkiTier={setPkiTier}
          pkiInfra={pkiInfra}
          setPkiInfra={setPkiInfra}
          docRequiredInfra={docRequiredInfra}
          missingDocInfra={missingDocInfra}
          pkiAdvOpen={pkiAdvOpen}
          setPkiAdvOpen={setPkiAdvOpen}
          pkiDays={pkiDays}
          setPkiDays={setPkiDays}
          pkiSaveCaKey={pkiSaveCaKey}
          setPkiSaveCaKey={setPkiSaveCaKey}
          issuedCaCertPem={issuedCaCertPem}
          issuedCaKeyPem={issuedCaKeyPem}
          onGenerateTLS={() => void handleGenerateTLS()}
          onGenerateClusterPKI={() => void handleGenerateClusterPKI()}
        />
      )}
    </div>
  )
}
