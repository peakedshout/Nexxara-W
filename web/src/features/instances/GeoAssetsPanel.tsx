import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Database,
  Globe2,
  RefreshCw,
  Search,
  Send,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react'
import { APIRequestError, bffApi } from '../../api/client'
import type { GeoAssetMeta, GeoCacheListResponse, GeoPushItemResult } from '../../api/types'
import { Badge, Button, ConfirmModal, CopyButton } from '../../design-system/primitives'
import { formatBytes } from '../../lib/format'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'
import { useNavigate } from 'react-router'

function formatGeoSourceLabel(source: string | undefined, zh: boolean): string {
  switch ((source || '').toLowerCase()) {
    case 'loyalsoldier_cdn':
      return 'Loyalsoldier CDN'
    case 'loyalsoldier':
      return 'Loyalsoldier'
    case 'v2fly':
      return 'v2fly'
    case 'upload':
      return zh ? '离线导入' : 'Imported'
    case 'custom':
      return zh ? '自定义源' : 'Custom URL'
    case 'local':
      return zh ? '本地缓存' : 'Local Cache'
    default:
      return source || (zh ? '节点本地' : 'Node Local')
  }
}

function formatGeoError(err: unknown, zh: boolean): string {
  const code = err instanceof APIRequestError ? err.code : ''
  const msg = err instanceof Error ? err.message : String(err)
  if (!zh) return msg
  if (code === 'GEO_TARGET_UNSUPPORTED') {
    return '目标节点暂不支持 Geo 资产接口 (HTTP 404)：请将目标节点的 Nexxara-core 升级至包含 /api/v1/assets/geo 与 proxy/xray 扩展的最新版本并重启。'
  }
  if (code === 'INVALID_GEO_NAME' || /invalid geo asset name/i.test(msg)) {
    return '文件名格式不合法：须以字母或数字开头，仅含字母/数字/._- 且以 .dat 结尾，不能包含路径符号。'
  }
  if (code === 'INVALID_GEO_META') {
    return '来源或标签格式不合法：来源最长 256 字节，标签最多 16 个（单个最长 64 字节，不含逗号与控制字符）。'
  }
  if (code === 'GEO_INVALID_FORMAT' || /invalid geo protobuf format|no geo entries/i.test(msg)) {
    return '文件内容不是有效的 GeoIP / GeoSite (.dat) 数据包，请确认文件完整且未损坏。'
  }
  if (code === 'GEO_TOO_LARGE' || /exceeds .* bytes/i.test(msg)) {
    return '文件体积超过 32 MiB 上限，请精简规则集后再导入。'
  }
  if (code === 'INVALID_PROXY_URL' || /proxyUrl/i.test(msg)) {
    return '代理地址格式不合法，请使用 http://、https:// 或 socks5:// 协议（如 http://127.0.0.1:7890）。'
  }
  if (/must use http or https/i.test(msg)) {
    return '下载地址必须以 http:// 或 https:// 开头。'
  }
  if (/custom source requires/i.test(msg)) {
    return '自定义源模式至少需要填写 geoip.dat 或 geosite.dat 下载地址之一。'
  }
  if (code === 'GEO_UPSTREAM_FETCH_FAILED') {
    return `拉取上游规则失败，请检查网络连接或镜像地址（${msg}）`
  }
  return msg
}

function extractUsedByPaths(err: APIRequestError): string[] {
  const det = err.details as { usedBy?: unknown } | undefined
  if (Array.isArray(det?.usedBy)) {
    return det.usedBy.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
  }
  const m = err.message.match(/service config\(s\):\s*(.+)$/i)
  if (m?.[1]) {
    return m[1].split(',').map((s) => s.trim()).filter(Boolean)
  }
  return []
}

export function extractReferencedGeoFiles(values: string[]): string[] {
  const files = new Set<string>()
  for (const raw of values) {
    const s = raw.trim().replace(/^!+/, '')
    if (!s) continue
    const lower = s.toLowerCase()
    if (lower.startsWith('geoip:')) {
      files.add('geoip.dat')
    } else if (lower.startsWith('geosite:')) {
      files.add('geosite.dat')
    } else if (
      lower.startsWith('ext:') ||
      lower.startsWith('ext-ip:') ||
      lower.startsWith('ext-domain:') ||
      lower.startsWith('ext-site:')
    ) {
      const rest = s.slice(s.indexOf(':') + 1)
      const colon = rest.indexOf(':')
      if (colon > 0) {
        const f = rest.slice(0, colon).trim()
        if (f.endsWith('.dat')) files.add(f)
      }
    }
  }
  return Array.from(files).sort()
}

export function GeoAssetsPanel({ zh }: { zh: boolean }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { getClient, hostMeta, mode, profileId, token } = useConnectionStore()
  const { activePeerId, targetAuthHeader } = useStepUpVaultStore()
  const { notify } = useUIStore()

  const [nodeAssets, setNodeAssets] = useState<GeoAssetMeta[]>([])
  const [nodeGeoUnsupported, setNodeGeoUnsupported] = useState(false)
  const [cacheData, setCacheData] = useState<GeoCacheListResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [pulling, setPulling] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [inUseConflict, setInUseConflict] = useState<{ name: string; usedBy: string[] } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{ scope: 'node' | 'cache'; name: string } | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Upstream source controls
  const [source, setSource] = useState<'loyalsoldier_cdn' | 'loyalsoldier' | 'v2fly' | 'custom'>('loyalsoldier_cdn')
  const [mirrorPrefix, setMirrorPrefix] = useState('')
  const [proxyUrl, setProxyUrl] = useState('')
  const [wantGeoIP, setWantGeoIP] = useState(true)
  const [wantGeoSite, setWantGeoSite] = useState(true)
  const [customGeoIPUrl, setCustomGeoIPUrl] = useState('')
  const [customGeoSiteUrl, setCustomGeoSiteUrl] = useState('')
  const [uploadTargetName, setUploadTargetName] = useState('')
  const [reloadOnPush, setReloadOnPush] = useState(true)
  const [lastPushResults, setLastPushResults] = useState<GeoPushItemResult[] | null>(null)

  // Code inspector state
  const [inspectAsset, setInspectAsset] = useState<string | null>(null)
  const [codeQuery, setCodeQuery] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  const [codesTotal, setCodesTotal] = useState(0)
  const [codesLoading, setCodesLoading] = useState(false)

  // Node Geo metadata (source / tags) PATCH editor state
  const [editingMetaName, setEditingMetaName] = useState<string | null>(null)
  const [editSource, setEditSource] = useState('')
  const [editTagsText, setEditTagsText] = useState('')
  const [savingMeta, setSavingMeta] = useState(false)

  const hasBFF = hostMeta !== null && (mode === 'embedded' || mode === 'hub')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      let unsupported = false
      const [nodeRes, cacheRes] = await Promise.all([
        getClient(activePeerId)
          .listGeoAssets()
          .catch((err) => {
            if (err instanceof APIRequestError && err.status === 404) {
              unsupported = true
            }
            return [] as GeoAssetMeta[]
          }),
        hasBFF ? bffApi.geoCache().catch(() => null) : Promise.resolve(null),
      ])
      setNodeGeoUnsupported(unsupported)
      setNodeAssets(nodeRes)
      setCacheData(cacheRes)
      qc.setQueryData(['assets', 'geo', activePeerId], nodeRes)
    } finally {
      setLoading(false)
    }
  }, [getClient, activePeerId, hasBFF, qc])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!inspectAsset) return
    let cancelled = false
    setCodesLoading(true)
    void getClient(activePeerId)
      .getGeoCodes(inspectAsset, codeQuery.trim() || undefined, 80)
      .then((res) => {
        if (!cancelled) {
          setCodes(res.codes || [])
          setCodesTotal(res.total || 0)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCodes([])
          setCodesTotal(0)
        }
      })
      .finally(() => {
        if (!cancelled) setCodesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [inspectAsset, codeQuery, getClient, activePeerId])

  const cacheByName = useMemo(() => {
    const map = new Map<string, NonNullable<GeoCacheListResponse['entries']>[number]>()
    for (const ent of cacheData?.entries || []) {
      map.set(ent.name, ent)
    }
    return map
  }, [cacheData])

  const provenanceBySha = useMemo(() => {
    const map = new Map<string, { source: string; url?: string }>()
    for (const [sha, prov] of Object.entries(cacheData?.provenance || {})) {
      map.set(sha.toLowerCase(), prov)
    }
    for (const ent of cacheData?.entries || []) {
      const sha = ent.sha256.toLowerCase()
      if (!map.has(sha)) {
        map.set(sha, { source: ent.source, url: ent.url })
      }
    }
    return map
  }, [cacheData])

  const nodeByName = useMemo(() => {
    const map = new Map<string, GeoAssetMeta>()
    for (const a of nodeAssets) {
      map.set(a.name, a)
    }
    return map
  }, [nodeAssets])

  const selectedPullFiles = useMemo(() => {
    const list: string[] = []
    if (source === 'custom') {
      if (wantGeoIP && customGeoIPUrl.trim()) list.push('geoip.dat')
      if (wantGeoSite && customGeoSiteUrl.trim()) list.push('geosite.dat')
      return list
    }
    if (wantGeoIP) list.push('geoip.dat')
    if (wantGeoSite) list.push('geosite.dat')
    return list
  }, [source, wantGeoIP, wantGeoSite, customGeoIPUrl, customGeoSiteUrl])

  const handlePullUpstream = async () => {
    if (selectedPullFiles.length === 0) return
    setPulling(true)
    try {
      const isGithubPreset = source === 'loyalsoldier' || source === 'v2fly'
      const res = await bffApi.geoCacheUpdate({
        source,
        mirrorPrefix: isGithubPreset && mirrorPrefix.trim() ? mirrorPrefix.trim() : undefined,
        proxyUrl: proxyUrl.trim() || undefined,
        geoipUrl: source === 'custom' && customGeoIPUrl.trim() ? customGeoIPUrl.trim() : undefined,
        geositeUrl: source === 'custom' && customGeoSiteUrl.trim() ? customGeoSiteUrl.trim() : undefined,
        files: selectedPullFiles,
      })
      const updCount = res.updated?.length || 0
      const skipCount = res.skipped?.length || 0
      notify(
        'ok',
        zh ? '控制端 Geo 缓存已更新' : 'Geo cache updated',
        zh
          ? `已下载校验 ${updCount} 个文件${skipCount > 0 ? `，${skipCount} 个未变更 (ETag 304)` : ''}`
          : `Downloaded ${updCount} file(s)${skipCount > 0 ? `, ${skipCount} unchanged` : ''}`,
      )
      await refresh()
    } catch (err) {
      notify('err', zh ? '拉取上游 Geo 失败' : 'Upstream pull failed', formatGeoError(err, zh))
    } finally {
      setPulling(false)
    }
  }

  const handlePush = async (files?: string[]) => {
    if (!hasBFF) return
    setPushing(true)
    setLastPushResults(null)
    try {
      const res = await bffApi.geoPush({
        mode: mode === 'hub' ? 'hub' : 'embedded',
        profileId: mode === 'hub' ? profileId : undefined,
        token: token || undefined,
        peerId: activePeerId || undefined,
        targetAuthHeader: activePeerId && targetAuthHeader ? targetAuthHeader : undefined,
        files,
        reload: reloadOnPush,
      })
      setLastPushResults(res.results || [])
      const pushed = (res.results || []).filter((r) => r.status === 'pushed').length
      const upToDate = (res.results || []).filter((r) => r.status === 'up_to_date').length
      const failed = (res.results || []).filter((r) => r.status === 'failed')
      if (failed.length > 0) {
        notify(
          'err',
          zh ? `推送完成但有 ${failed.length} 项失败` : `Push finished with ${failed.length} failure(s)`,
          failed.map((f) => `${f.name}: ${f.error}`).join('; '),
        )
      } else {
        notify(
          'ok',
          zh ? 'Geo 资产已同步至当前节点' : 'Geo assets synced to node',
          zh
            ? `已推送 ${pushed} 个，已是最新 ${upToDate} 个${res.reloaded ? '，并已触发热重载' : ''}`
            : `Pushed ${pushed}, up-to-date ${upToDate}${res.reloaded ? ', reloaded' : ''}`,
        )
      }
      await refresh()
    } catch (err) {
      notify('err', zh ? '推送 Geo 资产失败' : 'Geo push failed', formatGeoError(err, zh))
    } finally {
      setPushing(false)
    }
  }

  const handleOfflineUpload = async (file: File) => {
    const rawName = (uploadTargetName.trim() || file.name.trim())
    const targetName = rawName.endsWith('.dat') ? rawName : `${rawName}.dat`
    setUploading(true)
    try {
      const ent = await bffApi.geoCacheUpload(targetName, file)
      setUploadTargetName('')
      notify(
        'ok',
        zh ? `已导入控制端缓存：${ent.name}` : `Uploaded to cache: ${ent.name}`,
        zh ? `${formatBytes(ent.sizeBytes)} · ${ent.codeCount} 个分组` : `${formatBytes(ent.sizeBytes)} · ${ent.codeCount} codes`,
      )
      await refresh()
    } catch (err) {
      notify('err', zh ? '导入 .dat 文件失败' : 'Upload failed', formatGeoError(err, zh))
    } finally {
      setUploading(false)
    }
  }

  const handleSaveMeta = async () => {
    if (!editingMetaName) return
    setSavingMeta(true)
    try {
      const parsedTags = editTagsText
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
      await getClient(activePeerId).patchGeoAssetMeta(editingMetaName, {
        source: editSource.trim(),
        tags: parsedTags,
      })
      notify(
        'ok',
        zh ? `已更新 ${editingMetaName} 元数据` : `Updated metadata for ${editingMetaName}`,
        zh
          ? `来源与标签已持久化至节点 geodata/.meta.json`
          : `Source and tags persisted to node geodata/.meta.json`,
      )
      setEditingMetaName(null)
      await refresh()
    } catch (err) {
      notify('err', zh ? '更新 Geo 元数据失败' : 'Update Geo metadata failed', formatGeoError(err, zh))
    } finally {
      setSavingMeta(false)
    }
  }

  const pullDisabled = pulling || selectedPullFiles.length === 0
  const cacheEntries = cacheData?.entries || []

  return (
    <div className="space-y-5">
      {/* Section 1: Node geodata/ Inventory Table (always renders table header) */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
              <Globe2 className="h-4 w-4 text-sky-400" />
              <span>{zh ? `节点 Geo 资产列表 (${nodeAssets.length})` : `Node Geo Asset List (${nodeAssets.length})`}</span>
            </h3>
            <p className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
              {zh
                ? '工作区 geodata/ 下的 .dat 资产由同节点所有 Xray 与原生代理实例共享；支持多文件并存（以 ext:<文件名>:<分组> 区分）。'
                : 'Workspace geodata/*.dat files are shared across all Xray and native proxy instances on this node; multiple .dat files can coexist via ext:<file>:<code>.'}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> {zh ? '刷新' : 'Refresh'}
          </Button>
        </div>

        {nodeGeoUnsupported && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {zh
                ? '当前目标节点未暴露 /api/v1/assets/geo 接口（HTTP 404）。请先将目标节点的 Nexxara-core 升级至包含 Geo 资产与 proxy/xray 扩展的版本并重启。'
                : 'Target node does not expose /api/v1/assets/geo (HTTP 404). Upgrade and restart target Nexxara-core with proxy/xray extensions.'}
            </span>
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full min-w-[720px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--subtle)]/70 text-[11px] font-medium text-[var(--fg-muted)]">
                <th className="px-3.5 py-2">{zh ? '文件名' : 'Filename'}</th>
                <th className="px-3 py-2">{zh ? '类型 / 来源 / 标签' : 'Kind / Source / Tags'}</th>
                <th className="px-3 py-2">{zh ? '大小 / 分组' : 'Size / Codes'}</th>
                <th className="px-3 py-2">{zh ? 'SHA-256' : 'SHA-256'}</th>
                <th className="px-3 py-2">{zh ? '缓存状态' : 'Sync'}</th>
                <th className="px-3 py-2">{zh ? '更新时间' : 'Updated'}</th>
                <th className="px-3 py-2 text-right">{zh ? '操作' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {nodeAssets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-[12px] text-[var(--fg-muted)]">
                    {zh
                      ? '当前节点尚未部署 Geo 资产，请在下方控制端缓存中拉取或导入 .dat 文件后推送至此节点。'
                      : 'No Geo assets deployed on this node yet. Pull or import .dat files into control-plane cache below and push.'}
                  </td>
                </tr>
              ) : (
                nodeAssets.map((a) => {
                  const cached = cacheByName.get(a.name)
                  const prov = provenanceBySha.get(a.sha256.toLowerCase())
                  const effectiveSource = a.source?.trim() || prov?.source || ''
                  const tags = a.tags || []
                  const syncState = !cached
                    ? 'node_only'
                    : cached.sha256.toLowerCase() === a.sha256.toLowerCase()
                      ? 'synced'
                      : 'outdated'
                  const isInspecting = inspectAsset === a.name
                  const isEditingMeta = editingMetaName === a.name
                  return (
                    <tr key={a.name} className="hover:bg-[var(--subtle)]/40">
                      <td className="px-3.5 py-2.5">
                        <div className="nx-mono font-semibold">{a.name}</div>
                        <div className="nx-mono text-[10.5px] text-[var(--fg-muted)]">{a.file}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1" title={a.source || prov?.url || undefined}>
                          <Badge tone="neutral">{a.kind}</Badge>
                          <Badge tone={effectiveSource ? 'info' : 'neutral'} className="max-w-[190px] truncate">
                            {formatGeoSourceLabel(effectiveSource, zh)}
                          </Badge>
                        </div>
                        {tags.length > 0 && (
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {tags.map((t) => (
                              <span
                                key={t}
                                className="nx-mono inline-flex items-center rounded border border-[var(--border)] bg-[var(--subtle)] px-1.5 py-0.5 text-[10px] text-[var(--fg-secondary)]"
                              >
                                #{t}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="nx-mono px-3 py-2.5 whitespace-nowrap text-[11.5px] text-[var(--fg-secondary)]">
                        {formatBytes(a.sizeBytes)} · {a.codeCount || 0} {zh ? '分组' : 'codes'}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="nx-mono text-[11px] text-[var(--fg-muted)]" title={a.sha256}>
                            {a.sha256.slice(0, 12)}…
                          </span>
                          <CopyButton text={a.sha256} label="SHA" />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {syncState === 'synced' && <Badge tone="ok">{zh ? '与缓存一致' : 'Synced'}</Badge>}
                        {syncState === 'outdated' && <Badge tone="warn">{zh ? '缓存有更新' : 'Update Available'}</Badge>}
                        {syncState === 'node_only' && <Badge tone="neutral">{zh ? '仅节点存在' : 'Node Only'}</Badge>}
                      </td>
                      <td className="nx-mono px-3 py-2.5 whitespace-nowrap text-[11px] text-[var(--fg-muted)]">
                        {a.updatedAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant={isEditingMeta ? 'primary' : 'secondary'}
                            onClick={() => {
                              if (isEditingMeta) {
                                setEditingMetaName(null)
                              } else {
                                setEditingMetaName(a.name)
                                setEditSource(a.source || prov?.source || '')
                                setEditTagsText((a.tags || []).join(', '))
                              }
                            }}
                          >
                            <Tag className="h-3 w-3" /> {zh ? '标签' : 'Tags'}
                          </Button>
                          <Button
                            size="sm"
                            variant={isInspecting ? 'primary' : 'secondary'}
                            onClick={() => {
                              setCodeQuery('')
                              setInspectAsset(isInspecting ? null : a.name)
                            }}
                          >
                            <Search className="h-3 w-3" /> {zh ? '分组' : 'Codes'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            title={zh ? `删除节点资产 ${a.name}` : `Delete ${a.name}`}
                            aria-label={zh ? `删除节点资产 ${a.name}` : `Delete ${a.name}`}
                            onClick={() => setPendingDelete({ scope: 'node', name: a.name })}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Inline Metadata (Source & Tags) Editor */}
        {editingMetaName && (
          <div className="nx-subtle space-y-2.5 rounded-xl border border-emerald-500/35 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                <Tag className="h-3.5 w-3.5 text-emerald-400" />
                <span className="nx-mono">{editingMetaName}</span>
                <span className="font-normal text-[var(--fg-muted)]">
                  {zh ? '· 编辑来源与标签（持久化至节点 geodata/.meta.json）' : '· Edit source & tags (persisted in node geodata/.meta.json)'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingMetaName(null)}
                className="cursor-pointer text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
              >
                {zh ? '关闭' : 'Close'}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <label className="nx-label mb-1 block">{zh ? '来源标识 (source，≤256 字节，留空清除)' : 'Source (≤256 bytes, blank to clear)'}</label>
                <input
                  type="text"
                  maxLength={256}
                  value={editSource}
                  onChange={(e) => setEditSource(e.target.value)}
                  placeholder={zh ? '如 loyalsoldier_cdn 或自定义版本说明' : 'e.g. loyalsoldier_cdn or custom build info'}
                  className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="nx-label mb-1 block">{zh ? '自定义标签 (tags，逗号分隔，最多 16 个)' : 'Tags (comma-separated, max 16)'}</label>
                <input
                  type="text"
                  value={editTagsText}
                  onChange={(e) => setEditTagsText(e.target.value)}
                  placeholder={zh ? '如 cn, prod, edge（留空清除）' : 'e.g. cn, prod, edge (blank to clear)'}
                  className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                />
              </div>
              <div className="flex items-end gap-1.5 sm:col-span-2">
                <Button size="sm" variant="primary" className="w-full" disabled={savingMeta} onClick={() => void handleSaveMeta()}>
                  {savingMeta ? (zh ? '保存中...' : 'Saving...') : zh ? '保存' : 'Save'}
                </Button>
              </div>
            </div>
          </div>
        )}

        {inUseConflict && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-600 dark:text-amber-300">
            <div className="flex flex-wrap items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {zh
                  ? `${inUseConflict.name} 正被以下已启用实例引用，需先修改规则或停用后再删除：`
                  : `${inUseConflict.name} is referenced by enabled instance(s):`}
              </span>
              {inUseConflict.usedBy.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => navigate(`/instances?path=${encodeURIComponent(p)}`)}
                  className="nx-mono cursor-pointer rounded border border-amber-500/40 bg-[var(--surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--fg)] hover:underline"
                >
                  {p} →
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setInUseConflict(null)}
              className="cursor-pointer text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              {zh ? '关闭' : 'Dismiss'}
            </button>
          </div>
        )}

        {/* Code Inspector */}
        {inspectAsset && (
          <div className="nx-subtle space-y-2 rounded-xl border border-sky-500/30 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="nx-mono text-[12px] font-semibold">
                {inspectAsset} · {zh ? `可用分组 (${codesTotal})` : `Available Codes (${codesTotal})`}
              </span>
              <input
                type="text"
                value={codeQuery}
                onChange={(e) => setCodeQuery(e.target.value)}
                placeholder={zh ? '筛选分组名（如 cn, ads, google）' : 'Filter codes...'}
                className="nx-input nx-mono w-56 rounded-md px-2.5 py-1 text-[11.5px]"
              />
            </div>
            {codesLoading ? (
              <div className="text-[11.5px] text-[var(--fg-muted)]">{zh ? '加载中...' : 'Loading...'}</div>
            ) : codes.length === 0 ? (
              <div className="text-[11.5px] text-[var(--fg-muted)]">{zh ? '无匹配分组' : 'No matching codes'}</div>
            ) : (
              <div className="flex max-h-36 flex-wrap gap-1 overflow-auto">
                {codes.map((c) => {
                  const prefix = inspectAsset.toLowerCase().includes('geoip')
                    ? `geoip:${c.toLowerCase()}`
                    : inspectAsset.toLowerCase().includes('geosite')
                      ? `geosite:${c.toLowerCase()}`
                      : `ext:${inspectAsset}:${c.toLowerCase()}`
                  return (
                    <span
                      key={c}
                      className="nx-mono rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--fg-secondary)]"
                      title={prefix}
                    >
                      {c.toLowerCase()}
                    </span>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 2: Control-Plane Geo Cache Table + Upstream Pull & Offline Import */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
              <Database className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{zh ? `控制端 Geo 缓存列表 (${cacheEntries.length})` : `Control-Plane Geo Cache (${cacheEntries.length})`}</span>
            </h3>
            <p className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
              {zh
                ? '由控制端统一通过 CDN / GitHub / 代理拉取或离线导入 .dat 文件并校验缓存，再按需增量推送至任意节点。'
                : 'Fetch via CDN, GitHub, or proxy—or import local .dat files—into control-plane cache, then push incrementally to any node.'}
            </p>
          </div>
          {hasBFF && cacheEntries.length > 0 && (
            <Button size="sm" variant="primary" disabled={pushing} onClick={() => void handlePush()}>
              <Send className={`h-3.5 w-3.5 ${pushing ? 'animate-pulse' : ''}`} />
              {pushing
                ? zh
                  ? '分片推送中...'
                  : 'Pushing...'
                : activePeerId
                  ? zh
                    ? '一键推送到接管节点'
                    : 'Push All to Peer'
                  : zh
                    ? '一键推送到当前节点'
                    : 'Push All to Node'}
            </Button>
          )}
        </div>

        {!hasBFF ? (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-600 dark:text-amber-300">
            {zh
              ? '当前为纯浏览器直连模式（无 Nexxara-W 后端），暂不可使用控制端缓存与一键拉取推送。'
              : 'Pure browser direct mode has no BFF cache backend.'}
          </div>
        ) : (
          <>
            {/* Persistent Cache Inventory Table */}
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              <table className="w-full min-w-[660px] border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--subtle)]/70 text-[11px] font-medium text-[var(--fg-muted)]">
                    <th className="px-3.5 py-2">{zh ? '文件名' : 'Filename'}</th>
                    <th className="px-3 py-2">{zh ? '来源' : 'Source'}</th>
                    <th className="px-3 py-2">{zh ? '大小 / 分组' : 'Size / Codes'}</th>
                    <th className="px-3 py-2">{zh ? 'SHA-256' : 'SHA-256'}</th>
                    <th className="px-3 py-2">{zh ? '节点同步状态' : 'Node Status'}</th>
                    <th className="px-3 py-2">{zh ? '缓存时间' : 'Cached At'}</th>
                    <th className="px-3 py-2 text-right">{zh ? '操作' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {cacheEntries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-[12px] text-[var(--fg-muted)]">
                        {zh
                          ? '控制端本地缓存为空。请在下方点击「拉取更新缓存」从上游下载，或使用「选择 .dat 导入缓存」导入本地文件。'
                          : 'Control-plane cache is empty. Pull from upstream below or click Import .dat File.'}
                      </td>
                    </tr>
                  ) : (
                    cacheEntries.map((ent) => {
                      const onNode = nodeByName.get(ent.name)
                      const isSynced = onNode && onNode.sha256.toLowerCase() === ent.sha256.toLowerCase()
                      return (
                        <tr key={ent.name} className="hover:bg-[var(--subtle)]/40">
                          <td className="px-3.5 py-2.5">
                            <div className="nx-mono font-semibold">{ent.name}</div>
                            <div className="text-[10.5px] text-[var(--fg-muted)]">{ent.kind}</div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap" title={ent.url || undefined}>
                            <Badge tone="info">{formatGeoSourceLabel(ent.source, zh)}</Badge>
                          </td>
                          <td className="nx-mono px-3 py-2.5 whitespace-nowrap text-[11.5px] text-[var(--fg-secondary)]">
                            {formatBytes(ent.sizeBytes)} · {ent.codeCount} {zh ? '分组' : 'codes'}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <span className="nx-mono text-[11px] text-[var(--fg-muted)]" title={ent.sha256}>
                                {ent.sha256.slice(0, 12)}…
                              </span>
                              <CopyButton text={ent.sha256} label="SHA" />
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {isSynced ? (
                              <Badge tone="ok">{zh ? '节点已同步' : 'Synced'}</Badge>
                            ) : onNode ? (
                              <Badge tone="warn">{zh ? '待更新' : 'Changed'}</Badge>
                            ) : (
                              <Badge tone="info">{zh ? '未部署至节点' : 'Not on Node'}</Badge>
                            )}
                          </td>
                          <td className="nx-mono px-3 py-2.5 whitespace-nowrap text-[11px] text-[var(--fg-muted)]">
                            {ent.fetchedAt.slice(0, 16).replace('T', ' ')}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <Button size="sm" variant="secondary" disabled={pushing} onClick={() => void handlePush([ent.name])}>
                                <Send className="h-3 w-3" /> {zh ? '推送' : 'Push'}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                title={zh ? `从缓存删除 ${ent.name}` : `Remove ${ent.name} from cache`}
                                aria-label={zh ? `从缓存删除 ${ent.name}` : `Remove ${ent.name} from cache`}
                                onClick={() => setPendingDelete({ scope: 'cache', name: ent.name })}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-red-500" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>

            {cacheEntries.length > 0 && (
              <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--fg-secondary)]">
                <input
                  type="checkbox"
                  checked={reloadOnPush}
                  onChange={(e) => setReloadOnPush(e.target.checked)}
                />
                {zh ? '推送后自动热重载引用 Geo 的运行中实例' : 'Auto-reload running Geo-referencing instances on push'}
              </label>
            )}

            {lastPushResults && lastPushResults.length > 0 && (
              <div className="space-y-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-[11.5px]">
                {lastPushResults.map((r) => (
                  <div key={r.name} className="flex items-center justify-between gap-2">
                    <span className="nx-mono font-medium">{r.name}</span>
                    {r.status === 'pushed' && (
                      <span className="text-emerald-500 dark:text-emerald-400">
                        {zh
                          ? `已推送（压缩后 ${formatBytes(r.compressedBytes || 0)}，${r.parts || 1} 分片）`
                          : `Pushed (${formatBytes(r.compressedBytes || 0)}, ${r.parts || 1} part(s))`}
                      </span>
                    )}
                    {r.status === 'up_to_date' && (
                      <span className="text-[var(--fg-muted)]">{zh ? 'SHA-256 一致，已跳过' : 'Up to date (skipped)'}</span>
                    )}
                    {r.status === 'failed' && <span className="text-red-500 dark:text-red-400">{r.error}</span>}
                  </div>
                ))}
              </div>
            )}

            {/* Upstream Pull & Offline Import Toolbar */}
            <div className="nx-subtle space-y-3 rounded-xl p-4">
              {/* Row 1: Upstream Source + Target Files + Pull Button */}
              <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <label className="nx-label mb-1 block">{zh ? '上游规则源' : 'Upstream Source'}</label>
                  <select
                    value={source}
                    onChange={(e) => setSource(e.target.value as 'loyalsoldier_cdn' | 'loyalsoldier' | 'v2fly' | 'custom')}
                    aria-label={zh ? '上游规则源' : 'Upstream source'}
                    className="nx-input w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  >
                    <option value="loyalsoldier_cdn">Loyalsoldier (jsDelivr CDN · {zh ? '免代理推荐' : 'CDN'})</option>
                    <option value="loyalsoldier">Loyalsoldier (GitHub Releases)</option>
                    <option value="v2fly">v2fly (GitHub Releases)</option>
                    <option value="custom">{zh ? '自定义下载 URL' : 'Custom URLs'}</option>
                  </select>
                </div>

                <div className="sm:col-span-5">
                  {source === 'custom' ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <label className="nx-label mb-1 block">geoip.dat URL</label>
                        <input
                          type="text"
                          value={customGeoIPUrl}
                          onChange={(e) => setCustomGeoIPUrl(e.target.value)}
                          placeholder="https://.../geoip.dat"
                          className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[11.5px]"
                        />
                      </div>
                      <div>
                        <label className="nx-label mb-1 block">geosite.dat URL</label>
                        <input
                          type="text"
                          value={customGeoSiteUrl}
                          onChange={(e) => setCustomGeoSiteUrl(e.target.value)}
                          placeholder="https://.../geosite.dat"
                          className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[11.5px]"
                        />
                      </div>
                    </div>
                  ) : source === 'loyalsoldier_cdn' ? (
                    <div>
                      <label className="nx-label mb-1 block">{zh ? '可选拉取代理 (HTTP / SOCKS5)' : 'Optional Proxy'}</label>
                      <input
                        type="text"
                        value={proxyUrl}
                        onChange={(e) => setProxyUrl(e.target.value)}
                        placeholder="http://127.0.0.1:7890 / socks5://127.0.0.1:1080"
                        className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                      />
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <label className="nx-label mb-1 block">{zh ? '镜像前缀 (可选)' : 'Mirror Prefix'}</label>
                        <input
                          type="text"
                          value={mirrorPrefix}
                          onChange={(e) => setMirrorPrefix(e.target.value)}
                          placeholder="https://gh-proxy.com/"
                          className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[11.5px]"
                        />
                      </div>
                      <div>
                        <label className="nx-label mb-1 block">{zh ? '拉取代理 (可选)' : 'Proxy (optional)'}</label>
                        <input
                          type="text"
                          value={proxyUrl}
                          onChange={(e) => setProxyUrl(e.target.value)}
                          placeholder="http://127.0.0.1:7890"
                          className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[11.5px]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pullDisabled}
                  className="sm:col-span-3"
                  onClick={() => void handlePullUpstream()}
                >
                  <CloudDownload className={`h-3.5 w-3.5 ${pulling ? 'animate-pulse' : ''}`} />
                  {pulling ? (zh ? '拉取校验中...' : 'Fetching...') : zh ? '拉取更新缓存' : 'Pull Upstream'}
                </Button>
              </div>

              {/* File selection & custom proxy row */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--fg-secondary)]">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[var(--fg-muted)]">{zh ? '拉取目标：' : 'Files:'}</span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input type="checkbox" checked={wantGeoIP} onChange={(e) => setWantGeoIP(e.target.checked)} />
                    <span className="nx-mono">geoip.dat</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input type="checkbox" checked={wantGeoSite} onChange={(e) => setWantGeoSite(e.target.checked)} />
                    <span className="nx-mono">geosite.dat</span>
                  </label>
                </div>
                {source === 'custom' && (
                  <input
                    type="text"
                    value={proxyUrl}
                    onChange={(e) => setProxyUrl(e.target.value)}
                    placeholder={zh ? '可选代理：http://127.0.0.1:7890 或 socks5://...' : 'Optional proxy URL'}
                    className="nx-input nx-mono w-64 rounded-md px-2 py-1 text-[11.5px]"
                  />
                )}
              </div>

              {/* Row 2: Offline Local Import */}
              <div className="grid grid-cols-1 items-center gap-2 border-t border-[var(--border)] pt-2.5 sm:grid-cols-12">
                <div className="text-[11.5px] font-medium text-[var(--fg-secondary)] sm:col-span-4">
                  {zh ? '离线导入本地 .dat（支持多实例自定义命名）' : 'Offline Import Local .dat'}
                </div>
                <input
                  type="text"
                  value={uploadTargetName}
                  onChange={(e) => setUploadTargetName(e.target.value)}
                  placeholder={zh ? '自定义文件名（可选，如 geosite-corp.dat）' : 'Target name (optional, e.g. corp.dat)'}
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-5"
                />
                <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[12px] font-medium transition hover:border-[var(--fg)] sm:col-span-3">
                  <Upload className="h-3.5 w-3.5" />
                  {uploading ? (zh ? '导入中...' : 'Importing...') : zh ? '选择 .dat 导入缓存' : 'Import .dat File'}
                  <input
                    type="file"
                    accept=".dat"
                    disabled={uploading}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) void handleOfflineUpload(f)
                      e.target.value = ''
                    }}
                  />
                </label>
              </div>
            </div>
          </>
        )}
      </section>

      <ConfirmModal
        open={pendingDelete !== null}
        busy={deleting}
        title={
          pendingDelete?.scope === 'node'
            ? zh
              ? `确认删除节点 Geo 资产「${pendingDelete.name}」？`
              : `Delete Node Geo Asset "${pendingDelete.name}"?`
            : zh
              ? `确认清理控制端缓存「${pendingDelete?.name || ''}」？`
              : `Delete Cached Geo File "${pendingDelete?.name || ''}"?`
        }
        description={
          pendingDelete?.scope === 'node'
            ? zh
              ? '将从当前节点工作区 geodata/ 移除该 .dat 文件；若仍被已启用实例引用，服务端会拦截并返回引用清单。'
              : 'Removes this .dat file from node workspace geodata/. Deletion is blocked if referenced by enabled instances.'
            : zh
              ? '仅从控制端本地缓存移除，不影响已推送到各节点的副本；后续可重新拉取或离线导入。'
              : 'Removes only from control-plane local cache without affecting copies already deployed on nodes.'
        }
        confirmLabel={deleting ? (zh ? '删除中...' : 'Deleting...') : zh ? '确认删除' : 'Delete'}
        cancelLabel={zh ? '取消' : 'Cancel'}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return
          const { scope, name } = pendingDelete
          setDeleting(true)
          try {
            if (scope === 'node') {
              setInUseConflict(null)
              await getClient(activePeerId).deleteGeoAsset(name)
              if (inspectAsset === name) setInspectAsset(null)
              if (editingMetaName === name) setEditingMetaName(null)
              notify('ok', zh ? `已删除节点资产 ${name}` : `Deleted ${name}`)
            } else {
              await bffApi.geoCacheDelete(name)
              notify('ok', zh ? `已清理缓存 ${name}` : `Removed ${name}`)
            }
            setPendingDelete(null)
            await refresh()
          } catch (err) {
            if (scope === 'node' && err instanceof APIRequestError && err.status === 409) {
              const usedBy = extractUsedByPaths(err)
              setInUseConflict({ name, usedBy })
              setPendingDelete(null)
              notify(
                'err',
                zh ? `无法删除 ${name}（正被实例引用）` : `Cannot delete ${name} (in use)`,
                usedBy.length > 0
                  ? zh
                    ? `请先在引用实例中移除相关规则或停用实例：${usedBy.join(', ')}`
                    : `Remove rules or disable: ${usedBy.join(', ')}`
                  : err.message,
              )
            } else {
              notify('err', zh ? '删除失败' : 'Delete failed', formatGeoError(err, zh))
            }
          } finally {
            setDeleting(false)
          }
        }}
      />
    </div>
  )
}

/**
 * Shared lightweight Geo status banner + datalist suggestions for ProxyVisualEditor & XrayVisualWorkbench.
 */
export function GeoRoutingHintBar({
  referencedValues,
  zh,
  onOpenGeoAssets,
  domainDatalistId,
  ipDatalistId,
}: {
  referencedValues: string[]
  zh: boolean
  onOpenGeoAssets?: () => void
  domainDatalistId?: string
  ipDatalistId?: string
}) {
  const { getClient } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const { data: nodeGeo = [] } = useQuery({
    queryKey: ['assets', 'geo', activePeerId],
    queryFn: () => getClient(activePeerId).listGeoAssets().catch(() => [] as GeoAssetMeta[]),
    staleTime: 30_000,
  })

  const hasGeoSite = nodeGeo.some((a) => a.name === 'geosite.dat')
  const hasGeoIP = nodeGeo.some((a) => a.name === 'geoip.dat')

  const { data: siteCodes } = useQuery({
    queryKey: ['assets', 'geo', 'codes', 'geosite.dat', activePeerId],
    queryFn: () => getClient(activePeerId).getGeoCodes('geosite.dat', undefined, 150).catch(() => null),
    enabled: Boolean(domainDatalistId) && hasGeoSite,
    staleTime: 60_000,
  })

  const { data: ipCodes } = useQuery({
    queryKey: ['assets', 'geo', 'codes', 'geoip.dat', activePeerId],
    queryFn: () => getClient(activePeerId).getGeoCodes('geoip.dat', undefined, 150).catch(() => null),
    enabled: Boolean(ipDatalistId) && hasGeoIP,
    staleTime: 60_000,
  })

  const neededFiles = useMemo(() => extractReferencedGeoFiles(referencedValues), [referencedValues])
  const presentSet = useMemo(() => new Set(nodeGeo.map((a) => a.name)), [nodeGeo])
  const missingFiles = useMemo(() => neededFiles.filter((f) => !presentSet.has(f)), [neededFiles, presentSet])

  const domainOptions = useMemo(() => {
    const base = ['geosite:cn', 'geosite:geolocation-!cn', 'geosite:category-ads-all', 'geosite:private', 'geosite:google', 'geosite:openai']
    const set = new Set(base)
    for (const c of siteCodes?.codes || []) {
      set.add(`geosite:${c.toLowerCase()}`)
    }
    return Array.from(set).slice(0, 160)
  }, [siteCodes])

  const ipOptions = useMemo(() => {
    const base = ['geoip:cn', 'geoip:private', 'geoip:us', 'geoip:hk', 'geoip:jp', 'geoip:sg']
    const set = new Set(base)
    for (const c of ipCodes?.codes || []) {
      set.add(`geoip:${c.toLowerCase()}`)
    }
    return Array.from(set).slice(0, 160)
  }, [ipCodes])

  return (
    <>
      {domainDatalistId && (
        <datalist id={domainDatalistId}>
          {domainOptions.map((opt) => (
            <option key={opt} value={opt} />
          ))}
        </datalist>
      )}
      {ipDatalistId && (
        <datalist id={ipDatalistId}>
          {ipOptions.map((opt) => (
            <option key={opt} value={opt} />
          ))}
        </datalist>
      )}

      {missingFiles.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-700 dark:text-amber-300">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {zh
              ? `当前路由引用了节点缺失的 Geo 资产：${missingFiles.join(', ')}。启用实例前请先推送至节点 geodata/。`
              : `Rules reference missing Geo asset(s): ${missingFiles.join(', ')}. Push to node geodata/ before enabling.`}
          </span>
          {onOpenGeoAssets && (
            <Button size="sm" variant="primary" onClick={onOpenGeoAssets}>
              <Globe2 className="h-3.5 w-3.5" />
              {zh ? '打开节点 Geo 资产推送' : 'Open Geo Assets'}
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--subtle)]/60 px-3 py-2 text-[11.5px] text-[var(--fg-muted)]">
          <span className="flex flex-wrap items-center gap-2">
            {nodeGeo.length > 0 ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                <span>{zh ? '节点已就绪 Geo 数据：' : 'Node Geo assets ready:'}</span>
                {nodeGeo.map((a) => (
                  <Badge key={a.name} tone="ok" className="nx-mono text-[10.5px]">
                    {a.name} ({a.codeCount || 0})
                  </Badge>
                ))}
              </>
            ) : (
              <>
                <Globe2 className="h-3.5 w-3.5" />
                <span>
                  {zh
                    ? '节点尚未部署 geoip.dat / geosite.dat，如需使用 geosite: / geoip: 分流请先在节点资产中推送。'
                    : 'No geoip.dat / geosite.dat deployed yet; push via Node Assets to enable geosite:/geoip: routing.'}
                </span>
              </>
            )}
          </span>
          {onOpenGeoAssets && (
            <button
              type="button"
              onClick={onOpenGeoAssets}
              className="cursor-pointer font-medium text-sky-400 hover:underline"
            >
              {zh ? '管理 Geo 资产 →' : 'Manage Geo Assets →'}
            </button>
          )}
        </div>
      )}
    </>
  )
}
