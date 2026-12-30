import type { components } from './schema'

// Pure re-exports of OpenAPI 1.0.0 auto-generated contract schemas (Zero hand-coded core fields).
export type OkResponse = components['schemas']['OkResponse']
export type APIError = components['schemas']['APIError']
export type LoginRequest = components['schemas']['LoginRequest']
export type LoginResponse = components['schemas']['LoginResponse']
export type AuthPrincipal = components['schemas']['AuthPrincipal']
export type HealthResponse = components['schemas']['HealthResponse']
export type ExtensionMeta = components['schemas']['ExtensionMeta']
export type APIInfo = components['schemas']['APIInfo']
export type MonitorInfo = components['schemas']['MonitorInfo']
export type ManagerView = components['schemas']['ManagerView']
export type ReloadActionResult = components['schemas']['ReloadActionResult']
export type ReloadResult = components['schemas']['ReloadResult']
export type NetworkChangeResponse = components['schemas']['NetworkChangeResponse']
export type TransportStatusView = components['schemas']['TransportStatusView']
export type ViewManagerLinkUnit = components['schemas']['ViewManagerLinkUnit']
export type ForwardInboundConfig = components['schemas']['ForwardInboundConfig']
export type ForwardOutboundConfig = components['schemas']['ForwardOutboundConfig']
export type ForwardRouteRule = components['schemas']['ForwardRouteRule']
export type ForwardRoutingConfig = components['schemas']['ForwardRoutingConfig']
export type ForwardConfig = components['schemas']['ForwardConfig']
export type ServiceConfig = components['schemas']['ServiceConfig']
export type ProxyAuthConfig = components['schemas']['ProxyAuthConfig']
export type ProxySniffingConfig = components['schemas']['ProxySniffingConfig']
export type ProxyInboundConfig = components['schemas']['ProxyInboundConfig']
export type ProxyOutboundConfig = components['schemas']['ProxyOutboundConfig']
export type ProxyRouteRule = components['schemas']['ProxyRouteRule']
export type ProxyRoutingConfig = components['schemas']['ProxyRoutingConfig']
export type ProxyConfig = components['schemas']['ProxyConfig']
export interface RenameConfigResponse {
  ok?: boolean
  from?: string
  to?: string
  path?: string
  reloaded?: boolean
  etag?: string
}
export type EditViewUnit = components['schemas']['EditViewUnit']
export type EditView = components['schemas']['EditView']
export type UnusedConfigsView = components['schemas']['UnusedConfigsView']
export type TemplatesResponse = components['schemas']['TemplatesResponse']
export type ValidateRequest = components['schemas']['ValidateRequest']
export type ValidateIssue = components['schemas']['ValidateIssue']
export type ValidateResult = components['schemas']['ValidateResult']
export type LocalSessionRecord = components['schemas']['LocalSessionRecord']
export type DiagPeerStatus = components['schemas']['DiagPeerStatus']
export type InstanceMetricsSample = components['schemas']['InstanceMetricsSample']
export type MetricsSnapshot = components['schemas']['MetricsSnapshot']
export type InstanceEventData = components['schemas']['InstanceEventData']
export type TunnelEventData = components['schemas']['TunnelEventData']
export type SSEEvent = components['schemas']['Event']
export type ClusterEndpoint = components['schemas']['ClusterEndpoint']
export type ClusterExport = components['schemas']['ClusterExport']
export type ClusterTransportRule = components['schemas']['ClusterTransportRule']
export type ClusterTransportPolicy = components['schemas']['ClusterTransportPolicy']
export type ClusterReverseLinkPolicy = components['schemas']['ClusterReverseLinkPolicy']
export type ClusterControlLinkPolicy = components['schemas']['ClusterControlLinkPolicy']
export type ClusterACLRule = components['schemas']['ClusterACLRule']
export type ClusterGrantExport = components['schemas']['ClusterGrantExport']
export type ClusterCapabilityGrant = components['schemas']['ClusterCapabilityGrant']
export type ClusterInviteRequest = components['schemas']['ClusterInviteRequest']
export type ClusterInviteView = components['schemas']['ClusterInviteView']
export type ClusterStatusView = components['schemas']['ClusterStatusView']
export type ClusterMuxLimits = components['schemas']['ClusterMuxLimits']
export type ClusterMuxConfig = components['schemas']['ClusterMuxConfig']
export type ClusterRelayRuntimeConfig = components['schemas']['ClusterRelayRuntimeConfig']
export type ClusterHopCapabilityConfig = components['schemas']['ClusterHopCapabilityConfig']
export type ClusterSeedSpec = components['schemas']['ClusterSeedSpec']
export type ClusterBootConfigView = components['schemas']['ClusterBootConfigView']
export type LogEntry = components['schemas']['LogEntry']
export type LogSnapshot = components['schemas']['LogSnapshot']
export type LogLevelFilter = '' | 'debug' | 'info' | 'warn' | 'log' | 'error' | 'fatal'
export interface LogQueryParams {
  tail?: number
  afterSeq?: number
  level?: LogLevelFilter
  component?: string
  q?: string
  since?: string
  format?: 'json' | 'text'
  follow?: boolean
}
export type ClusterRuntimeConfig = components['schemas']['ClusterRuntimeConfig']
export type ClusterConfigView = components['schemas']['ClusterConfigView']
export type ClusterNATProtoProbeResult = components['schemas']['ClusterNATProtoProbeResult']
export type ClusterNATProbeResult = components['schemas']['ClusterNATProbeResult']
export type SSHTransportConfig = components['schemas']['SSHTransportConfig']
export type ClusterNodeView = components['schemas']['ClusterNodeView']
export type ClusterTier = NonNullable<ClusterNodeView['tier']>
export type ClusterInstanceBrief = components['schemas']['ClusterInstanceBrief']
export type ClusterNodeSummary = components['schemas']['ClusterNodeSummary']
export type ClusterPolicyView = components['schemas']['ClusterPolicyView']
export type ClusterLeafSessionView = components['schemas']['ClusterLeafSessionView']
export type ClusterResolveCandidate = components['schemas']['ClusterResolveCandidate']
export type ClusterResolveDetail = components['schemas']['ClusterResolveDetail']
export type ClusterRouteRecord = components['schemas']['ClusterRouteRecord']
export type ClusterSelectorsResponse = components['schemas']['ClusterSelectorsResponse']
export type AdmissionEntry = components['schemas']['AdmissionEntry']
export type AdmissionPolicyView = components['schemas']['AdmissionPolicyView']
export type GraphPosition = components['schemas']['GraphPosition']
export type GraphNode = components['schemas']['GraphNode']
export type GraphEdge = components['schemas']['GraphEdge']
export type GraphDocument = components['schemas']['GraphDocument']
export type GraphLayout = components['schemas']['GraphLayout']
export type GraphCompileResult = components['schemas']['GraphCompileResult']
export type GraphApplyResponse = components['schemas']['GraphApplyResponse']
export type MeshOutletSpec = components['schemas']['MeshOutletSpec']
export type MeshNodeSpec = components['schemas']['MeshNodeSpec']
export type MeshLinkSpec = components['schemas']['MeshLinkSpec']
export type MeshGraphSpec = components['schemas']['MeshGraphSpec']
export type MeshCompiledNode = components['schemas']['MeshCompiledNode']
export type MeshCompileResult = components['schemas']['MeshCompileResult']
export type InstanceLinkRequest = components['schemas']['InstanceLinkRequest']
export type InstanceLinkNodePatch = components['schemas']['InstanceLinkNodePatch']
export type InstanceLinkResult = components['schemas']['InstanceLinkResult']
export type CertAssetMeta = components['schemas']['CertAssetMeta']
export type CertUploadRequest = components['schemas']['CertUploadRequest']
export type GeoAssetMeta = components['schemas']['GeoAssetMeta']
export type GeoAssetMetaPatchRequest = components['schemas']['GeoAssetMetaPatchRequest']
export type GeoCodesResponse = components['schemas']['GeoCodesResponse']
export type GeoUploadInitRequest = components['schemas']['GeoUploadInitRequest']
export type GeoUploadInitResponse = components['schemas']['GeoUploadInitResponse']
export type KeygenRequest = components['schemas']['KeygenRequest']
export type KeygenResult = components['schemas']['KeygenResult']

export interface GeoSourcePreset {
  id: 'loyalsoldier_cdn' | 'loyalsoldier' | 'v2fly' | 'custom'
  label: string
  geoipUrl: string
  geositeUrl: string
}

export interface GeoCacheEntry {
  name: string
  kind: 'geoip' | 'geosite' | 'custom'
  source: string
  sizeBytes: number
  sha256: string
  codeCount: number
  fetchedAt: string
  etag?: string
  url?: string
}

export interface GeoProvenance {
  source: string
  url?: string
  updatedAt: string
}

export interface GeoCacheListResponse {
  cacheDir: string
  entries: GeoCacheEntry[]
  provenance?: Record<string, GeoProvenance>
  presets: GeoSourcePreset[]
}

export interface GeoCacheUpdateRequest {
  source?: 'loyalsoldier_cdn' | 'loyalsoldier' | 'v2fly' | 'custom'
  mirrorPrefix?: string
  proxyUrl?: string
  geoipUrl?: string
  geositeUrl?: string
  files?: string[]
}

export interface GeoCacheUpdateResponse {
  updated: GeoCacheEntry[]
  skipped?: string[]
}

export interface GeoPushRequest {
  mode: 'embedded' | 'hub'
  profileId?: string
  token?: string
  peerId?: string
  targetAuthHeader?: string
  files?: string[]
  reload?: boolean
}

export interface GeoPushItemResult {
  name: string
  status: 'pushed' | 'up_to_date' | 'failed'
  sha256?: string
  sizeBytes?: number
  compressedBytes?: number
  parts?: number
  error?: string
}

export interface GeoPushResponse {
  results: GeoPushItemResult[]
  reloaded: boolean
}

export interface LocalNodeStatus {
  initialized: boolean
  running: boolean
  configPath?: string
  workDir?: string
  peerId?: string
}

export interface LocalProcessMetrics {
  pid: number
  uptimeSec: number
  cpuPercent: number
  numCpu: number
  rssBytes: number
  heapAllocBytes: number
  heapSysBytes: number
  stackBytes: number
  goroutines: number
  openFds: number
  maxFds?: number
  gcCount: number
  lastGcPauseMs: number
}

export interface ManagedCertMeta {
  name: string
  certFile: string
  keyFile: string
  subject: string
  dnsNames?: string[]
  notBefore: string
  notAfter: string
  sha256: string
  hasKey: boolean
}

export interface KeygenResponse {
  type: string
  privateKey?: string
  publicKey?: string
  shortId?: string
  saved?: boolean
  managed?: ManagedCertMeta
  certPem?: string
  keyPem?: string
}

export interface LocalSetupInput {
  workDir?: string
  configPath?: string
  preset?: 'client_proxy' | 'empty'
  socksPort?: number
  httpPort?: number
  enableAuth?: boolean
  username?: string
  password?: string
}

// BFF Host & Hub Gateway contract types (/_bff/*)
export interface HostMeta {
  name: string
  version: string
  mode: 'unified' | 'serve' | 'hub'
  embeddedNode: boolean
  localNodeCapable?: boolean
  localNode?: LocalNodeStatus | null
  listenLoopback?: boolean
  hubEnabled: boolean
  bffAuthRequired: boolean
  bffAuthenticated: boolean
}

export type ProfileKind = 'node_http'

export interface ProfileTLSConfig {
  caCertPem?: string
  pinnedCertSha256?: string
  insecureSkipVerify?: boolean
}

export interface TargetProfile {
  id: string
  name: string
  kind: ProfileKind
  baseUrl?: string
  tls?: ProfileTLSConfig
  authType: 'none' | 'bearer' | 'session'
  hasAuthSecret: boolean
  tags?: string[]
  createdAt: string
  updatedAt: string
}

export interface UpsertProfileInput {
  id?: string
  name: string
  kind: ProfileKind
  baseUrl?: string
  tls?: ProfileTLSConfig
  authType?: 'none' | 'bearer' | 'session'
  authSecret?: string
  clearAuthSecret?: boolean
  tags?: string[]
}

export interface TLSProbeResult {
  host: string
  subject: string
  issuer: string
  notBefore: string
  notAfter: string
  dnsNames?: string[]
  sha256Fingerprint: string
  selfSigned: boolean
}

export interface ExampleFileMeta {
  path: string
  kind: string
  description: string
}

export interface ExampleScenario {
  id: string
  category: string
  title: string
  summary: string
  tags?: string[]
  requiredExtensions?: string[]
  readmePath: string
  files: ExampleFileMeta[]
}

export interface PKICertClaims {
  peerId: string
  clusterId?: string
  name?: string
  tier?: ClusterTier
  infra?: string[]
  admin?: boolean
  notBefore: string
  notAfter: string
}

export interface PKICertSummary {
  subject: string
  issuer: string
  serialNumber: string
  isCa: boolean
  publicKeyAlgorithm: string
  signatureAlgorithm: string
  notBefore: string
  notAfter: string
  expired: boolean
  sha256Fingerprint: string
  dnsNames?: string[]
  uris?: string[]
  claims?: PKICertClaims
}

export interface PKICRLSummary {
  version: number
  clusterId?: string
  issuedAt: string
  sigAlg?: string
  revokedCount: number
  revokedPeers: string[]
  verifiedByCa?: boolean
  verifyError?: string
}

export interface PKIInspectResponse {
  cert?: PKICertSummary
  caCert?: PKICertSummary
  crl?: PKICRLSummary
  certValid?: boolean
  certRevoked?: boolean
  verifyError?: string
}
