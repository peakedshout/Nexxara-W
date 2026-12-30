import { describe, expect, it } from 'vitest'
import { buildMeshGraphSpec, createDraftClusterNode } from './meshCompiler'

describe('meshCompiler pure helpers', () => {
  it('creates draft cluster nodes with role-appropriate tier, infra, and exports', () => {
    const gw = createDraftClusterNode('gateway', [])
    expect(gw.data.spec.tier).toBe('seed')
    expect(gw.data.spec.infra).toEqual(['signal', 'relay'])

    const transit = createDraftClusterNode('transit', [gw])
    expect(transit.data.spec.tier).toBe('member')
    expect(transit.data.spec.infra).toEqual(['hop'])

    const egress = createDraftClusterNode('egress', [gw, transit])
    expect(egress.data.spec.exports).toEqual([{ kind: 'egress', name: egress.id }])
  })

  it('returns null when fewer than 2 non-coordinator nodes or no links exist', () => {
    const n1 = createDraftClusterNode('entry', [])
    expect(buildMeshGraphSpec([n1], [], 'hybrid')).toBeNull()
    const n2 = createDraftClusterNode('egress', [n1])
    expect(buildMeshGraphSpec([n1, n2], [], 'hybrid')).toBeNull()
  })

  it('compiles sanitized MeshGraphSpec and clamps leaf infra to empty', () => {
    const entry = createDraftClusterNode('entry', [])
    entry.id = 'node:entry/1'
    entry.data.spec.tier = 'leaf'
    entry.data.spec.infra = ['hop'] // should be clamped for leaf

    const exit = createDraftClusterNode('egress', [entry])
    exit.id = 'node:exit/1'

    const spec = buildMeshGraphSpec(
      [entry, exit],
      [{ id: 'link:1', source: entry.id, target: exit.id, data: { mode: 'direct' } }],
      'hybrid',
    )

    expect(spec).not.toBeNull()
    expect(spec!.nodes).toHaveLength(2)
    expect(spec!.nodes[0].id).toBe('node-entry-1')
    expect(spec!.nodes[0].tier).toBe('leaf')
    expect(spec!.nodes[0].infra).toBeUndefined()
    expect(spec!.links).toEqual([
      {
        id: 'link-1',
        fromNode: 'node-entry-1',
        toNode: 'node-exit-1',
        mode: 'direct',
        viaNodes: undefined,
        targetEndpoint: undefined,
      },
    ])
  })
})
