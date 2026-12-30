import type { Edge, Node } from '@xyflow/react'
import type {
  ClusterExport,
  ClusterTier,
  GraphDocument,
  GraphEdge,
  GraphNode,
  MeshLinkSpec,
} from '../../api/types'
import type { StarNodeData } from '../../lib/graphLayout'
import { splitListenHostPort } from '../../lib/ingressEndpoints'
import { defaultInboundByProtocol, defaultOutboundByProtocol, genHex, type AnyObj } from '../../lib/xraySchemas'
import { suggestNextInstancePort } from '../instances/instancePresets'
import { formatL2EdgeLabel, nextFreePosition, summarizeL2Node, type Dimension } from './topologyModel'

export function createL2ComponentNode(
  kind: 'inbound' | 'outbound' | 'transport' | 'router',
  protoOrType: string,
  existingNodes: Node<StarNodeData>[],
  engine?: string,
): Node<StarNodeData> {
  const suffix = Date.now().toString(36).slice(-4)
  const id = kind === 'router' ? `router-${suffix}` : `${protoOrType}-${suffix}`
  const isNativeProxy = engine === 'proxy'
  const isNativeForward = engine === 'forward'
  const isNative = isNativeProxy || isNativeForward

  const usedPorts = existingNodes
    .filter((n) => n.data.kind === 'inbound')
    .map((n) => Number(n.data.spec?.port || 0) || splitListenHostPort(String(n.data.spec?.listen || ''))?.port || 0)
    .filter((p) => p > 0)
  const nextPort = suggestNextInstancePort(usedPorts)

  let spec: AnyObj = {}
  if (kind === 'inbound') {
    if (isNativeProxy) {
      if (protoOrType === 'cluster' || protoOrType === 'transport') {
        spec = {
          tag: id,
          protocol: protoOrType,
          endpoint: 'egress:default',
          networks: ['tcp', 'udp'],
          ...(protoOrType === 'transport' ? { backend: '' } : {}),
        }
      } else {
        spec = {
          tag: id,
          protocol: protoOrType,
          listen: `127.0.0.1:${nextPort}`,
          udp: protoOrType !== 'http',
          sniffing: { enable: true },
        }
      }
    } else if (isNativeForward) {
      if (protoOrType === 'cluster' || protoOrType === 'transport') {
        spec = {
          tag: id,
          protocol: protoOrType,
          endpoint: 'service:app',
          networks: ['tcp'],
          ...(protoOrType === 'transport' ? { backend: '' } : {}),
        }
      } else {
        spec = {
          tag: id,
          protocol: 'listen',
          listen: `127.0.0.1:${nextPort}`,
          networks: ['tcp'],
        }
      }
    } else {
      spec = defaultInboundByProtocol(protoOrType, id, nextPort)
    }
  } else if (kind === 'outbound') {
    if (isNativeProxy) {
      if (protoOrType === 'cluster') {
        spec = { tag: id, protocol: 'cluster', target: 'egress:default', mode: 'auto', selector: 'lowest_rtt' }
      } else if (protoOrType === 'transport') {
        spec = { tag: id, protocol: 'transport', backend: '' }
      } else if (protoOrType === 'block') {
        spec = { tag: id, protocol: 'block' }
      } else {
        spec = { tag: id, protocol: 'direct', blockPrivate: true }
      }
    } else if (isNativeForward) {
      if (protoOrType === 'cluster') {
        spec = { tag: id, protocol: 'cluster', target: 'service:nas', mode: 'auto' }
      } else if (protoOrType === 'transport') {
        spec = { tag: id, protocol: 'transport', backend: '', target: '127.0.0.1:5000' }
      } else {
        spec = { tag: id, protocol: 'direct', target: '127.0.0.1:5000' }
      }
    } else {
      spec = defaultOutboundByProtocol(protoOrType, id)
    }
  } else if (kind === 'router') {
    spec = isNative ? { defaultOutbound: '', rules: [] } : { domainStrategy: 'AsIs', rules: [] }
  } else if (protoOrType.startsWith('ssh_')) {
    spec = {
      name: id,
      type: protoOrType,
      ssh:
        protoOrType === 'ssh_reverse_server'
          ? { listenAddr: '0.0.0.0:2222', authorizedKeys: [] }
          : protoOrType === 'ssh_reverse_client'
            ? {
                addr: 'public.example.com:2222',
                username: 'agent',
                privateKeyPath: './ssh_ed25519.key',
                hostKeyFingerprint: 'SHA256:...',
                remoteBind: 'service-web:0',
              }
            : {
                addr: 'bastion.example.com:22',
                username: 'ops',
                privateKeyPath: './ssh_ed25519.key',
                hostKeyFingerprint: 'SHA256:...',
                keepAliveSec: 20,
              },
    }
  } else {
    spec = {
      name: id,
      type: protoOrType,
      ...(protoOrType === 'nxrpc_reverse_client' ? { nodeName: 'intranet-agent-01' } : {}),
      networks: [{ network: 'tcp', address: '127.0.0.1:5207' }],
      cryptos: [{ crypto: 'aes-256-gcm', keyRaws: [genHex(32)] }],
    }
  }
  const det = summarizeL2Node({ kind, label: id, spec })
  const colHint = kind === 'inbound' ? 1 : kind === 'router' ? 2 : kind === 'outbound' ? 3 : 4
  const position = nextFreePosition(existingNodes, colHint)

  return {
    id,
    type: 'star',
    position,
    data: {
      kind,
      label: det.title,
      subtitle: det.subtitle,
      inputs: det.inputs,
      outputs: det.outputs,
      badges: det.badges,
      spec,
      drillTarget: !isNative && (kind === 'inbound' || kind === 'outbound') ? { dim: 'L1' } : undefined,
    },
  }
}

export function updateTopologyNodeSpec(
  n: Node<StarNodeData>,
  dim: Dimension,
  nextSpec: AnyObj,
): Node<StarNodeData> {
  if (dim === 'L4') {
    const nextRole = String(nextSpec.role || n.data.kind)
    const nextTier = String(nextSpec.tier || 'member') as ClusterTier
    const nextInfra = nextTier === 'leaf' ? [] : Array.isArray(nextSpec.infra) ? (nextSpec.infra as string[]) : []
    const nextExports = Array.isArray(nextSpec.exports) ? (nextSpec.exports as ClusterExport[]) : []
    const nextKind = n.id === 'node:local' ? 'node' : nextTier === 'leaf' ? 'cluster_leaf' : nextRole
    const nextLabel = String(nextSpec.name || n.data.label)
    const tags = Array.isArray(nextSpec.tags) ? (nextSpec.tags as string[]) : []
    const outputs = [...nextInfra, ...nextExports.map((e) => `${e.kind}:${e.name}`)]
    return {
      ...n,
      data: {
        ...n.data,
        kind: nextKind,
        label: nextLabel,
        subtitle: `${nextTier} · ${nextRole}`,
        outputs: outputs.length > 0 ? outputs.slice(0, 3) : [nextTier],
        badges: [nextTier, ...nextInfra, ...tags].slice(0, 3),
        spec: { ...nextSpec, tier: nextTier, infra: nextInfra, exports: nextExports },
      },
    }
  }
  if (dim === 'L3' && n.data.kind === 'external_instance') {
    const proto = String(nextSpec.protocol || 'vless')
    const addr = String(nextSpec.address || '')
    const port = Number(nextSpec.port || 443)
    return {
      ...n,
      data: {
        ...n.data,
        label: String(nextSpec.name || `${addr}:${port}`),
        subtitle: `${proto.toUpperCase()} · ${addr}:${port}`,
        badges: [proto.toUpperCase()],
        spec: nextSpec,
      },
    }
  }
  const det = summarizeL2Node({
    kind: n.data.kind,
    label: String(nextSpec.name || nextSpec.tag || n.data.label),
    spec: nextSpec,
  })
  return {
    ...n,
    data: {
      ...n.data,
      label: det.title,
      subtitle: det.subtitle,
      inputs: det.inputs,
      outputs: det.outputs,
      badges: det.badges,
      spec: nextSpec,
    },
  }
}

export function updateTopologyEdgeData(
  e: Edge,
  dim: Dimension,
  patch: AnyObj,
  meshDefaultMode: MeshLinkSpec['mode'],
  zh: boolean,
): Edge {
  const nextData = { ...(e.data as AnyObj), ...patch }
  if (dim === 'L4') {
    const via = Array.isArray(nextData.viaNodes) && nextData.viaNodes.length > 0 ? ` · via ${nextData.viaNodes.join(',')}` : ''
    const ep = nextData.targetEndpoint ? `#${String(nextData.targetEndpoint)}` : ''
    return { ...e, label: `${String(nextData.mode || meshDefaultMode)}${via}${ep}`, data: nextData }
  }
  const edgeKind = String(nextData.kind || 'route')
  const nextLabel = formatL2EdgeLabel(edgeKind, (nextData.spec as AnyObj) || {}, String(nextData.label ?? e.label ?? ''), zh)
  return { ...e, label: nextLabel, data: nextData }
}

export function buildL2GraphDocument(
  selectedService: string,
  docMeta: { version?: string; instanceId?: string; engine?: string; instanceNodeId?: string; instanceSpec?: AnyObj },
  nodes: Node<StarNodeData>[],
  edges: Edge[],
): GraphDocument {
  const mappedNodes: GraphNode[] = nodes.map((n) => {
    const cleanSpec = n.data.kind === 'router' ? { ...(n.data.spec || {}), rules: [] } : n.data.spec
    return {
      id: n.id,
      kind: n.data.kind as GraphNode['kind'],
      label: n.data.label,
      status: n.data.status,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      spec: cleanSpec as unknown as Record<string, never>,
    }
  })

  // Preserve the parent `instance` node carrying `spec.engine`, `spec.xray`, and `spec.logger`
  // so Core CompileInstanceGraph preserves native engine type, Xray extras (dns/fakedns/policy), and logger.
  if ((docMeta.engine || docMeta.instanceSpec) && !mappedNodes.some((n) => n.kind === 'instance')) {
    const mergedSpec: AnyObj = {
      ...(docMeta.instanceSpec || {}),
      path: selectedService,
      ...(docMeta.engine ? { engine: docMeta.engine } : {}),
    }
    mappedNodes.unshift({
      id: docMeta.instanceNodeId || `inst:${selectedService}`,
      kind: 'instance',
      label: docMeta.instanceId || selectedService,
      spec: mergedSpec as unknown as Record<string, never>,
    })
  }

  return {
    version: docMeta.version || '1',
    scope: 'instance',
    instancePath: selectedService,
    instanceId: docMeta.instanceId,
    nodes: mappedNodes,
    edges: edges.map((e) => {
      const d = (e.data || {}) as AnyObj
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        kind: ((d.kind as GraphEdge['kind']) || 'route') as GraphEdge['kind'],
        label: typeof e.label === 'string' ? e.label : '',
        spec: ((d.spec as AnyObj) || {}) as unknown as Record<string, never>,
      }
    }),
  }
}
