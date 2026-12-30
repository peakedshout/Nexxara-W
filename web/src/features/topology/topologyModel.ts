import type { Edge, Node } from '@xyflow/react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Box,
  Cable,
  Compass,
  Globe,
  Layers,
  Network,
  Radio,
  Server,
  Shield,
  Shuffle,
} from 'lucide-react'
import type { ComponentType } from 'react'
import type { GraphDocument } from '../../api/types'
import { formatRate } from '../../lib/format'
import { runLayoutAlgorithm, type LayoutAlgorithm, type StarNodeData } from '../../lib/graphLayout'
import { summarizeStreamBadges, type AnyObj } from '../../lib/xraySchemas'

export type Dimension = 'L4' | 'L3' | 'L2'

export interface AccentDef {
  zh: string
  en: string
  icon: ComponentType<{ className?: string }>
  bar: string
  iconWrap: string
  ring: string
  color: string
}

export const ACCENTS: Record<string, AccentDef> = {
  node: {
    zh: '节点',
    en: 'Node',
    icon: Server,
    bar: 'bg-sky-400',
    iconWrap: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
    ring: 'ring-sky-400/75 border-sky-400/75',
    color: '#38bdf8',
  },
  instance_planet: {
    zh: '实例',
    en: 'Instance',
    icon: Box,
    bar: 'bg-emerald-400',
    iconWrap: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    ring: 'ring-emerald-400/75 border-emerald-400/75',
    color: '#10b981',
  },
  external_instance: {
    zh: '外部实例',
    en: 'External',
    icon: Compass,
    bar: 'bg-indigo-400',
    iconWrap: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
    ring: 'ring-indigo-400/75 border-indigo-400/75',
    color: '#818cf8',
  },
  external_client: {
    zh: '客户端',
    en: 'Client',
    icon: Globe,
    bar: 'bg-sky-400',
    iconWrap: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
    ring: 'ring-sky-400/75 border-sky-400/75',
    color: '#38bdf8',
  },
  inbound: {
    zh: '入站',
    en: 'Inbound',
    icon: ArrowDownToLine,
    bar: 'bg-emerald-400',
    iconWrap: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    ring: 'ring-emerald-400/75 border-emerald-400/75',
    color: '#10b981',
  },
  router: {
    zh: '路由',
    en: 'Router',
    icon: Shuffle,
    bar: 'bg-amber-400',
    iconWrap: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    ring: 'ring-amber-400/75 border-amber-400/75',
    color: '#f59e0b',
  },
  outbound: {
    zh: '出站',
    en: 'Outbound',
    icon: ArrowUpFromLine,
    bar: 'bg-violet-400',
    iconWrap: 'bg-violet-500/15 text-violet-400 border-violet-500/30',
    ring: 'ring-violet-400/75 border-violet-400/75',
    color: '#8b5cf6',
  },
  blackhole: {
    zh: '拦截',
    en: 'Block',
    icon: Shield,
    bar: 'bg-rose-400',
    iconWrap: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    ring: 'ring-rose-400/75 border-rose-400/75',
    color: '#f43f5e',
  },
  transport: {
    zh: '隧道',
    en: 'Tunnel',
    icon: Cable,
    bar: 'bg-cyan-400',
    iconWrap: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
    ring: 'ring-cyan-400/75 border-cyan-400/75',
    color: '#06b6d4',
  },
  peer: {
    zh: '对端',
    en: 'Peer',
    icon: Network,
    bar: 'bg-indigo-400',
    iconWrap: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
    ring: 'ring-indigo-400/75 border-indigo-400/75',
    color: '#6366f1',
  },
  coordinator: {
    zh: '信令',
    en: 'Signal',
    icon: Radio,
    bar: 'bg-fuchsia-400',
    iconWrap: 'bg-fuchsia-500/15 text-fuchsia-400 border-fuchsia-500/30',
    ring: 'ring-fuchsia-400/75 border-fuchsia-400/75',
    color: '#d946ef',
  },
  cluster_seed: {
    zh: '种子',
    en: 'Seed',
    icon: Server,
    bar: 'bg-sky-400',
    iconWrap: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
    ring: 'ring-sky-400/75 border-sky-400/75',
    color: '#38bdf8',
  },
  cluster_infra: {
    zh: '设施',
    en: 'Infra',
    icon: Radio,
    bar: 'bg-fuchsia-400',
    iconWrap: 'bg-fuchsia-500/15 text-fuchsia-400 border-fuchsia-500/30',
    ring: 'ring-fuchsia-400/75 border-fuchsia-400/75',
    color: '#d946ef',
  },
  cluster_member: {
    zh: '成员',
    en: 'Member',
    icon: Network,
    bar: 'bg-emerald-400',
    iconWrap: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    ring: 'ring-emerald-400/75 border-emerald-400/75',
    color: '#10b981',
  },
  cluster_leaf: {
    zh: '叶端',
    en: 'Leaf',
    icon: Globe,
    bar: 'bg-amber-400',
    iconWrap: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    ring: 'ring-amber-400/75 border-amber-400/75',
    color: '#f59e0b',
  },
  entry: {
    zh: '入口',
    en: 'Entry',
    icon: ArrowDownToLine,
    bar: 'bg-emerald-400',
    iconWrap: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    ring: 'ring-emerald-400/75 border-emerald-400/75',
    color: '#10b981',
  },
  transit: {
    zh: '中转',
    en: 'Transit',
    icon: Shuffle,
    bar: 'bg-amber-400',
    iconWrap: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    ring: 'ring-amber-400/75 border-amber-400/75',
    color: '#f59e0b',
  },
  egress: {
    zh: '出口',
    en: 'Egress',
    icon: Shield,
    bar: 'bg-violet-400',
    iconWrap: 'bg-violet-500/15 text-violet-400 border-violet-500/30',
    ring: 'ring-violet-400/75 border-violet-400/75',
    color: '#8b5cf6',
  },
  gateway: {
    zh: '网关',
    en: 'Gateway',
    icon: Layers,
    bar: 'bg-cyan-400',
    iconWrap: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
    ring: 'ring-cyan-400/75 border-cyan-400/75',
    color: '#06b6d4',
  },
}

export function getAccent(kind: string, spec?: AnyObj): AccentDef {
  const proto = String(spec?.protocol || '').toLowerCase()
  if (kind === 'outbound' && (proto === 'blackhole' || proto === 'block')) return ACCENTS.blackhole
  return ACCENTS[kind] || ACCENTS.node
}

export function summarizeL2Node(n: { kind: string; label: string; spec: AnyObj; metrics?: AnyObj }) {
  const sp = n.spec || {}
  const met = n.metrics || {}
  let title = String(sp.tag || sp.name || n.label || '')
  let subtitle = ''
  let badges: string[] = []
  let inputs: string[] = []
  let outputs: string[] = []

  if (n.kind === 'external_client') {
    title = `${String(sp.protocol || 'client').toUpperCase()}`
    subtitle = sp.port ? `${String(sp.listen || '127.0.0.1')}:${String(sp.port)}` : ''
    outputs = subtitle ? [subtitle] : ['client']
  } else if (n.kind === 'inbound') {
    const proto = String(sp.protocol || '').toUpperCase()
    const nx = (sp.streamSettings as AnyObj | undefined)?.nexxaraSettings as AnyObj | undefined
    const ep = sp.endpoint ? String(sp.endpoint) : nx?.endpoint ? String(nx.endpoint) : ''
    const listenStr = sp.port
      ? `${String(sp.listen || '0.0.0.0')}:${String(sp.port)}`
      : sp.listen
        ? String(sp.listen)
        : ''
    subtitle = listenStr ? `${proto} · ${listenStr}` : ep ? `${proto} · ${ep}` : proto
    inputs = sp.port
      ? [`${proto}:${String(sp.port)}`]
      : listenStr
        ? [`${proto}:${listenStr.split(':').pop()}`]
        : ep
          ? [`ep:${ep}`]
          : sp.backend
            ? [`tr:${String(sp.backend)}`]
            : [proto || 'in']
    const sniff = (sp.sniffing as AnyObj | undefined)?.enabled
    outputs = [sp.defaultOutbound ? `→ ${String(sp.defaultOutbound)}` : sniff ? 'sniff → route' : '→ route']
    badges = summarizeStreamBadges(sp)
  } else if (n.kind === 'router') {
    const rules = (sp.rules as unknown[] | undefined) || []
    title = 'Router'
    const strat = String(sp.domainStrategy || (sp.defaultOutbound ? `default:${String(sp.defaultOutbound)}` : 'AsIs'))
    subtitle = `${strat} · ${rules.length} rules`
    inputs = [strat]
    outputs = [`${rules.length} rules`]
  } else if (n.kind === 'outbound') {
    const proto = String(sp.protocol || '').toUpperCase()
    const nx = (sp.streamSettings as AnyObj | undefined)?.nexxaraSettings as AnyObj | undefined
    const vnext0 = ((sp.settings as AnyObj | undefined)?.vnext as AnyObj[] | undefined)?.[0]
    const srv0 = ((sp.settings as AnyObj | undefined)?.servers as AnyObj[] | undefined)?.[0]
    const targetAddr = sp.target ? String(sp.target) : sp.address ? String(sp.address) : ''
    subtitle = nx?.target
      ? `${proto} → ${String(nx.target)}`
      : targetAddr
        ? `${proto} → ${targetAddr}`
        : vnext0?.address
          ? `${proto} · ${String(vnext0.address)}:${String(vnext0.port || 443)}`
          : proto
    inputs = [String(sp.tag || 'out')]
    outputs = nx?.target
      ? [String(nx.target)]
      : targetAddr
        ? [targetAddr]
        : vnext0?.address
          ? [`${String(vnext0.address)}:${String(vnext0.port || 443)}`]
          : srv0?.address
            ? [`${String(srv0.address)}:${String(srv0.port || 443)}`]
            : [proto.toLowerCase() || 'egress']
    badges = summarizeStreamBadges(sp)
  } else if (n.kind === 'transport') {
    const tp = String(sp.type || 'nxrpc_forward')
    const n0 = (sp.networks as AnyObj[] | undefined)?.[0]
    subtitle = n0?.address ? `${String(n0.network || 'tcp')}://${String(n0.address)}` : String(sp.mode || '')
    inputs = [n0?.address ? `${String(n0.network || 'tcp')}:${String(n0.address).split(':').pop()}` : String(sp.mode || 'auto')]
    outputs = [String(sp.nodeName || tp.replace('nxrpc_', 'nxrpc:'))]
    badges = [tp.replace('nxrpc_', 'nxrpc:')]
  } else if (n.kind === 'peer') {
    title = String(sp.peerId || n.label)
    subtitle = String(sp.mode || 'remote')
    inputs = [String(sp.mode || 'peer')]
  } else if (n.kind === 'coordinator') {
    title = 'Signal'
    subtitle = String(n.label || '')
    inputs = ['signal']
    outputs = ['relay']
    badges = ['Signal']
  }

  let metricText = ''
  const totalBps = Number(met.inRxBps || 0) + Number(met.inTxBps || 0) + Number(met.outRxBps || 0) + Number(met.outTxBps || 0)
  if (totalBps > 0) metricText = formatRate(totalBps)
  return { title, subtitle, badges, inputs, outputs, metricText }
}

export function buildL2InstanceGraph(doc: GraphDocument, algo: LayoutAlgorithm): { nodes: Node<StarNodeData>[]; edges: Edge[] } {
  const functional = (doc.nodes || []).filter((n) => n.kind !== 'instance' && n.kind !== 'node')
  const validIds = new Set(functional.map((n) => n.id))
  const edges: Edge[] = (doc.edges || [])
    .filter((e) => validIds.has(e.source) && validIds.has(e.target))
    .map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'floating',
      label: e.label || '',
      data: { kind: e.kind, spec: (e.spec || {}) as AnyObj },
    }))

  const allSaved =
    functional.length > 0 &&
    functional.every((n) => n.position !== undefined) &&
    (functional.length === 1 || functional.some((n) => (n.position?.x || 0) !== 0 || (n.position?.y || 0) !== 0))

  const posMap = allSaved
    ? null
    : runLayoutAlgorithm(
        algo,
        functional.map((n) => ({ id: n.id, kind: n.kind })),
        edges.map((e) => ({ source: e.source, target: e.target })),
      )

  const nodes: Node<StarNodeData>[] = functional.map((n) => {
    const det = summarizeL2Node({ kind: n.kind, label: n.label, spec: (n.spec || {}) as AnyObj, metrics: (n.metrics || {}) as AnyObj })
    const canDrill = n.kind === 'inbound' || n.kind === 'outbound'
    return {
      id: n.id,
      type: 'star',
      position: allSaved && n.position ? { x: n.position.x ?? 0, y: n.position.y ?? 0 } : posMap?.get(n.id) || { x: 0, y: 0 },
      data: {
        kind: n.kind,
        label: det.title,
        status: n.status,
        subtitle: det.subtitle,
        inputs: det.inputs,
        outputs: det.outputs,
        badges: det.badges,
        metricText: det.metricText,
        spec: (n.spec || {}) as AnyObj,
        drillTarget: canDrill ? { dim: 'L1' } : undefined,
      },
    }
  })
  return { nodes, edges }
}

export function meshPreset(kind: 'direct' | 'chain' | 'multi_exit'): { nodes: Node<StarNodeData>[]; edges: Edge[] } {
  const baseNodes: Node<StarNodeData>[] =
    kind === 'direct'
      ? [
          {
            id: 'entry-1',
            type: 'star',
            position: { x: 0, y: 0 },
            data: {
              kind: 'entry',
              label: 'entry-1',
              inputs: ['SOCKS:1080'],
              outputs: ['member', 'mesh'],
              badges: ['member', 'office'],
              spec: { id: 'entry-1', name: 'entry-1', peerId: 'PeerEntry111111111111111111', role: 'entry', tier: 'member', infra: [], exports: [], tags: ['office'] },
            },
          },
          {
            id: 'egress-1',
            type: 'star',
            position: { x: 0, y: 0 },
            data: {
              kind: 'egress',
              label: 'egress-1',
              inputs: ['mesh'],
              outputs: ['egress:hk-main'],
              badges: ['member', 'hk'],
              spec: { id: 'egress-1', name: 'egress-1', peerId: 'PeerEgress22222222222222222', role: 'egress', tier: 'member', infra: [], exports: [{ kind: 'egress', name: 'hk-main' }], tags: ['hk'] },
            },
          },
        ]
      : kind === 'multi_exit'
        ? [
            {
              id: 'entry-1',
              type: 'star',
              position: { x: 0, y: 0 },
              data: {
                kind: 'entry',
                label: 'entry-1',
                inputs: ['SOCKS:1080'],
                outputs: ['signal', 'relay', 'hk'],
                badges: ['seed', 'local'],
                spec: { id: 'entry-1', name: 'entry-1', peerId: 'PeerGateway1111111111111111', role: 'entry', tier: 'seed', infra: ['signal', 'relay'], exports: [], tags: ['local'] },
              },
            },
            {
              id: 'egress-hk',
              type: 'star',
              position: { x: 0, y: 0 },
              data: {
                kind: 'egress',
                label: 'egress-hk',
                inputs: ['mesh'],
                outputs: ['egress:hk'],
                badges: ['member', 'hk'],
                spec: { id: 'egress-hk', name: 'egress-hk', peerId: 'PeerExitHK22222222222222222', role: 'egress', tier: 'member', infra: [], exports: [{ kind: 'egress', name: 'hk' }], tags: ['hk'] },
              },
            },
            {
              id: 'egress-corp',
              type: 'star',
              position: { x: 0, y: 0 },
              data: {
                kind: 'egress',
                label: 'egress-corp',
                inputs: ['mesh'],
                outputs: ['service:corp'],
                badges: ['member', 'corp'],
                spec: { id: 'egress-corp', name: 'egress-corp', peerId: 'PeerExitCorp333333333333333', role: 'egress', tier: 'member', infra: [], exports: [{ kind: 'service', name: 'corp' }], tags: ['corp'], allowIps: ['10.0.0.0/8'], defaultDeny: true },
              },
            },
          ]
        : [
            {
              id: 'entry-1',
              type: 'star',
              position: { x: 0, y: 0 },
              data: {
                kind: 'entry',
                label: 'entry-1',
                inputs: ['SOCKS:1080'],
                outputs: ['via transit-1'],
                badges: ['member', 'office'],
                spec: { id: 'entry-1', name: 'entry-1', peerId: 'PeerEntry111111111111111111', role: 'entry', tier: 'member', infra: [], exports: [], tags: ['office'] },
              },
            },
            {
              id: 'transit-1',
              type: 'star',
              position: { x: 0, y: 0 },
              data: {
                kind: 'transit',
                label: 'transit-1',
                inputs: ['0x05 chain'],
                outputs: ['hop'],
                badges: ['member', 'hop', 'sg'],
                spec: { id: 'transit-1', name: 'transit-1', peerId: 'PeerTransit2222222222222222', role: 'transit', tier: 'member', infra: ['hop'], exports: [], tags: ['sg'] },
              },
            },
            {
              id: 'egress-1',
              type: 'star',
              position: { x: 0, y: 0 },
              data: {
                kind: 'egress',
                label: 'egress-1',
                inputs: ['mesh'],
                outputs: ['egress:hk'],
                badges: ['member', 'hk'],
                spec: { id: 'egress-1', name: 'egress-1', peerId: 'PeerEgress33333333333333333', role: 'egress', tier: 'member', infra: [], exports: [{ kind: 'egress', name: 'hk' }], tags: ['hk'] },
              },
            },
          ]

  const baseEdges: Edge[] =
    kind === 'direct'
      ? [{ id: 'm-d1', source: 'entry-1', target: 'egress-1', type: 'floating', label: 'hybrid', data: { kind: 'tunnel', mode: 'hybrid', viaNodes: [] } }]
      : kind === 'multi_exit'
        ? [
            { id: 'm-m1', source: 'entry-1', target: 'egress-hk', type: 'floating', label: 'hybrid', data: { kind: 'tunnel', mode: 'hybrid', viaNodes: [] } },
            { id: 'm-m2', source: 'entry-1', target: 'egress-corp', type: 'floating', label: 'p2p_only', data: { kind: 'tunnel', mode: 'p2p_only', viaNodes: [] } },
          ]
        : [{ id: 'm-c1', source: 'entry-1', target: 'egress-1', type: 'floating', label: 'hybrid · via transit-1', data: { kind: 'tunnel', mode: 'hybrid', viaNodes: ['transit-1'] } }]

  const posMap = runLayoutAlgorithm(
    'layered-lr',
    baseNodes.map((n) => ({ id: n.id, kind: n.data.kind })),
    baseEdges.map((e) => ({ source: e.source, target: e.target })),
  )
  for (const n of baseNodes) {
    const p = posMap.get(n.id) || { x: 0, y: 0 }
    n.position = kind === 'chain' && n.id === 'transit-1' ? { x: p.x, y: p.y - 170 } : p
  }
  return { nodes: baseNodes, edges: baseEdges }
}

/**
 * Computes full upstream + downstream connected lineage (BFS backward & forward)
 * from a focused node so users can visually trace an entire logistics flow line.
 */
export function computeConnectedLineage(focusNodeId: string | null, edges: Edge[]): { nodeIds: Set<string>; edgeIds: Set<string> } | null {
  if (!focusNodeId) return null
  const nodeIds = new Set<string>([focusNodeId])
  const edgeIds = new Set<string>()

  // Forward BFS (downstream)
  const fwdVisited = new Set<string>([focusNodeId])
  const fwdQ = [focusNodeId]
  while (fwdQ.length > 0) {
    const cur = fwdQ.shift()!
    for (const e of edges) {
      if (e.source === cur) {
        edgeIds.add(e.id)
        nodeIds.add(e.target)
        if (!fwdVisited.has(e.target)) {
          fwdVisited.add(e.target)
          fwdQ.push(e.target)
        }
      }
    }
  }

  // Backward BFS (upstream)
  const bwdVisited = new Set<string>([focusNodeId])
  const bwdQ = [focusNodeId]
  while (bwdQ.length > 0) {
    const cur = bwdQ.shift()!
    for (const e of edges) {
      if (e.target === cur) {
        edgeIds.add(e.id)
        nodeIds.add(e.source)
        if (!bwdVisited.has(e.source)) {
          bwdVisited.add(e.source)
          bwdQ.push(e.source)
        }
      }
    }
  }

  return { nodeIds, edgeIds }
}

export function nextFreePosition(existing: Node<StarNodeData>[], colHint: number): { x: number; y: number } {
  const baseX = colHint * 355
  let y = 0
  for (let i = 0; i < 40; i++) {
    const collides = existing.some((n) => Math.abs(n.position.x - baseX) < 260 && Math.abs(n.position.y - y) < 170)
    if (!collides) return { x: baseX, y }
    y += 215
  }
  return { x: baseX, y: existing.length * 215 }
}

export function formatL2EdgeLabel(edgeKind: string, spec: AnyObj, fallback: string, zh: boolean): string {
  if (edgeKind === 'bind') {
    const ep = String(spec.endpoint || '')
    const mode = String(spec.mode || '')
    if (ep && mode) return `nexxara:${ep} (${mode})`
    if (ep) return `nexxara:${ep}`
    return fallback || (zh ? '绑定' : 'bind')
  }
  if (edgeKind === 'route') {
    const parts: string[] = []
    const inTags = Array.isArray(spec.inboundTag)
      ? (spec.inboundTag as string[])
      : Array.isArray(spec.inbounds)
        ? (spec.inbounds as string[])
        : []
    const domains = Array.isArray(spec.domain)
      ? (spec.domain as string[])
      : Array.isArray(spec.domains)
        ? (spec.domains as string[])
        : []
    const ips = Array.isArray(spec.ip)
      ? (spec.ip as string[])
      : Array.isArray(spec.cidrs)
        ? (spec.cidrs as string[])
        : []
    const ports = Array.isArray(spec.ports) ? (spec.ports as string[]) : []
    const nets = Array.isArray(spec.networks) ? (spec.networks as string[]) : []
    if (inTags.length > 0) parts.push(`in:${inTags[0]}${inTags.length > 1 ? `+${inTags.length - 1}` : ''}`)
    if (domains.length > 0) parts.push(`domain(${domains.length})`)
    if (ips.length > 0) parts.push(`cidr(${ips.length})`)
    if (ports.length > 0) parts.push(`port:${ports[0]}${ports.length > 1 ? `+${ports.length - 1}` : ''}`)
    if (nets.length > 0) parts.push(nets.join('/'))
    return parts.length > 0 ? parts.join(' · ') : fallback || (zh ? '路由' : 'route')
  }
  return fallback
}
