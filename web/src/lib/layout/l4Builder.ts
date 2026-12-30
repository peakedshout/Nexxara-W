import type { Edge, Node } from '@xyflow/react'
import type { ClusterNodeView, GraphDocument } from '../../api/types'
import { shortPeerId } from '../format'
import type { AnyObj } from '../xraySchemas'
import { runLayoutAlgorithm } from './algorithms'
import { hasSavedPositions, type LayoutAlgorithm, type StarNodeData } from './types'

export function buildL4ClusterStarMap(
  selfPeerId: string,
  instanceCount: number,
  clusterNodes: ClusterNodeView[],
  algo: LayoutAlgorithm,
): { nodes: Node<StarNodeData>[]; edges: Edge[] } {
  const nodes: Node<StarNodeData>[] = []
  const edges: Edge[] = []
  const nodeIds = new Set<string>()

  const selfId = selfPeerId ? `node:${selfPeerId}` : 'node:local'
  nodeIds.add(selfId)
  nodes.push({
    id: selfId,
    type: 'star',
    position: { x: 0, y: 0 },
    data: {
      kind: 'node',
      label: selfPeerId ? `Local (${shortPeerId(selfPeerId, 4, 4)})` : 'Local Node',
      labelI18n: {
        zh: selfPeerId ? `本机 (${shortPeerId(selfPeerId, 4, 4)})` : '本机节点',
        en: selfPeerId ? `Local (${shortPeerId(selfPeerId, 4, 4)})` : 'Local Node',
      },
      status: 'online',
      subtitle: `${instanceCount} instance${instanceCount === 1 ? '' : 's'}`,
      subtitleI18n: {
        zh: `${instanceCount} 个实例`,
        en: `${instanceCount} instance${instanceCount === 1 ? '' : 's'}`,
      },
      badges: ['Local', `__instances:${instanceCount}`],
      spec: { peerId: selfPeerId || 'local', instances: instanceCount, isSelf: true },
      peerId: selfPeerId || 'local',
      drillTarget: { dim: 'L3' },
    },
  })

  for (const m of clusterNodes) {
    if (m.isSelf || m.peerId === selfPeerId) continue
    const nid = `node:${m.peerId}`
    if (nodeIds.has(nid)) continue
    nodeIds.add(nid)
    const rtt = m.rttMs || 0
    const infra = m.infra || []
    const exportsList = m.exports || []
    const mappedKind =
      m.tier === 'seed'
        ? 'cluster_seed'
        : m.tier === 'leaf'
          ? 'cluster_leaf'
          : infra.includes('signal') || infra.includes('relay')
            ? 'coordinator'
            : exportsList.some((e) => e.kind === 'egress')
              ? 'egress'
              : infra.includes('hop')
                ? 'transit'
                : 'cluster_member'
    const outPorts = [...infra, ...exportsList.map((e) => `${e.kind}:${e.name}`)]
    nodes.push({
      id: nid,
      type: 'star',
      position: { x: 0, y: 0 },
      data: {
        kind: mappedKind,
        label: m.nodeName || shortPeerId(m.peerId),
        status: m.state,
        subtitle: shortPeerId(m.peerId),
        inputs: [m.reachability || 'tunnel'],
        outputs: outPorts.length > 0 ? outPorts.slice(0, 3) : [m.tier || 'member'],
        metricText: rtt > 0 ? `${rtt} ms` : m.reachability || '',
        badges: [m.tier || 'member', ...infra, ...(m.tags || [])].slice(0, 3),
        spec: m as unknown as AnyObj,
        peerId: m.peerId,
        drillTarget: mappedKind !== 'cluster_leaf' ? { dim: 'L3', peerId: m.peerId } : undefined,
      },
    })
    edges.push({
      id: `l4:${selfId}->${nid}`,
      source: selfId,
      target: nid,
      type: 'floating',
      label: m.viaReverseRpc ? `reverse${rtt ? ` · ${rtt}ms` : ''}` : `cluster${rtt ? ` · ${rtt}ms` : ''}`,
      data: { kind: 'tunnel' },
    })
  }

  const posMap = runLayoutAlgorithm(
    algo,
    nodes.map((n) => ({ id: n.id, kind: n.data.kind })),
    edges.map((e) => ({ source: e.source, target: e.target })),
  )
  for (const n of nodes) {
    const p = posMap.get(n.id)
    if (p) n.position = p
  }
  return { nodes, edges }
}

/**
 * Adapts GET /api/v1/graph/cluster GraphDocument into styled nodes/edges,
 * preserving scoped server positions when present and falling back to runLayoutAlgorithm.
 */
export function buildFromCoreClusterGraph(
  doc: GraphDocument,
  instanceCount: number,
  algo: LayoutAlgorithm,
): { nodes: Node<StarNodeData>[]; edges: Edge[] } {
  const allRawNodes = doc.nodes || []
  const allRawEdges = doc.edges || []

  const selfClusterNode = allRawNodes.find((n) => n.id !== 'node:local' && Boolean((n.spec as AnyObj | undefined)?.isSelf))
  const droppedIds = new Set<string>()
  const rawNodes = allRawNodes
    .filter((n) => {
      if (selfClusterNode && n.id === selfClusterNode.id && allRawNodes.some((x) => x.id === 'node:local')) {
        droppedIds.add(n.id)
        return false
      }
      return true
    })
    .map((n) => {
      if (n.id === 'node:local' && selfClusterNode) {
        return {
          ...n,
          label: selfClusterNode.label || n.label,
          status: selfClusterNode.status || n.status,
          spec: { ...(n.spec || {}), ...(selfClusterNode.spec || {}), isSelf: true },
          metrics: { ...(n.metrics || {}), ...(selfClusterNode.metrics || {}) },
        }
      }
      return n
    })
  const rawEdges = allRawEdges
    .map((e) => ({
      ...e,
      source: droppedIds.has(e.source) ? 'node:local' : e.source,
      target: droppedIds.has(e.target) ? 'node:local' : e.target,
    }))
    .filter((e) => e.source !== e.target)

  const nodes: Node<StarNodeData>[] = rawNodes.map((n) => {
    const spec = (n.spec || {}) as AnyObj
    const metrics = (n.metrics || {}) as AnyObj
    const isSelf = n.id === 'node:local' || Boolean(spec.isSelf)
    const rtt = Number(metrics.directRttMs || metrics.relayRttMs || 0)
    const tier = String(spec.tier || (n.kind === 'cluster_seed' ? 'seed' : n.kind === 'cluster_leaf' ? 'leaf' : 'member'))
    const infra = Array.isArray(spec.infra) ? (spec.infra as string[]) : []
    const exportsList = Array.isArray(spec.exports) ? (spec.exports as { kind?: string; name?: string }[]) : []
    const tags = Array.isArray(spec.tags) ? (spec.tags as string[]) : []
    const peerId = spec.peerId ? String(spec.peerId) : undefined

    const mappedKind = isSelf
      ? 'node'
      : n.kind === 'cluster_seed' || tier === 'seed'
        ? 'cluster_seed'
        : n.kind === 'cluster_leaf' || tier === 'leaf'
          ? 'cluster_leaf'
          : n.kind === 'cluster_infra' || infra.includes('signal') || infra.includes('relay')
            ? 'coordinator'
            : exportsList.some((e) => e.kind === 'egress')
              ? 'egress'
              : infra.includes('hop')
                ? 'transit'
                : 'cluster_member'

    const meshRole = isSelf
      ? 'gateway'
      : tier === 'leaf'
        ? 'entry'
        : exportsList.some((e) => e.kind === 'egress')
          ? 'egress'
          : infra.includes('hop')
            ? 'transit'
            : 'gateway'

    const inPorts = isSelf
      ? [`__instances:${instanceCount}`, String(spec.reachability || 'local')]
      : mappedKind === 'coordinator'
        ? ['signal / relay']
        : tier === 'leaf'
          ? ['scoped-view', 'grant']
          : [String(spec.reachability || metrics.activePath || 'tunnel')]

    const supplyOutputs = [...infra, ...exportsList.map((e) => `${e.kind || 'egress'}:${e.name || 'default'}`)]
    const outPorts = supplyOutputs.length > 0 ? supplyOutputs.slice(0, 3) : isSelf ? [tier, 'cluster'] : [tier]

    const badgeItems = isSelf
      ? ['Local', tier, `__instances:${instanceCount}`]
      : [tier, ...infra, ...tags].filter(Boolean).slice(0, 3)

    const selfLabelZh = peerId ? `本机 (${shortPeerId(peerId, 4, 4)})` : '本机节点'
    const selfLabelEn = peerId ? `Local (${shortPeerId(peerId, 4, 4)})` : 'Local Node'

    return {
      id: n.id,
      type: 'star',
      position: n.position ? { x: n.position.x ?? 0, y: n.position.y ?? 0 } : { x: 0, y: 0 },
      data: {
        kind: mappedKind,
        label: isSelf ? selfLabelEn : n.label || (peerId ? shortPeerId(peerId) : n.id),
        labelI18n: isSelf ? { zh: selfLabelZh, en: selfLabelEn } : undefined,
        status: n.status || 'online',
        subtitle: isSelf
          ? `${instanceCount} instance${instanceCount === 1 ? '' : 's'}`
          : String(metrics.activePath || spec.reachability || (peerId ? shortPeerId(peerId) : '')),
        subtitleI18n: isSelf
          ? { zh: `${instanceCount} 个实例`, en: `${instanceCount} instance${instanceCount === 1 ? '' : 's'}` }
          : undefined,
        inputs: inPorts,
        outputs: outPorts,
        metricText: rtt > 0 ? `${rtt} ms` : undefined,
        badges: badgeItems,
        spec: isSelf
          ? { ...spec, tier, infra, exports: exportsList, tags, role: meshRole, instances: instanceCount, isSelf: true }
          : { ...spec, tier, infra, exports: exportsList, tags, role: meshRole },
        peerId,
        drillTarget: isSelf
          ? { dim: 'L3' }
          : peerId && mappedKind !== 'cluster_leaf'
            ? { dim: 'L3', peerId }
            : undefined,
      },
    }
  })

  const edges: Edge[] = rawEdges.map((e) => {
    const metrics = (e.metrics || {}) as AnyObj
    const rtt = Number(metrics.directRttMs || metrics.relayRttMs || 0)
    const lbl = e.label ? (rtt > 0 && !e.label.includes('ms') ? `${e.label} · ${rtt}ms` : e.label) : ''
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'floating',
      label: lbl,
      data: { kind: e.kind || 'tunnel', spec: (e.spec || {}) as AnyObj },
    }
  })

  if (!hasSavedPositions(rawNodes)) {
    const posMap = runLayoutAlgorithm(
      algo,
      nodes.map((n) => ({ id: n.id, kind: n.data.kind })),
      edges.map((e) => ({ source: e.source, target: e.target })),
    )
    for (const n of nodes) {
      const p = posMap.get(n.id)
      if (p) n.position = p
    }
  }

  return { nodes, edges }
}
