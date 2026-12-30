import { describe, expect, it } from 'vitest'
import { buildInboundShareURI, parseShareURIToOutbound, summarizeStreamBadges } from './xraySchemas'

describe('xraySchemas TLS certs, fingerprints, and share URIs', () => {
  it('parses VLESS TLS share URI with uTLS fingerprint, SHA-256 cert pinning, verifyPeerCertByName, ALPN, and ECH', () => {
    const uri =
      'vless://11111111-2222-3333-4444-555555555555@edge.example.com:443?encryption=none&security=tls&type=ws&path=%2Fws&host=cdn.example.com&sni=edge.example.com&fp=firefox&alpn=h2,http%2F1.1&pcs=abcdef0123456789&vcn=edge.example.com&ech=base64ech#edge-node'
    const { outbound, error } = parseShareURIToOutbound(uri)
    expect(error).toBeUndefined()
    expect(outbound.tag).toBe('edge-node')
    expect(outbound.protocol).toBe('vless')
    const stream = outbound.streamSettings as Record<string, unknown>
    expect(stream.network).toBe('ws')
    expect((stream.wsSettings as Record<string, unknown>).host).toBe('cdn.example.com')
    const tls = stream.tlsSettings as Record<string, unknown>
    expect(tls.serverName).toBe('edge.example.com')
    expect(tls.fingerprint).toBe('firefox')
    expect(tls.alpn).toEqual(['h2', 'http/1.1'])
    expect(tls.pinnedPeerCertSha256).toBe('abcdef0123456789')
    expect(tls.verifyPeerCertByName).toBe('edge.example.com')
    expect(tls.echConfigList).toBe('base64ech')

    const badges = summarizeStreamBadges(outbound)
    expect(badges).toContain('WS')
    expect(badges).toContain('TLS')
    expect(badges).toContain('fp:firefox')
    expect(badges).toContain('SHA256-Pin')
  })

  it('builds VLESS TLS and REALITY share URIs including alpn, fp, and pbk', () => {
    const tlsUri = buildInboundShareURI(
      {
        tag: 'tls-in',
        protocol: 'vless',
        port: 8443,
        settings: { clients: [{ id: 'uuid-1' }], decryption: 'none' },
        streamSettings: {
          network: 'tcp',
          security: 'tls',
          tlsSettings: { serverName: 'sni.example.com', fingerprint: 'chrome', alpn: ['h2', 'http/1.1'] },
        },
      },
      '1.2.3.4',
    )
    expect(tlsUri).toContain('security=tls')
    expect(tlsUri).toContain('sni=sni.example.com')
    expect(tlsUri).toContain('fp=chrome')
    expect(tlsUri).toContain('alpn=h2%2Chttp%2F1.1')

    const realityUri = buildInboundShareURI(
      {
        tag: 'rel-in',
        protocol: 'vless',
        port: 443,
        settings: { clients: [{ id: 'uuid-2', flow: 'xtls-rprx-vision' }], decryption: 'none' },
        streamSettings: {
          network: 'tcp',
          security: 'reality',
          realitySettings: { serverNames: ['www.microsoft.com'], shortIds: ['abcd1234'] },
        },
      },
      '1.2.3.4',
      { realityPublicKey: 'PUBKEY123' },
    )
    expect(realityUri).toContain('security=reality')
    expect(realityUri).toContain('pbk=PUBKEY123')
    expect(realityUri).toContain('sid=abcd1234')
    expect(realityUri).toContain('fp=chrome')
  })
})
