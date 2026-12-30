import type { LayoutAlgorithm, LayoutEdgeInput, LayoutNodeInput } from './types'

const DEFAULT_W = 272
const DEFAULT_H = 156

const SEMANTIC_RANK: Record<string, number> = {
  external_client: 0,
  cluster_leaf: 0,
  inbound: 1,
  router: 2,
  outbound: 3,
  transport: 4,
  peer: 5,
  coordinator: 1,
  cluster_seed: 1,
  cluster_member: 2,
  entry: 0,
  gateway: 1,
  transit: 1,
  egress: 2,
  instance_planet: 1,
  external_instance: 2,
}

/**
 * Sugiyama-style layered layout with topological ranking + barycenter crossing minimization.
 * Supports both Horizontal (left->right) and Vertical (top->bottom) directions.
 */
function layoutLayered(
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[],
  direction: 'LR' | 'TB',
): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>()
  if (nodes.length === 0) return pos

  const nodeSet = new Set(nodes.map((n) => n.id))
  const validEdges = edges.filter((e) => nodeSet.has(e.source) && nodeSet.has(e.target) && e.source !== e.target)

  const outAdj = new Map<string, string[]>()
  const inAdj = new Map<string, string[]>()
  for (const n of nodes) {
    outAdj.set(n.id, [])
    inAdj.set(n.id, [])
  }
  for (const e of validEdges) {
    outAdj.get(e.source)!.push(e.target)
    inAdj.get(e.target)!.push(e.source)
  }

  // 1. Rank assignment: prefer semantic rank when present, aware of ingress vs egress transports
  const rankMap = new Map<string, number>()
  const kindMap = new Map<string, string>()
  for (const n of nodes) kindMap.set(n.id, n.kind || '')
  const hasSemantic = nodes.some((n) => n.kind && n.kind in SEMANTIC_RANK)
  if (hasSemantic) {
    for (const n of nodes) {
      let r = n.kind && n.kind in SEMANTIC_RANK ? SEMANTIC_RANK[n.kind] : 2
      if (n.kind === 'transport') {
        const targets = outAdj.get(n.id) || []
        const sources = inAdj.get(n.id) || []
        const feedsInbound = targets.some((t) => kindMap.get(t) === 'inbound')
        const fedByOutbound = sources.some((s) => kindMap.get(s) === 'outbound')
        if (feedsInbound && !fedByOutbound) {
          r = 0
        }
      }
      rankMap.set(n.id, r)
    }
    const maxRank = nodes.length + 4
    for (let pass = 0; pass < Math.min(6, nodes.length); pass++) {
      let changed = false
      for (const e of validEdges) {
        const srcKind = kindMap.get(e.source)
        const dstKind = kindMap.get(e.target)
        if (srcKind === 'transport' && dstKind === 'coordinator') continue
        const ru = rankMap.get(e.source) ?? 0
        const rv = rankMap.get(e.target) ?? 0
        if (rv <= ru && ru + 1 <= maxRank) {
          rankMap.set(e.target, ru + 1)
          changed = true
        }
      }
      if (!changed) break
    }
  } else {
    const indeg = new Map<string, number>()
    for (const n of nodes) indeg.set(n.id, inAdj.get(n.id)!.length)
    const queue = nodes.filter((n) => (indeg.get(n.id) || 0) === 0).map((n) => n.id)
    for (const id of queue) rankMap.set(id, 0)
    while (queue.length > 0) {
      const u = queue.shift()!
      const ru = rankMap.get(u) || 0
      for (const v of outAdj.get(u) || []) {
        const nextR = Math.max(rankMap.get(v) || 0, ru + 1)
        rankMap.set(v, nextR)
        indeg.set(v, (indeg.get(v) || 1) - 1)
        if ((indeg.get(v) || 0) <= 0) queue.push(v)
      }
    }
    for (const n of nodes) {
      if (!rankMap.has(n.id)) rankMap.set(n.id, 1)
    }
  }

  const layersMap = new Map<number, string[]>()
  for (const n of nodes) {
    const r = rankMap.get(n.id) || 0
    const list = layersMap.get(r) || []
    list.push(n.id)
    layersMap.set(r, list)
  }
  const layerKeys = Array.from(layersMap.keys()).sort((a, b) => a - b)

  // 2. Barycenter crossing minimization (4 forward/backward sweeps)
  const orderOf = (ids: string[]) => {
    const m = new Map<string, number>()
    ids.forEach((id, idx) => m.set(id, idx))
    return m
  }

  for (let sweep = 0; sweep < 4; sweep++) {
    for (let i = 1; i < layerKeys.length; i++) {
      const prevOrder = orderOf(layersMap.get(layerKeys[i - 1])!)
      const cur = layersMap.get(layerKeys[i])!
      cur.sort((a, b) => {
        const pa = (inAdj.get(a) || []).filter((x) => prevOrder.has(x)).map((x) => prevOrder.get(x)!)
        const pb = (inAdj.get(b) || []).filter((x) => prevOrder.has(x)).map((x) => prevOrder.get(x)!)
        const ba = pa.length ? pa.reduce((s, v) => s + v, 0) / pa.length : 999
        const bb = pb.length ? pb.reduce((s, v) => s + v, 0) / pb.length : 999
        return ba !== bb ? ba - bb : a.localeCompare(b)
      })
    }
    for (let i = layerKeys.length - 2; i >= 0; i--) {
      const nextOrder = orderOf(layersMap.get(layerKeys[i + 1])!)
      const cur = layersMap.get(layerKeys[i])!
      cur.sort((a, b) => {
        const na = (outAdj.get(a) || []).filter((x) => nextOrder.has(x)).map((x) => nextOrder.get(x)!)
        const nb = (outAdj.get(b) || []).filter((x) => nextOrder.has(x)).map((x) => nextOrder.get(x)!)
        const ba = na.length ? na.reduce((s, v) => s + v, 0) / na.length : 999
        const bb = nb.length ? nb.reduce((s, v) => s + v, 0) / nb.length : 999
        return ba !== bb ? ba - bb : a.localeCompare(b)
      })
    }
  }

  // 3. Assign spacious centered coordinates
  const gapMajor = direction === 'LR' ? 355 : 245
  const gapMinor = direction === 'LR' ? 215 : 320

  let maxMinorCount = 1
  for (const k of layerKeys) maxMinorCount = Math.max(maxMinorCount, layersMap.get(k)!.length)
  const totalMinorSpan = (maxMinorCount - 1) * gapMinor

  layerKeys.forEach((k, layerIdx) => {
    const ids = layersMap.get(k)!
    const span = (ids.length - 1) * gapMinor
    const offset = Math.round((totalMinorSpan - span) / 2)
    ids.forEach((id, idx) => {
      const major = layerIdx * gapMajor
      const minor = offset + idx * gapMinor
      pos.set(id, direction === 'LR' ? { x: major, y: minor } : { x: minor, y: major })
    })
  })

  return pos
}

/**
 * Radial Concentric Orbit Layout.
 * Places the highest-centrality hub at (0, 0) and arranges neighbors in 360° concentric orbits.
 */
function layoutRadial(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>()
  if (nodes.length === 0) return pos
  if (nodes.length === 1) {
    pos.set(nodes[0].id, { x: 0, y: 0 })
    return pos
  }

  const adj = new Map<string, Set<string>>()
  for (const n of nodes) adj.set(n.id, new Set())
  for (const e of edges) {
    if (adj.has(e.source) && adj.has(e.target) && e.source !== e.target) {
      adj.get(e.source)!.add(e.target)
      adj.get(e.target)!.add(e.source)
    }
  }

  let center = nodes[0]
  let bestScore = -1
  for (const n of nodes) {
    const deg = adj.get(n.id)!.size
    const kindBonus =
      n.kind === 'router' || n.kind === 'coordinator' || n.id === 'node:local'
        ? 100
        : n.kind === 'instance_planet'
          ? 10
          : 0
    const score = deg * 10 + kindBonus
    if (score > bestScore) {
      bestScore = score
      center = n
    }
  }

  const ringOf = new Map<string, number>()
  const parentAngle = new Map<string, number>()
  ringOf.set(center.id, 0)
  const queue = [center.id]
  while (queue.length > 0) {
    const u = queue.shift()!
    const ru = ringOf.get(u)!
    for (const v of adj.get(u)!) {
      if (!ringOf.has(v)) {
        ringOf.set(v, ru + 1)
        queue.push(v)
      }
    }
  }
  const maxConnectedRing = Math.max(0, ...Array.from(ringOf.values()))
  for (const n of nodes) {
    if (!ringOf.has(n.id)) ringOf.set(n.id, Math.max(1, maxConnectedRing))
  }

  const rings = new Map<number, string[]>()
  for (const n of nodes) {
    const r = ringOf.get(n.id)!
    const arr = rings.get(r) || []
    arr.push(n.id)
    rings.set(r, arr)
  }

  pos.set(center.id, { x: 0, y: 0 })
  parentAngle.set(center.id, 0)

  const ringKeys = Array.from(rings.keys()).filter((r) => r > 0).sort((a, b) => a - b)
  let prevRadius = 0
  for (const r of ringKeys) {
    const ids = rings.get(r)!
    ids.sort((a, b) => {
      const angA = Array.from(adj.get(a)!).filter((x) => parentAngle.has(x)).map((x) => parentAngle.get(x)!)
      const angB = Array.from(adj.get(b)!).filter((x) => parentAngle.has(x)).map((x) => parentAngle.get(x)!)
      const avgA = angA.length ? angA.reduce((s, v) => s + v, 0) / angA.length : 0
      const avgB = angB.length ? angB.reduce((s, v) => s + v, 0) / angB.length : 0
      return avgA !== avgB ? avgA - avgB : a.localeCompare(b)
    })

    const minCircRadius = Math.ceil((ids.length * 340) / (2 * Math.PI))
    const radius = Math.max(prevRadius + 340, minCircRadius)
    prevRadius = radius

    const startOffset = ids.length <= 2 ? 0 : r % 2 === 1 ? -Math.PI / 6 : Math.PI / 6
    ids.forEach((id, i) => {
      const theta = startOffset + (2 * Math.PI * i) / ids.length
      parentAngle.set(id, theta)
      pos.set(id, {
        x: Math.round(Math.cos(theta) * radius),
        y: Math.round(Math.sin(theta) * radius * 0.76),
      })
    })
  }

  return pos
}

/**
 * Deterministic Force-Directed Layout with spring edges + AABB clearance for edges & labels.
 */
function layoutForce(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>()
  if (nodes.length === 0) return pos

  const n = nodes.length
  const idxOf = new Map<string, number>()
  const xs = new Float64Array(n)
  const ys = new Float64Array(n)
  const ws = new Float64Array(n)
  const hs = new Float64Array(n)

  const golden = Math.PI * (3 - Math.sqrt(5))
  nodes.forEach((nd, i) => {
    idxOf.set(nd.id, i)
    const r = 220 * Math.sqrt(i + 1)
    const theta = i * golden
    xs[i] = Math.cos(theta) * r * 1.28
    ys[i] = Math.sin(theta) * r * 0.9
    ws[i] = (nd.width || DEFAULT_W) + 130
    hs[i] = (nd.height || DEFAULT_H) + 100
  })

  const ePairs: [number, number][] = []
  for (const e of edges) {
    const a = idxOf.get(e.source)
    const b = idxOf.get(e.target)
    if (a !== undefined && b !== undefined && a !== b) ePairs.push([a, b])
  }

  const idealLen = 440
  const repulseK = 220000

  for (let iter = 0; iter < 160; iter++) {
    const fx = new Float64Array(n)
    const fy = new Float64Array(n)
    const temp = Math.max(0.05, 1 - iter / 160)

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = xs[i] - xs[j]
        let dy = ys[i] - ys[j]
        const dist2 = dx * dx + dy * dy + 1
        const dist = Math.sqrt(dist2)
        const f = repulseK / dist2
        dx /= dist
        dy /= dist
        fx[i] += dx * f
        fy[i] += dy * f
        fx[j] -= dx * f
        fy[j] -= dy * f
      }
    }

    for (const [a, b] of ePairs) {
      const dx = xs[b] - xs[a]
      const dy = ys[b] - ys[a]
      const dist = Math.sqrt(dx * dx + dy * dy) || 1
      const delta = dist - idealLen
      const f = delta * 0.08
      const ux = dx / dist
      const uy = dy / dist
      fx[a] += ux * f
      fy[a] += uy * f
      fx[b] -= ux * f
      fy[b] -= uy * f
    }

    for (let i = 0; i < n; i++) {
      fx[i] -= xs[i] * 0.008
      fy[i] -= ys[i] * 0.008
    }

    for (let i = 0; i < n; i++) {
      const mag = Math.sqrt(fx[i] * fx[i] + fy[i] * fy[i]) || 1
      const step = Math.min(mag, 65 * temp)
      xs[i] += (fx[i] / mag) * step
      ys[i] += (fy[i] / mag) * step
    }

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = xs[j] - xs[i]
        const dy = ys[j] - ys[i]
        const ox = (ws[i] + ws[j]) / 2 - Math.abs(dx)
        const oy = (hs[i] + hs[j]) / 2 - Math.abs(dy)
        if (ox > 0 && oy > 0) {
          if (ox < oy) {
            const push = (ox / 2 + 2) * (dx >= 0 ? 1 : -1)
            xs[i] -= push
            xs[j] += push
          } else {
            const push = (oy / 2 + 2) * (dy >= 0 ? 1 : -1)
            ys[i] -= push
            ys[j] += push
          }
        }
      }
    }
  }

  let cx = 0
  let cy = 0
  for (let i = 0; i < n; i++) {
    cx += xs[i]
    cy += ys[i]
  }
  cx /= n
  cy /= n
  nodes.forEach((nd, i) => {
    pos.set(nd.id, { x: Math.round(xs[i] - cx), y: Math.round(ys[i] - cy) })
  })
  return pos
}

export function runLayoutAlgorithm(
  algo: LayoutAlgorithm,
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[],
): Map<string, { x: number; y: number }> {
  switch (algo) {
    case 'radial':
      return layoutRadial(nodes, edges)
    case 'force':
      return layoutForce(nodes, edges)
    case 'layered-tb':
      return layoutLayered(nodes, edges, 'TB')
    case 'layered-lr':
    default:
      return layoutLayered(nodes, edges, 'LR')
  }
}
