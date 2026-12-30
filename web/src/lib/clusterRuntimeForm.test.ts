import { describe, expect, it } from 'vitest'
import {
  cleanControlLinkPolicy,
  cleanMuxConfig,
  cleanReverseLinkPolicy,
  joinCsv,
  normalizeClusterRuntimePayload,
  parseClusterRuntimeYAML,
  serializeClusterRuntimeYAML,
  splitCsv,
} from './clusterRuntimeForm'

describe('clusterRuntimeForm helpers', () => {
  it('splits and joins CSV/newline lists cleanly', () => {
    expect(splitCsv(' hk, edge \n exit ,, ')).toEqual(['hk', 'edge', 'exit'])
    expect(splitCsv('  ,  ')).toBeUndefined()
    expect(joinCsv(['hk', 'edge'])).toBe('hk, edge')
    expect(joinCsv(undefined)).toBe('')
  })

  it('cleans mux and reverseLink configs by dropping empty defaults', () => {
    expect(cleanMuxConfig({})).toBeUndefined()
    expect(cleanMuxConfig({ enable: true, smuxMaxStreams: 0 })).toBeUndefined()
    expect(cleanMuxConfig({ enable: false, profile: 'disabled' })).toEqual({
      enable: false,
      profile: 'disabled',
    })
    expect(cleanMuxConfig({ profile: 'high', smuxMaxStreams: 32, quicMaxStreams: 128 })).toEqual({
      profile: 'high',
      smuxMaxStreams: 32,
      quicMaxStreams: 128,
    })

    expect(cleanReverseLinkPolicy({})).toBeUndefined()
    expect(cleanReverseLinkPolicy({ mode: 'dual', preferTransport: 'tcp' })).toEqual({
      mode: 'dual',
      preferTransport: 'tcp',
    })

    expect(cleanControlLinkPolicy({})).toBeUndefined()
    expect(cleanControlLinkPolicy({ failback: true })).toBeUndefined()
    expect(cleanControlLinkPolicy({ transport: 'auto', discoverAddrs: 'same_scheme', failback: true })).toBeUndefined()
    expect(cleanControlLinkPolicy({ failback: false })).toEqual({
      transport: 'auto',
      discoverAddrs: 'same_scheme',
      failback: false,
    })
    expect(
      cleanControlLinkPolicy({ transport: 'prefer_tcp', discoverAddrs: 'all', failback: false }),
    ).toEqual({
      transport: 'prefer_tcp',
      discoverAddrs: 'all',
      failback: false,
    })
  })

  it('normalizes online cluster runtime payload consistently', () => {
    const normalized = normalizeClusterRuntimePayload(
      {
        reachability: 'nat',
        visibility: 'summary',
        mux: { smuxMaxStreams: 0 },
        transportPolicy: { direct: 'auto', p2p: 'prefer_udp', relay: '' as never },
        reverseLink: { mode: 'cross_anchor' },
        controlLink: { transport: 'tcp_only', discoverAddrs: 'off', failback: false },
        relay: { maxSessions: 0, transportPolicy: undefined },
        seeds: [
          { name: '  seed-1 ', peerId: '', addrs: [' tcp://1.2.3.4:5203 ', ''] },
          { name: ' ', peerId: ' ', addrs: [] },
        ],
      },
      'hk, edge, ',
    )

    expect(normalized.tags).toEqual(['hk', 'edge'])
    expect(normalized.mux).toBeUndefined()
    expect(normalized.transportPolicy).toEqual({ direct: 'auto', p2p: 'prefer_udp' })
    expect(normalized.reverseLink).toEqual({ mode: 'cross_anchor' })
    expect(normalized.controlLink).toEqual({
      transport: 'tcp_only',
      discoverAddrs: 'off',
      failback: false,
    })
    expect(normalized.relay).toBeUndefined()
    expect(normalized.seeds).toEqual([{ name: 'seed-1', addrs: ['tcp://1.2.3.4:5203'] }])
  })

  it('round-trips offline cluster runtime YAML and rejects non-mapping roots', () => {
    const yaml = serializeClusterRuntimeYAML({
      reachability: 'outbound_only',
      tags: ['edge'],
      reverseLink: { mode: 'dual', preferTransport: 'udp' },
      controlLink: { transport: 'prefer_tcp', discoverAddrs: 'all', failback: false },
      seeds: [{ name: 's1', addrs: ['tcp://seed.example.com:5203'] }],
      mux: {},
    })
    expect(yaml).toContain('reachability: outbound_only')
    expect(yaml).toContain('preferTransport: udp')
    expect(yaml).toContain('discoverAddrs: all')
    expect(yaml).toContain('failback: false')
    expect(yaml).not.toContain('mux:')

    const parsed = parseClusterRuntimeYAML(yaml)
    expect(parsed.error).toBe('')
    expect(parsed.doc?.reverseLink).toEqual({ mode: 'dual', preferTransport: 'udp' })
    expect(parsed.doc?.controlLink).toEqual({
      transport: 'prefer_tcp',
      discoverAddrs: 'all',
      failback: false,
    })

    const invalidList = parseClusterRuntimeYAML('- item1\n- item2\n')
    expect(invalidList.doc).toBeNull()
    expect(invalidList.error).toContain('mapping')

    const empty = parseClusterRuntimeYAML('   ')
    expect(empty).toEqual({ doc: {}, error: '' })
  })
})
