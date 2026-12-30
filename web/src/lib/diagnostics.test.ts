import { describe, expect, it } from 'vitest'
import type { ClusterConfigView, ClusterStatusView, LocalSessionRecord, ViewManagerLinkUnit } from '../api/types'
import { evaluateNodeDiagnostics } from './diagnostics'

describe('evaluateNodeDiagnostics', () => {
  it('returns empty array when node, cluster, instances, and flows are healthy', () => {
    const status: ClusterStatusView = {
      enabled: true,
      tier: 'seed',
      reachability: 'public',
      natType: 'public',
      degraded: false,
      partitioned: false,
      absentSeeds: 0,
    }
    const items = evaluateNodeDiagnostics({
      zh: true,
      clusterStatus: status,
      clusterConfig: { boot: { driver: 'crdt', clusterName: 'c', nodeName: 'n', tier: 'seed' }, runtime: {} },
      instances: [{ id: 'proxy-1', path: 'service/proxy-1.yaml', state: 'running' }],
      sessions: [
        { id: 1, active: true, pathType: 'p2p', pathTransport: 'quic', startedAt: '2026-12-27T00:00:00Z' },
        { id: 2, active: true, pathType: 'direct', pathTransport: 'tcp', startedAt: '2026-12-27T00:00:00Z' },
      ],
    })
    expect(items).toEqual([])
  })

  it('detects missing hop CA cert claim warning and links to Ops + Cluster Config', () => {
    const cfg: ClusterConfigView = {
      boot: { driver: 'crdt', clusterName: 'c', nodeName: 'n', tier: 'member' },
      runtime: {},
      warnings: ['hop.enable clamped to false: CA cert missing hop infra claim'],
    }
    const items = evaluateNodeDiagnostics({ zh: true, clusterConfig: cfg })
    expect(items).toHaveLength(1)
    expect(items[0].code).toBe('CERT_HOP_CLAIM')
    expect(items[0].actions.map((a) => a.to)).toEqual(['/ops', '/cluster?tab=config'])
  })

  it('detects POLICY_DENIED on an instance without duplicating into generic INSTANCE_ERROR', () => {
    const instances: ViewManagerLinkUnit[] = [
      { id: 'exit-hk', path: 'service/exit-hk.yaml', state: 'running', lastError: 'dial failed: POLICY_DENIED (relay denied)' },
    ]
    const items = evaluateNodeDiagnostics({ zh: false, instances })
    expect(items.map((i) => i.code)).toEqual(['POLICY_DENIED'])
    expect(items[0].actions.some((a) => a.to === '/cluster?tab=config')).toBe(true)
    expect(items[0].actions.some((a) => a.to.includes('exit-hk.yaml'))).toBe(true)
  })

  it('detects GEO_ASSET_MISSING and links directly to Assets page Geo tab', () => {
    const instances: ViewManagerLinkUnit[] = [
      { id: 'proxy-cn', path: 'service/proxy-cn.yaml', state: 'error', lastError: 'ext/proxy: GEO_ASSET_MISSING routing.rules[0] (geosite:cn)' },
    ]
    const items = evaluateNodeDiagnostics({ zh: true, instances })
    expect(items.map((i) => i.code)).toEqual(['GEO_ASSET_MISSING'])
    expect(items[0].actions[0].to).toBe('/assets?tab=geo')
  })

  it('detects symmetric NAT, cross_anchor single-seed ReverseLink, and elevated Relay fallback', () => {
    const status: ClusterStatusView = {
      enabled: true,
      tier: 'member',
      reachability: 'nat',
      natType: 'symmetric',
    }
    const cfg: ClusterConfigView = {
      boot: { driver: 'crdt', clusterName: 'c', nodeName: 'nat-1', tier: 'member' },
      runtime: {
        reverseLink: { mode: 'cross_anchor' },
        seeds: [{ name: 'seed-1', addrs: ['tcp://1.2.3.4:5203'] }],
      },
    }
    const sessions: LocalSessionRecord[] = [
      { id: 1, active: true, pathType: 'relay', pathTransport: 'tcp', startedAt: '2026-12-27T00:00:00Z' },
      { id: 2, active: true, pathType: 'relay', pathTransport: 'tcp', startedAt: '2026-12-27T00:00:00Z' },
      { id: 3, active: true, pathType: 'relay', pathTransport: 'tcp', startedAt: '2026-12-27T00:00:00Z' },
      { id: 4, active: true, pathType: 'p2p', pathTransport: 'quic', startedAt: '2026-12-27T00:00:00Z' },
    ]
    const items = evaluateNodeDiagnostics({
      zh: true,
      clusterStatus: status,
      clusterConfig: cfg,
      sessions,
    })
    expect(items.map((i) => i.code)).toEqual(['NAT_SYMMETRIC', 'REVERSE_LINK_DEGRADED', 'RELAY_FALLBACK_HIGH'])
  })
})
