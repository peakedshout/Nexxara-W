import { describe, expect, it } from 'vitest'
import { NexxaraApiClient } from './client'
import { parseSSEBlock } from './sse'

describe('NexxaraApiClient 4-mode routing & Tier-2 proxy overlay', () => {
  it('resolves embedded, hub, and direct paths accurately', () => {
    const embedded = new NexxaraApiClient({ mode: 'embedded' })
    expect(embedded.resolveApiPath('/api/v1/instances')).toBe('/api/v1/instances')

    const hub = new NexxaraApiClient({ mode: 'hub', profileId: 'hk-01' })
    expect(hub.resolveApiPath('/api/v1/configs')).toBe('/_bff/targets/hk-01/api/v1/configs')

    const direct = new NexxaraApiClient({ mode: 'direct', directBaseURL: 'https://edge.example.com/' })
    expect(direct.resolveApiPath('/api/v1/info')).toBe('https://edge.example.com/api/v1/info')
  })

  it('transparently rewrites /api/v1/* through Tier-2 cluster proxy when step-up context is active', () => {
    const cli = new NexxaraApiClient({
      mode: 'hub',
      profileId: 'entry-01',
      stepUp: { peerId: 'PeerExit999', targetAuthHeader: 'Bearer target-secret' },
    })
    expect(cli.resolveApiPath('/api/v1/configs/item?path=service/a.yaml&raw=true')).toBe(
      '/_bff/targets/entry-01/api/v1/cluster/nodes/PeerExit999/proxy/configs/item?path=service/a.yaml&raw=true',
    )
    const headers = cli.buildHeaders('GET')
    expect(headers['X-Target-Authorization']).toBe('Bearer target-secret')
  })
})

describe('parseSSEBlock', () => {
  it('parses id, event, and multi-line data while ignoring comments', () => {
    const frame = parseSSEBlock(': keepalive\nid: 42\nevent: metrics\ndata: {"ok":true}')
    expect(frame).toEqual({ id: '42', event: 'metrics', data: '{"ok":true}' })
    expect(parseSSEBlock(': keepalive')).toBeNull()
  })
})
