import { describe, expect, it } from 'vitest'
import {
  buildEndpointShareURI,
  extractEndpointsFromServiceYAML,
  extractEndpointsFromTopology,
  splitListenHostPort,
} from './ingressEndpoints'
import type { GraphDocument } from '../api/types'

describe('ingressEndpoints helpers', () => {
  it('splits IPv4, wildcard, and bracketed IPv6 listen addresses', () => {
    expect(splitListenHostPort('127.0.0.1:10808')).toEqual({ host: '127.0.0.1', port: 10808 })
    expect(splitListenHostPort(':5208')).toEqual({ host: '0.0.0.0', port: 5208 })
    expect(splitListenHostPort('[::1]:10809')).toEqual({ host: '::1', port: 10809 })
    expect(splitListenHostPort('invalid')).toBeNull()
  })

  it('extracts unified top-level proxy inbounds, skips cluster inbounds, and builds share URIs', () => {
    const yaml = `
_nexxara: service
enable: true
engine: proxy
inbounds:
  - tag: local-mixed
    protocol: mixed
    listen: 127.0.0.1:5208
    udp: true
    auth:
      username: alice
      password: secret
  - tag: local-http
    protocol: http
    listen: 0.0.0.0:5209
  - tag: mesh-export
    protocol: cluster
    endpoint: egress:hk-main
outbounds:
  - tag: direct
    protocol: direct
`
    const eps = extractEndpointsFromServiceYAML(yaml, 'service/client-proxy.yaml', 'running')
    expect(eps).toHaveLength(2)
    expect(eps[0]).toMatchObject({
      engine: 'proxy',
      protocol: 'mixed',
      tag: 'local-mixed',
      listen: '127.0.0.1',
      port: 5208,
      authUser: 'alice',
    })
    expect(buildEndpointShareURI(eps[0], '192.168.1.10')).toBe('socks5://alice:secret@192.168.1.10:5208')
    expect(buildEndpointShareURI(eps[1], '192.168.1.10')).toBe('http://192.168.1.10:5209')
  })

  it('extracts unified top-level forward listen inbounds with resolved outbound target', () => {
    const yaml = `
_nexxara: service
enable: true
engine: forward
inbounds:
  - tag: ssh-tunnel
    protocol: listen
    listen: 127.0.0.1:15022
    networks: [tcp]
    defaultOutbound: to-nas
  - tag: dns-udp
    protocol: listen
    listen: 127.0.0.1:15053
    networks: [udp]
    defaultOutbound: to-dns
  - tag: export-ssh
    protocol: cluster
    endpoint: service:nas-ssh
    defaultOutbound: to-nas
outbounds:
  - tag: to-nas
    protocol: cluster
    target: service:nas-ssh
  - tag: to-dns
    protocol: direct
    target: 1.1.1.1:53
`
    const eps = extractEndpointsFromServiceYAML(yaml, 'service/fwd.yaml', 'running')
    expect(eps).toHaveLength(2)
    expect(eps[0]).toMatchObject({
      engine: 'forward',
      protocol: 'tcp',
      port: 15022,
      target: 'service:nas-ssh',
    })
    expect(eps[1]).toMatchObject({
      engine: 'forward',
      protocol: 'udp',
      port: 15053,
      target: '1.1.1.1:53',
    })
    expect(buildEndpointShareURI(eps[0], '127.0.0.1')).toBe('tcp://127.0.0.1:15022')
    expect(buildEndpointShareURI(eps[1], '127.0.0.1')).toBe('udp://127.0.0.1:15053')
  })

  it('extracts native proxy & forward inbound nodes from GraphDocument topology even without spec.port', () => {
    const doc = {
      version: '1',
      scope: 'topology',
      nodes: [
        { id: 'inst:service/p.yaml', kind: 'instance', label: 'p', spec: { engine: 'proxy' } },
        {
          id: 'in:p:mixed',
          kind: 'inbound',
          parentId: 'inst:service/p.yaml',
          label: 'local-mixed',
          status: 'running',
          spec: { tag: 'local-mixed', protocol: 'mixed', listen: '127.0.0.1:5210' },
        },
        {
          id: 'in:p:mesh',
          kind: 'inbound',
          parentId: 'inst:service/p.yaml',
          label: 'mesh-in',
          status: 'running',
          spec: { tag: 'mesh-in', protocol: 'cluster', endpoint: 'egress:main' },
        },
        { id: 'inst:service/f.yaml', kind: 'instance', label: 'f', spec: { engine: 'forward' } },
        {
          id: 'in:f:listen',
          kind: 'inbound',
          parentId: 'inst:service/f.yaml',
          label: 'ssh-in',
          status: 'running',
          spec: { tag: 'ssh-in', protocol: 'listen', listen: '0.0.0.0:15022', networks: ['tcp'] },
        },
      ],
      edges: [],
    } as unknown as GraphDocument

    const eps = extractEndpointsFromTopology(doc)
    expect(eps).toHaveLength(2)
    expect(eps[0]).toMatchObject({ engine: 'proxy', protocol: 'mixed', listen: '127.0.0.1', port: 5210 })
    expect(eps[1]).toMatchObject({ engine: 'forward', protocol: 'tcp', listen: '0.0.0.0', port: 15022 })
  })
})
