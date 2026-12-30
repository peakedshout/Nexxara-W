import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { json as jsonLang } from '@codemirror/lang-json'
import { yaml as yamlLang } from '@codemirror/lang-yaml'
import { MergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap } from '@codemirror/view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { basicSetup } from 'codemirror'
import {
  ArrowUpDown,
  Box,
  Columns2,
  GitBranch,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router'
import { parse as parseYAML, stringify as stringifyYAML } from 'yaml'
import { ConfigConflictError } from '../../api/client'
import type { LocalSessionRecord, ValidateResult } from '../../api/types'
import { ConnectionsTable } from '../../components/ConnectionsTable'
import { FlowInspectorDrawer } from '../../components/FlowInspectorDrawer'
import { StructuredLogViewer } from '../../components/StructuredLogViewer'
import { Badge, Button, EmptyState, PageHeader, stateTone } from '../../design-system/primitives'
import { cn, formatBytes, formatRate, shortPeerId } from '../../lib/format'
import { splitListenHostPort } from '../../lib/ingressEndpoints'
import { buildInstanceMetaMap, filterAndSortSessions } from '../../lib/sessions'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'
import { CreateInstanceDrawer } from './CreateInstanceDrawer'
import { ForwardVisualEditor } from './ForwardVisualEditor'
import { InboundConfigDrawer, OutboundConfigDrawer } from './ProtocolDrawers'
import { ProxyVisualEditor } from './ProxyVisualEditor'
import { XrayVisualWorkbench } from './XrayVisualWorkbench'
import type { DetailTab, ParsedService } from './instancePresets'

export function InstancesPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const qc = useQueryClient()
  const { theme, lang, notify } = useUIStore()
  const zh = lang === 'zh'
  const { getClient, hasExtension } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const [selectedPath, setSelectedPath] = useState('')
  const [tab, setTab] = useState<DetailTab>('visual')

  // Config editor state
  const [originalYaml, setOriginalYaml] = useState('')
  const [draftYaml, setDraftYaml] = useState('')
  const [etag, setEtag] = useState<string | null>(null)
  const [showDiff, setShowDiff] = useState(false)
  const [valResult, setValResult] = useState<ValidateResult | null>(null)
  const [conflict, setConflict] = useState(false)
  const [saving, setSaving] = useState(false)

  // Detailed Protocol Drawers
  const [editingInboundIdx, setEditingInboundIdx] = useState<number | null>(null)
  const [editingOutboundIdx, setEditingOutboundIdx] = useState<number | null>(null)

  // Connections filter
  const [connFilter, setConnFilter] = useState('')
  const [onlyActiveConn, setOnlyActiveConn] = useState(false)
  const [allInstancesConn, setAllInstancesConn] = useState(false)
  const [selectedConn, setSelectedConn] = useState<LocalSessionRecord | null>(null)

  // Create new instance drawer
  const [createOpen, setCreateOpen] = useState(false)

  const editorHostRef = useRef<HTMLDivElement | null>(null)
  const editorViewRef = useRef<EditorView | null>(null)
  const diffHostRef = useRef<HTMLDivElement | null>(null)
  const mergeViewRef = useRef<MergeView | null>(null)

  const { data: instances = [], refetch: refetchInstances, isFetching } = useQuery({
    queryKey: ['instances', activePeerId],
    queryFn: () => {
      if (activePeerId !== null && useStepUpVaultStore.getState().activePeerId !== activePeerId) {
        return Promise.reject(new Error('step-up context closed'))
      }
      return getClient(activePeerId).instances()
    },
    refetchInterval: 5000,
  })

  const { data: editView, refetch: refetchConfigs } = useQuery({
    queryKey: ['configs', activePeerId],
    queryFn: () => {
      if (activePeerId !== null && useStepUpVaultStore.getState().activePeerId !== activePeerId) {
        return Promise.reject(new Error('step-up context closed'))
      }
      return getClient(activePeerId).configs()
    },
  })

  const hasSessionsExt = hasExtension('xray') || hasExtension('forward') || hasExtension('proxy')

  const { data: sessions = [] } = useQuery({
    queryKey: ['sessions', activePeerId],
    queryFn: () => {
      if (activePeerId !== null && useStepUpVaultStore.getState().activePeerId !== activePeerId) {
        return Promise.resolve([])
      }
      return getClient(activePeerId).sessions().catch(() => [])
    },
    enabled: hasSessionsExt && tab === 'connections',
    refetchInterval: 2000,
  })

  const { data: clusterNodesForConn = [] } = useQuery({
    queryKey: ['cluster', 'nodes', activePeerId],
    queryFn: () => getClient(activePeerId).clusterNodes().catch(() => []),
    enabled: hasExtension('cluster') && tab === 'connections',
    refetchInterval: 10000,
  })

  const peerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const n of clusterNodesForConn) {
      if (n.peerId) map.set(n.peerId, n.nodeName || shortPeerId(n.peerId))
    }
    return map
  }, [clusterNodesForConn])

  const { nameById: instanceNameById, pathById: instancePathById } = useMemo(
    () => buildInstanceMetaMap(instances),
    [instances],
  )

  const managerPath = 'manager.yaml'
  const isManagerSelected = selectedPath === managerPath

  const unifiedList = useMemo(() => {
    const byPath = new Map<
      string,
      { path: string; id: string; runtimeId?: string; instanceId?: string; engine?: string; state: string; inBytes: number; outBytes: number; lastError?: string; transportCount: number }
    >()
    for (const u of editView?.service || []) {
      byPath.set(u.path, {
        path: u.path,
        id: u.path.replace(/^service\//, '').replace(/\.(yaml|yml|json)$/, ''),
        state: 'stopped',
        inBytes: 0,
        outBytes: 0,
        transportCount: 0,
      })
    }
    for (const inst of instances) {
      const inM = inst.inMonitor
      const outM = inst.outMonitor
      const friendlyName = inst.path.replace(/^service\//, '').replace(/\.(yaml|yml|json)$/, '')
      byPath.set(inst.path, {
        path: inst.path,
        id: friendlyName || inst.instanceId || inst.id,
        runtimeId: inst.id,
        instanceId: inst.instanceId,
        engine: inst.engine,
        state: inst.state,
        inBytes: (inM?.rCount || 0) + (inM?.wCount || 0),
        outBytes: (outM?.rCount || 0) + (outM?.wCount || 0),
        lastError: inst.lastError,
        transportCount: inst.transports?.length || 0,
      })
    }
    return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path))
  }, [editView, instances])

  const loadConfig = useCallback(
    async (path: string, expectedPeerId?: string | null) => {
      if (!path) return
      const peerAtStart = expectedPeerId !== undefined ? expectedPeerId : useStepUpVaultStore.getState().activePeerId
      if (useStepUpVaultStore.getState().activePeerId !== peerAtStart) return
      setSelectedPath(path)
      setValResult(null)
      setConflict(false)
      setShowDiff(false)
      try {
        if (path === managerPath) {
          const cfg = await getClient(peerAtStart).nodeConfig()
          if (useStepUpVaultStore.getState().activePeerId !== peerAtStart) return
          const yamlText = stringifyYAML(cfg)
          setOriginalYaml(yamlText)
          setDraftYaml(yamlText)
          setEtag(null)
          return
        }
        const res = await getClient(peerAtStart).getConfigRaw(path)
        if (useStepUpVaultStore.getState().activePeerId !== peerAtStart) return
        setOriginalYaml(res.content)
        setDraftYaml(res.content)
        setEtag(res.etag)
      } catch (err) {
        if (useStepUpVaultStore.getState().activePeerId !== peerAtStart) return
        notify('err', zh ? '读取配置失败' : 'Load failed', err instanceof Error ? err.message : String(err))
      }
    },
    [getClient, managerPath, notify, zh],
  )

  // Reset editor selection and stale remote content whenever switching into/out of Tier-2 Step-Up context
  useEffect(() => {
    setSelectedPath('')
    setOriginalYaml('')
    setDraftYaml('')
    setEtag(null)
    setValResult(null)
    setConflict(false)
    setShowDiff(false)
    setEditingInboundIdx(null)
    setEditingOutboundIdx(null)
  }, [activePeerId])

  useEffect(() => {
    if (useStepUpVaultStore.getState().activePeerId !== activePeerId) return
    const qPath = searchParams.get('path')
    if (qPath) {
      setSearchParams({}, { replace: true })
      void loadConfig(qPath, activePeerId)
      return
    }
    if (!selectedPath) {
      if (unifiedList.length > 0) void loadConfig(unifiedList[0].path, activePeerId)
      else if (editView !== undefined) void loadConfig(managerPath, activePeerId)
    }
  }, [activePeerId, unifiedList, editView, managerPath, selectedPath, loadConfig, searchParams, setSearchParams])

  const parsedDoc = useMemo<ParsedService | null>(() => {
    if (!draftYaml.trim()) return null
    try {
      const obj = parseYAML(draftYaml)
      if (obj && typeof obj === 'object') return obj as ParsedService
      return null
    } catch {
      return null
    }
  }, [draftYaml])

  const mutateVisualDoc = (mutator: (doc: ParsedService) => void) => {
    const base: ParsedService = parsedDoc
      ? structuredClone(parsedDoc)
      : { _nexxara: 'service', enable: true, engine: 'xray', inbounds: [], outbounds: [] }
    mutator(base)
    setDraftYaml(stringifyYAML(base))
  }

  // CodeMirror 6 mount
  useEffect(() => {
    if (tab !== 'code' || showDiff || !editorHostRef.current) return
    editorViewRef.current?.destroy()
    const isJson = selectedPath.endsWith('.json')
    const exts = [
      basicSetup,
      isJson ? jsonLang() : yamlLang(),
      EditorView.lineWrapping,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) setDraftYaml(u.state.doc.toString())
      }),
      keymap.of([
        {
          key: 'Mod-s',
          run: () => {
            if (!isManagerSelected) void handleSave(true)
            return true
          },
        },
      ]),
      EditorView.theme({
        '&': { height: '100%', fontSize: '12.5px' },
        '.cm-scroller': { fontFamily: '"JetBrains Mono", ui-monospace, monospace' },
      }),
    ]
    if (isManagerSelected) exts.push(EditorView.editable.of(false))
    if (theme === 'dark') exts.push(oneDark)
    const view = new EditorView({ state: EditorState.create({ doc: draftYaml, extensions: exts }), parent: editorHostRef.current })
    editorViewRef.current = view
    return () => {
      view.destroy()
      editorViewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, showDiff, selectedPath, theme, isManagerSelected])

  useEffect(() => {
    const view = editorViewRef.current
    if (!view) return
    const cur = view.state.doc.toString()
    if (cur !== draftYaml) {
      view.dispatch({ changes: { from: 0, to: cur.length, insert: draftYaml } })
    }
  }, [draftYaml])

  useEffect(() => {
    if (tab !== 'code' || !showDiff || !diffHostRef.current) return
    mergeViewRef.current?.destroy()
    const isJson = selectedPath.endsWith('.json')
    const exts = [basicSetup, isJson ? jsonLang() : yamlLang(), EditorView.editable.of(false)]
    if (theme === 'dark') exts.push(oneDark)
    const mv = new MergeView({
      a: { doc: originalYaml, extensions: exts },
      b: { doc: draftYaml, extensions: exts },
      parent: diffHostRef.current,
    })
    mergeViewRef.current = mv
    return () => {
      mv.destroy()
      mergeViewRef.current = null
    }
  }, [tab, showDiff, originalYaml, draftYaml, selectedPath, theme])

  const selectedUnit = unifiedList.find((u) => u.path === selectedPath)
  const isDirty = draftYaml !== originalYaml

  const handleDiscardChanges = () => {
    setDraftYaml(originalYaml)
    setValResult(null)
    setConflict(false)
    setShowDiff(false)
    notify('info', zh ? '已放弃未保存更改' : 'Changes discarded')
  }

  const selectInstanceSafe = (path: string) => {
    if (path === selectedPath) return
    if (isDirty && !isManagerSelected) {
      if (!window.confirm(zh ? '当前有未保存的更改，确定放弃并切换实例？' : 'Discard unsaved changes and switch?')) return
    }
    void loadConfig(path)
  }

  const runAction = async (action: 'start' | 'stop' | 'restart' | 'reload') => {
    if (!selectedPath || isManagerSelected) return
    try {
      await getClient().instanceAction(selectedPath, action)
      notify('ok', zh ? '操作成功' : 'Done')
      await refetchInstances()
    } catch (err) {
      notify('err', zh ? '操作失败' : 'Action failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleSave = async (reload: boolean, force = false) => {
    if (!selectedPath || isManagerSelected) return
    setSaving(true)
    try {
      const val = await getClient().validateConfig(selectedPath, draftYaml)
      setValResult(val)
      if (!val.ok) {
        notify('err', zh ? '配置校验未通过' : 'Validation failed', val.issues?.[0]?.message)
        return
      }
      const res = await getClient().saveConfigRaw(selectedPath, draftYaml, force ? null : etag)
      setConflict(false)
      if (reload) await getClient().nodeReload()
      // Re-fetch canonical disk content & ETag so consecutive saves never hit 412 when Core normalizes YAML on SaveConfig.
      try {
        const refreshed = await getClient().getConfigRaw(selectedPath)
        setOriginalYaml(refreshed.content)
        setDraftYaml(refreshed.content)
        setEtag(refreshed.etag ?? res.etag ?? null)
      } catch {
        setOriginalYaml(draftYaml)
        if (res.etag) setEtag(res.etag)
      }
      notify('ok', reload ? (zh ? '已保存并生效' : 'Saved & applied') : zh ? '已保存' : 'Saved')
      await Promise.all([
        refetchInstances(),
        refetchConfigs(),
        qc.invalidateQueries({ queryKey: ['graph'] }),
        qc.invalidateQueries({ queryKey: ['ingress-endpoints'] }),
      ])
    } catch (err) {
      if (err instanceof ConfigConflictError) {
        setConflict(true)
      } else {
        notify('err', zh ? '保存失败' : 'Save failed', err instanceof Error ? err.message : String(err))
      }
    } finally {
      setSaving(false)
    }
  }

  const handleRenameInstance = async () => {
    if (!selectedPath || isManagerSelected) return
    if (isDirty) {
      notify('err', zh ? '请先保存或放弃未保存更改再重命名' : 'Save or discard changes before renaming')
      return
    }
    const currentSlug = selectedPath.replace(/^service\//, '').replace(/\.(yaml|yml|json)$/i, '')
    const rawInput = window.prompt(
      zh ? '输入新的实例名称（将自动更新配置文件路径）：' : 'Enter new instance name (config path will be updated):',
      currentSlug,
    )
    if (rawInput === null) return
    const nextSlug = rawInput
      .trim()
      .replace(/^service\//, '')
      .replace(/\.(yaml|yml|json)$/i, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
    if (!nextSlug || nextSlug === currentSlug) return
    const ext = selectedPath.match(/\.(yaml|yml|json)$/i)?.[0] || '.yaml'
    const nextPath = `service/${nextSlug}${ext}`
    const peerAtRename = activePeerId
    try {
      const res = await getClient(peerAtRename).renameConfig(selectedPath, nextPath, true)
      const targetPath = res.to || nextPath
      await Promise.all([
        refetchInstances(),
        refetchConfigs(),
        qc.invalidateQueries({ queryKey: ['graph'] }),
        qc.invalidateQueries({ queryKey: ['ingress-endpoints'] }),
      ])
      await loadConfig(targetPath, peerAtRename)
      notify('ok', zh ? `已重命名为 ${targetPath}` : `Renamed to ${targetPath}`)
    } catch (err) {
      notify('err', zh ? '重命名失败' : 'Rename failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleDeleteInstance = async () => {
    if (!selectedPath || isManagerSelected) return
    const deletedPath = selectedPath
    const peerAtDelete = activePeerId
    if (!window.confirm(zh ? `确认删除实例 ${deletedPath}？` : `Delete ${deletedPath}?`)) return
    try {
      await getClient().deleteConfig(deletedPath)
      await getClient().nodeReload()
      const [, cfgRes] = await Promise.all([refetchInstances(), refetchConfigs()])
      const remainingPaths = (cfgRes.data?.service || [])
        .map((u) => u.path)
        .filter((p) => p && p !== deletedPath)
        .sort((a, b) => a.localeCompare(b))
      const nextPath = remainingPaths[0] || managerPath
      setOriginalYaml('')
      setDraftYaml('')
      setEtag(null)
      setValResult(null)
      setConflict(false)
      setShowDiff(false)
      await loadConfig(nextPath, peerAtDelete)
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['graph'] }),
        qc.invalidateQueries({ queryKey: ['ingress-endpoints'] }),
      ])
      notify('info', zh ? '已删除' : 'Deleted')
    } catch (err) {
      notify('err', zh ? '删除失败' : 'Delete failed', err instanceof Error ? err.message : String(err))
    }
  }

  const filteredConns = useMemo(() => {
    const matchIds =
      !allInstancesConn && selectedUnit
        ? new Set(
            [selectedUnit.runtimeId, selectedUnit.instanceId, selectedUnit.id, parsedDoc?.instanceId].filter((v): v is string =>
              Boolean(v && v.trim()),
            ),
          )
        : undefined
    return filterAndSortSessions(sessions, {
      activeOnly: onlyActiveConn,
      matchInstanceIds: matchIds,
      query: connFilter,
      sortBy: 'recent',
      peerNameById,
    })
  }, [sessions, connFilter, onlyActiveConn, allInstancesConn, selectedUnit, parsedDoc?.instanceId, peerNameById])

  const liveSelectedConn = useMemo(() => {
    if (!selectedConn) return null
    return sessions.find((s) => s.id === selectedConn.id) || selectedConn
  }, [selectedConn, sessions])

  const transports = parsedDoc?.transports || []
  const inbounds = parsedDoc?.inbounds || []
  const outbounds = parsedDoc?.outbounds || []
  const outboundTags = outbounds.map((o) => String(o.tag || '')).filter(Boolean)
  const usedLocalPorts = inbounds
    .map((ib) => Number(ib.port || 0) || splitListenHostPort(String(ib.listen || ''))?.port || 0)
    .filter((p) => p > 0)

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 lg:min-h-[620px] lg:gap-5">
      <PageHeader
        title={zh ? '实例管理' : 'Instances'}
        actions={
          <>
            <Button variant="secondary" onClick={() => { void refetchInstances(); void refetchConfigs() }}>
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            </Button>
            <Button data-tour="inst-create" variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              {zh ? '新建实例' : 'New Instance'}
            </Button>
          </>
        }
      />

      {unifiedList.length === 0 && !managerPath ? (
        <EmptyState
          icon={<Box className="h-6 w-6" />}
          title={zh ? '暂无实例' : 'No instances'}
          action={
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              {zh ? '新建实例' : 'New Instance'}
            </Button>
          }
        />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Rail */}
          <div className="nx-card flex max-h-60 flex-col overflow-hidden rounded-xl lg:col-span-3 lg:max-h-none">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-3.5 py-2.5 text-[11.5px] font-medium text-[var(--fg-muted)]">
              <span>{zh ? `代理实例 (${unifiedList.length})` : `Instances (${unifiedList.length})`}</span>
              <button type="button" onClick={() => setCreateOpen(true)} className="cursor-pointer text-[var(--fg)] hover:underline">
                + {zh ? '新建' : 'New'}
              </button>
            </div>

            <div className="flex-1 space-y-1 overflow-auto p-2">
              {unifiedList.map((u) => {
                const active = u.path === selectedPath
                return (
                  <button
                    key={u.path}
                    type="button"
                    onClick={() => selectInstanceSafe(u.path)}
                    className={cn(
                      'flex w-full cursor-pointer flex-col rounded-lg px-3 py-2.5 text-left transition',
                      active ? 'bg-[var(--elevated)] text-[var(--fg)]' : 'text-[var(--fg-secondary)] hover:bg-[var(--elevated)]/50',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium">{u.id}</span>
                        {u.engine === 'forward' && (
                          <Badge tone="info" className="px-1 py-0 text-[9.5px]">L4</Badge>
                        )}
                        {u.engine === 'proxy' && (
                          <Badge tone="ok" className="px-1 py-0 text-[9.5px]">PROXY</Badge>
                        )}
                      </span>
                      <Badge tone={stateTone(u.state)} dot>{u.state}</Badge>
                    </div>
                    <div className="nx-mono mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
                      <span className="truncate" title={u.path}>
                        {u.transportCount > 0 ? `${u.transportCount} ${zh ? '隧道' : 'tr'} · ` : ''}
                        {u.path}
                      </span>
                      <span
                        className="inline-flex shrink-0 items-center gap-1 tabular-nums"
                        title={zh ? '实例累计流量' : 'Instance cumulative traffic'}
                      >
                        <ArrowUpDown className="h-2.5 w-2.5 opacity-70" />
                        {formatBytes(u.inBytes + u.outBytes)}
                      </span>
                    </div>
                    {u.lastError && <div className="mt-1 truncate text-[10.5px] text-red-500">{u.lastError}</div>}
                  </button>
                )
              })}
            </div>

            <div className="border-t border-[var(--border)] p-2">
              <button
                type="button"
                onClick={() => {
                  if (tab === 'logs' || tab === 'connections') setTab('visual')
                  void loadConfig(managerPath)
                }}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-[12.5px] transition',
                  isManagerSelected ? 'bg-[var(--elevated)] font-medium text-[var(--fg)]' : 'text-[var(--fg-secondary)] hover:bg-[var(--elevated)]/50',
                )}
              >
                <span className="flex items-center gap-2">
                  <Settings className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                  {zh ? '节点主配置' : 'Node Config'}
                </span>
                <span className="nx-mono text-[10.5px] text-[var(--fg-muted)]">{managerPath}</span>
              </button>
            </div>
          </div>

          {/* Right Workbench */}
          <div data-tour="inst-workbench" className="nx-card flex min-h-0 flex-col overflow-hidden rounded-xl lg:col-span-9">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-2.5">
              <div className="nx-subtle inline-flex rounded-lg p-0.5 text-[12px]">
                {([
                  ['visual', zh ? '可视化配置' : 'Form'],
                  ['code', 'YAML'],
                  ...(!isManagerSelected ? [['logs', zh ? '日志' : 'Logs'] as const] : []),
                  ...(!isManagerSelected && hasSessionsExt ? [['connections', zh ? '连接' : 'Connections'] as const] : []),
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={cn(
                      'cursor-pointer rounded-md px-3 py-1 font-medium transition',
                      tab === id ? 'bg-[var(--surface)] text-[var(--fg)] shadow-xs' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {isDirty && !isManagerSelected && <Badge tone="warn" dot>{zh ? '未保存' : 'Modified'}</Badge>}
                {!isManagerSelected && selectedPath && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => navigate(`/topology?mode=instance&path=${encodeURIComponent(selectedPath)}`)}
                    >
                      <GitBranch className="h-3.5 w-3.5" />
                      {zh ? '拓扑编排' : 'Graph'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void handleRenameInstance()} title={zh ? '重命名配置文件' : 'Rename config file'}>
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void runAction('start')} title={zh ? '启动' : 'Start'}>
                      <Play className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void runAction('stop')} title={zh ? '停止' : 'Stop'}>
                      <Square className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void runAction('restart')} title={zh ? '重启' : 'Restart'}>
                      <RotateCcw className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => void handleDeleteInstance()} title={zh ? '删除' : 'Delete'}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </>
                )}
                {(tab === 'visual' || tab === 'code') && !isManagerSelected && (
                  <>
                    {isDirty && (
                      <Button size="sm" variant="secondary" onClick={handleDiscardChanges} title={zh ? '放弃更改并恢复上次保存状态' : 'Discard unsaved changes'}>
                        <Undo2 className="h-3 w-3" />
                        {zh ? '放弃更改' : 'Discard'}
                      </Button>
                    )}
                    {tab === 'code' && (
                      <Button size="sm" variant={showDiff ? 'primary' : 'secondary'} onClick={() => setShowDiff(!showDiff)}>
                        <Columns2 className="h-3 w-3" />
                        Diff
                      </Button>
                    )}
                    <Button size="sm" variant="primary" disabled={saving || !selectedPath} onClick={() => void handleSave(true)}>
                      <Save className="h-3 w-3" />
                      {saving ? '...' : zh ? '保存并应用' : 'Save & Apply'}
                    </Button>
                  </>
                )}
                {isManagerSelected && <Badge tone="neutral">{zh ? '只读视图' : 'Read-only'}</Badge>}
              </div>
            </div>

            {conflict && (
              <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-[12px] text-amber-600 dark:text-amber-300">
                <span>{zh ? '配置已被其他会话修改，是否重新加载最新内容？' : 'File changed externally.'}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => void loadConfig(selectedPath)}>{zh ? '重新加载' : 'Reload'}</Button>
                  <Button size="sm" variant="danger" onClick={() => void handleSave(true, true)}>{zh ? '覆盖保存' : 'Overwrite'}</Button>
                </div>
              </div>
            )}

            {/* TAB 1: FULL PROFESSIONAL VISUAL WORKBENCH */}
            {tab === 'visual' && (
              <div className="min-h-0 flex-1 space-y-6 overflow-auto p-5">
                {!parsedDoc ? (
                  <div className="py-10 text-center text-[12.5px] text-[var(--fg-muted)]">
                    {zh ? '当前配置暂不支持表单解析，请切换至 YAML 标签页查看。' : 'Switch to YAML tab.'}
                  </div>
                ) : isManagerSelected ? (
                  <div className="space-y-4">
                    <div className="text-[12.5px] text-[var(--fg-muted)]">
                      {zh ? '节点运行配置（只读摘要，可在 YAML 标签查看完整内容）：' : 'Node configuration (read-only):'}
                    </div>
                    <pre className="nx-subtle nx-mono overflow-auto rounded-xl p-4 text-[12px] leading-relaxed">{draftYaml}</pre>
                  </div>
                ) : parsedDoc.engine === 'forward' ? (
                  <ForwardVisualEditor doc={parsedDoc} onMutate={mutateVisualDoc} zh={zh} />
                ) : parsedDoc.engine === 'proxy' ? (
                  <ProxyVisualEditor
                    doc={parsedDoc}
                    onMutate={mutateVisualDoc}
                    zh={zh}
                    onOpenGeoAssets={() => navigate('/assets?tab=geo')}
                  />
                ) : (
                  <XrayVisualWorkbench
                    parsedDoc={parsedDoc}
                    zh={zh}
                    mutateVisualDoc={mutateVisualDoc}
                    onEditInbound={setEditingInboundIdx}
                    onEditOutbound={setEditingOutboundIdx}
                    onOpenGeoAssets={() => navigate('/assets?tab=geo')}
                  />
                )}

                {valResult && !valResult.ok && valResult.issues && (
                  <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-[12px] text-red-500">
                    {valResult.issues.map((i, idx) => (
                      <div key={idx}>{i.message}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: YAML SOURCE + DIFF */}
            {tab === 'code' && (
              <div className="min-h-0 flex-1 overflow-auto">
                {showDiff ? (
                  <div ref={diffHostRef} className="h-full min-h-[420px]" />
                ) : (
                  <div ref={editorHostRef} className="h-full min-h-[420px]" />
                )}
              </div>
            )}

            {/* TAB 3: LIVE STRUCTURED LOGS */}
            {tab === 'logs' && selectedPath && !isManagerSelected && (
              <StructuredLogViewer source={{ kind: 'instance', path: selectedPath }} zh={zh} compact />
            )}

            {/* TAB 4: LIVE CONNECTIONS */}
            {tab === 'connections' && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    <input
                      type="text"
                      value={connFilter}
                      onChange={(e) => setConnFilter(e.target.value)}
                      placeholder={zh ? '搜索目标地址 / 源地址 / 标签…' : 'Search destination, source, tag…'}
                      className="nx-input w-full rounded-md py-1 pr-2.5 pl-8 text-[12px]"
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--fg-secondary)]">
                    <input type="checkbox" checked={onlyActiveConn} onChange={(e) => setOnlyActiveConn(e.target.checked)} />
                    {zh ? '仅活跃' : 'Active only'}
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--fg-secondary)]">
                    <input type="checkbox" checked={allInstancesConn} onChange={(e) => setAllInstancesConn(e.target.checked)} />
                    {zh ? `全部实例 (${sessions.length})` : `All instances (${sessions.length})`}
                  </label>
                  {(() => {
                    let sumRx = 0
                    let sumTx = 0
                    for (const c of filteredConns) {
                      if (!c.active) continue
                      sumRx += c.rxBps || 0
                      sumTx += c.txBps || 0
                    }
                    return (
                      <span className="nx-mono hidden items-center gap-2 rounded-md bg-[var(--subtle)] px-2 py-0.5 text-[11px] sm:inline-flex">
                        <span className="text-emerald-400">↓ {formatRate(sumRx)}</span>
                        <span className="text-sky-400">↑ {formatRate(sumTx)}</span>
                      </span>
                    )
                  })()}
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                  <ConnectionsTable
                    sessions={filteredConns}
                    zh={zh}
                    peerNameById={peerNameById}
                    instanceNameById={instanceNameById}
                    selectedId={liveSelectedConn?.id}
                    onSelect={setSelectedConn}
                    showInstanceColumn={allInstancesConn}
                    compact
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Detailed Protocol Drawers */}
      <FlowInspectorDrawer
        session={liveSelectedConn}
        onClose={() => setSelectedConn(null)}
        zh={zh}
        peerNameById={peerNameById}
        instanceNameById={instanceNameById}
        instancePathById={instancePathById}
        showOpenInstanceAction={false}
        showClusterAction={hasExtension('cluster')}
      />
      <InboundConfigDrawer
        open={editingInboundIdx !== null}
        initial={editingInboundIdx !== null ? inbounds[editingInboundIdx] || null : null}
        transports={transports.map((t) => ({ name: t.name, type: t.type }))}
        onClose={() => setEditingInboundIdx(null)}
        onSave={(nextInbound) => {
          if (editingInboundIdx === null) return
          mutateVisualDoc((d) => {
            const list = [...(d.inbounds || [])]
            list[editingInboundIdx] = nextInbound
            d.inbounds = list
          })
        }}
      />

      <OutboundConfigDrawer
        open={editingOutboundIdx !== null}
        initial={editingOutboundIdx !== null ? outbounds[editingOutboundIdx] || null : null}
        transports={transports.map((t) => ({ name: t.name, type: t.type }))}
        otherOutboundTags={outboundTags}
        onClose={() => setEditingOutboundIdx(null)}
        onSave={(nextOutbound) => {
          if (editingOutboundIdx === null) return
          mutateVisualDoc((d) => {
            const list = [...(d.outbounds || [])]
            list[editingOutboundIdx] = nextOutbound
            d.outbounds = list
          })
        }}
      />

      {/* Unified Create Instance Drawer */}
      <CreateInstanceDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        existingNames={unifiedList.map((u) => u.id)}
        usedPorts={usedLocalPorts}
        onCreated={async ({ path }) => {
          await Promise.all([refetchInstances(), refetchConfigs()])
          await loadConfig(path)
          setTab('visual')
        }}
      />
    </div>
  )
}
