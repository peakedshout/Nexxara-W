import { parse as parseYAML, stringify as stringifyYAML } from 'yaml'

export interface ManagerLoggerConfig {
  clear?: boolean
  logLevel?: string
  format?: string
  needStack?: boolean
  needColor?: boolean
  logFile?: string
  maxSizeMb?: number
  maxBackups?: number
  bufferLines?: number
}

export interface ManagerAPIConfig {
  listenAddr?: string
  tls?: boolean
  certFile?: string
  keyFile?: string
  username?: string
  password?: string
  bearerToken?: string
  sessionSecret?: string
  sessionTtlMinutes?: number
  sessionIdleMinutes?: number
  corsOrigins?: string[]
  metricsPublic?: boolean
  allowInsecureNoAuth?: boolean
}

export interface ManagerIdentityConfig {
  keyPath?: string
  certPath?: string
  caCertPath?: string
  caKeyPath?: string
  crlPath?: string
  clusterToken?: string
}

export interface ManagerListenEndpoint {
  addr: string
  advertise?: string
}

export interface ManagerClusterSignalCapability {
  enable?: boolean
  auxProbe?: ManagerListenEndpoint[]
}

export interface ManagerClusterRelayCapability {
  enable?: boolean
  listen?: ManagerListenEndpoint[]
}

export interface ManagerClusterCapabilities {
  signal?: ManagerClusterSignalCapability
  relay?: ManagerClusterRelayCapability
}

// Strict immutable boot-time cluster configuration in manager.yaml.
// Hot-mutable settings (seeds, tags, reachability, exports, hop, mux, relay limits,
// visibility, trustAdminCert, timers, dataEndpoints, acls) live in runtime/cluster.yaml.
export interface ManagerClusterConfig {
  enable?: boolean
  driver?: string // federation (default)
  clusterName?: string
  nodeName?: string
  tier?: 'seed' | 'member' | 'leaf'
  listen?: ManagerListenEndpoint[]
  mptcp?: boolean
  capabilities?: ManagerClusterCapabilities
}

export interface ManagerAdmissionEntry {
  peerId: string
  reason?: string
  createdAt?: string
  expiresAt?: string
}

export interface ManagerAdmissionConfig {
  enable?: boolean
  mode?: 'denylist' | 'allowlist'
  scopeTiers?: string[]
  filePath?: string
  blacklist?: ManagerAdmissionEntry[]
  whitelist?: ManagerAdmissionEntry[]
}

export interface ManagerConfigDoc {
  _nexxara?: string
  localDir?: string
  key?: string
  addr?: string
  timeout?: number
  linkMode?: number
  servantBin?: string
  identity?: ManagerIdentityConfig
  api?: ManagerAPIConfig
  cluster?: ManagerClusterConfig
  admission?: ManagerAdmissionConfig
  logger?: ManagerLoggerConfig
  [extra: string]: unknown
}

export function normalizeListenEndpoints(raw: unknown): ManagerListenEndpoint[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ManagerListenEndpoint[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      const s = item.trim()
      if (s) out.push({ addr: s })
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>
      const addr = typeof obj.addr === 'string' ? obj.addr.trim() : ''
      const advertise = typeof obj.advertise === 'string' ? obj.advertise.trim() : ''
      if (addr || advertise) out.push({ addr, ...(advertise ? { advertise } : {}) })
    }
  }
  return out.length > 0 ? out : undefined
}

function pruneEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    const cleaned = value.map(pruneEmpty).filter((v) => v !== undefined)
    return cleaned.length > 0 ? cleaned : undefined
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || v === null || v === '') continue
      const next = pruneEmpty(v)
      if (next === undefined) continue
      out[k] = next
    }
    return Object.keys(out).length > 0 ? out : undefined
  }
  return value
}

export function parseManagerYAML(raw: string): { doc: ManagerConfigDoc | null; error: string } {
  try {
    const parsed = parseYAML(raw)
    if (parsed === null || parsed === undefined) {
      return { doc: { _nexxara: 'manager', linkMode: 0 }, error: '' }
    }
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { doc: null, error: 'Root YAML node must be a mapping object' }
    }
    const doc = parsed as ManagerConfigDoc
    if (doc.cluster) {
      if (doc.cluster.listen) doc.cluster.listen = normalizeListenEndpoints(doc.cluster.listen)
      if (doc.cluster.capabilities?.signal?.auxProbe) {
        doc.cluster.capabilities.signal.auxProbe = normalizeListenEndpoints(doc.cluster.capabilities.signal.auxProbe)
      }
      if (doc.cluster.capabilities?.relay?.listen) {
        doc.cluster.capabilities.relay.listen = normalizeListenEndpoints(doc.cluster.capabilities.relay.listen)
      }
    }
    return { doc, error: '' }
  } catch (err) {
    return { doc: null, error: err instanceof Error ? err.message : String(err) }
  }
}

export function serializeManagerYAML(doc: ManagerConfigDoc): string {
  const copy: ManagerConfigDoc = {
    ...doc,
    _nexxara: doc._nexxara || 'manager',
  }
  const cleaned = (pruneEmpty(copy) as Record<string, unknown>) || {}
  cleaned._nexxara = copy._nexxara
  cleaned.linkMode = typeof doc.linkMode === 'number' ? doc.linkMode : 0
  return stringifyYAML(cleaned, { lineWidth: 0 })
}

export interface DiffLine {
  kind: 'same' | 'add' | 'del'
  oldLine?: number
  newLine?: number
  text: string
}

/**
 * Simple LCS-based unified line diff for manager.yaml pre-save review.
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before ? before.replace(/\r\n/g, '\n').split('\n') : []
  const b = after ? after.replace(/\r\n/g, '\n').split('\n') : []
  const m = a.length
  const n = b.length
  // Guard memory on abnormally large files.
  if (m * n > 400_000) {
    return [
      ...a.map((text, i) => ({ kind: 'del' as const, oldLine: i + 1, text })),
      ...b.map((text, i) => ({ kind: 'add' as const, newLine: i + 1, text })),
    ]
  }
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', oldLine: i + 1, newLine: j + 1, text: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', oldLine: i + 1, text: a[i] })
      i++
    } else {
      out.push({ kind: 'add', newLine: j + 1, text: b[j] })
      j++
    }
  }
  while (i < m) {
    out.push({ kind: 'del', oldLine: i + 1, text: a[i] })
    i++
  }
  while (j < n) {
    out.push({ kind: 'add', newLine: j + 1, text: b[j] })
    j++
  }
  return out
}
