import type { Edge, Node } from '@xyflow/react'
import type {
  ClusterExport,
  ClusterTier,
  MeshCompileResult,
  MeshGraphSpec,
  MeshLinkSpec,
  MeshNodeSpec,
} from '../../api/types'
import type { StarNodeData } from '../../lib/graphLayout'
import type { AnyObj } from '../../lib/xraySchemas'
import { nextFreePosition } from './topologyModel'

export function createDraftClusterNode(
  role: MeshNodeSpec['role'],
  existingNodes: Node<StarNodeData>[],
): Node<StarNodeData> {
  const existingIds = new Set(existingNodes.map((n) => n.id))
  let num = existingNodes.length + 1
  while (existingIds.has(`${role}-${num}`)) num++
  const id = `${role}-${num}`
  const tier: ClusterTier = role === 'gateway' ? 'seed' : 'member'
  const infra: string[] = role === 'transit' ? ['hop'] : role === 'gateway' ? ['signal', 'relay'] : []
  const exportsList: ClusterExport[] = role === 'egress' ? [{ kind: 'egress', name: id }] : []
  const spec: AnyObj = {
    id,
    name: id,
    peerId: `Peer${role}${Date.now().toString(36)}`,
    role,
    tier,
    infra,
    exports: exportsList,
    tags: role === 'entry' ? ['entry'] : [],
  }
  const colHint = role === 'entry' ? 0 : role === 'egress' ? 2 : 1
  const position = nextFreePosition(existingNodes, colHint)
  const inputs = role === 'entry' ? ['client'] : role === 'transit' ? ['0x05 chain'] : ['mesh']
  const outputs =
    exportsList.length > 0
      ? exportsList.map((e) => `${e.kind}:${e.name}`)
      : infra.length > 0
        ? infra
        : [tier, 'mesh']

  return {
    id,
    type: 'star',
    position,
    data: {
      kind: role,
      label: id,
      inputs,
      outputs,
      badges: [tier, ...infra].slice(0, 3),
      spec,
    },
  }
}

function sanitizeMeshId(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '')
    .slice(0, 60)
  return cleaned || fallback
}

export function buildMeshGraphSpec(
  nodes: Node<StarNodeData>[],
  edges: Edge[],
  defaultMode: MeshLinkSpec['mode'],
): MeshGraphSpec | null {
  const validClusterNodes = nodes.filter((n) => n.data.kind !== 'coordinator')
  if (validClusterNodes.length < 2 || edges.length === 0) return null

  const validIds = new Set(validClusterNodes.map((n) => n.id))
  const usedIds = new Set<string>()
  const idMap = new Map<string, string>()

  validClusterNodes.forEach((n, idx) => {
    const base = sanitizeMeshId(n.id, `node-${idx + 1}`)
    let candidate = base
    let suffix = 2
    while (usedIds.has(candidate)) {
      candidate = `${base.slice(0, 56)}-${suffix++}`
    }
    usedIds.add(candidate)
    idMap.set(n.id, candidate)
  })

  const inferRole = (n: Node<StarNodeData>): MeshNodeSpec['role'] => {
    const r = String(n.data.spec.role || '')
    if (r === 'entry' || r === 'transit' || r === 'egress' || r === 'gateway') return r
    if (n.data.kind === 'transit' || n.data.kind === 'egress' || n.data.kind === 'entry' || n.data.kind === 'gateway') {
      return n.data.kind as MeshNodeSpec['role']
    }
    const hasOut = edges.some((e) => e.source === n.id)
    const hasIn = edges.some((e) => e.target === n.id)
    if (hasOut && hasIn) return 'gateway'
    if (hasOut) return 'entry'
    return 'egress'
  }

  return {
    defaultMode,
    nodes: validClusterNodes.map((n, idx) => {
      const sp = n.data.spec
      const role = inferRole(n)
      const cid = idMap.get(n.id) || sanitizeMeshId(n.id, `node-${idx + 1}`)
      const tier = (
        sp.tier === 'seed' || sp.tier === 'member' || sp.tier === 'leaf'
          ? sp.tier
          : n.data.kind === 'cluster_seed'
            ? 'seed'
            : n.data.kind === 'cluster_leaf'
              ? 'leaf'
              : 'member'
      ) as ClusterTier
      const rawInfra =
        tier === 'leaf'
          ? []
          : Array.isArray(sp.infra)
            ? (sp.infra as string[]).filter((x): x is 'signal' | 'relay' | 'hop' => x === 'signal' || x === 'relay' || x === 'hop')
            : role === 'transit'
              ? (['hop'] as ('signal' | 'relay' | 'hop')[])
              : []
      const rawExports = Array.isArray(sp.exports) ? (sp.exports as ClusterExport[]) : []
      return {
        id: cid,
        name: String(sp.name || n.data.label),
        peerId: String(sp.peerId || n.data.peerId || `Peer${cid.replace(/[^A-Za-z0-9]/g, '')}1111111111`),
        role,
        tier,
        infra: rawInfra.length > 0 ? rawInfra : undefined,
        exports: rawExports.length > 0 ? rawExports : undefined,
        tags: Array.isArray(sp.tags) ? (sp.tags as string[]) : undefined,
        allowIps: Array.isArray(sp.allowIps) && sp.allowIps.length > 0 ? (sp.allowIps as string[]) : undefined,
        defaultDeny: Boolean(sp.defaultDeny),
      }
    }),
    links: edges
      .filter((e) => validIds.has(e.source) && validIds.has(e.target))
      .map((e, idx): MeshLinkSpec => {
        const d = (e.data || {}) as AnyObj
        const via = Array.isArray(d.viaNodes)
          ? (d.viaNodes as string[]).map((v) => idMap.get(v) || sanitizeMeshId(v, 'transit')).filter(Boolean)
          : []
        return {
          id: sanitizeMeshId(e.id, `link-${idx + 1}`),
          fromNode: idMap.get(e.source) || sanitizeMeshId(e.source, 'src'),
          toNode: idMap.get(e.target) || sanitizeMeshId(e.target, 'dst'),
          mode: (d.mode || defaultMode) as MeshLinkSpec['mode'],
          viaNodes: via.length > 0 ? via : undefined,
          targetEndpoint: d.targetEndpoint ? String(d.targetEndpoint) : undefined,
        }
      }),
  }
}

export async function downloadMeshBundleZip(meshResult: MeshCompileResult): Promise<void> {
  if (!meshResult.nodes) return
  const { strToU8, zipSync } = await import('fflate')
  const files: Record<string, Uint8Array> = {}
  for (const [id, item] of Object.entries(meshResult.nodes)) {
    if (item.servicePath && item.serviceYaml) {
      files[`${id}/${item.servicePath}`] = strToU8(item.serviceYaml)
    }
    if (item.managerClusterYaml) {
      files[`${id}/${item.managerPath || 'manager.yaml'}`] = strToU8(item.managerClusterYaml)
    }
    if (item.clusterRuntimeYaml) {
      files[`${id}/${item.clusterRuntimePath || 'runtime/cluster.yaml'}`] = strToU8(item.clusterRuntimeYaml)
    }
  }
  const blob = new Blob([zipSync(files) as BlobPart], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `nexxara-mesh-${Date.now()}.zip`
  a.click()
  URL.revokeObjectURL(url)
}
