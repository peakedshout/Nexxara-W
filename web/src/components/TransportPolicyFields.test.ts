import { describe, expect, it } from 'vitest'
import {
  cleanTransportPolicy,
  formatTransportRule,
  hasCustomTransportPolicy,
  transportRuleTone,
} from './TransportPolicyFields'

describe('TransportPolicyFields helpers', () => {
  it('cleans empty transport policies while preserving explicit rules including auto', () => {
    expect(cleanTransportPolicy(undefined)).toBeUndefined()
    expect(cleanTransportPolicy({})).toBeUndefined()
    expect(cleanTransportPolicy({ direct: 'auto', p2p: 'only_udp', relay: 'deny' })).toEqual({
      direct: 'auto',
      p2p: 'only_udp',
      relay: 'deny',
    })
  })

  it('detects custom non-auto rules and assigns expected semantic badge tones', () => {
    expect(hasCustomTransportPolicy(undefined)).toBe(false)
    expect(hasCustomTransportPolicy({ direct: 'auto', p2p: 'auto', relay: 'auto' })).toBe(false)
    expect(hasCustomTransportPolicy({ direct: 'auto', p2p: 'prefer_tcp' })).toBe(true)

    expect(transportRuleTone('deny')).toBe('err')
    expect(transportRuleTone('only_udp')).toBe('warn')
    expect(transportRuleTone('only_tcp')).toBe('warn')
    expect(transportRuleTone('prefer_udp')).toBe('info')
    expect(transportRuleTone('prefer_tcp')).toBe('info')
    expect(transportRuleTone('auto')).toBe('neutral')
  })

  it('formats bilingual rule labels cleanly', () => {
    expect(formatTransportRule('prefer_udp', true)).toBe('偏好 UDP')
    expect(formatTransportRule('only_tcp', false)).toBe('Only TCP')
    expect(formatTransportRule('deny', true)).toBe('拒绝')
    expect(formatTransportRule(undefined, true)).toBe('继承')
  })
})
