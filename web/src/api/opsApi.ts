import { APIRequestError } from './client'
import type { TargetProfile } from './types'
import type { ManagerConfigDoc } from '../features/ops/managerConfigTypes'

export interface SSHProxyConfig {
  type?: 'none' | 'socks5' | 'http'
  address?: string
  username?: string
  password?: string
  hasPassword?: boolean
}

export interface SSHJumpConfig {
  enable?: boolean
  host?: string
  port?: number
  username?: string
  authType?: 'inherit' | 'password' | 'key' | 'agent'
  password?: string
  privateKeyPem?: string
  privateKeyPath?: string
  passphrase?: string
  pinnedHostKey?: string
  hasPassword?: boolean
  hasPrivateKey?: boolean
  hasPassphrase?: boolean
}

export interface SSHHostProfile {
  id: string
  name: string
  host: string
  port: number
  username: string
  authType: 'key' | 'password' | 'agent'
  privateKeyPath?: string
  hasPassword: boolean
  hasPrivateKey: boolean
  hasPassphrase: boolean
  useSudo: boolean
  hasSudoPassword: boolean
  pinnedHostKey?: string
  connectTimeoutSec?: number
  keepAliveSec?: number
  jumpHost?: SSHJumpConfig
  proxy?: SSHProxyConfig
  serviceName?: string
  configPath?: string
  tunnelRemoteAddr?: string
  tags?: string[]
  createdAt: string
  updatedAt: string
}

export interface SSHConnectInput {
  profileId?: string
  name?: string
  host?: string
  port?: number
  username?: string
  authType?: 'key' | 'password' | 'agent'
  password?: string
  privateKeyPem?: string
  privateKeyPath?: string
  passphrase?: string
  useSudo?: boolean
  sudoPassword?: string
  pinnedHostKey?: string
  connectTimeoutSec?: number
  keepAliveSec?: number
  jumpHost?: SSHJumpConfig
  proxy?: SSHProxyConfig
  serviceName?: string
  configPath?: string
  tunnelRemoteAddr?: string
  tags?: string[]
}

export interface SSHSessionSummary {
  id: string
  profileId?: string
  name: string
  host: string
  port: number
  username: string
  useSudo: boolean
  hostKeyFingerprint: string
  serviceName: string
  configPath?: string
  tunnelRemoteAddr?: string
  connectedAt: string
}

export interface SSHHostKeyChallenge {
  target: 'target' | 'jump'
  address: string
  keyType: string
  fingerprint: string
  expected?: string
}

export class SSHHostKeyUntrustedError extends APIRequestError {
  challenge: SSHHostKeyChallenge
  constructor(message: string, challenge: SSHHostKeyChallenge) {
    super(409, 'SSH_HOSTKEY_UNTRUSTED', message)
    this.challenge = challenge
  }
}

export interface OpsProbeInfo {
  hostname: string
  user: string
  isRoot: boolean
  osArch: string
  nexxaraBin: string
  nexxaraVersion: string
  serviceName: string
  serviceActive: string
  hasSystemd: boolean
  detectedConfig: string
  configExists: boolean
  configPermissions?: string
  backups: string[]
}

export interface OpsManagerConfigResponse {
  configPath: string
  exists: boolean
  etag: string
  rawYaml: string
  config: ManagerConfigDoc | null
  clusterRuntime?: {
    hop?: { enable?: boolean }
    reachability?: string
  } | null
  backups: string[]
}

export interface OpsClusterRuntimeResponse {
  runtimePath: string
  exists: boolean
  etag: string
  rawYaml: string
  config: Record<string, unknown> | null
  backups: string[]
}

export interface OpsValidationResult {
  ok: boolean
  localOk: boolean
  remoteRan: boolean
  remoteOk: boolean
  remoteOutput?: string
  issues: { severity: 'error' | 'warn'; field?: string; message: string }[]
}

export interface OpsSaveResult {
  ok: boolean
  configPath: string
  etag: string
  backupPath?: string
  backups: string[]
}

export interface OpsServiceResult {
  ok: boolean
  action: string
  serviceName: string
  serviceActive: string
  output?: string
  logs?: string
}

export interface OpsRemoteCertInfo {
  name: string
  relPath: string
  fullPath: string
  kind: 'cert' | 'key' | 'crl' | 'other'
  size: number
  mode?: string
  subject?: string
  issuer?: string
  dnsNames?: string[]
  ipAddresses?: string[]
  notBefore?: string
  notAfter?: string
  daysLeft?: number
  expired?: boolean
  sha256?: string
  isCa?: boolean
  clusterClaims?: {
    peerId: string
    clusterId?: string
    name?: string
    tier?: string
    infra?: string[]
    admin?: boolean
  }
}

export interface OpsVerifyCheck {
  id: string
  category: 'service' | 'config' | 'port' | 'api' | 'cert'
  label: string
  status: 'pass' | 'warn' | 'fail'
  summary: string
  detail?: string
}

export interface OpsVerifyReport {
  ok: boolean
  passed: number
  warnings: number
  failed: number
  checkedAt: string
  checks: OpsVerifyCheck[]
}

function readCookie(name: string): string {
  if (typeof document === 'undefined') return ''
  const target = `${name}=`
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith(target)) return decodeURIComponent(trimmed.slice(target.length))
  }
  return ''
}

async function opsRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCookie('nexxara_w_csrf')
    if (csrf) headers['X-CSRF-Token'] = csrf
  }
  let payload: string | undefined
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const resp = await fetch(path, {
    method,
    headers,
    body: payload,
    credentials: 'same-origin',
  })
  const text = await resp.text()
  if (!resp.ok) {
    let parsed: Record<string, unknown> | null = null
    try {
      parsed = JSON.parse(text) as Record<string, unknown>
    } catch {
      parsed = null
    }
    const errObj = (parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed) as Record<string, unknown> | null
    if (errObj?.code === 'SSH_HOSTKEY_UNTRUSTED') {
      throw new SSHHostKeyUntrustedError(String(errObj.message || 'Untrusted SSH host key'), {
        target: errObj.target === 'jump' ? 'jump' : 'target',
        address: String(errObj.address || ''),
        keyType: String(errObj.keyType || ''),
        fingerprint: String(errObj.fingerprint || ''),
        expected: errObj.expected ? String(errObj.expected) : undefined,
      })
    }
    throw new APIRequestError(
      resp.status,
      String(errObj?.code || 'OPS_ERROR'),
      String(errObj?.message || text || resp.statusText),
    )
  }
  if (!text.trim()) return undefined as T
  return JSON.parse(text) as T
}

export const opsApi = {
  hashSecret: (algo: 'argon2id' | 'bcrypt' | 'sha256' | 'plain', secret: string) =>
    opsRequest<{ algo: string; hashed: string }>('POST', '/_bff/ops/hash-secret', { algo, secret }),

  probeHostKey: (input: SSHConnectInput & { probeJump?: boolean }) =>
    opsRequest<{ address: string; keyType: string; fingerprint: string }>('POST', '/_bff/ops/ssh/probe-hostkey', input),

  listProfiles: async () => {
    const res = await opsRequest<{ profiles: SSHHostProfile[] }>('GET', '/_bff/ops/ssh/profiles')
    return res.profiles || []
  },
  createProfile: (input: SSHConnectInput) =>
    opsRequest<SSHHostProfile>('POST', '/_bff/ops/ssh/profiles', input),
  updateProfile: (id: string, input: SSHConnectInput) =>
    opsRequest<SSHHostProfile>('PUT', `/_bff/ops/ssh/profiles/${encodeURIComponent(id)}`, input),
  deleteProfile: (id: string) =>
    opsRequest<{ ok: boolean }>('DELETE', `/_bff/ops/ssh/profiles/${encodeURIComponent(id)}`),

  listSessions: async () => {
    const res = await opsRequest<{ sessions: SSHSessionSummary[] }>('GET', '/_bff/ops/ssh/sessions')
    return res.sessions || []
  },
  connectSession: (input: SSHConnectInput) =>
    opsRequest<SSHSessionSummary>('POST', '/_bff/ops/ssh/sessions', input),
  disconnectSession: (id: string) =>
    opsRequest<{ ok: boolean }>('DELETE', `/_bff/ops/ssh/sessions/${encodeURIComponent(id)}`),

  probe: (sessionId: string, opts?: { service?: string; configPath?: string }) => {
    const qs = new URLSearchParams()
    if (opts?.service) qs.set('service', opts.service)
    if (opts?.configPath) qs.set('configPath', opts.configPath)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return opsRequest<OpsProbeInfo>('GET', `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/probe${suffix}`)
  },

  readManagerConfig: (sessionId: string, path: string) =>
    opsRequest<OpsManagerConfigResponse>(
      'GET',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/manager-config?path=${encodeURIComponent(path)}`,
    ),

  validateManagerConfig: (sessionId: string, rawYaml: string, path?: string) =>
    opsRequest<OpsValidationResult>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/manager-config/validate`,
      { rawYaml, path },
    ),

  saveManagerConfig: (sessionId: string, payload: { path: string; rawYaml: string; expectedEtag?: string; createBackup?: boolean }) =>
    opsRequest<OpsSaveResult>(
      'PUT',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/manager-config`,
      payload,
    ),

  readClusterRuntime: (sessionId: string, path: string) =>
    opsRequest<OpsClusterRuntimeResponse>(
      'GET',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/cluster-runtime?path=${encodeURIComponent(path)}`,
    ),

  validateClusterRuntime: (sessionId: string, rawYaml: string, path?: string) =>
    opsRequest<OpsValidationResult>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/cluster-runtime/validate`,
      { rawYaml, path },
    ),

  saveClusterRuntime: (sessionId: string, payload: { path: string; rawYaml: string; expectedEtag?: string; createBackup?: boolean }) =>
    opsRequest<OpsSaveResult>(
      'PUT',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/cluster-runtime`,
      payload,
    ),

  restoreBackup: (sessionId: string, path: string, backupPath: string) =>
    opsRequest<OpsManagerConfigResponse>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/manager-config/restore`,
      { path, backupPath },
    ),

  serviceAction: (sessionId: string, action: 'status' | 'start' | 'stop' | 'restart', serviceName?: string) =>
    opsRequest<OpsServiceResult>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/service`,
      { action, serviceName },
    ),

  serviceLogs: async (sessionId: string, opts?: { service?: string; lines?: number }) => {
    const qs = new URLSearchParams()
    if (opts?.service) qs.set('service', opts.service)
    if (opts?.lines) qs.set('lines', String(opts.lines))
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    const res = await opsRequest<{ logs: string }>(
      'GET',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/logs${suffix}`,
    )
    return res.logs || ''
  },

  listCerts: async (sessionId: string, configPath: string) => {
    const res = await opsRequest<{ certs: OpsRemoteCertInfo[] }>(
      'GET',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/certs?path=${encodeURIComponent(configPath)}`,
    )
    return res.certs || []
  },

  readPublicCert: async (sessionId: string, configPath: string, name: string) => {
    const res = await opsRequest<{ name: string; pem: string }>(
      'GET',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/certs/read?path=${encodeURIComponent(configPath)}&name=${encodeURIComponent(name)}`,
    )
    return res.pem
  },

  deleteCert: (sessionId: string, configPath: string, name: string, force = false) =>
    opsRequest<{ ok: boolean; name: string }>(
      'DELETE',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/certs?path=${encodeURIComponent(configPath)}&name=${encodeURIComponent(name)}${force ? '&force=true' : ''}`,
    ),

  uploadCerts: (
    sessionId: string,
    configPath: string,
    files: { name: string; content: string; isKey?: boolean }[],
  ) =>
    opsRequest<{ ok: boolean; files: OpsRemoteCertInfo[] }>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/certs/upload`,
      { configPath, files },
    ),

  generateTLS: (
    sessionId: string,
    payload: { configPath: string; name?: string; hosts?: string[]; validDays?: number },
  ) =>
    opsRequest<{ ok: boolean; certRelPath: string; keyRelPath: string; cert: OpsRemoteCertInfo }>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/certs/generate-tls`,
      payload,
    ),

  generateClusterPKI: (
    sessionId: string,
    payload: {
      configPath: string
      clusterId?: string
      nodeName?: string
      tier?: string
      infra?: string[]
      validDays?: number
      saveCaKey?: boolean
      caCertPem?: string
      caKeyPem?: string
    },
  ) =>
    opsRequest<{
      ok: boolean
      usedExistingCa: boolean
      clusterId: string
      caCertPath: string
      certRelPath: string
      keyRelPath: string
      caKeyRelPath?: string
      caCertPem?: string
      caKeyPem?: string
      nodeCert: OpsRemoteCertInfo
      peerId: string
    }>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/certs/generate-cluster-pki`,
      payload,
    ),

  verifyEffective: (sessionId: string, payload: { serviceName?: string; configPath: string }) =>
    opsRequest<OpsVerifyReport>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/verify`,
      payload,
    ),

  createTunnelTarget: (
    sessionId: string,
    payload: {
      remoteAddr: string
      scheme: 'http' | 'https'
      authType?: 'none' | 'bearer' | 'session'
      authSecret?: string
      tls?: { caCertPem?: string; pinnedCertSha256?: string; insecureSkipVerify?: boolean }
    },
  ) =>
    opsRequest<TargetProfile>(
      'POST',
      `/_bff/ops/ssh/sessions/${encodeURIComponent(sessionId)}/tunnel`,
      payload,
    ),
}
