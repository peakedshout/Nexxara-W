import { describe, expect, it } from 'vitest'
import type { LocalSessionRecord } from '../api/types'
import {
  buildInstanceMetaMap,
  computeClosedAvgBps,
  detectIpVersion,
  filterAndSortSessions,
  formatSessionDuration,
  resolveInstanceLabel,
  resolveSessionDstLabel,
  summarizeSessions,
} from './sessions'

const mkSession = (overrides: Partial<LocalSessionRecord> = {}): LocalSessionRecord => ({
  id: 1,
  active: true,
  instanceId: 'proxy-1',
  network: 'tcp',
  srcAddr: '127.0.0.1:50000',
  dstAddr: 'example.com:443',
  inboundTag: 'socks-in',
  outboundTag: 'exit-hk',
  pathType: 'p2p',
  pathTransport: 'quic',
  rxBytes: 1000,
  txBytes: 500,
  rxBps: 200,
  txBps: 100,
  startedAt: '2026-12-27T00:00:00.000Z',
  ...overrides,
})

describe('sessions helpers', () => {
  it('formats durations across ms, s, m, h ranges', () => {
    const base = Date.parse('2026-12-27T00:00:00.000Z')
    expect(formatSessionDuration('2026-12-27T00:00:00.000Z', undefined, true, base + 450)).toBe('450 ms')
    expect(formatSessionDuration('2026-12-27T00:00:00.000Z', undefined, true, base + 12_500)).toBe('12.5 s')
    expect(formatSessionDuration('2026-12-27T00:00:00.000Z', undefined, true, base + 125_000)).toBe('2m 5s')
    expect(formatSessionDuration('2026-12-27T00:00:00.000Z', '2026-12-27T01:05:00.000Z', false, base + 999_999)).toBe('1h 5m')
    expect(formatSessionDuration(undefined)).toBe('—')
  })

  it('detects IPv4 / IPv6 peer addresses and resolves destination labels', () => {
    expect(detectIpVersion('1.2.3.4:5203')).toBe('IPv4')
    expect(detectIpVersion('[2001:db8::1]:5203')).toBe('IPv6')
    expect(detectIpVersion('2001:db8::1')).toBe('IPv6')
    expect(detectIpVersion('')).toBe('')

    expect(resolveSessionDstLabel(mkSession({ dstAddr: 'api.ipify.org:443' }))).toBe('api.ipify.org:443')
    expect(resolveSessionDstLabel(mkSession({ dstAddr: 'exit.nexxara.local:0', peerId: 'peer-hk' }))).toBe('peer-hk')
  })

  it('computes closed average throughput only for finished sessions with traffic', () => {
    expect(computeClosedAvgBps(mkSession({ active: true }))).toBeNull()
    const closed = mkSession({
      active: false,
      rxBytes: 1500,
      txBytes: 500,
      startedAt: '2026-12-27T00:00:00.000Z',
      endedAt: '2026-12-27T00:00:10.000Z',
    })
    expect(computeClosedAvgBps(closed)).toEqual({ avgBps: 200, durSec: 10 })
  })

  it('summarizes path buckets and direct/P2P ratio accurately', () => {
    const sessions = [
      mkSession({ id: 1, pathType: 'p2p', pathTransport: 'quic', active: true, rxBps: 400, txBps: 100, rxBytes: 1000, txBytes: 500 }),
      mkSession({ id: 2, pathType: 'direct', pathTransport: 'tcp', active: true, rxBps: 200, txBps: 50, rxBytes: 600, txBytes: 400 }),
      mkSession({ id: 3, pathType: 'relay', pathTransport: 'tcp', active: false, rxBps: 999, txBps: 999, rxBytes: 2000, txBytes: 1000 }),
    ]
    const sum = summarizeSessions(sessions)
    expect(sum.activeCount).toBe(2)
    expect(sum.sumRxBps).toBe(600)
    expect(sum.sumTxBps).toBe(150)
    expect(sum.sumBytes).toBe(5500)
    expect(sum.counts.p2p_quic.total).toBe(1)
    expect(sum.counts.direct.total).toBe(1)
    expect(sum.counts.relay.total).toBe(1)
    expect(sum.directP2PPct).toBe(67)
  })

  it('filters by instance, path bucket, peer name query, and sorts active first', () => {
    const peerNames = new Map([['PM_REMOTE_1', 'hk-exit']])
    const sessions = [
      mkSession({ id: 1, active: false, instanceId: 'a', rxBps: 9999, rxBytes: 9999, remotePeerId: 'PM_REMOTE_1' }),
      mkSession({ id: 2, active: true, instanceId: 'a', rxBps: 100, txBps: 0, rxBytes: 500, remotePeerId: 'PM_REMOTE_1' }),
      mkSession({ id: 3, active: true, instanceId: 'b', rxBps: 500, txBps: 0, rxBytes: 200, pathType: 'relay', pathTransport: 'tcp' }),
    ]

    const bySpeed = filterAndSortSessions(sessions, { sortBy: 'speed', peerNameById: peerNames })
    expect(bySpeed.map((s) => s.id)).toEqual([3, 2, 1])

    const byPeerName = filterAndSortSessions(sessions, { query: 'hk-exit', peerNameById: peerNames })
    expect(byPeerName.map((s) => s.id)).toEqual([2, 1])

    const onlyRelay = filterAndSortSessions(sessions, { pathFilter: 'relay' })
    expect(onlyRelay.map((s) => s.id)).toEqual([3])

    const byInstanceSet = filterAndSortSessions(sessions, { matchInstanceIds: new Set(['a']), activeOnly: true })
    expect(byInstanceSet.map((s) => s.id)).toEqual([2])
  })

  it('resolves friendly instance labels from path map and shortens unknown 32-hex hashes', () => {
    const { nameById, pathById } = buildInstanceMetaMap([
      { id: 'db5ebd8557c29f9d84208e16466d9b90', path: 'service/demo-proxy.yaml' },
    ])
    expect(resolveInstanceLabel('db5ebd8557c29f9d84208e16466d9b90', nameById)).toBe('demo-proxy')
    expect(pathById.get('db5ebd8557c29f9d84208e16466d9b90')).toBe('service/demo-proxy.yaml')
    expect(resolveInstanceLabel('abcdef0123456789abcdef0123456789', nameById)).toBe('abcdef…6789')
    expect(resolveInstanceLabel('edge-socks', nameById)).toBe('edge-socks')
    expect(resolveInstanceLabel(undefined, nameById)).toBe('—')
  })
})
