import { describe, expect, it } from 'vitest'
import { normalizeEndpointURL, validateEndpointURL } from './url'

describe('url endpoint validation', () => {
  it('normalizes scheme-less endpoints to http', () => {
    expect(normalizeEndpointURL('192.168.1.10:5202/')).toBe('http://192.168.1.10:5202')
    expect(normalizeEndpointURL('https://node.example.com/')).toBe('https://node.example.com')
    expect(normalizeEndpointURL('   ')).toBe('')
  })

  it('accepts valid IPv4, IPv6, localhost, domain, and host:port endpoints', () => {
    expect(validateEndpointURL('http://127.0.0.1:5202')).toEqual({ ok: true, url: 'http://127.0.0.1:5202' })
    expect(validateEndpointURL('https://node.example.com:8443/')).toEqual({ ok: true, url: 'https://node.example.com:8443' })
    expect(validateEndpointURL('localhost:5202')).toEqual({ ok: true, url: 'http://localhost:5202' })
    expect(validateEndpointURL('http://[::1]:5202')).toEqual({ ok: true, url: 'http://[::1]:5202' })
    expect(validateEndpointURL('nexxara-hub:5202')).toEqual({ ok: true, url: 'http://nexxara-hub:5202' })
  })

  it('rejects empty, bare scheme, non-http, and malformed hostnames', () => {
    expect(validateEndpointURL('')).toEqual({ ok: false, reason: 'empty' })
    expect(validateEndpointURL('http://')).toEqual({ ok: false, reason: 'empty' })
    expect(validateEndpointURL('not-a-url')).toEqual({ ok: false, reason: 'invalid' })
    expect(validateEndpointURL('http://not-a-url')).toEqual({ ok: false, reason: 'invalid' })
    expect(validateEndpointURL('ftp://192.168.1.1:21')).toEqual({ ok: false, reason: 'invalid' })
    expect(validateEndpointURL('http://bad host:5202')).toEqual({ ok: false, reason: 'invalid' })
  })
})
