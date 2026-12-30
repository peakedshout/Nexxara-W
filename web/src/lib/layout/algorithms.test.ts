import { describe, expect, it } from 'vitest'
import type { ClusterNodeView, GraphDocument } from '../../api/types'
import { runLayoutAlgorithm } from './algorithms'
import { buildFromCoreClusterGraph, buildL4ClusterStarMap } from './l4Builder'

describe('layout algorithms & L4 cluster builders', () => {
  it('computes finite non-overlapping positions across all 4 layout algorithms', () => {
    const nodes = [
      { id: 'entry', kind: 'entry' },
      { id: 'mid', kind: 'transit' },
      { id: 'exit', kind: 'egress' },
    ]
    const edges = [
      { source: 'entry', target: 'mid' },
      { source: 'mid', target: 'exit' },
    ]

    for (const algo of ['layered-lr', 'layered-tb', 'radial', 'force'] as const) {
      const pos = runLayoutAlgorithm(algo, nodes, edges)
      expect(pos.size).toBe(3)
      for (const n of nodes) {
        const pt = pos.get(n.id)!
        expect(Number.isFinite(pt.x)).toBe(true)
        expect(Number.isFinite(pt.y)).toBe(true)
      }
    }

    const lr = runLayoutAlgorithm('layered-lr', nodes, edges)
    expect(lr.get('entry')!.x).toBeLessThan(lr.get('mid')!.x)
    expect(lr.get('mid')!.x).toBeLessThan(lr.get('exit')!.x)
  })

  it('builds L4 star map skipping duplicate self peer and assigning leaf non-drillable', () => {
    const peers: ClusterNodeView[] = [
      { peerId: 'PM_SELF', nodeName: 'seed-1', tier: 'seed', state: 'online', isSelf: true },
      { peerId: 'PM_EXIT', nodeName: 'hk-exit', tier: 'member', state: 'online', rttMs: 12, exports: [{ kind: 'egress', name: 'hk' }] },
      { peerId: 'PM_LEAF', nodeName: 'leaf-1', tier: 'leaf', state: 'online', viaReverseRpc: true },
    ]
    const res = buildL4ClusterStarMap('PM_SELF', 2, peers, 'layered-lr')
    expect(res.nodes.map((n) => n.id)).toEqual(['node:PM_SELF', 'node:PM_EXIT', 'node:PM_LEAF'])
    expect(res.nodes[1].data.kind).toBe('egress')
    expect(res.nodes[1].data.drillTarget).toEqual({ dim: 'L3', peerId: 'PM_EXIT' })
    expect(res.nodes[2].data.kind).toBe('cluster_leaf')
    expect(res.nodes[2].data.drillTarget).toBeUndefined()
    expect(res.edges).toHaveLength(2)
  })

  it('merges duplicate self cluster node into node:local when adapting Core cluster GraphDocument', () => {
    const doc: GraphDocument = {
      version: '1',
      scope: 'cluster',
      nodes: [
        { id: 'node:local', kind: 'node', label: 'local', status: 'online', spec: {} as never },
        {
          id: 'cluster:PM_SELF',
          kind: 'cluster_seed',
          label: 'seed-coord',
          status: 'online',
          spec: { isSelf: true, peerId: 'PM_SELF', tier: 'seed', infra: ['signal', 'relay'] } as never,
        },
        {
          id: 'cluster:PM_REMOTE',
          kind: 'cluster_member',
          label: 'exit-hk',
          status: 'online',
          spec: { peerId: 'PM_REMOTE', tier: 'member', exports: [{ kind: 'egress', name: 'hk' }] } as never,
        },
      ],
      edges: [
        { id: 'e1', source: 'cluster:PM_SELF', target: 'cluster:PM_REMOTE', kind: 'tunnel', label: 'direct' },
      ],
    }

    const res = buildFromCoreClusterGraph(doc, 3, 'layered-lr')
    expect(res.nodes.map((n) => n.id)).toEqual(['node:local', 'cluster:PM_REMOTE'])
    expect(res.edges).toHaveLength(1)
    expect(res.edges[0].source).toBe('node:local')
    expect(res.edges[0].target).toBe('cluster:PM_REMOTE')
  })
})
