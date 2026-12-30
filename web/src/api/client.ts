import { buildLogQueryString, parseNDJSONChunk } from '../lib/logs'
import type {
  AdmissionEntry,
  AdmissionPolicyView,
  APIInfo,
  AuthPrincipal,
  CertAssetMeta,
  CertUploadRequest,
  ClusterACLRule,
  ClusterCapabilityGrant,
  ClusterConfigView,
  ClusterInviteRequest,
  ClusterInviteView,
  ClusterLeafSessionView,
  ClusterNATProbeResult,
  ClusterNodeSummary,
  ClusterNodeView,
  ClusterPolicyView,
  ClusterResolveDetail,
  ClusterRouteRecord,
  ClusterRuntimeConfig,
  ClusterSelectorsResponse,
  ClusterStatusView,
  EditView,
  ExampleScenario,
  GeoAssetMeta,
  GeoAssetMetaPatchRequest,
  GeoCacheEntry,
  GeoCacheListResponse,
  GeoCacheUpdateRequest,
  GeoCacheUpdateResponse,
  GeoCodesResponse,
  GeoPushRequest,
  GeoPushResponse,
  GraphApplyResponse,
  GraphCompileResult,
  GraphDocument,
  GraphLayout,
  HostMeta,
  InstanceLinkRequest,
  InstanceLinkResult,
  KeygenRequest,
  KeygenResponse,
  KeygenResult,
  LocalNodeStatus,
  LocalProcessMetrics,
  LocalSessionRecord,
  LocalSetupInput,
  LogEntry,
  LogQueryParams,
  LogSnapshot,
  LoginResponse,
  ManagedCertMeta,
  ManagerView,
  MeshCompileResult,
  MeshGraphSpec,
  NetworkChangeResponse,
  OkResponse,
  PKIInspectResponse,
  ReloadResult,
  RenameConfigResponse,
  TargetProfile,
  TLSProbeResult,
  UpsertProfileInput,
  ValidateResult,
  ViewManagerLinkUnit,
} from './types'

export class APIRequestError extends Error {
  status: number
  code: string
  details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'APIRequestError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export class ConfigConflictError extends APIRequestError {
  currentEtag?: string

  constructor(message: string, details?: unknown) {
    super(412, 'CONFIG_CONFLICT', message, details)
    this.name = 'ConfigConflictError'
    if (details && typeof details === 'object' && 'etag' in details) {
      this.currentEtag = String((details as { etag?: string }).etag || '')
    }
  }
}

export class StreamingNotSupportedError extends APIRequestError {
  constructor(message: string) {
    super(501, 'STREAMING_NOT_SUPPORTED', message)
    this.name = 'StreamingNotSupportedError'
  }
}

export type TransportMode = 'embedded' | 'hub' | 'direct'

export interface TransportConfig {
  mode: TransportMode
  /** Used when mode === 'hub' */
  profileId?: string
  /** Used when mode === 'direct' */
  directBaseURL?: string
  /** Bearer token for embedded or direct mode (optional override in hub mode) */
  token?: string
  /** Optional Tier-2 remote proxy context overlay (strictly RAM-only) */
  stepUp?: {
    peerId: string
    targetAuthHeader: string
  } | null
  /** Optional hook invoked when target Core node revokes/expires an active Step-Up session (401). */
  onStepUpRevoked?: () => void
}

export function getCSRFCookie(): string {
  const match = document.cookie.match(/(?:^|;\s*)nexxara_w_csrf=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

function isMutating(method: string): boolean {
  const m = method.toUpperCase()
  return m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE'
}

export class NexxaraApiClient {
  readonly cfg: TransportConfig

  constructor(cfg: TransportConfig) {
    this.cfg = cfg
  }

  /** Base prefix before /api/v1 or /metrics */
  get basePrefix(): string {
    if (this.cfg.mode === 'hub' && this.cfg.profileId) {
      return `/_bff/targets/${encodeURIComponent(this.cfg.profileId)}`
    }
    if (this.cfg.mode === 'direct' && this.cfg.directBaseURL) {
      return this.cfg.directBaseURL.replace(/\/+$/, '')
    }
    return ''
  }

  get isStepUpActive(): boolean {
    return Boolean(this.cfg.stepUp?.peerId)
  }

  /** Resolves an /api/v1/* path, transparently applying Tier-2 remote proxy overlay when active. */
  resolveApiPath(apiPath: string): string {
    const clean = apiPath.startsWith('/') ? apiPath : `/${apiPath}`
    if (this.cfg.stepUp?.peerId && clean.startsWith('/api/v1/')) {
      const subpath = clean.slice('/api/v1/'.length)
      // Never wrap cluster proxy itself or auth/login inside proxy.
      if (!subpath.startsWith('cluster/nodes/') && subpath !== 'auth/login') {
        return `${this.basePrefix}/api/v1/cluster/nodes/${encodeURIComponent(this.cfg.stepUp.peerId)}/proxy/${subpath}`
      }
    }
    return `${this.basePrefix}${clean}`
  }

  buildHeaders(method: string, extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...extra }
    if (this.cfg.token) {
      headers['Authorization'] = `Bearer ${this.cfg.token}`
    }
    if (this.cfg.stepUp?.targetAuthHeader) {
      headers['X-Target-Authorization'] = this.cfg.stepUp.targetAuthHeader
    }
    if (this.cfg.mode === 'hub' && isMutating(method)) {
      const csrf = getCSRFCookie()
      if (csrf) headers['X-CSRF-Token'] = csrf
    }
    return headers
  }

  private async requestRaw(
    method: string,
    fullUrl: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    const headers = this.buildHeaders(method, extraHeaders)
    let payload: BodyInit | undefined
    if (body !== undefined) {
      if (typeof body === 'string') {
        payload = body
      } else {
        headers['Content-Type'] = headers['Content-Type'] || 'application/json'
        payload = JSON.stringify(body)
      }
    }

    const resp = await fetch(fullUrl, {
      method,
      headers,
      body: payload,
      credentials: this.cfg.mode === 'direct' ? 'omit' : 'same-origin',
    })

    if (!resp.ok) {
      const text = await resp.text()
      let parsed: { code?: string; message?: string; details?: unknown } | null = null
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
      const code = parsed?.code || 'HTTP_ERROR'
      const message = parsed?.message || text.trim() || resp.statusText
      if (resp.status === 412 || code === 'CONFIG_CONFLICT') {
        throw new ConfigConflictError(message, parsed?.details)
      }
      if (resp.status === 501 || code === 'STREAMING_NOT_SUPPORTED') {
        throw new StreamingNotSupportedError(message)
      }
      if (
        resp.status === 401 &&
        this.cfg.stepUp?.peerId &&
        (code === 'STEP_UP_AUTH_INVALID' || code === 'STEP_UP_AUTH_REQUIRED' || code === 'UNAUTHORIZED')
      ) {
        this.cfg.onStepUpRevoked?.()
      }
      throw new APIRequestError(resp.status, code, message, parsed?.details)
    }
    return resp
  }

  async requestJSON<T>(
    method: string,
    apiPath: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const resp = await this.requestRaw(method, this.resolveApiPath(apiPath), body, extraHeaders)
    const text = await resp.text()
    if (!text.trim()) return undefined as T
    return JSON.parse(text) as T
  }

  // ---- Auth & Info ----
  login(username: string, password: string): Promise<LoginResponse> {
    return this.requestJSON('POST', '/api/v1/auth/login', { username, password })
  }
  logout(): Promise<OkResponse> {
    return this.requestJSON('POST', '/api/v1/auth/logout')
  }
  me(): Promise<AuthPrincipal> {
    return this.requestJSON('GET', '/api/v1/auth/me')
  }
  info(): Promise<APIInfo> {
    return this.requestJSON('GET', '/api/v1/info')
  }

  // ---- Node & Telemetry ----
  nodeStatus(): Promise<ManagerView> {
    return this.requestJSON('GET', '/api/v1/node/status')
  }
  nodeConfig(): Promise<Record<string, unknown>> {
    return this.requestJSON('GET', '/api/v1/node/config')
  }
  nodeReload(): Promise<ReloadResult> {
    return this.requestJSON('POST', '/api/v1/node/reload')
  }
  notifyNetworkChange(): Promise<NetworkChangeResponse> {
    return this.requestJSON('POST', '/api/v1/node/network-change')
  }
  async metricsText(): Promise<string> {
    const resp = await this.requestRaw('GET', `${this.basePrefix}/metrics`)
    return resp.text()
  }

  // ---- Structured Node & Instance Logs ----
  nodeLogs(params?: LogQueryParams): Promise<LogSnapshot> {
    const qs = buildLogQueryString({ ...params, format: 'json', follow: false })
    return this.requestJSON('GET', `/api/v1/logs${qs}`)
  }
  async nodeLogsText(params?: LogQueryParams): Promise<string> {
    const qs = buildLogQueryString({ ...params, format: 'text', follow: false })
    const resp = await this.requestRaw('GET', this.resolveApiPath(`/api/v1/logs${qs}`))
    return resp.text()
  }
  instanceLogs(path: string, params?: LogQueryParams): Promise<LogSnapshot> {
    const qs = buildLogQueryString({ ...params, format: 'json', follow: false })
    return this.requestJSON('GET', `/api/v1/instances/${encodeURI(path)}/logs${qs}`)
  }
  async instanceLogsText(path: string, params?: LogQueryParams): Promise<string> {
    const qs = buildLogQueryString({ ...params, format: 'text', follow: false })
    const resp = await this.requestRaw('GET', this.resolveApiPath(`/api/v1/instances/${encodeURI(path)}/logs${qs}`))
    return resp.text()
  }
  private async streamNDJSONLogs(
    apiPath: string,
    params: LogQueryParams | undefined,
    signal: AbortSignal,
    onEntry: (entry: LogEntry) => void,
  ): Promise<void> {
    const qs = buildLogQueryString({ ...params, format: 'json', follow: true })
    const url = this.resolveApiPath(`${apiPath}${qs}`)
    const resp = await fetch(url, {
      headers: this.buildHeaders('GET', { Accept: 'application/x-ndjson, application/json' }),
      credentials: this.cfg.mode === 'direct' ? 'omit' : 'same-origin',
      signal,
    })
    if (!resp.ok || !resp.body) {
      const txt = await resp.text().catch(() => '')
      if (resp.status === 501 || txt.includes('STREAMING_NOT_SUPPORTED')) {
        throw new StreamingNotSupportedError('Live streaming logs are not supported over synchronous cluster proxy')
      }
      throw new APIRequestError(resp.status, 'LOG_STREAM_FAILED', txt || `Log stream error (${resp.status})`)
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let rem = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      const parsed = parseNDJSONChunk(rem, decoder.decode(value, { stream: true }))
      rem = parsed.remainder
      for (const entry of parsed.entries) {
        onEntry(entry)
      }
    }
    if (rem.trim()) {
      const tail = parseNDJSONChunk('', `${rem}\n`)
      for (const entry of tail.entries) {
        onEntry(entry)
      }
    }
  }
  streamNodeLogs(
    params: LogQueryParams | undefined,
    signal: AbortSignal,
    onEntry: (entry: LogEntry) => void,
  ): Promise<void> {
    return this.streamNDJSONLogs('/api/v1/logs', params, signal, onEntry)
  }
  streamInstanceLogs(
    path: string,
    params: LogQueryParams | undefined,
    signal: AbortSignal,
    onEntry: (entry: LogEntry) => void,
  ): Promise<void> {
    return this.streamNDJSONLogs(`/api/v1/instances/${encodeURI(path)}/logs`, params, signal, onEntry)
  }

  // ---- Instances & Sessions ----
  instances(): Promise<ViewManagerLinkUnit[]> {
    return this.requestJSON('GET', '/api/v1/instances')
  }
  instanceAction(path: string, action: 'start' | 'stop' | 'restart' | 'reload'): Promise<OkResponse> {
    return this.requestJSON('POST', `/api/v1/instances/${encodeURI(path)}/${action}`)
  }
  sessions(instanceId?: string): Promise<LocalSessionRecord[]> {
    const q = instanceId ? `?instanceId=${encodeURIComponent(instanceId)}` : ''
    return this.requestJSON('GET', `/api/v1/sessions${q}`)
  }

  // ---- Config Workbench (lossless raw + ETag / If-Match) ----
  configs(): Promise<EditView> {
    return this.requestJSON('GET', '/api/v1/configs')
  }
  async getConfigRaw(path: string): Promise<{ content: string; etag: string | null }> {
    const resp = await this.requestRaw(
      'GET',
      this.resolveApiPath(`/api/v1/configs/item?path=${encodeURIComponent(path)}&raw=true`),
      undefined,
      { Accept: 'text/plain' },
    )
    const content = await resp.text()
    const etag = resp.headers.get('ETag')
    return { content, etag }
  }
  async saveConfigRaw(path: string, rawContent: string, ifMatch?: string | null): Promise<OkResponse> {
    const extra: Record<string, string> = { 'Content-Type': 'text/plain; charset=utf-8' }
    if (ifMatch) {
      extra['If-Match'] = ifMatch
    }
    return this.requestJSON('PUT', `/api/v1/configs/item?path=${encodeURIComponent(path)}`, rawContent, extra)
  }
  deleteConfig(path: string): Promise<OkResponse> {
    return this.requestJSON('DELETE', `/api/v1/configs/item?path=${encodeURIComponent(path)}`)
  }
  renameConfig(from: string, to: string, reload = true): Promise<RenameConfigResponse> {
    return this.requestJSON('POST', '/api/v1/configs/rename', { from, to, reload })
  }
  validateConfig(path: string, content: string): Promise<ValidateResult> {
    return this.requestJSON('POST', '/api/v1/configs/validate', { path, content })
  }

  // ---- Cluster Federation ----
  clusterStatus(): Promise<ClusterStatusView> {
    return this.requestJSON('GET', '/api/v1/cluster/status')
  }
  clusterConfig(): Promise<ClusterConfigView> {
    return this.requestJSON('GET', '/api/v1/cluster/config')
  }
  putClusterConfig(body: ClusterRuntimeConfig): Promise<ClusterConfigView> {
    return this.requestJSON('PUT', '/api/v1/cluster/config', body)
  }
  patchClusterConfig(patch: Partial<ClusterRuntimeConfig>): Promise<ClusterConfigView> {
    return this.requestJSON('PATCH', '/api/v1/cluster/config', patch)
  }
  reloadClusterConfig(): Promise<ClusterConfigView> {
    return this.requestJSON('POST', '/api/v1/cluster/config/reload')
  }
  clusterNodes(): Promise<ClusterNodeView[]> {
    return this.requestJSON('GET', '/api/v1/cluster/nodes')
  }
  clusterSelectors(): Promise<ClusterSelectorsResponse> {
    return this.requestJSON('GET', '/api/v1/cluster/selectors')
  }
  clusterResolve(target: string, selector?: string): Promise<ClusterRouteRecord> {
    const p = new URLSearchParams({ target })
    if (selector) p.set('selector', selector)
    return this.requestJSON('GET', `/api/v1/cluster/resolve?${p.toString()}`)
  }
  clusterResolveDetail(target: string, selector?: string): Promise<ClusterResolveDetail> {
    const p = new URLSearchParams({ target, detail: 'true' })
    if (selector) p.set('selector', selector)
    return this.requestJSON('GET', `/api/v1/cluster/resolve?${p.toString()}`)
  }
  clusterNodeSummary(peerId: string): Promise<ClusterNodeSummary> {
    return this.requestJSON('GET', `/api/v1/cluster/nodes/${encodeURIComponent(peerId)}/summary`)
  }
  clusterGrant(): Promise<ClusterCapabilityGrant> {
    return this.requestJSON('GET', '/api/v1/cluster/grant')
  }
  clusterPolicy(): Promise<ClusterPolicyView> {
    return this.requestJSON('GET', '/api/v1/cluster/policy')
  }
  clusterUpdatePolicy(acls: ClusterACLRule[]): Promise<{ ok: boolean; policyVersion?: number }> {
    return this.requestJSON('PUT', '/api/v1/cluster/policy', { acls })
  }
  clusterLeaves(): Promise<ClusterLeafSessionView[]> {
    return this.requestJSON('GET', '/api/v1/cluster/leaves')
  }
  clusterKickLeaf(peerId: string): Promise<{ ok: boolean; peerId: string; disconnected: boolean }> {
    return this.requestJSON('DELETE', `/api/v1/cluster/leaves/${encodeURIComponent(peerId)}`)
  }
  clusterInvites(): Promise<ClusterInviteView[]> {
    return this.requestJSON('GET', '/api/v1/cluster/invites')
  }
  createClusterInvite(body: ClusterInviteRequest): Promise<ClusterInviteView> {
    return this.requestJSON('POST', '/api/v1/cluster/invites', body)
  }
  revokeClusterInvite(tokenId: string): Promise<OkResponse> {
    return this.requestJSON('DELETE', `/api/v1/cluster/invites/${encodeURIComponent(tokenId)}`)
  }
  clusterLeave(): Promise<{ ok: boolean; peerId?: string }> {
    return this.requestJSON('POST', '/api/v1/cluster/leave')
  }
  clusterNatProbe(): Promise<ClusterNATProbeResult> {
    return this.requestJSON('POST', '/api/v1/cluster/nat/probe')
  }

  // ---- Peer Admission Governance (pkg/ext/admission) ----
  admissionPolicy(): Promise<AdmissionPolicyView> {
    return this.requestJSON('GET', '/api/v1/admission/policy')
  }
  admissionUpdatePolicy(body: {
    mode?: 'denylist' | 'allowlist'
    scopeTiers?: ('seed' | 'member' | 'leaf')[]
  }): Promise<AdmissionPolicyView> {
    return this.requestJSON('PUT', '/api/v1/admission/policy', body)
  }
  admissionAddBlacklist(body: {
    peerId: string
    reason?: string
    ttlSeconds?: number
  }): Promise<{ ok: boolean; entry: AdmissionEntry; kicked: boolean }> {
    return this.requestJSON('POST', '/api/v1/admission/blacklist', body)
  }
  admissionRemoveBlacklist(peerId: string): Promise<OkResponse> {
    return this.requestJSON('DELETE', `/api/v1/admission/blacklist/${encodeURIComponent(peerId)}`)
  }
  admissionAddWhitelist(body: {
    peerId: string
    reason?: string
    ttlSeconds?: number
  }): Promise<{ ok: boolean; entry: AdmissionEntry }> {
    return this.requestJSON('POST', '/api/v1/admission/whitelist', body)
  }
  admissionRemoveWhitelist(peerId: string): Promise<{ ok: boolean; peerId: string; removed: boolean; kicked: boolean }> {
    return this.requestJSON('DELETE', `/api/v1/admission/whitelist/${encodeURIComponent(peerId)}`)
  }
  /** Exchanges target credentials once for a server-enforced, idle-expiring, revocable nxs1.* Step-Up token. */
  stepUpLogin(
    peerId: string,
    body: { bearerToken?: string; username?: string; password?: string; idleMinutes?: number; ttlMinutes?: number },
  ): Promise<LoginResponse> {
    return this.requestJSON(
      'POST',
      `/api/v1/cluster/nodes/${encodeURIComponent(peerId)}/proxy/auth/login`,
      body,
    )
  }
  /** Revokes an active nxs1.* Step-Up session token server-side on the target peer immediately on Exit. */
  stepUpLogout(peerId: string, targetAuthHeader: string): Promise<OkResponse> {
    return this.requestJSON(
      'POST',
      `/api/v1/cluster/nodes/${encodeURIComponent(peerId)}/proxy/auth/logout`,
      undefined,
      { 'X-Target-Authorization': targetAuthHeader },
    )
  }
  /**
   * Authenticates a Tier-2 Step-Up takeover using Core's short-lived /proxy/auth/login token exchange,
   * automatically respecting server-enforced idleTimeoutSeconds.
   */
  async exchangeStepUpCredential(
    peerId: string,
    credential: string | { username: string; password: string },
    idleMinutes = 15,
  ): Promise<{ authHeader: string; ttlMs: number; serverEnforced: boolean }> {
    const mins = Math.max(1, Math.round(idleMinutes || 15))
    const body =
      typeof credential !== 'string'
        ? {
            username: credential.username.trim(),
            password: credential.password,
            idleMinutes: mins,
          }
        : {
            bearerToken: credential.trim().replace(/^Bearer\s+/i, '').trim(),
            idleMinutes: mins,
          }

    const res = await this.stepUpLogin(peerId, body)
    const idleMs =
      res.idleTimeoutSeconds && res.idleTimeoutSeconds > 0
        ? res.idleTimeoutSeconds * 1000
        : mins * 60 * 1000
    return {
      authHeader: `Bearer ${res.token}`,
      ttlMs: idleMs,
      serverEnforced: Boolean(res.idleTimeoutSeconds && res.idleTimeoutSeconds > 0),
    }
  }

  // ---- Visual Graph Studio (Multi-Scale + Paired Linker) ----
  graphTopology(): Promise<GraphDocument> {
    return this.requestJSON('GET', '/api/v1/graph/topology')
  }
  graphInstances(): Promise<GraphDocument> {
    return this.requestJSON('GET', '/api/v1/graph/instances')
  }
  graphCluster(includeLeaves = false): Promise<GraphDocument> {
    const q = includeLeaves ? '?includeLeaves=true' : ''
    return this.requestJSON('GET', `/api/v1/graph/cluster${q}`)
  }
  graphInstance(path: string): Promise<GraphDocument> {
    return this.requestJSON('GET', `/api/v1/graph/instances/${encodeURI(path)}`)
  }
  graphCompile(doc: GraphDocument): Promise<GraphCompileResult> {
    return this.requestJSON('POST', '/api/v1/graph/compile', doc)
  }
  graphApplyInstance(path: string, doc: GraphDocument, reload = true): Promise<GraphApplyResponse> {
    return this.requestJSON('PUT', `/api/v1/graph/instances/${encodeURI(path)}?reload=${reload}`, doc)
  }
  graphInstanceLink(req: InstanceLinkRequest): Promise<InstanceLinkResult> {
    return this.requestJSON('POST', '/api/v1/graph/instances/link', req)
  }
  graphGetLayout(scope?: string): Promise<GraphLayout> {
    const q = scope ? `?scope=${encodeURIComponent(scope)}` : ''
    return this.requestJSON('GET', `/api/v1/graph/layout${q}`)
  }
  graphSaveLayout(layout: GraphLayout, scope?: string): Promise<OkResponse> {
    const q = scope ? `?scope=${encodeURIComponent(scope)}` : ''
    return this.requestJSON('PUT', `/api/v1/graph/layout${q}`, layout)
  }
  graphMeshCompile(spec: MeshGraphSpec): Promise<MeshCompileResult> {
    return this.requestJSON('POST', '/api/v1/graph/mesh/compile', spec)
  }

  // ---- Sandboxed Workspace Assets & Keygen Tools ----
  listCerts(): Promise<CertAssetMeta[]> {
    return this.requestJSON('GET', '/api/v1/assets/certs')
  }
  uploadCert(req: CertUploadRequest): Promise<CertAssetMeta> {
    return this.requestJSON('POST', '/api/v1/assets/certs', req)
  }
  deleteCert(name: string, force = false): Promise<OkResponse> {
    const q = force ? '?force=true' : ''
    return this.requestJSON('DELETE', `/api/v1/assets/certs/${encodeURIComponent(name)}${q}`)
  }
  listGeoAssets(): Promise<GeoAssetMeta[]> {
    return this.requestJSON('GET', '/api/v1/assets/geo')
  }
  patchGeoAssetMeta(name: string, body: GeoAssetMetaPatchRequest): Promise<GeoAssetMeta> {
    return this.requestJSON('PATCH', `/api/v1/assets/geo/${encodeURIComponent(name)}`, body)
  }
  getGeoCodes(name: string, q?: string, limit = 100): Promise<GeoCodesResponse> {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (limit > 0) params.set('limit', String(limit))
    const qs = params.toString()
    return this.requestJSON('GET', `/api/v1/assets/geo/${encodeURIComponent(name)}/codes${qs ? `?${qs}` : ''}`)
  }
  deleteGeoAsset(name: string, force = false): Promise<OkResponse> {
    const q = force ? '?force=true' : ''
    return this.requestJSON('DELETE', `/api/v1/assets/geo/${encodeURIComponent(name)}${q}`)
  }
  keygen(req: KeygenRequest): Promise<KeygenResult> {
    return this.requestJSON('POST', '/api/v1/tools/keygen', req)
  }
}

// ---- Host / Hub BFF Static Endpoints (/_bff/*) ----
async function bffRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (isMutating(method)) {
    const csrf = getCSRFCookie()
    if (csrf) headers['X-CSRF-Token'] = csrf
  }
  let payload: BodyInit | undefined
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
    let parsed: { code?: string; message?: string } | null = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    throw new APIRequestError(resp.status, parsed?.code || 'BFF_ERROR', parsed?.message || text || resp.statusText)
  }
  if (!text.trim()) return undefined as T
  const ct = resp.headers.get('Content-Type') || ''
  if (ct.includes('application/json')) {
    return JSON.parse(text) as T
  }
  return text as unknown as T
}

export const bffApi = {
  getMeta: () => bffRequest<HostMeta>('GET', '/_bff/meta'),
  localStatus: () => bffRequest<LocalNodeStatus>('GET', '/_bff/local/status'),
  localMetrics: () => bffRequest<LocalProcessMetrics>('GET', '/_bff/local/metrics'),
  localSetup: (input: LocalSetupInput) => bffRequest<LocalNodeStatus>('POST', '/_bff/local/setup', input),
  localStop: () => bffRequest<LocalNodeStatus>('POST', '/_bff/local/stop'),
  probeLocalPort: (host: string, port: number) =>
    bffRequest<{ reachable: boolean; latencyMs: number; error?: string }>('POST', '/_bff/local/probe-port', { host, port }),
  listLocalCerts: () => bffRequest<ManagedCertMeta[]>('GET', '/_bff/local/certs'),
  saveLocalCert: (name: string, certPem: string, keyPem: string) =>
    bffRequest<ManagedCertMeta>('POST', '/_bff/local/certs', { name, certPem, keyPem }),
  localKeygen: (payload: { type: 'reality_x25519' | 'wireguard' | 'self_signed_tls'; domain?: string; name?: string; validDays?: number; saveToLocal?: boolean }) =>
    bffRequest<KeygenResponse>('POST', '/_bff/local/keygen', payload),
  loginHub: (username: string, password: string) =>
    bffRequest<{ ok: boolean; username: string; expiresAt: string }>('POST', '/_bff/auth/login', { username, password }),
  logoutHub: () => bffRequest<{ ok: boolean }>('POST', '/_bff/auth/logout'),
  listProfiles: () => bffRequest<TargetProfile[]>('GET', '/_bff/profiles'),
  createProfile: (input: UpsertProfileInput) => bffRequest<TargetProfile>('POST', '/_bff/profiles', input),
  updateProfile: (id: string, input: UpsertProfileInput) =>
    bffRequest<TargetProfile>('PUT', `/_bff/profiles/${encodeURIComponent(id)}`, input),
  deleteProfile: (id: string) => bffRequest<{ ok: boolean }>('DELETE', `/_bff/profiles/${encodeURIComponent(id)}`),
  probeTLS: (url: string, serverName?: string) =>
    bffRequest<TLSProbeResult>('POST', '/_bff/profiles/probe-tls', serverName ? { url, serverName } : { url }),
  createDirectSession: (input: {
    baseUrl: string
    authType?: 'none' | 'bearer' | 'session'
    authSecret?: string
    tls?: { caCertPem?: string; pinnedCertSha256?: string; insecureSkipVerify?: boolean }
  }) => bffRequest<TargetProfile>('POST', '/_bff/direct-session', input),
  deleteDirectSession: (id: string) =>
    bffRequest<{ ok: boolean }>('DELETE', `/_bff/direct-session/${encodeURIComponent(id)}`),
  inspectPKI: (payload: { certPem?: string; caCertPem?: string; crlJson?: string }) =>
    bffRequest<PKIInspectResponse>('POST', '/_bff/pki/inspect', payload),
  listExamples: () => bffRequest<ExampleScenario[]>('GET', '/_bff/examples'),
  readExampleFile: (relPath: string) => bffRequest<string>('GET', `/_bff/examples/${relPath}`),

  // ---- Geo Asset Cache, Upstream Pull, Offline Upload & Chunked Push (/_bff/geo/*) ----
  geoCache: () => bffRequest<GeoCacheListResponse>('GET', '/_bff/geo/cache'),
  geoCacheUpdate: (req: GeoCacheUpdateRequest) =>
    bffRequest<GeoCacheUpdateResponse>('POST', '/_bff/geo/cache/update', req),
  geoCacheUpload: async (name: string, file: File): Promise<GeoCacheEntry> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' }
    const csrf = getCSRFCookie()
    if (csrf) headers['X-CSRF-Token'] = csrf
    const resp = await fetch(`/_bff/geo/cache/upload?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers,
      body: file,
      credentials: 'same-origin',
    })
    const text = await resp.text()
    if (!resp.ok) {
      let parsed: { code?: string; message?: string } | null = null
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
      throw new APIRequestError(resp.status, parsed?.code || 'BFF_ERROR', parsed?.message || text || resp.statusText)
    }
    return JSON.parse(text) as GeoCacheEntry
  },
  geoCacheDelete: (name: string) =>
    bffRequest<{ ok: boolean; deleted: string }>('DELETE', `/_bff/geo/cache/${encodeURIComponent(name)}`),
  geoPush: (req: GeoPushRequest) => bffRequest<GeoPushResponse>('POST', '/_bff/geo/push', req),
}
