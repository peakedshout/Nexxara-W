import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  addEdge,
  Background,
  ConnectionMode,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
} from '@xyflow/react'
import { useNavigate, useSearchParams } from 'react-router'
import { parse as parseYAML, stringify as stringifyYAML } from 'yaml'
import type {
  ClusterNodeSummary,
  GraphCompileResult,
  InstanceLinkRequest,
  InstanceLinkResult,
  MeshCompileResult,
  MeshNodeSpec,
} from '../../api/types'
import { Button } from '../../design-system/primitives'
import { cn, formatRate } from '../../lib/format'
import {
  buildFromCoreClusterGraph,
  buildFromCoreInstancesGraph,
  buildL3InstanceConstellation,
  buildL4ClusterStarMap,
  runLayoutAlgorithm,
  type LayoutAlgorithm,
  type StarNodeData,
} from '../../lib/graphLayout'
import { defaultOutboundByProtocol, genUUID, type AnyObj } from '../../lib/xraySchemas'
import { useConnectionStore } from '../../stores/connectionStore'
import { useSSEStore } from '../../stores/sseStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'
import { FloatingEdge } from './FloatingEdge'
import { FitViewController, GraphNodeCard, NodeContextMenu } from './GraphNodeCard'
import { TopologyInspector } from './TopologyInspector'
import { TopologyLeftRail } from './TopologyLeftRail'
import type { ExtLinkDraftState, ExtNodeDraftState, PairDraftState } from './TopologyModals'
import { TopologyToolbar } from './TopologyToolbar'
import {
  buildL2GraphDocument,
  createL2ComponentNode,
  updateTopologyEdgeData,
  updateTopologyNodeSpec,
} from './l2GraphActions'
import { buildMeshGraphSpec, createDraftClusterNode, downloadMeshBundleZip } from './meshCompiler'
import {
  buildL2InstanceGraph,
  computeConnectedLineage,
  formatL2EdgeLabel,
  getAccent,
  meshPreset,
  nextFreePosition,
  summarizeL2Node,
  type Dimension,
} from './topologyModel'

const TopologyModals = lazy(() => import('./TopologyModals').then((m) => ({ default: m.TopologyModals })))
const CreateInstanceDrawer = lazy(() =>
  import('../instances/CreateInstanceDrawer').then((m) => ({ default: m.CreateInstanceDrawer })),
)

interface GraphSnapshot {
  nodes: Node<StarNodeData>[]
  edges: Edge[]
}

const MAX_HISTORY = 40
const REMOTE_SUMMARY_TTL_MS = 15_000

function cloneSnapshot(nodes: Node<StarNodeData>[], edges: Edge[]): GraphSnapshot {
  return {
    nodes: nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: {
        ...n.data,
        spec: JSON.parse(JSON.stringify(n.data.spec || {})) as AnyObj,
        inputs: n.data.inputs ? [...n.data.inputs] : undefined,
        outputs: n.data.outputs ? [...n.data.outputs] : undefined,
        badges: n.data.badges ? [...n.data.badges] : undefined,
      },
    })),
    edges: edges.map((e) => ({
      ...e,
      data: JSON.parse(JSON.stringify(e.data || {})) as AnyObj,
    })),
  }
}

function TopologyStudioInner() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { getClient, hasExtension, hostMeta } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)
  const enterStepUpContext = useStepUpVaultStore((s) => s.enterContext)
  const { lang, theme, notify } = useUIStore()
  const latestMetrics = useSSEStore((s) => s.latestMetrics)
  const zh = lang === 'zh'

  const [dim, setDim] = useState<Dimension>(() => (hasExtension('cluster') ? 'L4' : 'L3'))
  const [plannerMode, setPlannerMode] = useState(false)
  const [algo, setAlgo] = useState<LayoutAlgorithm>('layered-lr')
  const [services, setServices] = useState<string[]>([])
  const [selectedService, setSelectedService] = useState('')
  const [docMeta, setDocMeta] = useState<{ version?: string; instanceId?: string; engine?: string; instanceNodeId?: string; instanceSpec?: AnyObj }>({})
  const [fitTrigger, setFitTrigger] = useState(0)
  const [focusTarget, setFocusTarget] = useState<{ x: number; y: number; seq: number } | null>(null)

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<StarNodeData>>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)

  // Step 2: Single-step Undo/Redo history stack, Quick Search, and Right-Click Context Menu
  const [historyPast, setHistoryPast] = useState<GraphSnapshot[]>([])
  const [historyFuture, setHistoryFuture] = useState<GraphSnapshot[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; nodeId: string; label: string } | null>(null)

  // On-demand Tier-1 remote node summary cache (15s TTL — zero polling pressure on Core)
  const summaryCacheRef = useRef<Map<string, { data: ClusterNodeSummary; fetchedAt: number }>>(new Map())
  const [remoteSummary, setRemoteSummary] = useState<ClusterNodeSummary | null>(null)
  const [remoteSummaryLoading, setRemoteSummaryLoading] = useState(false)
  const [remoteSummaryErr, setRemoteSummaryErr] = useState('')

  const [protoDrawerKind, setProtoDrawerKind] = useState<'inbound' | 'outbound' | null>(null)
  const [compilePreview, setCompilePreview] = useState<GraphCompileResult | null>(null)
  const [previewDrawer, setPreviewDrawer] = useState(false)
  const [isGraphDirty, setIsGraphDirty] = useState(false)

  // L3 Multi-instance orchestration dialogs
  const [pairDraft, setPairDraft] = useState<PairDraftState | null>(null)
  const [pairPreview, setPairPreview] = useState<InstanceLinkResult | null>(null)
  const [pairPreviewTab, setPairPreviewTab] = useState<'from' | 'to'>('from')
  const [pairingBusy, setPairingBusy] = useState(false)

  const [createInstOpen, setCreateInstOpen] = useState(false)
  const [extNodeDraft, setExtNodeDraft] = useState<ExtNodeDraftState | null>(null)
  const [extLinkDraft, setExtLinkDraft] = useState<ExtLinkDraftState | null>(null)
  const [extLinkBusy, setExtLinkBusy] = useState(false)

  // L4 Cluster orchestration settings
  const [meshDefaultMode, setMeshDefaultMode] = useState<'auto' | 'direct' | 'p2p' | 'relay' | 'hybrid' | 'p2p_only' | 'relay_only'>('auto')
  const [includeLeaves, setIncludeLeaves] = useState(false)
  const [meshResult, setMeshResult] = useState<MeshCompileResult | null>(null)
  const [meshBundleDrawer, setMeshBundleDrawer] = useState(false)
  const [activeBundleId, setActiveBundleId] = useState('')
  const [bundleFileTab, setBundleFileTab] = useState<'service' | 'manager' | 'runtime'>('service')
  const [stepUpPromptSeq, setStepUpPromptSeq] = useState(0)

  const nodeTypes = useMemo(() => ({ star: GraphNodeCard }), [])
  const edgeTypes = useMemo(() => ({ floating: FloatingEdge }), [])

  const nodesRef = useRef(nodes)
  const edgesRef = useRef(edges)
  nodesRef.current = nodes
  edgesRef.current = edges

  const pushHistory = useCallback(() => {
    const snap = cloneSnapshot(nodesRef.current, edgesRef.current)
    setHistoryPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snap])
    setHistoryFuture([])
  }, [])

  const clearHistory = useCallback(() => {
    setHistoryPast([])
    setHistoryFuture([])
  }, [])

  const handleUndo = useCallback(() => {
    setHistoryPast((prev) => {
      if (prev.length === 0) return prev
      const previous = prev[prev.length - 1]
      const currentSnap = cloneSnapshot(nodesRef.current, edgesRef.current)
      setHistoryFuture((f) => [currentSnap, ...f.slice(0, MAX_HISTORY - 1)])
      setNodes(previous.nodes)
      setEdges(previous.edges)
      setSelectedNodeId(null)
      setSelectedEdgeId(null)
      setIsGraphDirty(prev.length > 1)
      return prev.slice(0, -1)
    })
  }, [setEdges, setNodes])

  const handleRedo = useCallback(() => {
    setHistoryFuture((prev) => {
      if (prev.length === 0) return prev
      const next = prev[0]
      const currentSnap = cloneSnapshot(nodesRef.current, edgesRef.current)
      setHistoryPast((p) => [...p.slice(-(MAX_HISTORY - 1)), currentSnap])
      setNodes(next.nodes)
      setEdges(next.edges)
      setSelectedNodeId(null)
      setSelectedEdgeId(null)
      setIsGraphDirty(true)
      return prev.slice(1)
    })
  }, [setEdges, setNodes])

  // Keyboard shortcuts: Ctrl/Cmd+Z (Undo), Ctrl/Cmd+Shift+Z or Ctrl+Y (Redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return
      }
      if ((dim !== 'L2' && dim !== 'L4') || !(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault()
        handleUndo()
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault()
        handleRedo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dim, handleRedo, handleUndo])

  // Unsaved-changes browser unload guard
  useEffect(() => {
    if (!isGraphDirty || (dim !== 'L2' && dim !== 'L4')) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dim, isGraphDirty])

  const currentLayoutScope = useMemo(() => {
    if (dim === 'L4') return 'cluster'
    if (dim === 'L3') return 'instances'
    if (dim === 'L2' && selectedService) return `instance:${selectedService}`
    return ''
  }, [dim, selectedService])

  const persistScopedLayout = useCallback(
    (list: Node<StarNodeData>[]) => {
      if (!currentLayoutScope || list.length === 0) return
      const positions: Record<string, { x: number; y: number }> = {}
      for (const n of list) {
        positions[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
      }
      void getClient().graphSaveLayout({ positions }, currentLayoutScope).catch(() => {})
    },
    [currentLayoutScope, getClient],
  )

  const loadDimensionData = useCallback(
    async (targetDim: Dimension, targetSvc: string, layoutAlgo: LayoutAlgorithm, withLeaves = includeLeaves) => {
      try {
        if (targetDim === 'L4') {
          const instancesList = await getClient().instances().catch(() => [])
          try {
            const clusterDoc = await getClient().graphCluster(withLeaves)
            const built = buildFromCoreClusterGraph(clusterDoc, instancesList.length, layoutAlgo)
            setNodes(built.nodes)
            setEdges(built.edges)
          } catch {
            const cNodes = hasExtension('cluster') ? await getClient().clusterNodes().catch(() => []) : []
            const built = buildL4ClusterStarMap(hostMeta?.localNode?.peerId || '', instancesList.length, cNodes, layoutAlgo)
            setNodes(built.nodes)
            setEdges(built.edges)
          }
          setSelectedNodeId(null)
          setSelectedEdgeId(null)
          setIsGraphDirty(false)
          clearHistory()
          setFitTrigger((n) => n + 1)
          return
        }

        if (targetDim === 'L3') {
          try {
            const instDoc = await getClient().graphInstances()
            const built = buildFromCoreInstancesGraph(instDoc, layoutAlgo)
            setServices(built.servicePaths)
            if (built.servicePaths.length === 0) setSelectedService('')
            else if (!selectedService || !built.servicePaths.includes(selectedService)) setSelectedService(built.servicePaths[0])
            setNodes(built.nodes)
            setEdges(built.edges)
          } catch {
            const [ev, runList] = await Promise.all([getClient().configs(), getClient().instances().catch(() => [])])
            const svcUnits = ev.service || []
            const nextPaths = svcUnits.map((u) => u.path)
            setServices(nextPaths)
            if (nextPaths.length === 0) setSelectedService('')
            else if (!selectedService || !nextPaths.includes(selectedService)) setSelectedService(nextPaths[0])
            const built = buildL3InstanceConstellation(svcUnits, runList, layoutAlgo)
            setNodes(built.nodes)
            setEdges(built.edges)
          }
          setSelectedNodeId(null)
          setSelectedEdgeId(null)
          setIsGraphDirty(false)
          clearHistory()
          setFitTrigger((n) => n + 1)
          return
        }

        if (targetDim === 'L2') {
          let svc = targetSvc
          if (!svc) {
            const ev = await getClient().configs()
            const list = (ev.service || []).map((u) => u.path)
            setServices(list)
            svc = list[0] || ''
            if (svc) setSelectedService(svc)
          }
          if (!svc) {
            setNodes([])
            setEdges([])
            setIsGraphDirty(false)
            clearHistory()
            return
          }
          const doc = await getClient().graphInstance(svc)
          const instNode = (doc.nodes || []).find((n) => n.kind === 'instance')
          const instSpec = instNode?.spec ? ({ ...(instNode.spec as AnyObj) }) : undefined
          const instEngine = String(instSpec?.engine || '').toLowerCase() || undefined
          setDocMeta({
            version: doc.version,
            instanceId: doc.instanceId,
            engine: instEngine,
            instanceNodeId: instNode?.id,
            instanceSpec: instSpec,
          })
          const built = buildL2InstanceGraph(doc, layoutAlgo)
          setNodes(built.nodes)
          setEdges(built.edges)
          setSelectedNodeId(null)
          setSelectedEdgeId(null)
          setCompilePreview(null)
          setIsGraphDirty(false)
          clearHistory()
          setFitTrigger((n) => n + 1)
        }
      } catch (err) {
        notify('err', zh ? '加载失败' : 'Load failed', err instanceof Error ? err.message : String(err))
      }
    },
    [clearHistory, getClient, hasExtension, hostMeta?.localNode?.peerId, includeLeaves, notify, selectedService, setEdges, setNodes, zh],
  )

  useEffect(() => {
    const qMode = searchParams.get('mode')
    const qPath = searchParams.get('path')
    if (qMode === 'instance') setDim('L2')
    else if (qMode === 'mesh') setDim('L4')
    else if (qMode === 'live') setDim('L3')
    if (qPath) setSelectedService(qPath)
    if (qMode || qPath) setSearchParams({}, { replace: true })
  }, [searchParams, setSearchParams])

  useEffect(() => {
    setSelectedNodeId(null)
    setSelectedEdgeId(null)
    setContextMenu(null)
    setIsGraphDirty(false)
    void loadDimensionData(dim, selectedService, algo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dim, selectedService, activePeerId])

  // Step 2: Safe dimension / service switch with unsaved-changes guard
  const confirmDiscardIfDirty = useCallback(() => {
    if (!isGraphDirty || (dim !== 'L2' && dim !== 'L4')) return true
    return window.confirm(
      zh ? '当前画布有未保存的编排更改，切换将放弃这些修改，是否继续？' : 'You have unsaved graph edits. Discard them and switch?',
    )
  }, [dim, isGraphDirty, zh])

  const switchDimensionSafe = useCallback(
    (nextDim: Dimension) => {
      if (nextDim === dim) return
      if (!confirmDiscardIfDirty()) return
      if (nextDim !== 'L4') setPlannerMode(false)
      setDim(nextDim)
      setSelectedNodeId(null)
      setSelectedEdgeId(null)
      setContextMenu(null)
    },
    [confirmDiscardIfDirty, dim],
  )

  const switchServiceSafe = useCallback(
    (nextPath: string) => {
      if (nextPath === selectedService) return
      if (!confirmDiscardIfDirty()) return
      setSelectedService(nextPath)
      setContextMenu(null)
    },
    [confirmDiscardIfDirty, selectedService],
  )

  const focusNodeById = useCallback((nodeId: string) => {
    const hit = nodesRef.current.find((n) => n.id === nodeId)
    if (!hit) return
    setSelectedNodeId(hit.id)
    setSelectedEdgeId(null)
    setFocusTarget({ x: hit.position.x, y: hit.position.y, seq: Date.now() })
  }, [])

  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedNodeId) || null, [nodes, selectedNodeId])
  const selectedEdge = useMemo(() => edges.find((e) => e.id === selectedEdgeId) || null, [edges, selectedEdgeId])

  const fetchRemoteSummary = useCallback(
    async (peerId: string, force = false) => {
      if (!peerId) return
      const cached = summaryCacheRef.current.get(peerId)
      if (!force && cached && Date.now() - cached.fetchedAt < REMOTE_SUMMARY_TTL_MS) {
        setRemoteSummary(cached.data)
        setRemoteSummaryErr('')
        setRemoteSummaryLoading(false)
        return
      }
      setRemoteSummaryLoading(true)
      setRemoteSummaryErr('')
      try {
        const data = await getClient().clusterNodeSummary(peerId)
        summaryCacheRef.current.set(peerId, { data, fetchedAt: Date.now() })
        setRemoteSummary(data)
      } catch (err) {
        setRemoteSummary(null)
        setRemoteSummaryErr(err instanceof Error ? err.message : String(err))
      } finally {
        setRemoteSummaryLoading(false)
      }
    },
    [getClient],
  )

  useEffect(() => {
    const canFetch = Boolean(
      dim === 'L4' &&
        selectedNode &&
        selectedNode.id !== 'node:local' &&
        !selectedNode.data.spec?.isSelf &&
        selectedNode.data.peerId &&
        selectedNode.data.kind !== 'cluster_leaf',
    )
    if (!canFetch || !selectedNode?.data.peerId) {
      setRemoteSummary(null)
      setRemoteSummaryErr('')
      setRemoteSummaryLoading(false)
      return
    }
    void fetchRemoteSummary(selectedNode.data.peerId, false)
  }, [dim, selectedNode, fetchRemoteSummary])

  const applyAlgorithmNow = (nextAlgo: LayoutAlgorithm) => {
    if (dim === 'L2' || dim === 'L4') pushHistory()
    setAlgo(nextAlgo)
    const posMap = runLayoutAlgorithm(
      nextAlgo,
      nodes.map((n) => ({ id: n.id, kind: n.data.kind })),
      edges.map((e) => ({ source: e.source, target: e.target })),
    )
    const nextList = nodes.map((n) => ({ ...n, position: posMap.get(n.id) || n.position }))
    setNodes(nextList)
    persistScopedLayout(nextList)
    setFitTrigger((n) => n + 1)
  }

  const handleNodeDoubleClick = (_: unknown, n: Node<StarNodeData>) => {
    const drill = n.data.drillTarget
    if (!drill) return
    if (drill.dim === 'L3') {
      if (!drill.peerId || drill.peerId === activePeerId) {
        switchDimensionSafe('L3')
      } else {
        setSelectedNodeId(n.id)
        setSelectedEdgeId(null)
        setStepUpPromptSeq((seq) => seq + 1)
      }
    } else if (drill.dim === 'L2' && drill.path) {
      if (!confirmDiscardIfDirty()) return
      setSelectedService(drill.path)
      setDim('L2')
    } else if (drill.dim === 'L1' && (n.data.kind === 'inbound' || n.data.kind === 'outbound')) {
      setSelectedNodeId(n.id)
      if (docMeta.engine !== 'proxy' && docMeta.engine !== 'forward') {
        setProtoDrawerKind(n.data.kind)
      }
    }
  }

  const resolveInstancePath = useCallback(
    (nodeIdOrPath: string) => {
      const hit = nodes.find((n) => n.id === nodeIdOrPath)
      if (hit?.data.instancePath) return hit.data.instancePath
      if (nodeIdOrPath.startsWith('inst:')) return nodeIdOrPath.slice(5)
      return nodeIdOrPath
    },
    [nodes],
  )

  const openCrossInstancePair = useCallback(
    (fromId: string, toId: string) => {
      const fromNode = nodes.find((n) => n.id === fromId)
      const toNode = nodes.find((n) => n.id === toId)
      const fromPath = resolveInstancePath(fromId)
      const toPath = resolveInstancePath(toId)

      const localPath = fromPath.startsWith('service/') ? fromPath : toPath.startsWith('service/') ? toPath : ''
      const extNode = toNode?.data.kind === 'external_instance' ? toNode : fromNode?.data.kind === 'external_instance' ? fromNode : null
      if (localPath && extNode) {
        const sp = extNode.data.spec || {}
        const proto = String(sp.protocol || 'vless')
        const addr = String(sp.address || extNode.data.label.split(':')[0] || '127.0.0.1')
        const port = Number(sp.port || Number(extNode.data.label.split(':')[1]) || 443)
        const tagSlug = extNode.data.label.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 24) || 'ext'
        setExtLinkDraft({
          fromPath: localPath,
          targetLabel: extNode.data.label,
          protocol: proto,
          address: addr,
          port,
          secret: String(sp.secret || genUUID()),
          outboundTag: `to-${tagSlug}`,
          setAsDefault: false,
          domains: '',
        })
        return
      }

      if (fromNode?.data.kind === 'external_client' || toNode?.data.kind === 'external_client') {
        notify('info', zh ? '客户端接入端口请双击实例进入「单实例」配置入站' : 'Configure client ingress inside Single Instance view')
        return
      }

      if (!fromPath.startsWith('service/') || !toPath.startsWith('service/') || fromPath === toPath) return
      const toName = toPath.replace(/^service\//, '').replace(/\.yaml$/, '')
      setPairPreview(null)
      setPairPreviewTab('from')
      setPairDraft({
        fromPath,
        toPath,
        linkType: 'nxrpc_reverse',
        network: 'tcp',
        addr: `127.0.0.1:${21440 + Math.floor(Math.random() * 400)}`,
        nodeName: `${toName}-agent`,
      })
    },
    [nodes, notify, resolveInstancePath, zh],
  )

  const handleAddExternalInstance = () => {
    if (!extNodeDraft) return
    const host = extNodeDraft.address.trim()
    const port = Number(extNodeDraft.port) || 443
    if (!host) {
      notify('err', zh ? '请输入外部实例地址' : 'Enter address')
      return
    }
    const label = extNodeDraft.name.trim() || `${host}:${port}`
    const id = `ext:custom:${Date.now().toString(36)}`
    const position = nextFreePosition(nodes, 2)
    const nextNode: Node<StarNodeData> = {
      id,
      type: 'star',
      position,
      data: {
        kind: 'external_instance',
        label,
        status: 'configured',
        subtitle: `${extNodeDraft.protocol.toUpperCase()} · ${host}:${port}`,
        inputs: [`${extNodeDraft.protocol.toUpperCase()}:${port}`],
        outputs: [host],
        badges: [extNodeDraft.protocol.toUpperCase()],
        spec: {
          name: label,
          protocol: extNodeDraft.protocol,
          address: host,
          port,
          secret: extNodeDraft.secret.trim() || genUUID(),
        },
      },
    }
    const nextList = [...nodes, nextNode]
    setNodes(nextList)
    persistScopedLayout(nextList)
    setSelectedNodeId(id)
    setSelectedEdgeId(null)
    setExtNodeDraft(null)
    setFitTrigger((n) => n + 1)
  }

  const handleApplyExternalLink = async () => {
    if (!extLinkDraft) return
    setExtLinkBusy(true)
    try {
      const raw = await getClient().getConfigRaw(extLinkDraft.fromPath)
      const doc = (parseYAML(raw.content) || {}) as AnyObj
      const outs = [...((doc.outbounds as AnyObj[] | undefined) || [])]
      const ob = defaultOutboundByProtocol(extLinkDraft.protocol, extLinkDraft.outboundTag)
      const st = (ob.settings || {}) as AnyObj
      if (Array.isArray(st.vnext) && st.vnext[0]) {
        const v0: AnyObj = { ...(st.vnext[0] as AnyObj), address: extLinkDraft.address, port: Number(extLinkDraft.port) || 443 }
        if (Array.isArray(v0.users) && v0.users[0] && extLinkDraft.secret.trim()) {
          v0.users = [{ ...(v0.users[0] as AnyObj), id: extLinkDraft.secret.trim() }]
        }
        st.vnext = [v0]
      } else if (Array.isArray(st.servers) && st.servers[0]) {
        const s0: AnyObj = { ...(st.servers[0] as AnyObj), address: extLinkDraft.address, port: Number(extLinkDraft.port) || 443 }
        if (extLinkDraft.secret.trim() && (extLinkDraft.protocol === 'trojan' || extLinkDraft.protocol === 'shadowsocks')) {
          s0.password = extLinkDraft.secret.trim()
        }
        st.servers = [s0]
      }
      ob.settings = st
      if (extLinkDraft.setAsDefault) outs.unshift(ob)
      else outs.push(ob)

      const routing = (doc.routing || { domainStrategy: 'AsIs', rules: [] }) as AnyObj
      const rules = [...((routing.rules as AnyObj[] | undefined) || [])]
      const domains = extLinkDraft.domains.split(',').map((s) => s.trim()).filter(Boolean)
      if (domains.length > 0) {
        rules.unshift({ type: 'field', domain: domains, outboundTag: extLinkDraft.outboundTag })
      }
      doc.outbounds = outs
      doc.routing = { ...routing, rules }

      const nextYaml = stringifyYAML(doc)
      const val = await getClient().validateConfig(extLinkDraft.fromPath, nextYaml)
      if (!val.ok) {
        notify('err', zh ? '配置校验未通过' : 'Validation failed', val.issues?.[0]?.message)
        return
      }
      await getClient().saveConfigRaw(extLinkDraft.fromPath, nextYaml, raw.etag)
      await getClient().nodeReload()
      setExtLinkDraft(null)
      notify('ok', zh ? '已关联外部实例并热重载' : 'Linked external instance & reloaded')
      await loadDimensionData('L3', selectedService, algo)
    } catch (err) {
      notify('err', zh ? '关联失败' : 'Link failed', err instanceof Error ? err.message : String(err))
    } finally {
      setExtLinkBusy(false)
    }
  }

  const handleInstanceLifecycle = async (path: string, action: 'start' | 'stop' | 'restart' | 'delete') => {
    try {
      let nextSvc = selectedService
      if (action === 'delete') {
        if (!window.confirm(zh ? `确定删除实例 ${path}？` : `Delete instance ${path}?`)) return
        await getClient().deleteConfig(path)
        await getClient().nodeReload()
        if (selectedService === path) {
          nextSvc = ''
          setSelectedService('')
        }
        notify('ok', zh ? '已删除实例' : 'Instance deleted')
      } else {
        await getClient().instanceAction(path, action)
        notify('ok', zh ? `已执行 ${action}` : `Action ${action} ok`)
      }
      await loadDimensionData('L3', nextSvc, algo)
    } catch (err) {
      notify('err', zh ? '操作失败' : 'Action failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleRunCrossInstancePair = async (dryRun: boolean) => {
    if (!pairDraft) return
    setPairingBusy(true)
    try {
      const req: InstanceLinkRequest = {
        fromPath: pairDraft.fromPath,
        toPath: pairDraft.toPath,
        linkType: pairDraft.linkType,
        network: pairDraft.linkType === 'nxrpc_reverse' || pairDraft.linkType === 'nxrpc_forward' ? pairDraft.network : undefined,
        listenAddr: pairDraft.addr.trim() || undefined,
        nodeName: pairDraft.linkType === 'nxrpc_reverse' ? pairDraft.nodeName.trim() || undefined : undefined,
        dryRun,
      }
      const res = await getClient().graphInstanceLink(req)
      setPairPreview(res)
      if (!res.valid) {
        notify('err', zh ? '配对校验未通过' : 'Link validation failed', res.issues?.[0]?.message)
        return
      }
      if (dryRun) {
        notify('ok', zh ? '双端配置预校验通过' : 'Dual-side validation passed')
        return
      }
      setPairDraft(null)
      setPairPreview(null)
      notify('ok', zh ? '已原子配对并热重载生效' : 'Atomically linked & reloaded')
      await loadDimensionData('L3', selectedService, algo)
    } catch (err) {
      notify('err', zh ? '配对失败' : 'Pairing failed', err instanceof Error ? err.message : String(err))
    } finally {
      setPairingBusy(false)
    }
  }

  const connectPairL2 = useCallback(
    (source: string, target: string) => {
      if (!source || !target || source === target) return
      const s = nodes.find((n) => n.id === source)
      const d = nodes.find((n) => n.id === target)
      if (!s || !d) return

      const sk = s.data.kind
      const dk = d.data.kind

      if (sk === 'external_client' || dk === 'external_client' || sk === 'coordinator' || dk === 'coordinator') {
        notify('info', zh ? '客户端/信令端点由入站与隧道配置自动推导，无需手动连线' : 'Client/signal endpoints are derived automatically')
        return
      }

      if (sk === 'transport' || dk === 'transport') {
        const trNode = sk === 'transport' ? s : d
        const otherNode = sk === 'transport' ? d : s
        const trName = String(trNode.data.spec.name || trNode.data.label)
        if (otherNode.data.kind === 'inbound') {
          pushHistory()
          const edgeId = `e:${trNode.id}->${otherNode.id}:${Date.now()}`
          const spec: AnyObj = { endpoint: trName }
          setEdges((eds) =>
            addEdge(
              {
                source: trNode.id,
                target: otherNode.id,
                id: edgeId,
                type: 'floating',
                label: formatL2EdgeLabel('bind', spec, `nexxara:${trName}`, zh),
                data: { kind: 'bind', spec },
              },
              eds,
            ),
          )
          setSelectedEdgeId(edgeId)
          setSelectedNodeId(null)
          setIsGraphDirty(true)
          return
        }
        if (otherNode.data.kind === 'outbound') {
          pushHistory()
          const edgeId = `e:${otherNode.id}->${trNode.id}:${Date.now()}`
          const spec: AnyObj = { endpoint: trName, mode: 'hybrid' }
          setEdges((eds) =>
            addEdge(
              {
                source: otherNode.id,
                target: trNode.id,
                id: edgeId,
                type: 'floating',
                label: formatL2EdgeLabel('bind', spec, `nexxara:${trName}`, zh),
                data: { kind: 'bind', spec },
              },
              eds,
            ),
          )
          setSelectedEdgeId(edgeId)
          setSelectedNodeId(null)
          setIsGraphDirty(true)
          return
        }
        notify('err', zh ? '隧道仅支持与入站或出站建立绑定连线' : 'Transports can only bind to inbounds or outbounds')
        return
      }

      if ((sk === 'inbound' && dk === 'router') || (sk === 'router' && dk === 'inbound')) {
        pushHistory()
        const inNode = sk === 'inbound' ? s : d
        const rtNode = sk === 'router' ? s : d
        const edgeId = `e:${inNode.id}->${rtNode.id}:${Date.now()}`
        setEdges((eds) =>
          addEdge({ source: inNode.id, target: rtNode.id, id: edgeId, type: 'floating', label: 'dispatch', data: { kind: 'route', spec: {} } }, eds),
        )
        setSelectedEdgeId(edgeId)
        setSelectedNodeId(null)
        setIsGraphDirty(true)
        return
      }

      if ((sk === 'inbound' && dk === 'outbound') || (sk === 'outbound' && dk === 'inbound')) {
        pushHistory()
        const inNode = sk === 'inbound' ? s : d
        const outNode = sk === 'outbound' ? s : d
        const inTag = String(inNode.data.spec.tag || inNode.data.label)
        const spec: AnyObj = { type: 'field', inboundTag: [inTag] }
        const edgeId = `e:${inNode.id}->${outNode.id}:${Date.now()}`
        setEdges((eds) =>
          addEdge(
            { source: inNode.id, target: outNode.id, id: edgeId, type: 'floating', label: formatL2EdgeLabel('route', spec, `in:${inTag}`, zh), data: { kind: 'route', spec } },
            eds,
          ),
        )
        setSelectedEdgeId(edgeId)
        setSelectedNodeId(null)
        setIsGraphDirty(true)
        return
      }

      if ((sk === 'router' && dk === 'outbound') || (sk === 'outbound' && dk === 'router')) {
        pushHistory()
        const rtNode = sk === 'router' ? s : d
        const outNode = sk === 'outbound' ? s : d
        const spec: AnyObj = { type: 'field', domain: ['domain:example.com'] }
        const edgeId = `e:${rtNode.id}->${outNode.id}:${Date.now()}`
        setEdges((eds) =>
          addEdge(
            { source: rtNode.id, target: outNode.id, id: edgeId, type: 'floating', label: formatL2EdgeLabel('route', spec, 'domain(1)', zh), data: { kind: 'route', spec } },
            eds,
          ),
        )
        setSelectedEdgeId(edgeId)
        setSelectedNodeId(null)
        setIsGraphDirty(true)
        return
      }

      notify('err', zh ? '不支持该类型的组件直接连线' : 'Unsupported connection between these component kinds')
    },
    [nodes, notify, pushHistory, setEdges, zh],
  )

  const connectPairCluster = useCallback(
    (source: string, target: string) => {
      if (!source || !target || source === target) return
      pushHistory()
      const edgeId = `m:${source}->${target}:${Date.now()}`
      setEdges((eds) =>
        addEdge(
          {
            source,
            target,
            id: edgeId,
            type: 'floating',
            label: meshDefaultMode,
            data: { kind: 'tunnel', mode: meshDefaultMode, viaNodes: [], targetEndpoint: '' },
          },
          eds,
        ),
      )
      setSelectedEdgeId(edgeId)
      setSelectedNodeId(null)
      setIsGraphDirty(true)
    },
    [meshDefaultMode, pushHistory, setEdges],
  )

  const onCanvasConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return
      if (dim === 'L4') {
        if (!plannerMode) {
          notify('info', zh ? '当前为运行态观测模式' : 'Live operational view', zh ? '如需连线生成配置包，请点击顶栏「离线编排」切换。' : 'Enable Mesh Planner in the toolbar to draw offline links.')
          return
        }
        connectPairCluster(conn.source, conn.target)
      } else if (dim === 'L2') connectPairL2(conn.source, conn.target)
      else if (dim === 'L3') openCrossInstancePair(conn.source, conn.target)
    },
    [dim, plannerMode, connectPairCluster, connectPairL2, openCrossInstancePair, notify, zh],
  )

  const handleDiscardGraph = async () => {
    await loadDimensionData(dim, selectedService, algo)
    notify('info', zh ? '已放弃画布未保存更改' : 'Graph changes discarded')
  }

  const removeEdgeById = (edgeId: string) => {
    if (dim === 'L2' || dim === 'L4') pushHistory()
    setEdges((es) => es.filter((e) => e.id !== edgeId))
    if (selectedEdgeId === edgeId) setSelectedEdgeId(null)
    setIsGraphDirty(true)
  }

  const disconnectNodeEdges = (nodeId: string) => {
    if (dim !== 'L2' && dim !== 'L4') return
    const hasEdges = edges.some((e) => e.source === nodeId || e.target === nodeId)
    if (!hasEdges) return
    pushHistory()
    setEdges((es) => es.filter((e) => e.source !== nodeId && e.target !== nodeId))
    setIsGraphDirty(true)
    notify('info', zh ? '已断开该节点全部连线' : 'Disconnected all edges')
  }

  const duplicateNodeById = (nodeId: string) => {
    const src = nodes.find((n) => n.id === nodeId)
    if (!src) return
    if (dim === 'L4') {
      if (src.id === 'node:local' || src.data.kind === 'coordinator') return
      pushHistory()
      const role = (src.data.spec.role || (src.data.kind === 'entry' || src.data.kind === 'transit' || src.data.kind === 'egress' || src.data.kind === 'gateway' ? src.data.kind : 'egress')) as MeshNodeSpec['role']
      const existingIds = new Set(nodes.map((n) => n.id))
      let num = nodes.length + 1
      while (existingIds.has(`${role}-${num}`)) num++
      const newId = `${role}-${num}`
      const clonedSpec = JSON.parse(JSON.stringify(src.data.spec || {})) as AnyObj
      clonedSpec.id = newId
      clonedSpec.name = newId
      clonedSpec.peerId = `Peer${role}${Date.now().toString(36)}`
      const nextNode: Node<StarNodeData> = {
        ...src,
        id: newId,
        position: { x: src.position.x + 48, y: src.position.y + 185 },
        data: { ...src.data, label: newId, spec: clonedSpec },
      }
      const nextList = [...nodes, nextNode]
      setNodes(nextList)
      persistScopedLayout(nextList)
      setSelectedNodeId(newId)
      setSelectedEdgeId(null)
      setIsGraphDirty(true)
    } else if (dim === 'L2') {
      if (src.data.kind === 'router' || src.data.kind === 'external_client' || src.data.kind === 'coordinator') return
      pushHistory()
      const suffix = Date.now().toString(36).slice(-4)
      const clonedSpec = JSON.parse(JSON.stringify(src.data.spec || {})) as AnyObj
      const baseTag = String(clonedSpec.tag || clonedSpec.name || src.data.kind)
      const nextTag = `${baseTag}-${suffix}`
      if (src.data.kind === 'transport') {
        clonedSpec.name = nextTag
      } else {
        clonedSpec.tag = nextTag
        if (typeof clonedSpec.port === 'number' && clonedSpec.port > 0) {
          clonedSpec.port = clonedSpec.port + 1
        }
      }
      const det = summarizeL2Node({ kind: src.data.kind, label: nextTag, spec: clonedSpec })
      const nextNode: Node<StarNodeData> = {
        ...src,
        id: `${src.id}-copy-${suffix}`,
        position: { x: src.position.x + 36, y: src.position.y + 185 },
        data: {
          ...src.data,
          label: det.title,
          subtitle: det.subtitle,
          inputs: det.inputs,
          outputs: det.outputs,
          badges: det.badges,
          spec: clonedSpec,
        },
      }
      setNodes((prev) => [...prev, nextNode])
      setSelectedNodeId(nextNode.id)
      setSelectedEdgeId(null)
      setIsGraphDirty(true)
    }
  }

  const handleNodesChange = useCallback(
    (changes: NodeChange<Node<StarNodeData>>[]) => {
      const removedIds: string[] = []
      const filtered: NodeChange<Node<StarNodeData>>[] = []
      for (const ch of changes) {
        if (ch.type === 'remove') {
          if (dim === 'L4' && ch.id === 'node:local') {
            notify('err', zh ? '本机节点不可删除' : 'Local node cannot be removed')
            continue
          }
          if (dim === 'L3') {
            const hit = nodes.find((n) => n.id === ch.id)
            if (hit?.data.kind !== 'external_instance') {
              continue
            }
          }
          removedIds.push(ch.id)
        }
        filtered.push(ch)
      }
      if (removedIds.length > 0 && (dim === 'L2' || dim === 'L4')) {
        pushHistory()
      }
      if (filtered.length > 0) onNodesChange(filtered)
      if (removedIds.length > 0) {
        const rmSet = new Set(removedIds)
        setEdges((es) => es.filter((e) => !rmSet.has(e.source) && !rmSet.has(e.target)))
        if (selectedNodeId && rmSet.has(selectedNodeId)) setSelectedNodeId(null)
        if (dim === 'L2' || dim === 'L4') setIsGraphDirty(true)
        if (dim === 'L4' || dim === 'L3') {
          persistScopedLayout(nodes.filter((n) => !rmSet.has(n.id)))
        }
      }
    },
    [dim, nodes, notify, onNodesChange, persistScopedLayout, pushHistory, selectedNodeId, setEdges, zh],
  )

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removedIds = changes.filter((c) => c.type === 'remove').map((c) => c.id)
      if (removedIds.length > 0 && (dim === 'L2' || dim === 'L4')) {
        pushHistory()
      }
      onEdgesChange(changes)
      if (removedIds.length > 0) {
        if (selectedEdgeId && removedIds.includes(selectedEdgeId)) setSelectedEdgeId(null)
        if (dim === 'L2' || dim === 'L4') setIsGraphDirty(true)
      }
    },
    [dim, onEdgesChange, pushHistory, selectedEdgeId],
  )

  const deleteNodeById = (targetId: string) => {
    if (dim === 'L4') {
      if (targetId === 'node:local') {
        notify('err', zh ? '本机节点不可删除' : 'Local node cannot be removed')
        return
      }
      pushHistory()
      const nextList = nodes.filter((n) => n.id !== targetId)
      setNodes(nextList)
      setEdges((es) => es.filter((e) => e.source !== targetId && e.target !== targetId))
      persistScopedLayout(nextList)
      setIsGraphDirty(true)
    } else if (dim === 'L3') {
      const hit = nodes.find((n) => n.id === targetId)
      if (hit?.data.kind === 'external_instance') {
        const nextList = nodes.filter((n) => n.id !== targetId)
        setNodes(nextList)
        setEdges((es) => es.filter((e) => e.source !== targetId && e.target !== targetId))
        persistScopedLayout(nextList)
      } else if (hit?.data.instancePath) {
        void handleInstanceLifecycle(hit.data.instancePath, 'delete')
      }
    } else if (dim === 'L2') {
      pushHistory()
      setNodes((ns) => ns.filter((n) => n.id !== targetId))
      setEdges((es) => es.filter((e) => e.source !== targetId && e.target !== targetId))
      setIsGraphDirty(true)
    }
    if (selectedNodeId === targetId) setSelectedNodeId(null)
  }

  const deleteSelected = () => {
    if (selectedNodeId) {
      deleteNodeById(selectedNodeId)
    } else if (selectedEdgeId && (dim === 'L2' || dim === 'L4')) {
      removeEdgeById(selectedEdgeId)
    }
  }

  const addL2Component = (kind: 'inbound' | 'outbound' | 'transport' | 'router', protoOrType: string) => {
    if (kind === 'router') {
      const existingRouter = nodes.find((n) => n.data.kind === 'router')
      if (existingRouter) {
        focusNodeById(existingRouter.id)
        notify('info', zh ? '当前实例已存在路由器节点，已为你选中' : 'Router already exists — selected')
        return
      }
    }
    pushHistory()
    const created = createL2ComponentNode(kind, protoOrType, nodes, docMeta.engine)
    setNodes((prev) => [...prev, created])
    setSelectedNodeId(created.id)
    setSelectedEdgeId(null)
    setIsGraphDirty(true)
    setFitTrigger((n) => n + 1)
  }

  const addClusterNode = (role: MeshNodeSpec['role']) => {
    pushHistory()
    const created = createDraftClusterNode(role, nodes)
    const nextList: Node<StarNodeData>[] = [...nodes, created]
    setNodes(nextList)
    persistScopedLayout(nextList)
    setSelectedNodeId(created.id)
    setSelectedEdgeId(null)
    setIsGraphDirty(true)
    setFitTrigger((n) => n + 1)
  }

  const replaceSelectedNodeSpec = (nextSpec: AnyObj) => {
    if (!selectedNodeId) return
    if (dim === 'L2' || dim === 'L4') pushHistory()
    setIsGraphDirty(true)
    setNodes((prev) => prev.map((n) => (n.id === selectedNodeId ? updateTopologyNodeSpec(n, dim, nextSpec) : n)))
  }

  const updateSelectedNodeSpec = (patch: AnyObj) => {
    if (!selectedNode) return
    replaceSelectedNodeSpec({ ...selectedNode.data.spec, ...patch })
  }

  const updateSelectedEdgeData = (patch: AnyObj) => {
    if (!selectedEdgeId) return
    if (dim === 'L2' || dim === 'L4') pushHistory()
    setIsGraphDirty(true)
    setEdges((prev) =>
      prev.map((e) => (e.id === selectedEdgeId ? updateTopologyEdgeData(e, dim, patch, meshDefaultMode, zh) : e)),
    )
  }

  const buildL2Doc = () => buildL2GraphDocument(selectedService, docMeta, nodes, edges)

  const handlePreviewL2 = async () => {
    if (!selectedService) return
    try {
      const dry = await getClient().graphCompile(buildL2Doc())
      setCompilePreview(dry)
      setPreviewDrawer(true)
    } catch (err) {
      notify('err', zh ? '编译失败' : 'Compile failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleApplyL2 = async () => {
    if (!selectedService) return
    try {
      const doc = buildL2Doc()
      const dry = await getClient().graphCompile(doc)
      setCompilePreview(dry)
      if (!dry.valid) {
        setPreviewDrawer(true)
        notify('err', zh ? '校验未通过' : 'Invalid', dry.issues?.[0]?.message)
        return
      }
      await getClient().graphApplyInstance(selectedService, doc, true)
      setIsGraphDirty(false)
      clearHistory()
      notify('ok', zh ? '已应用并重载' : 'Applied')
      await loadDimensionData('L2', selectedService, algo)
    } catch (err) {
      notify('err', zh ? '应用失败' : 'Apply failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleCompileMesh = async () => {
    const spec = buildMeshGraphSpec(nodes, edges, meshDefaultMode)
    if (!spec) {
      notify('err', zh ? '请至少添加 2 个集群节点并建立连线' : 'Add at least 2 nodes and 1 link first')
      return
    }
    try {
      const res = await getClient().graphMeshCompile(spec)
      setMeshResult(res)
      const keys = Object.keys(res.nodes || {})
      if (keys.length > 0) setActiveBundleId(keys[0])
      setMeshBundleDrawer(true)
      notify(res.valid ? 'ok' : 'err', res.valid ? (zh ? `已生成 ${keys.length} 份节点配置` : `Compiled ${keys.length}`) : zh ? '编译失败' : 'Failed', res.issues?.[0]?.message)
    } catch (err) {
      notify('err', zh ? '编译失败' : 'Compile failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleApplyCompiledNodeLocally = async (item: { servicePath?: string; serviceYaml?: string }) => {
    if (!item.servicePath || !item.serviceYaml) return
    try {
      const path = item.servicePath.startsWith('service/') ? item.servicePath : `service/${item.servicePath}`
      const val = await getClient().validateConfig(path, item.serviceYaml)
      if (!val.ok) {
        notify('err', zh ? '校验未通过' : 'Invalid', val.issues?.[0]?.message)
        return
      }
      await getClient().saveConfigRaw(path, item.serviceYaml)
      await getClient().nodeReload()
      notify('ok', zh ? `已部署到本机 (${path})` : `Applied locally (${path})`)
    } catch (err) {
      notify('err', zh ? '部署失败' : 'Apply failed', err instanceof Error ? err.message : String(err))
    }
  }

  const handleDownloadZip = () => {
    if (!meshResult) return
    void downloadMeshBundleZip(meshResult)
  }

  const handleTakeoverPeer = useCallback(
    async (
      peerId: string,
      label: string,
      credential: string | { username: string; password: string },
      idleMinutes = 15,
    ) => {
      try {
        const exchanged = await getClient().exchangeStepUpCredential(peerId, credential, idleMinutes)
        enterStepUpContext(peerId, label, exchanged.authHeader, exchanged.ttlMs)
        notify('info', zh ? `已接管 ${label}，正在展开节点实例结构` : `Connected to ${label} — drilling into instances`)
        setDim('L3')
      } catch (err) {
        notify('err', zh ? '认证失败' : 'Authentication failed', err instanceof Error ? err.message : String(err))
      }
    },
    [enterStepUpContext, getClient, notify, zh],
  )

  const instanceTransports = useMemo(
    () => nodes.filter((n) => n.data.kind === 'transport').map((n) => ({ name: String(n.data.spec.name || n.data.label), type: String(n.data.spec.type || 'tunnel') })),
    [nodes],
  )
  const instanceOutboundTags = useMemo(
    () => nodes.filter((n) => n.data.kind === 'outbound').map((n) => String(n.data.spec.tag || n.data.label)),
    [nodes],
  )

  const nodeDisplayLabel = useCallback(
    (n: { data: { label: string; labelI18n?: { zh: string; en: string } } }) =>
      n.data.labelI18n ? (zh ? n.data.labelI18n.zh : n.data.labelI18n.en) : n.data.label,
    [zh],
  )

  const quickConnectOptions = useMemo(() => {
    if (!selectedNode) return []
    const existing = new Set(edges.map((e) => `${e.source}->${e.target}`))
    const out: { label: string; source: string; target: string }[] = []

    if (dim === 'L4' && selectedNode.data.kind !== 'coordinator') {
      for (const n of nodes) {
        if (n.id !== selectedNode.id && n.data.kind !== 'coordinator' && !existing.has(`${selectedNode.id}->${n.id}`)) {
          out.push({ label: nodeDisplayLabel(n), source: selectedNode.id, target: n.id })
        }
      }
    } else if (dim === 'L3' && selectedNode.data.kind === 'instance_planet') {
      for (const n of nodes) {
        if (n.id !== selectedNode.id && (n.data.kind === 'instance_planet' || n.data.kind === 'external_instance')) {
          out.push({ label: nodeDisplayLabel(n), source: selectedNode.id, target: n.id })
        }
      }
    } else if (dim === 'L3' && selectedNode.data.kind === 'external_instance') {
      for (const n of nodes) {
        if (n.data.kind === 'instance_planet') {
          out.push({ label: `${nodeDisplayLabel(n)} →`, source: n.id, target: selectedNode.id })
        }
      }
    } else if (dim === 'L2') {
      const k = selectedNode.data.kind
      for (const n of nodes) {
        if (n.id === selectedNode.id) continue
        if (k === 'inbound' && (n.data.kind === 'outbound' || n.data.kind === 'router') && !existing.has(`${selectedNode.id}->${n.id}`)) {
          out.push({ label: nodeDisplayLabel(n), source: selectedNode.id, target: n.id })
        } else if (k === 'inbound' && n.data.kind === 'transport' && !existing.has(`${n.id}->${selectedNode.id}`)) {
          out.push({ label: nodeDisplayLabel(n), source: n.id, target: selectedNode.id })
        } else if (k === 'outbound' && n.data.kind === 'transport' && !existing.has(`${selectedNode.id}->${n.id}`)) {
          out.push({ label: nodeDisplayLabel(n), source: selectedNode.id, target: n.id })
        } else if (k === 'transport' && n.data.kind === 'inbound' && !existing.has(`${selectedNode.id}->${n.id}`)) {
          out.push({ label: nodeDisplayLabel(n), source: selectedNode.id, target: n.id })
        } else if (k === 'transport' && n.data.kind === 'outbound' && !existing.has(`${n.id}->${selectedNode.id}`)) {
          out.push({ label: nodeDisplayLabel(n), source: n.id, target: selectedNode.id })
        }
      }
    }
    return out
  }, [selectedNode, dim, edges, nodes, nodeDisplayLabel])

  const handleSelectEdge = useCallback((edgeId: string) => {
    setSelectedEdgeId(edgeId)
    setSelectedNodeId(null)
  }, [])

  // Step 3: Live SSE telemetry overlay map (zero full-graph reload flicker!)
  const liveTelemetryByNodeId = useMemo(() => {
    const map = new Map<string, { bps: number; status?: string; rttMs?: number }>()
    const instSamples = latestMetrics?.instances || []
    if (dim === 'L3' && instSamples.length > 0) {
      for (const n of nodes) {
        const p = n.data.instancePath
        if (!p) continue
        const s = instSamples.find((x) => x.path === p)
        if (!s) continue
        const bps = (s.inReadBps || 0) + (s.inWriteBps || 0) + (s.outReadBps || 0) + (s.outWriteBps || 0)
        map.set(n.id, { bps, status: s.state || n.data.status })
      }
    } else if (dim === 'L2' && selectedService && instSamples.length > 0) {
      const s = instSamples.find((x) => x.path === selectedService)
      if (s) {
        const inBps = (s.inReadBps || 0) + (s.inWriteBps || 0)
        const outBps = (s.outReadBps || 0) + (s.outWriteBps || 0)
        for (const n of nodes) {
          if (n.data.kind === 'inbound' && inBps > 0) map.set(n.id, { bps: inBps })
          else if (n.data.kind === 'outbound' && outBps > 0) map.set(n.id, { bps: outBps })
        }
      }
    }
    return map
  }, [dim, latestMetrics, nodes, selectedService])

  // Step 2: Upstream + Downstream lineage tracing when a node is selected or hovered
  const lineageFocusId = selectedNodeId || hoveredNodeId
  const lineage = useMemo(() => computeConnectedLineage(lineageFocusId, edges), [lineageFocusId, edges])

  const displayNodes = useMemo(
    () =>
      nodes.map((n) => {
        const live = liveTelemetryByNodeId.get(n.id)
        const liveMetricText =
          live && live.bps > 0
            ? formatRate(live.bps)
            : live?.rttMs && live.rttMs > 0
              ? `${live.rttMs} ms`
              : n.data.metricText
        const inLineage = !lineage || lineage.nodeIds.has(n.id)
        return {
          ...n,
          selected: n.id === selectedNodeId,
          data: {
            ...n.data,
            status: live?.status || n.data.status,
            metricText: liveMetricText,
            liveBps: live?.bps || 0,
            dimmed: Boolean(lineage && !inLineage),
            lineageActive: Boolean(lineage && inLineage && n.id !== selectedNodeId),
          },
        }
      }),
    [lineage, liveTelemetryByNodeId, nodes, selectedNodeId],
  )

  const displayEdges = useMemo(
    () =>
      edges.map((e) => {
        const srcLive = liveTelemetryByNodeId.get(e.source)?.bps || 0
        const dstLive = liveTelemetryByNodeId.get(e.target)?.bps || 0
        const inLineage = !lineage || lineage.edgeIds.has(e.id)
        return {
          ...e,
          selected: e.id === selectedEdgeId,
          data: {
            ...((e.data as AnyObj) || {}),
            dimmed: Boolean(lineage && !inLineage),
            highlighted: Boolean(lineage && lineage.edgeIds.has(e.id)),
            liveBps: Math.max(srcLive, dstLive),
            onSelectEdge: handleSelectEdge,
          },
        }
      }),
    [edges, handleSelectEdge, lineage, liveTelemetryByNodeId, selectedEdgeId],
  )

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return []
    return nodes
      .filter((n) => n.data.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q) || (n.data.subtitle || '').toLowerCase().includes(q))
      .slice(0, 6)
  }, [nodes, searchQuery])

  const selectedNodeEdges = useMemo(
    () => (selectedNode ? edges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id) : []),
    [selectedNode, edges],
  )
  const meshTransitCandidates = useMemo(
    () =>
      nodes.filter((n) => {
        if (dim !== 'L4' || n.data.spec?.tier === 'leaf') return false
        const infra = Array.isArray(n.data.spec?.infra) ? (n.data.spec.infra as string[]) : []
        return infra.includes('hop') || n.data.kind === 'transit' || n.data.spec?.role === 'transit'
      }),
    [dim, nodes],
  )

  const isL4Planner = dim === 'L4' && plannerMode
  const showInspector = Boolean(selectedNode || selectedEdge || dim === 'L2' || isL4Planner)
  const contextNode = contextMenu ? nodes.find((n) => n.id === contextMenu.nodeId) || null : null

  const togglePlannerMode = () => {
    if (plannerMode) {
      if (isGraphDirty && !window.confirm(zh ? '退出离线编排将放弃当前草稿并恢复真实集群运行态，确定继续？' : 'Exit Mesh Planner and reload live cluster state?')) {
        return
      }
      setPlannerMode(false)
      setIsGraphDirty(false)
      clearHistory()
      void loadDimensionData('L4', selectedService, algo)
    } else {
      setPlannerMode(true)
    }
  }

  return (
    <div className="flex h-full min-h-[640px] flex-col gap-3">
      {/* SINGLE UNIFIED WORKBENCH TOOLBAR */}
      <TopologyToolbar
        zh={zh}
        dim={dim}
        algo={algo}
        services={services}
        selectedService={selectedService}
        searchQuery={searchQuery}
        searchOpen={searchOpen}
        searchMatches={searchMatches}
        isL4Planner={isL4Planner}
        includeLeaves={includeLeaves}
        isGraphDirty={isGraphDirty}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        canDeleteSelected={Boolean(
          (selectedNodeId && (dim === 'L2' || isL4Planner || (dim === 'L3' && selectedNode?.data.kind === 'external_instance'))) ||
            (selectedEdgeId && (dim === 'L2' || isL4Planner)),
        )}
        nodeDisplayLabel={nodeDisplayLabel}
        onSwitchDimension={switchDimensionSafe}
        onSwitchService={switchServiceSafe}
        onSearchQueryChange={setSearchQuery}
        onSearchOpenChange={setSearchOpen}
        onFocusNode={focusNodeById}
        onApplyAlgorithm={applyAlgorithmNow}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onDiscard={() => void handleDiscardGraph()}
        onDeleteSelected={deleteSelected}
        onRefresh={() => void loadDimensionData(dim, selectedService, algo)}
        onToggleLeaves={() => {
          const next = !includeLeaves
          setIncludeLeaves(next)
          void loadDimensionData('L4', selectedService, algo, next)
        }}
        onTogglePlanner={togglePlannerMode}
        onCompileMesh={() => void handleCompileMesh()}
        onOpenCreateInstance={() => setCreateInstOpen(true)}
        onPreviewL2={() => void handlePreviewL2()}
        onApplyL2={() => void handleApplyL2()}
      />

      {/* Offline Mesh Planner Mode Notice Strip */}
      {isL4Planner && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-[12px] text-amber-700 dark:text-amber-300">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            <span>
              {zh
                ? '离线编排模式 (Mesh Planner)：当前画布的节点增删与连线仅用于编译导出多节点配置包，不会修改在线集群状态。'
                : 'Offline Mesh Planner: canvas edits compile into exportable node bundles without altering the live cluster.'}
            </span>
          </div>
          <Button size="sm" variant="secondary" onClick={togglePlannerMode}>
            {zh ? '返回运行态视图' : 'Return to Live View'}
          </Button>
        </div>
      )}

      {/* UNIFIED WORKBENCH: Left Roster/Palette | Center Full-Bleed Canvas | Contextual Right Inspector */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 lg:grid-cols-12">
        {/* Left Rail */}
        <TopologyLeftRail
          zh={zh}
          dim={dim}
          instanceEngine={docMeta.engine}
          isL4Planner={isL4Planner}
          nodes={nodes}
          services={services}
          selectedNodeId={selectedNodeId}
          nodeDisplayLabel={nodeDisplayLabel}
          onFocusNode={focusNodeById}
          onNodeDoubleClick={(n) => handleNodeDoubleClick(null, n)}
          onAddClusterNode={addClusterNode}
          onApplyMeshPreset={(k) => {
            pushHistory()
            const p = meshPreset(k)
            setNodes(p.nodes)
            setEdges(p.edges)
            setSelectedNodeId(null)
            setSelectedEdgeId(null)
            setIsGraphDirty(true)
            setFitTrigger((n) => n + 1)
          }}
          onDrillServiceL2={(p) => {
            setSelectedService(p)
            setDim('L2')
          }}
          onOpenAddExternal={() =>
            setExtNodeDraft({ name: 'remote-node', protocol: 'vless', address: 'example.com', port: 443, secret: genUUID() })
          }
          onAddL2Component={addL2Component}
        />

        {/* Center Clean Canvas */}
        <div
          data-tour="topo-canvas"
          className={cn(
            'relative order-1 h-[420px] overflow-hidden rounded-xl border border-[var(--border)] bg-[#f4f6fa] sm:h-[540px] lg:order-2 lg:h-auto lg:min-h-[540px] dark:bg-[#080a0f]',
            showInspector ? 'lg:col-span-7' : 'lg:col-span-10',
          )}
        >
          {/* Floating Operational Mode HUD Pill */}
          <div className="pointer-events-none absolute top-3 left-3 z-10 flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)]/90 px-2.5 py-1 text-[11px] backdrop-blur-xs">
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                isL4Planner ? 'bg-amber-400' : 'bg-emerald-400',
              )}
            />
            <span className="font-medium text-[var(--fg)]">
              {isL4Planner
                ? zh
                  ? '离线编排草稿'
                  : 'Offline Planner'
                : dim === 'L4'
                  ? zh
                    ? '运行态集群拓扑 · 点击节点查看详情 / 双击钻取'
                    : 'Live Cluster Map · Click to inspect / Double-click to drill'
                  : dim === 'L3'
                    ? zh
                      ? '节点多实例视图 · 点击查看 / 双击进入内部结构'
                      : 'Node Instances · Click to inspect / Double-click for L2'
                    : zh
                      ? '单实例内部编排 (L2)'
                      : 'Instance Internal Graph (L2)'}
            </span>
          </div>
          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            connectionMode={ConnectionMode.Loose}
            connectionRadius={44}
            connectionLineStyle={{ stroke: '#38bdf8', strokeWidth: 2.2, strokeDasharray: '6 4' }}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={onCanvasConnect}
            onNodeDragStop={(_, dragged) => {
              const updated = nodes.map((n) => (n.id === dragged.id ? { ...n, position: dragged.position } : n))
              persistScopedLayout(updated)
            }}
            onNodeClick={(_, n) => {
              setSelectedNodeId(n.id)
              setSelectedEdgeId(null)
              setContextMenu(null)
            }}
            onNodeMouseEnter={(_, n) => setHoveredNodeId(n.id)}
            onNodeMouseLeave={() => setHoveredNodeId(null)}
            onNodeContextMenu={(ev, n) => {
              ev.preventDefault()
              setSelectedNodeId(n.id)
              setSelectedEdgeId(null)
              setContextMenu({ x: ev.clientX, y: ev.clientY, nodeId: n.id, label: nodeDisplayLabel(n) })
            }}
            onNodeDoubleClick={handleNodeDoubleClick}
            onEdgeClick={(_, e) => {
              setSelectedEdgeId(e.id)
              setSelectedNodeId(null)
              setContextMenu(null)
            }}
            onPaneClick={() => {
              setSelectedNodeId(null)
              setSelectedEdgeId(null)
              setContextMenu(null)
            }}
            deleteKeyCode={dim === 'L2' || isL4Planner ? ['Delete', 'Backspace'] : null}
            minZoom={0.25}
            maxZoom={1.75}
          >
            <FitViewController trigger={fitTrigger} nodeCount={nodes.length} focusTarget={focusTarget} />
            <Background gap={22} size={1.2} color={theme === 'dark' ? 'rgba(148,163,184,0.16)' : 'rgba(15,23,42,0.12)'} />
            <Controls />
            <MiniMap
              className="hidden sm:block"
              pannable
              zoomable
              bgColor={theme === 'dark' ? '#131317' : '#ffffff'}
              maskColor={theme === 'dark' ? 'rgba(9, 9, 11, 0.72)' : 'rgba(241, 245, 249, 0.72)'}
              nodeColor={(n) => getAccent((n.data as StarNodeData).kind, (n.data as StarNodeData).spec).color}
            />
          </ReactFlow>

          {dim === 'L4' && nodes.length > 1 && (
            <div className="pointer-events-none absolute bottom-3 left-14 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[var(--border)] bg-[var(--surface)]/88 px-2.5 py-1 text-[10.5px] text-[var(--fg-muted)] backdrop-blur-xs">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 border-t border-dashed border-purple-500" />
                {zh ? '控制面联邦' : 'Federation'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 rounded-full bg-emerald-500" />
                {zh ? '数据面直连' : 'P2P Direct'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-amber-500" />
                {zh ? '数据面中继' : 'Relay'}
              </span>
            </div>
          )}

          {contextMenu && contextNode && (
            <NodeContextMenu
              menu={contextMenu}
              zh={zh}
              canEdit={dim === 'L2' || isL4Planner}
              canDuplicate={
                (isL4Planner && contextNode.id !== 'node:local' && contextNode.data.kind !== 'coordinator') ||
                (dim === 'L2' && contextNode.data.kind !== 'router' && contextNode.data.kind !== 'external_client' && contextNode.data.kind !== 'coordinator')
              }
              canDelete={
                (isL4Planner && contextNode.id !== 'node:local') ||
                dim === 'L2' ||
                (dim === 'L3' && contextNode.data.kind === 'external_instance')
              }
              canDrill={Boolean(contextNode.data.drillTarget)}
              onClose={() => setContextMenu(null)}
              onFocus={() => focusNodeById(contextNode.id)}
              onDuplicate={() => duplicateNodeById(contextNode.id)}
              onDisconnect={() => disconnectNodeEdges(contextNode.id)}
              onDrill={() => handleNodeDoubleClick(null, contextNode)}
              onDelete={() => deleteNodeById(contextNode.id)}
            />
          )}
        </div>

        {/* Right Contextual Function Inspector */}
        {showInspector && (
          <TopologyInspector
            zh={zh}
            dim={dim}
            instanceEngine={docMeta.engine}
            selectedService={selectedService}
            instanceTransports={instanceTransports}
            selectedNode={selectedNode}
            selectedEdge={selectedEdge}
            selectedNodeEdges={selectedNodeEdges}
            quickConnectOptions={isL4Planner || dim !== 'L4' ? quickConnectOptions : []}
            meshDefaultMode={meshDefaultMode}
            setMeshDefaultMode={setMeshDefaultMode}
            meshTransitCandidates={meshTransitCandidates}
            onDrillToL3={() => switchDimensionSafe('L3')}
            onDrillToL2={(svcPath) => {
              if (!confirmDiscardIfDirty()) return
              setSelectedService(svcPath)
              setDim('L2')
            }}
            onTakeoverPeer={handleTakeoverPeer}
            stepUpPromptSeq={stepUpPromptSeq}
            remoteSummary={remoteSummary}
            remoteSummaryLoading={remoteSummaryLoading}
            remoteSummaryErr={remoteSummaryErr}
            onRefreshRemoteSummary={
              selectedNode?.data.peerId ? () => void fetchRemoteSummary(selectedNode.data.peerId!, true) : undefined
            }
            onOpenInstanceForm={(svcPath) => navigate(`/instances?path=${encodeURIComponent(svcPath)}`)}
            onInstanceLifecycle={handleInstanceLifecycle}
            onOpenProtoDrawer={(kind) => setProtoDrawerKind(kind)}
            onRemoveEdgeById={removeEdgeById}
            onQuickConnect={(source, target) => {
              if (dim === 'L3') openCrossInstancePair(source, target)
              else if (isL4Planner) connectPairCluster(source, target)
              else connectPairL2(source, target)
            }}
            onUpdateSelectedNodeSpec={updateSelectedNodeSpec}
            onUpdateSelectedEdgeData={updateSelectedEdgeData}
          />
        )}
      </div>

      {/* Lazy-Loaded Drawers & Modals (only downloaded when opened) */}
      {(pairDraft || protoDrawerKind || previewDrawer || meshBundleDrawer || extNodeDraft || extLinkDraft) && (
        <Suspense fallback={null}>
          <TopologyModals
            zh={zh}
            pairDraft={pairDraft}
            setPairDraft={setPairDraft}
            pairPreview={pairPreview}
            setPairPreview={setPairPreview}
            pairPreviewTab={pairPreviewTab}
            setPairPreviewTab={setPairPreviewTab}
            pairingBusy={pairingBusy}
            onRunCrossInstancePair={handleRunCrossInstancePair}
            protoDrawerKind={protoDrawerKind}
            setProtoDrawerKind={setProtoDrawerKind}
            selectedNodeKind={selectedNode?.data.kind}
            selectedNodeSpec={selectedNode?.data.spec || null}
            instanceTransports={instanceTransports}
            instanceOutboundTags={instanceOutboundTags}
            onSaveNodeSpec={replaceSelectedNodeSpec}
            previewDrawer={previewDrawer}
            setPreviewDrawer={setPreviewDrawer}
            compilePreview={compilePreview}
            meshBundleDrawer={meshBundleDrawer}
            setMeshBundleDrawer={setMeshBundleDrawer}
            meshResult={meshResult}
            activeBundleId={activeBundleId}
            setActiveBundleId={setActiveBundleId}
            bundleFileTab={bundleFileTab}
            setBundleFileTab={setBundleFileTab}
            onDownloadZip={handleDownloadZip}
            onApplyCompiledNodeLocally={handleApplyCompiledNodeLocally}
            onNavigateCluster={() => {
              setMeshBundleDrawer(false)
              navigate('/cluster')
            }}
            extNodeDraft={extNodeDraft}
            setExtNodeDraft={setExtNodeDraft}
            onAddExternalInstance={handleAddExternalInstance}
            extLinkDraft={extLinkDraft}
            setExtLinkDraft={setExtLinkDraft}
            extLinkBusy={extLinkBusy}
            onApplyExternalLink={handleApplyExternalLink}
          />
        </Suspense>
      )}

      {createInstOpen && (
        <Suspense fallback={null}>
          <CreateInstanceDrawer
            open={createInstOpen}
            onClose={() => setCreateInstOpen(false)}
            existingNames={services}
            showDrillOption
            onCreated={async ({ path, drillToL2 }) => {
              if (drillToL2) {
                setSelectedService(path)
                setDim('L2')
                await loadDimensionData('L2', path, algo)
              } else {
                await loadDimensionData('L3', path, algo)
              }
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

export function TopologyPage() {
  return (
    <ReactFlowProvider>
      <TopologyStudioInner />
    </ReactFlowProvider>
  )
}
