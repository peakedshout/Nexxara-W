export type EndpointValidationResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'empty' | 'invalid' }

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

export function normalizeEndpointURL(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed
  return `http://${trimmed}`
}

export function validateEndpointURL(raw: string): EndpointValidationResult {
  const rawTrim = raw.trim()
  if (!rawTrim || /^https?:\/\/?$/i.test(rawTrim)) {
    return { ok: false, reason: 'empty' }
  }
  const trimmed = rawTrim.replace(/\/+$/, '')
  if (/\s/.test(trimmed)) {
    return { ok: false, reason: 'invalid' }
  }
  const candidate = normalizeEndpointURL(trimmed)
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'invalid' }
  }
  const host = parsed.hostname.toLowerCase()
  if (!host) {
    return { ok: false, reason: 'invalid' }
  }

  const isLocalhost = host === 'localhost'
  const isIPv6 = host.includes(':')
  const isIPv4 = IPV4_RE.test(host)
  const labels = host.split('.')
  const isDomain = labels.length >= 2 && labels.every((l) => HOST_LABEL_RE.test(l))
  const isSingleLabelWithPort = labels.length === 1 && HOST_LABEL_RE.test(host) && parsed.port !== ''

  if (!isLocalhost && !isIPv6 && !isIPv4 && !isDomain && !isSingleLabelWithPort) {
    return { ok: false, reason: 'invalid' }
  }
  if (parsed.port) {
    const portNum = Number(parsed.port)
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return { ok: false, reason: 'invalid' }
    }
  }
  return { ok: true, url: candidate }
}
