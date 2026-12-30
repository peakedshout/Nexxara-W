import type { Edge, Node } from '@xyflow/react'
import type { EditViewUnit, GraphDocument, ViewManagerLinkUnit } from '../../api/types'
import { formatRate, shortPeerId } from '../format'
import { splitListenHostPort } from '../ingressEndpoints'
import type { AnyObj } from '../xraySchemas'
import { runLayoutAlgorithm } from './algorithms'
import { hasSavedPositions, type BilingualText, type LayoutAlgorithm, type StarNodeData } from './types'

/**
 * Aggregates every local service into ONE rich Instance Planet node,
 * and infers real cross-instance connections (nxrpc reverse/forward pairs, local port cascades,
 * external client clouds, and external remote instance/peer links).
 */
export function buildL3InstanceConstellation(
  serviceUnits: EditViewUnit[],
  runningUnits: ViewManagerLinkUnit[],
  algo: LayoutAlgorithm,
): { nodes: Node<StarNodeData>[]; edges: Edge[] } {
  const runningByPath = new Map<string, ViewManagerLinkUnit>()
  for (const r of runningUnits) runningByPath.set(r.path, r)

  const nodes: Node<StarNodeData>[] = []
  const edges: Edge[] = []

  const reverseServersByAddr = new Map<string, string>()
  const forwardServersByAddr = new Map<string, string>()
  const reverseClientsByNodeName = new Map<string, string>()
  const localInboundByPort = new Map<number, string>()

  interface ParsedMeta {
    path: string
    id: string
    inbounds: AnyObj[]
    outbounds: AnyObj[]
    transports: AnyObj[]
  }
  const metas: ParsedMeta[] = []

  for (const unit of serviceUnits) {
    const cfg = (unit.config || {}) as AnyObj
    const inbounds = (cfg.inbounds as AnyObj[] | undefined) || []
    const outbounds = (cfg.outbounds as AnyObj[] | undefined) || []
    const transports = (cfg.transports as AnyObj[] | undefined) || []
    const run = runningByPath.get(unit.path)
    const id = String(cfg.instanceId || run?.instanceId || run?.id || unit.path.replace(/^service\//, '').replace(/\.yaml$/, ''))

    metas.push({ path: unit.path, id, inbounds, outbounds, transports })

    const ports: number[] = []
    const badges: string[] = []
    const inputs: string[] = []
    const outputs: string[] = []
    for (const ib of inbounds) {
      const p = Number(ib.port || 0) || splitListenHostPort(String(ib.listen || ''))?.port || 0
      const pr = String(ib.protocol || '').toUpperCase()
      if (p > 0) {
        ports.push(p)
        localInboundByPort.set(p, unit.path)
        inputs.push(`${pr || 'IN'}:${p}`)
      } else if (ib.endpoint) {
        inputs.push(String(ib.endpoint))
      } else if (ib.tag) {
        inputs.push(String(ib.tag))
      }
      if (pr && !badges.includes(pr)) badges.push(pr)
    }
    for (const ob of outbounds) {
      const tag = String(ob.tag || ob.protocol || '')
      if (tag) outputs.push(tag)
    }
    for (const tr of transports) {
      const tp = String(tr.type || '')
      const n0 = ((tr.networks as AnyObj[] | undefined) || [])[0]
      const addr = String(n0?.address || '').trim()
      if (tp === 'nxrpc_reverse_server' && addr) {
        reverseServersByAddr.set(addr, unit.path)
        if (!badges.includes('nxrpc:rev-srv')) badges.push('nxrpc:rev-srv')
        outputs.push(`rev:${addr.split(':').pop() || addr}`)
      } else if (tp === 'nxrpc_reverse_client') {
        const nn = String(tr.nodeName || '').trim()
        if (nn) reverseClientsByNodeName.set(nn, unit.path)
        if (!badges.includes('nxrpc:rev-cli')) badges.push('nxrpc:rev-cli')
        inputs.push(nn ? `rev:${nn}` : 'nxrpc:rev-cli')
      } else if (tp === 'nxrpc_forward' && addr) {
        forwardServersByAddr.set(addr, unit.path)
        if (!badges.includes('nxrpc:fwd')) badges.push('nxrpc:fwd')
      } else if (tp === 'tunnel') {
        if (!badges.includes('P2P/Mesh')) badges.push('P2P/Mesh')
      }
    }

    const inM = run?.inMonitor
    const outM = run?.outMonitor
    const bps =
      (inM?.rSpeed || 0) +
      (inM?.wSpeed || 0) +
      (outM?.rSpeed || 0) +
      (outM?.wSpeed || 0)

    const portSummary = ports.length > 0 ? `:${ports.join(', :')}` : `${inbounds.length} in / ${outbounds.length} out`
    const subtitleI18n =
      ports.length > 0
        ? undefined
        : { zh: `${inbounds.length} 入站 / ${outbounds.length} 出站`, en: `${inbounds.length} in / ${outbounds.length} out` }
    const metricI18n =
      bps > 0
        ? undefined
        : { zh: `${inbounds.length} 入站 · ${outbounds.length} 出站`, en: `${inbounds.length} in · ${outbounds.length} out` }

    nodes.push({
      id: unit.path,
      type: 'star',
      position: { x: 0, y: 0 },
      data: {
        kind: 'instance_planet',
        label: id,
        status: run?.state || 'stopped',
        subtitle: portSummary,
        subtitleI18n,
        inputs: inputs.slice(0, 3),
        outputs: outputs.slice(0, 3),
        metricText: bps > 0 ? formatRate(bps) : `${inbounds.length} in · ${outbounds.length} out`,
        metricI18n,
        badges: badges.slice(0, 3),
        spec: { path: unit.path, instanceId: id, inbounds: inbounds.length, outbounds: outbounds.length, transports: transports.length, ports },
        instancePath: unit.path,
        drillTarget: { dim: 'L2', path: unit.path },
      },
    })
  }

  const addedEdgeKeys = new Set<string>()
  const pushEdge = (source: string, target: string, kind: string, label: string) => {
    const key = `${source}->${target}:${label}`
    if (source === target || addedEdgeKeys.has(key)) return
    addedEdgeKeys.add(key)
    edges.push({
      id: `l3:${key}`,
      source,
      target,
      type: 'floating',
      label,
      data: { kind },
    })
  }

  let hasClientCloud = false
  const ensureClientCloud = () => {
    if (hasClientCloud) return
    hasClientCloud = true
    nodes.push({
      id: 'ext:clients',
      type: 'star',
      position: { x: 0, y: 0 },
      data: {
        kind: 'external_client',
        label: 'External Client',
        labelI18n: { zh: '外部客户端', en: 'External Client' },
        status: 'ready',
        subtitle: 'Client Ingress',
        subtitleI18n: { zh: '客户端接入', en: 'Client Ingress' },
        badges: ['Client'],
        spec: { role: 'external_clients' },
      },
    })
  }

  const externalInstances = new Set<string>()
  const ensureExternalTarget = (
    id: string,
    label: string,
    sub: string,
    badge: string,
    subtitleI18n?: BilingualText,
  ) => {
    if (externalInstances.has(id)) return
    externalInstances.add(id)
    nodes.push({
      id,
      type: 'star',
      position: { x: 0, y: 0 },
      data: {
        kind: 'external_instance',
        label,
        status: 'configured',
        subtitle: sub,
        subtitleI18n,
        badges: [badge],
        spec: { externalTarget: label, endpoint: sub },
      },
    })
  }

  for (const m of metas) {
    const clientPorts = m.inbounds
      .map((ib) => {
        const pr = String(ib.protocol || '').toLowerCase()
        if (pr === 'cluster' || pr === 'transport') return ''
        if (String((ib.streamSettings as AnyObj | undefined)?.network || '') === 'nexxara') return ''
        const p = Number(ib.port || 0) || splitListenHostPort(String(ib.listen || ''))?.port || 0
        return p > 0 ? `${pr.toUpperCase()}:${p}` : ''
      })
      .filter(Boolean)
    if (clientPorts.length > 0) {
      ensureClientCloud()
      pushEdge('ext:clients', m.path, 'ingress', clientPorts.slice(0, 2).join(' · '))
    }

    for (const tr of m.transports) {
      const tp = String(tr.type || '')
      const n0 = ((tr.networks as AnyObj[] | undefined) || [])[0]
      const addr = String(n0?.address || '').trim()
      if (tp === 'nxrpc_reverse_client' && addr) {
        const srvPath = reverseServersByAddr.get(addr)
        if (srvPath) {
          pushEdge(srvPath, m.path, 'tunnel', `nxrpc rev (${String(tr.nodeName || addr)})`)
        } else {
          const extId = `ext:rev-srv:${addr}`
          ensureExternalTarget(extId, addr, 'External Reverse Edge', 'nxrpc', {
            zh: '外部反向边缘节点',
            en: 'External Reverse Edge',
          })
          pushEdge(extId, m.path, 'tunnel', 'nxrpc rev')
        }
      }
      if (tp === 'nxrpc_forward' && addr) {
        const srvPath = forwardServersByAddr.get(addr)
        if (srvPath && srvPath !== m.path) {
          pushEdge(m.path, srvPath, 'tunnel', 'nxrpc fwd')
        }
      }
    }

    for (const ob of m.outbounds) {
      const proto = String(ob.protocol || '').toLowerCase()
      if (proto === 'freedom' || proto === 'blackhole' || proto === 'dns' || proto === 'direct' || proto === 'block') continue
      if (proto === 'cluster' && ob.target) {
        const target = String(ob.target)
        const extId = `ext:target:${target}`
        ensureExternalTarget(extId, target.length > 22 ? shortPeerId(target) : target, String(ob.mode || 'auto'), '__remote_inst')
        pushEdge(m.path, extId, 'tunnel', String(ob.mode || 'auto'))
        continue
      }
      const nx = (ob.streamSettings as AnyObj | undefined)?.nexxaraSettings as AnyObj | undefined
      if (nx?.target) {
        const target = String(nx.target)
        const localAgentPath = reverseClientsByNodeName.get(target)
        if (localAgentPath) {
          pushEdge(m.path, localAgentPath, 'tunnel', `${String(nx.mode || 'nxrpc')} → ${target}`)
        } else {
          const extId = `ext:target:${target}`
          ensureExternalTarget(extId, target.length > 22 ? shortPeerId(target) : target, String(nx.mode || 'hybrid'), '__remote_inst')
          pushEdge(m.path, extId, 'tunnel', String(nx.mode || 'hybrid'))
        }
        continue
      }

      const st = (ob.settings || {}) as AnyObj
      const ep = ((st.vnext as AnyObj[] | undefined) || (st.servers as AnyObj[] | undefined) || [])[0]
      if (ep?.address) {
        const host = String(ep.address)
        const port = Number(ep.port || 0)
        const isLocal = host === '127.0.0.1' || host === 'localhost'
        const localTarget = isLocal ? localInboundByPort.get(port) : undefined
        if (localTarget && localTarget !== m.path) {
          pushEdge(m.path, localTarget, 'route', `${proto.toUpperCase()} :${port}`)
        } else {
          const extId = `ext:remote:${host}:${port}`
          ensureExternalTarget(extId, `${host}:${port}`, `${proto.toUpperCase()} External`, proto.toUpperCase(), {
            zh: `${proto.toUpperCase()} 外部实例`,
            en: `${proto.toUpperCase()} External`,
          })
          pushEdge(m.path, extId, 'route', proto.toUpperCase())
        }
      }
    }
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
 * Adapts GET /api/v1/graph/instances GraphDocument into styled nodes/edges,
 * preserving scoped server positions when present and falling back to runLayoutAlgorithm.
 */
export function buildFromCoreInstancesGraph(
  doc: GraphDocument,
  algo: LayoutAlgorithm,
): { nodes: Node<StarNodeData>[]; edges: Edge[]; servicePaths: string[] } {
  const rawNodes = doc.nodes || []
  const rawEdges = doc.edges || []
  const servicePaths: string[] = []
  const nodes: Node<StarNodeData>[] = []
  const edges: Edge[] = []

  const localReverseKeys = new Set<string>()
  for (const n of rawNodes) {
    if (n.kind !== 'instance') continue
    const trs = ((n.spec || {}) as AnyObj).transports as AnyObj[] | undefined
    for (const tr of trs || []) {
      if (String(tr.type || '') === 'nxrpc_reverse_client' && tr.nodeName) {
        localReverseKeys.add(String(tr.nodeName))
      }
    }
  }
  const skippedNodeIds = new Set<string>()
  for (const n of rawNodes) {
    if (n.kind === 'external_instance') {
      const target = String(((n.spec || {}) as AnyObj).target || n.label || '')
      if (target && localReverseKeys.has(target)) {
        skippedNodeIds.add(n.id)
      }
    }
  }

  let hasClientCloud = rawNodes.some((n) => n.kind === 'external_client')
  const ensureClientCloud = () => {
    if (hasClientCloud) return
    hasClientCloud = true
    nodes.push({
      id: 'ext:clients',
      type: 'star',
      position: { x: 0, y: 0 },
      data: {
        kind: 'external_client',
        label: 'External Client',
        labelI18n: { zh: '外部客户端', en: 'External Client' },
        status: 'ready',
        subtitle: 'Client Ingress',
        subtitleI18n: { zh: '客户端接入', en: 'Client Ingress' },
        badges: ['Client'],
        spec: { role: 'external_clients' },
      },
    })
  }

  for (const n of rawNodes) {
    if (skippedNodeIds.has(n.id)) continue
    const spec = (n.spec || {}) as AnyObj
    const metrics = (n.metrics || {}) as AnyObj

    if (n.kind === 'instance') {
      const svcPath = String(spec.path || n.id.replace(/^inst:/, ''))
      if (svcPath) servicePaths.push(svcPath)

      const inbounds = (spec.inbounds as AnyObj[] | undefined) || []
      const outbounds = (spec.outbounds as AnyObj[] | undefined) || []
      const transports = (spec.transports as AnyObj[] | undefined) || []

      const ports: number[] = []
      const badges: string[] = []
      const clientPorts: string[] = []
      const inputs: string[] = []
      const outputs: string[] = []
      for (const ib of inbounds) {
        const p = Number(ib.port || 0) || splitListenHostPort(String(ib.listen || ''))?.port || 0
        const pr = String(ib.protocol || '').toUpperCase()
        if (p > 0 && pr !== 'CLUSTER' && pr !== 'TRANSPORT') {
          ports.push(p)
          clientPorts.push(`${pr}:${p}`)
          inputs.push(`${pr || 'IN'}:${p}`)
        } else if (ib.endpoint) {
          inputs.push(String(ib.endpoint))
        } else if (ib.tag) {
          inputs.push(String(ib.tag))
        }
        if (pr && !badges.includes(pr)) badges.push(pr)
      }
      for (const ob of outbounds) {
        const tgt = String(ob.target || ob.tag || ob.protocol || '')
        if (tgt) outputs.push(tgt)
      }
      for (const tr of transports) {
        const tp = String(tr.type || '')
        if (tp === 'nxrpc_reverse_server') {
          if (!badges.includes('nxrpc:rev-srv')) badges.push('nxrpc:rev-srv')
          if (tr.address) outputs.push(`rev:${String(tr.address).split(':').pop()}`)
        } else if (tp === 'nxrpc_reverse_client') {
          if (!badges.includes('nxrpc:rev-cli')) badges.push('nxrpc:rev-cli')
          inputs.push(tr.nodeName ? `rev:${String(tr.nodeName)}` : 'nxrpc:rev-cli')
        } else if (tp === 'nxrpc_forward') {
          if (!badges.includes('nxrpc:fwd')) badges.push('nxrpc:fwd')
        } else if (tp === 'tunnel') {
          if (!badges.includes('P2P/Mesh')) badges.push('P2P/Mesh')
        }
      }

      const bps =
        Number(metrics.inRxBps || 0) +
        Number(metrics.inTxBps || 0) +
        Number(metrics.outRxBps || 0) +
        Number(metrics.outTxBps || 0)
      const portSummary = ports.length > 0 ? `:${ports.join(', :')}` : `${inbounds.length} in / ${outbounds.length} out`
      const subtitleI18n =
        ports.length > 0
          ? undefined
          : { zh: `${inbounds.length} 入站 / ${outbounds.length} 出站`, en: `${inbounds.length} in / ${outbounds.length} out` }
      const metricI18n =
        bps > 0
          ? undefined
          : { zh: `${inbounds.length} 入站 · ${outbounds.length} 出站`, en: `${inbounds.length} in · ${outbounds.length} out` }

      nodes.push({
        id: n.id,
        type: 'star',
        position: n.position ? { x: n.position.x ?? 0, y: n.position.y ?? 0 } : { x: 0, y: 0 },
        data: {
          kind: 'instance_planet',
          label: n.label || svcPath,
          status: n.status || 'stopped',
          subtitle: portSummary,
          subtitleI18n,
          inputs: inputs.slice(0, 3),
          outputs: outputs.slice(0, 3),
          metricText: bps > 0 ? formatRate(bps) : `${inbounds.length} in · ${outbounds.length} out`,
          metricI18n,
          badges: badges.slice(0, 3),
          spec: { ...spec, path: svcPath, inboundsCount: inbounds.length, outboundsCount: outbounds.length, transportsCount: transports.length },
          instancePath: svcPath,
          drillTarget: { dim: 'L2', path: svcPath },
        },
      })

      if (clientPorts.length > 0) {
        ensureClientCloud()
        edges.push({
          id: `ext-in:${n.id}`,
          source: 'ext:clients',
          target: n.id,
          type: 'floating',
          label: clientPorts.slice(0, 2).join(' · '),
          data: { kind: 'ingress' },
        })
      }
      continue
    }

    const rtt = Number(metrics.directRttMs || metrics.relayRttMs || 0)
    nodes.push({
      id: n.id,
      type: 'star',
      position: n.position ? { x: n.position.x ?? 0, y: n.position.y ?? 0 } : { x: 0, y: 0 },
      data: {
        kind: n.kind,
        label: n.label || n.id,
        status: n.status || 'configured',
        subtitle: String(metrics.activePath || spec.mode || spec.target || ''),
        metricText: rtt > 0 ? `${rtt} ms` : undefined,
        badges: [n.kind === 'peer' ? String(spec.mode || 'peer') : '__remote_inst'],
        spec,
        peerId: spec.peerId ? String(spec.peerId) : undefined,
      },
    })
  }

  for (const e of rawEdges) {
    if (skippedNodeIds.has(e.source) || skippedNodeIds.has(e.target)) continue
    edges.push({
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'floating',
      label: e.label || '',
      data: { kind: e.kind || 'instance_link', spec: (e.spec || {}) as AnyObj },
    })
  }

  const allRawPositioned = hasSavedPositions(rawNodes)
  const needsLayout = !allRawPositioned || nodes.some((n) => n.id === 'ext:clients' && n.position.x === 0 && n.position.y === 0)
  if (needsLayout) {
    const posMap = runLayoutAlgorithm(
      algo,
      nodes.map((n) => ({ id: n.id, kind: n.data.kind })),
      edges.map((e) => ({ source: e.source, target: e.target })),
    )
    for (const n of nodes) {
      if (!allRawPositioned || (n.position.x === 0 && n.position.y === 0)) {
        const p = posMap.get(n.id)
        if (p) n.position = p
      }
    }
  }

  return { nodes, edges, servicePaths }
}
