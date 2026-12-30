import { Plus, Trash2 } from 'lucide-react'
import type {
  ClusterACLRule,
  ClusterControlLinkPolicy,
  ClusterEndpoint,
  ClusterExport,
  ClusterMuxConfig,
  ClusterReverseLinkPolicy,
  ClusterRuntimeConfig,
  ClusterSeedSpec,
} from '../api/types'
import { Button } from '../design-system/primitives'
import { joinCsv, splitCsv } from '../lib/clusterRuntimeForm'
import { TransportPolicyFields, TransportRuleSelect } from './TransportPolicyFields'

export interface ClusterRuntimeFormFieldsProps {
  value: ClusterRuntimeConfig
  onPatch: (updater: (prev: ClusterRuntimeConfig) => ClusterRuntimeConfig) => void
  zh: boolean
  mode: 'online' | 'ops'
  tier?: 'seed' | 'member' | 'leaf'
  showRelaySection?: boolean
  showExtendedOpsSections?: boolean
  tagsText?: string
  onTagsTextChange?: (raw: string) => void
}

const TIMER_FIELDS = [
  ['stepUpTtlMinutes', '60'],
  ['stepUpIdleMinutes', '15'],
  ['leaseTtlSeconds', '30'],
  ['syncIntervalSec', '5'],
  ['seedLostTtlSec', '60'],
  ['grantTtlSeconds', '600'],
] as const

export function ClusterRuntimeFormFields({
  value,
  onPatch,
  zh,
  mode,
  tier,
  showRelaySection = true,
  showExtendedOpsSections = false,
  tagsText,
  onTagsTextChange,
}: ClusterRuntimeFormFieldsProps) {
  const isLeaf = tier === 'leaf'
  const isSeed = tier === 'seed'
  const seeds: ClusterSeedSpec[] = value.seeds || []
  const mux: ClusterMuxConfig = value.mux || {}
  const relay = value.relay || {}
  const relayMux: ClusterMuxConfig = relay.mux || {}
  const exportsList: ClusterExport[] = value.exports || []
  const endpoints: ClusterEndpoint[] = value.dataEndpoints || []
  const acls: ClusterACLRule[] = value.acls || []

  const updateSeed = (idx: number, next: Partial<ClusterSeedSpec>) => {
    onPatch((p) => ({
      ...p,
      seeds: (p.seeds || []).map((item, i) => (i === idx ? { ...item, ...next } : item)),
    }))
  }

  const updateExport = (idx: number, next: Partial<ClusterExport>) => {
    onPatch((p) => ({
      ...p,
      exports: (p.exports || []).map((item, i) => (i === idx ? { ...item, ...next } : item)),
    }))
  }

  const updateEndpoint = (idx: number, next: Partial<ClusterEndpoint>) => {
    onPatch((p) => ({
      ...p,
      dataEndpoints: (p.dataEndpoints || []).map((item, i) => (i === idx ? { ...item, ...next } : item)),
    }))
  }

  const updateACL = (idx: number, next: Partial<ClusterACLRule>) => {
    onPatch((p) => ({
      ...p,
      acls: (p.acls || []).map((item, i) => (i === idx ? { ...item, ...next } : item)),
    }))
  }

  const reachabilityValue =
    mode === 'online'
      ? value.reachability || (isLeaf ? 'outbound_only' : 'public')
      : value.reachability || ''
  const visibilityValue = mode === 'online' ? value.visibility || 'summary' : value.visibility || ''

  return (
    <div className="space-y-4">
      {/* Section 1: Basic Reachability, Visibility, Tags */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">
            {zh ? '网络可达性 (reachability)' : 'Reachability'}
          </label>
          <select
            disabled={isLeaf && mode === 'online'}
            value={reachabilityValue}
            onChange={(e) =>
              onPatch((p) => ({
                ...p,
                reachability: (e.target.value || undefined) as ClusterRuntimeConfig['reachability'],
              }))
            }
            className="nx-input w-full rounded-lg px-3 py-1.5 text-[12.5px] disabled:opacity-50"
          >
            {mode === 'ops' && <option value="">{zh ? '默认' : 'Default'}</option>}
            <option value="public">public ({zh ? '公网直连' : 'Public'})</option>
            <option value="nat">nat ({zh ? 'NAT 穿透' : 'NAT'})</option>
            <option value="outbound_only">outbound_only ({zh ? '仅出站反向' : 'Outbound Only'})</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">
            {zh ? '遥测可见性 (visibility)' : 'Visibility'}
          </label>
          <select
            value={visibilityValue}
            onChange={(e) =>
              onPatch((p) => ({
                ...p,
                visibility: (e.target.value || undefined) as ClusterRuntimeConfig['visibility'],
              }))
            }
            className="nx-input w-full rounded-lg px-3 py-1.5 text-[12.5px]"
          >
            {mode === 'ops' && <option value="">{zh ? '默认 (summary)' : 'Default (summary)'}</option>}
            <option value="summary">summary ({zh ? '仅摘要' : 'Summary'})</option>
            <option value="instances">instances ({zh ? '含实例列表' : 'With Instances'})</option>
            <option value="none">none ({zh ? '拒绝远程查询' : 'Disabled'})</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11.5px] text-[var(--fg-muted)]">
            {zh ? '节点标签 (tags，逗号分隔)' : 'Node Tags (CSV)'}
          </label>
          <input
            value={tagsText !== undefined ? tagsText : joinCsv(value.tags)}
            onChange={(e) => {
              if (onTagsTextChange) {
                onTagsTextChange(e.target.value)
              } else {
                onPatch((p) => ({ ...p, tags: splitCsv(e.target.value) }))
              }
            }}
            placeholder="hk, edge, exit"
            className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12.5px]"
          />
        </div>
      </div>

      {/* Section 1.2: Core Capability Switches */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label
          className={`nx-subtle flex items-start gap-3 rounded-xl px-3.5 py-3 ${
            isLeaf ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'
          }`}
        >
          <input
            type="checkbox"
            disabled={isLeaf}
            checked={Boolean(!isLeaf && value.hop?.enable)}
            onChange={(e) => onPatch((p) => ({ ...p, hop: { enable: e.target.checked } }))}
            className="mt-0.5 h-3.5 w-3.5 accent-[var(--fg)]"
          />
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium">
              {zh ? '启用多跳转发 (hop.enable)' : 'Enable Multi-Hop Forwarding (hop.enable)'}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              {isLeaf
                ? zh
                  ? 'Leaf 席位不支持作为多跳中间节点'
                  : 'Leaf tier peers cannot serve as multi-hop relays'
                : zh
                  ? '允许作为 chain: 路由中间跳；节点 CA 证书必须包含 hop 声明。'
                  : 'Allows acting as an intermediate hop in chain: routes; requires CA cert hop claim.'}
            </div>
          </div>
        </label>

        <label className="nx-subtle flex cursor-pointer items-start gap-3 rounded-xl px-3.5 py-3">
          <input
            type="checkbox"
            checked={Boolean(value.trustAdminCert)}
            onChange={(e) => onPatch((p) => ({ ...p, trustAdminCert: e.target.checked }))}
            className="mt-0.5 h-3.5 w-3.5 accent-[var(--fg)]"
          />
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium">
              {zh ? '信任 Tier-3 管理员证书 (trustAdminCert)' : 'Trust Tier-3 Admin Cert (trustAdminCert)'}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              {zh
                ? '允许持有集群 Admin CA 证书的控制端免单节点口令执行 Step-Up 接管。'
                : 'Allows Tier-3 Admin CA clients to perform Step-Up control without per-node passwords.'}
            </div>
          </div>
        </label>
      </div>

      {/* Section 2: Data-Plane Transport Policy */}
      <TransportPolicyFields
        value={value.transportPolicy}
        onChange={(tp) => onPatch((p) => ({ ...p, transportPolicy: tp }))}
        zh={zh}
        mode="node"
        title={zh ? '数据面传输协议策略 (transportPolicy · 全局默认)' : 'Data-Plane Transport Policy (Node Default)'}
        subtitle={
          zh
            ? '仅约束 Direct / P2P / Relay 数据面，绝不影响 Seed 控制面长连接。双方偏好冲突时优先接收方，硬禁止（only_* / deny）直接拒绝；在线保存后即时驱逐不匹配复用槽位。'
            : 'Applies strictly to Direct / P2P / Relay data stages (never affects Seed control plane). Receiver wins soft conflicts; only_* / deny hard-rejects; hot-applying evicts mismatched pooled sessions.'
        }
      />

      {/* Section 2.5: Control-Plane Link Policy (controlLink) */}
      <div className="nx-subtle space-y-2.5 rounded-xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-medium">
              {zh ? '控制面链路策略 (controlLink · 协议约束、地址发现与回切)' : 'Control-Plane Link Policy (controlLink)'}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              {zh
                ? '热更新生效，独立于数据面 transportPolicy。默认 same_scheme 仅发现与已配 seeds[] 相同协议的地址，避免纯 TCP 种子静默切向 UDP；切换 tcp_only / udp_only 时自动驱逐不符协议的控制池会话。'
                : 'Hot-mutable and independent from data-plane transportPolicy. Default same_scheme discovers only schemes already in seeds[]; switching to tcp_only/udp_only evicts mismatched control sessions.'}
            </div>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12px]">
            <input
              type="checkbox"
              checked={value.controlLink?.failback !== false}
              onChange={(e) => {
                const enabled = e.target.checked
                onPatch((p) => {
                  const next: ClusterControlLinkPolicy = {
                    transport: p.controlLink?.transport || 'auto',
                    discoverAddrs: p.controlLink?.discoverAddrs || 'same_scheme',
                    failback: enabled,
                  }
                  return {
                    ...p,
                    controlLink:
                      next.transport === 'auto' && next.discoverAddrs === 'same_scheme' && next.failback
                        ? undefined
                        : next,
                  }
                })
              }}
              className="h-3.5 w-3.5 accent-[var(--fg)]"
            />
            <span>{zh ? '高优链路恢复后自动回切 (failback)' : 'Auto Failback (failback)'}</span>
          </label>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
              {zh ? '控制面协议约束 (controlLink.transport)' : 'Control Transport (controlLink.transport)'}
            </label>
            <select
              value={value.controlLink?.transport || 'auto'}
              onChange={(e) => {
                const val = (e.target.value || 'auto') as ClusterControlLinkPolicy['transport']
                onPatch((p) => {
                  const next: ClusterControlLinkPolicy = {
                    transport: val,
                    discoverAddrs: p.controlLink?.discoverAddrs || 'same_scheme',
                    failback: p.controlLink?.failback !== false,
                  }
                  return {
                    ...p,
                    controlLink:
                      next.transport === 'auto' && next.discoverAddrs === 'same_scheme' && next.failback
                        ? undefined
                        : next,
                  }
                })
              }}
              className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
            >
              <option value="auto">{zh ? 'auto（默认 · 按种子优先级允许 TCP/UDP）' : 'auto (Default · TCP/UDP in seed order)'}</option>
              <option value="prefer_tcp">{zh ? 'prefer_tcp（同锚点优先 TCP/TLS，故障降级 UDP）' : 'prefer_tcp (Prefer TCP per anchor)'}</option>
              <option value="prefer_udp">{zh ? 'prefer_udp（同锚点优先 UDP/QUIC，故障降级 TCP）' : 'prefer_udp (Prefer UDP per anchor)'}</option>
              <option value="tcp_only">{zh ? 'tcp_only（严格仅 TCP/TLS，禁止 UDP 控制拨号）' : 'tcp_only (Strictly TCP/TLS only)'}</option>
              <option value="udp_only">{zh ? 'udp_only（严格仅 UDP/QUIC，禁止 TCP 控制拨号）' : 'udp_only (Strictly UDP/QUIC only)'}</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
              {zh ? '控制地址自动发现 (controlLink.discoverAddrs)' : 'Address Discovery (controlLink.discoverAddrs)'}
            </label>
            <select
              value={value.controlLink?.discoverAddrs || 'same_scheme'}
              onChange={(e) => {
                const val = (e.target.value || 'same_scheme') as ClusterControlLinkPolicy['discoverAddrs']
                onPatch((p) => {
                  const next: ClusterControlLinkPolicy = {
                    transport: p.controlLink?.transport || 'auto',
                    discoverAddrs: val,
                    failback: p.controlLink?.failback !== false,
                  }
                  return {
                    ...p,
                    controlLink:
                      next.transport === 'auto' && next.discoverAddrs === 'same_scheme' && next.failback
                        ? undefined
                        : next,
                  }
                })
              }}
              className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
            >
              <option value="same_scheme">{zh ? 'same_scheme（默认 · 仅发现与 seeds[] 同协议地址）' : 'same_scheme (Default · Match seed schemes)'}</option>
              <option value="all">{zh ? 'all（自动发现全部在线 Seed/Signal 的 TCP+UDP 地址）' : 'all (Discover all tcp:// & udp:// ControlAddrs)'}</option>
              <option value="off">{zh ? 'off（关闭自动发现，严格按 seeds[].addrs 顺序拨号）' : 'off (Strictly configured seeds[].addrs only)'}</option>
            </select>
          </div>
        </div>
        {(() => {
          const tr = value.controlLink?.transport
          if (tr !== 'tcp_only' && tr !== 'udp_only') return null
          const configuredAddrs = seeds.flatMap((s) => s.addrs || []).map((a) => a.trim().toLowerCase()).filter(Boolean)
          if (configuredAddrs.length === 0) return null
          const reqScheme = tr === 'tcp_only' ? 'tcp://' : 'udp://'
          const hasMatch = configuredAddrs.some((a) =>
            reqScheme === 'tcp://' ? a.startsWith('tcp://') || !a.includes('://') : a.startsWith('udp://'),
          )
          if (hasMatch) return null
          return (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-600 dark:text-amber-300">
              {zh
                ? `注意：当前 controlLink.transport 为 ${tr}，但已配置的 seeds[] 中未包含 ${reqScheme} 地址；保存后可能导致控制面无可用拨号地址。`
                : `Warning: controlLink.transport is ${tr}, but configured seeds[] has no ${reqScheme} address.`}
            </div>
          )
        })()}
      </div>

      {/* Section 3: ReverseRpc Control-Link Redundancy */}
      <div className="nx-subtle space-y-2.5 rounded-xl p-4">
        <div>
          <div className="text-[12.5px] font-medium">
            {zh ? '反向控制链路冗余 (reverseLink · ReverseRpc 主备)' : 'ReverseRpc Control-Link Redundancy (reverseLink)'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
            {zh
              ? '适用于 NAT / outbound_only / Leaf 节点的反向控制信道。默认 auto/dual 维持主备双链路（优先跨锚点高可用，单 Seed 时采用 TCP+QUIC 双栈主备）；切换 mode 不中断主链路。'
              : 'Applies to NAT / outbound_only / Leaf peers. auto/dual maintains Primary + Standby links (cross-anchor HA first, else same-anchor TCP+QUIC); changing mode keeps Primary uninterrupted.'}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
              {zh ? '冗余模式 (reverseLink.mode)' : 'Redundancy Mode (reverseLink.mode)'}
            </label>
            <select
              value={value.reverseLink?.mode || ''}
              onChange={(e) => {
                const val = (e.target.value || undefined) as ClusterReverseLinkPolicy['mode']
                onPatch((p) => ({
                  ...p,
                  reverseLink: { ...(p.reverseLink || {}), mode: val },
                }))
              }}
              className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
            >
              <option value="">{zh ? '默认 (auto · 双链路主备)' : 'Default (auto · Dual A/S)'}</option>
              <option value="auto">{zh ? 'auto（优先跨锚点，否则单锚点 TCP+QUIC 双栈）' : 'auto (Cross-anchor HA, else dual-stack)'}</option>
              <option value="dual">{zh ? 'dual（显式主备双链路）' : 'dual (Explicit Primary + Standby)'}</option>
              <option value="cross_anchor">{zh ? 'cross_anchor（仅存在第二个 Seed/Signal 时启备链）' : 'cross_anchor (Standby only on 2nd anchor)'}</option>
              <option value="single">{zh ? 'single（严格单链路，断链后切换）' : 'single (Single active link)'}</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
              {zh ? '主链传输偏好 (reverseLink.preferTransport)' : 'Primary Transport Preference'}
            </label>
            <select
              value={value.reverseLink?.preferTransport || ''}
              onChange={(e) => {
                const val = (e.target.value || undefined) as ClusterReverseLinkPolicy['preferTransport']
                onPatch((p) => ({
                  ...p,
                  reverseLink: { ...(p.reverseLink || {}), preferTransport: val },
                }))
              }}
              className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
            >
              <option value="">{zh ? '默认 (auto · 沿用配置顺序)' : 'Default (auto · Configured order)'}</option>
              <option value="auto">{zh ? 'auto（沿用发现/配置顺序）' : 'auto (Configured order)'}</option>
              <option value="tcp">{zh ? 'tcp（主链 TCP/TLS，备链 UDP/QUIC）' : 'tcp (Primary TCP, Standby QUIC)'}</option>
              <option value="udp">{zh ? 'udp（主链 UDP/QUIC，备链 TCP/TLS）' : 'udp (Primary QUIC, Standby TCP)'}</option>
            </select>
          </div>
        </div>
      </div>

      {/* Section 4: Data-Plane Multiplexing (Mux) */}
      <div className="nx-subtle space-y-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-medium">
              {zh ? '数据面多路复用协商 (cluster.mux)' : 'Data-Plane Mux Negotiation (cluster.mux)'}
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">
              {zh
                ? '直连/P2P 按双方 min(A, C) 协商；中继按三方 min(A, Relay, C) 协商。留空数值则沿用档位默认值。'
                : 'Direct/P2P negotiates min(A, C); Relay negotiates min(A, Relay, C). Leave numbers empty for profile defaults.'}
            </div>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12px]">
            <input
              type="checkbox"
              checked={mux.enable !== false && mux.profile !== 'disabled'}
              onChange={(e) =>
                onPatch((p) => ({
                  ...p,
                  mux: {
                    ...(p.mux || {}),
                    enable: e.target.checked ? true : false,
                    profile: e.target.checked ? (p.mux?.profile === 'disabled' ? 'balanced' : p.mux?.profile) : 'disabled',
                  },
                }))
              }
              className="h-3.5 w-3.5 accent-[var(--fg)]"
            />
            <span>{zh ? '启用复用' : 'Enabled'}</span>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">{zh ? '档位 (profile)' : 'Profile'}</label>
            <select
              value={mux.profile || ''}
              onChange={(e) => {
                const val = e.target.value as ClusterMuxConfig['profile'] | ''
                onPatch((p) => ({
                  ...p,
                  mux: {
                    ...(p.mux || {}),
                    profile: val || undefined,
                    enable: val === 'disabled' ? false : true,
                  },
                }))
              }}
              className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
            >
              <option value="">{zh ? '默认 (balanced)' : 'Default (balanced)'}</option>
              <option value="low">low (4/16)</option>
              <option value="balanced">balanced (8/32)</option>
              <option value="high">high (32/128)</option>
              <option value="disabled">disabled ({zh ? '单流' : 'Off'})</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">smuxMaxStreams</label>
            <input
              type="number"
              min={0}
              value={mux.smuxMaxStreams ?? ''}
              onChange={(e) =>
                onPatch((p) => ({
                  ...p,
                  mux: { ...(p.mux || {}), smuxMaxStreams: e.target.value ? Number(e.target.value) : undefined },
                }))
              }
              placeholder="8"
              className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">quicMaxStreams</label>
            <input
              type="number"
              min={0}
              value={mux.quicMaxStreams ?? ''}
              onChange={(e) =>
                onPatch((p) => ({
                  ...p,
                  mux: { ...(p.mux || {}), quicMaxStreams: e.target.value ? Number(e.target.value) : undefined },
                }))
              }
              placeholder="32"
              className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">streamBufferKB</label>
            <input
              type="number"
              min={0}
              value={mux.streamBufferKB ?? ''}
              onChange={(e) =>
                onPatch((p) => ({
                  ...p,
                  mux: { ...(p.mux || {}), streamBufferKB: e.target.value ? Number(e.target.value) : undefined },
                }))
              }
              placeholder="256"
              className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">sessionBufferKB</label>
            <input
              type="number"
              min={0}
              value={mux.sessionBufferKB ?? ''}
              onChange={(e) =>
                onPatch((p) => ({
                  ...p,
                  mux: { ...(p.mux || {}), sessionBufferKB: e.target.value ? Number(e.target.value) : undefined },
                }))
              }
              placeholder="1024"
              className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">idleTimeoutSec</label>
            <input
              type="number"
              min={0}
              value={mux.idleTimeoutSec ?? ''}
              onChange={(e) =>
                onPatch((p) => ({
                  ...p,
                  mux: { ...(p.mux || {}), idleTimeoutSec: e.target.value ? Number(e.target.value) : undefined },
                }))
              }
              placeholder="60"
              className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
            />
          </div>
        </div>
      </div>

      {/* Section 5: Relay Runtime Limits & Serve Policy */}
      {showRelaySection && (
        <div className="nx-subtle space-y-3 rounded-xl p-4">
          <div className="text-[12.5px] font-medium">
            {zh ? '中继运行限额与三方 Mux 上限 (relay)' : 'Relay Runtime Limits & 3-Party Mux Cap (relay)'}
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">maxSessions</label>
              <input
                type="number"
                min={0}
                value={relay.maxSessions ?? ''}
                onChange={(e) =>
                  onPatch((p) => ({
                    ...p,
                    relay: { ...(p.relay || {}), maxSessions: e.target.value ? Number(e.target.value) : undefined },
                  }))
                }
                placeholder="0"
                className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">maxBytesPerSec</label>
              <input
                type="number"
                min={0}
                value={relay.maxBytesPerSec ?? ''}
                onChange={(e) =>
                  onPatch((p) => ({
                    ...p,
                    relay: { ...(p.relay || {}), maxBytesPerSec: e.target.value ? Number(e.target.value) : undefined },
                  }))
                }
                placeholder="0"
                className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">relay.mux.profile</label>
              <select
                value={relayMux.profile || ''}
                onChange={(e) => {
                  const val = e.target.value as ClusterMuxConfig['profile'] | ''
                  onPatch((p) => ({
                    ...p,
                    relay: {
                      ...(p.relay || {}),
                      mux: { ...(p.relay?.mux || {}), profile: val || undefined, enable: val === 'disabled' ? false : undefined },
                    },
                  }))
                }}
                className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
              >
                <option value="">{zh ? '继承默认' : 'Default'}</option>
                <option value="low">low</option>
                <option value="balanced">balanced</option>
                <option value="high">high</option>
                <option value="disabled">disabled</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">relay.smuxMax</label>
              <input
                type="number"
                min={0}
                value={relayMux.smuxMaxStreams ?? ''}
                onChange={(e) =>
                  onPatch((p) => ({
                    ...p,
                    relay: {
                      ...(p.relay || {}),
                      mux: { ...(p.relay?.mux || {}), smuxMaxStreams: e.target.value ? Number(e.target.value) : undefined },
                    },
                  }))
                }
                placeholder="—"
                className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">relay.quicMax</label>
              <input
                type="number"
                min={0}
                value={relayMux.quicMaxStreams ?? ''}
                onChange={(e) =>
                  onPatch((p) => ({
                    ...p,
                    relay: {
                      ...(p.relay || {}),
                      mux: { ...(p.relay?.mux || {}), quicMaxStreams: e.target.value ? Number(e.target.value) : undefined },
                    },
                  }))
                }
                placeholder="—"
                className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
                {zh ? '服务策略 (relay.transportPolicy)' : 'Serve Policy'}
              </label>
              <TransportRuleSelect
                value={relay.transportPolicy}
                onChange={(val) =>
                  onPatch((p) => ({
                    ...p,
                    relay: { ...(p.relay || {}), transportPolicy: val },
                  }))
                }
                zh={zh}
                includeAuto={false}
              />
            </div>
          </div>
        </div>
      )}

      {/* Section 6: Bootstrap Seeds */}
      <div className="nx-subtle space-y-2.5 rounded-xl p-4">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-medium">
            {zh ? '引导种子列表 (seeds，支持多协议 URL 逗号分隔)' : 'Bootstrap Seeds (seeds)'}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              onPatch((p) => ({
                ...p,
                seeds: [...(p.seeds || []), { name: `seed-${(p.seeds || []).length + 1}`, addrs: ['tcp://127.0.0.1:5203'] }],
              }))
            }
          >
            <Plus className="h-3.5 w-3.5" />
            {zh ? '添加种子' : 'Add Seed'}
          </Button>
        </div>
        {seeds.length === 0 ? (
          <div className="text-[11.5px] text-[var(--fg-muted)]">
            {zh ? '当前无外部种子（Member / Leaf 节点需至少配置一个 Seed 地址；单 Seed 本机可留空）。' : 'No external seeds configured.'}
          </div>
        ) : (
          <div className="space-y-2">
            {seeds.map((s, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  value={s.name || ''}
                  onChange={(e) => updateSeed(idx, { name: e.target.value || undefined })}
                  placeholder={zh ? '名称 (可选)' : 'Name (opt)'}
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                />
                <input
                  value={s.peerId || ''}
                  onChange={(e) => updateSeed(idx, { peerId: e.target.value || undefined })}
                  placeholder="peerId (opt)"
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                />
                <input
                  value={(s.addrs || []).join(', ')}
                  onChange={(e) => updateSeed(idx, { addrs: splitCsv(e.target.value) || [] })}
                  placeholder="tcp://host:5203, udp://host:5203"
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-5"
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onPatch((p) => ({ ...p, seeds: (p.seeds || []).filter((_, i) => i !== idx) }))}
                  className="sm:col-span-1"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 7: Timers & TTLs */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
        {TIMER_FIELDS.map(([key, ph]) => (
          <div key={key}>
            <label className="mb-1 block truncate text-[11px] text-[var(--fg-muted)]" title={key}>
              {key}
            </label>
            <input
              type="number"
              min={0}
              value={value[key] ?? ''}
              onChange={(e) =>
                onPatch((p) => ({
                  ...p,
                  [key]: e.target.value ? Number(e.target.value) : undefined,
                }))
              }
              placeholder={ph}
              className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
            />
          </div>
        ))}
      </div>

      {/* Optional Extended Offline-YAML Sections (Exports / DataEndpoints / ACLs) */}
      {showExtendedOpsSections && (
        <>
          {/* Exports[] */}
          <div className="nx-subtle space-y-2.5 rounded-xl p-4">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium">
                {zh ? '静态业务出口声明 (exports)' : 'Static Business Exports (exports)'}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onPatch((p) => ({ ...p, exports: [...(p.exports || []), { kind: 'egress', name: 'default' }] }))}
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '添加 Export' : 'Add Export'}
              </Button>
            </div>
            {exportsList.map((ex, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-[var(--border)] p-2.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <select
                    value={ex.kind}
                    onChange={(e) => updateExport(i, { kind: e.target.value as 'egress' | 'service' })}
                    className="nx-input rounded-md px-2 py-1.5 text-[12px] sm:col-span-2"
                  >
                    <option value="egress">egress</option>
                    <option value="service">service</option>
                  </select>
                  <input
                    value={ex.name}
                    onChange={(e) => updateExport(i, { name: e.target.value })}
                    placeholder="name"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                  />
                  <input
                    value={ex.protocol || ''}
                    onChange={(e) => updateExport(i, { protocol: e.target.value || undefined })}
                    placeholder="protocol"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-2"
                  />
                  <input
                    value={ex.endpointKey || ''}
                    onChange={(e) => updateExport(i, { endpointKey: e.target.value || undefined })}
                    placeholder="endpointKey"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-4"
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onPatch((p) => ({ ...p, exports: (p.exports || []).filter((_, idx) => idx !== i) }))}
                    className="sm:col-span-1"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                  </Button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    value={ex.address || ''}
                    onChange={(e) => updateExport(i, { address: e.target.value || undefined })}
                    placeholder="address"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-4"
                  />
                  <input
                    type="number"
                    min={0}
                    value={ex.port ?? ''}
                    onChange={(e) => updateExport(i, { port: e.target.value ? Number(e.target.value) : undefined })}
                    placeholder="port"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-2"
                  />
                  <input
                    value={joinCsv(ex.tags)}
                    onChange={(e) => updateExport(i, { tags: splitCsv(e.target.value) })}
                    placeholder="tags"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-6"
                  />
                </div>
                <TransportPolicyFields
                  value={ex.transportPolicy}
                  onChange={(tp) => updateExport(i, { transportPolicy: tp })}
                  zh={zh}
                  mode="override"
                  compact
                />
              </div>
            ))}
          </div>

          {/* DataEndpoints[] */}
          <div className="nx-subtle space-y-2 rounded-xl p-4">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium">
                {zh ? '数据面端点 (dataEndpoints)' : 'Data Endpoints (dataEndpoints)'}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  onPatch((p) => ({ ...p, dataEndpoints: [...(p.dataEndpoints || []), { name: '', transport: 'cluster' }] }))
                }
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '添加端点' : 'Add Endpoint'}
              </Button>
            </div>
            {endpoints.map((ep, i) => (
              <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  value={ep.name}
                  onChange={(e) => updateEndpoint(i, { name: e.target.value })}
                  placeholder="name"
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                />
                <select
                  value={ep.transport}
                  onChange={(e) => updateEndpoint(i, { transport: e.target.value as ClusterEndpoint['transport'] })}
                  className="nx-input rounded-md px-2 py-1.5 text-[12px] sm:col-span-2"
                >
                  <option value="cluster">cluster</option>
                  <option value="nxrpc">nxrpc</option>
                  <option value="nxrpc_reverse">nxrpc_reverse</option>
                  <option value="xray">xray</option>
                </select>
                <input
                  value={ep.addr || ''}
                  onChange={(e) => updateEndpoint(i, { addr: e.target.value || undefined })}
                  placeholder="addr"
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                />
                <input
                  value={ep.endpointKey || ''}
                  onChange={(e) => updateEndpoint(i, { endpointKey: e.target.value || undefined })}
                  placeholder="endpointKey"
                  className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onPatch((p) => ({ ...p, dataEndpoints: (p.dataEndpoints || []).filter((_, idx) => idx !== i) }))}
                  className="sm:col-span-1"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                </Button>
              </div>
            ))}
          </div>

          {/* ACLs[] (seed only) */}
          <div className={`nx-subtle space-y-2 rounded-xl p-4 ${!isSeed ? 'opacity-60' : ''}`}>
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium">
                {zh ? '集群访问控制规则 (acls，仅 seed 生效)' : 'Cluster ACL Rules (acls, seed only)'}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={!isSeed}
                onClick={() => onPatch((p) => ({ ...p, acls: [...(p.acls || []), { id: `rule-${(p.acls || []).length + 1}` }] }))}
              >
                <Plus className="h-3.5 w-3.5" /> {zh ? '添加 ACL' : 'Add ACL'}
              </Button>
            </div>
            {acls.map((rule, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-[var(--border)] p-2.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    value={rule.id || ''}
                    onChange={(e) => updateACL(i, { id: e.target.value || undefined })}
                    placeholder="id"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                  />
                  <input
                    value={joinCsv(rule.subjectPeers)}
                    onChange={(e) => updateACL(i, { subjectPeers: splitCsv(e.target.value) })}
                    placeholder="subjectPeers"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-4"
                  />
                  <input
                    value={joinCsv(rule.subjectTags)}
                    onChange={(e) => updateACL(i, { subjectTags: splitCsv(e.target.value) })}
                    placeholder="subjectTags"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-4"
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onPatch((p) => ({ ...p, acls: (p.acls || []).filter((_, idx) => idx !== i) }))}
                    className="sm:col-span-1"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                  </Button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    value={joinCsv(rule.allowExports)}
                    onChange={(e) => updateACL(i, { allowExports: splitCsv(e.target.value) })}
                    placeholder="allowExports"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-4"
                  />
                  <input
                    value={joinCsv(rule.allowHops)}
                    onChange={(e) => updateACL(i, { allowHops: splitCsv(e.target.value) })}
                    placeholder="allowHops"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                  />
                  <input
                    value={joinCsv(rule.allowSignals)}
                    onChange={(e) => updateACL(i, { allowSignals: splitCsv(e.target.value) })}
                    placeholder="allowSignals"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                  />
                  <input
                    value={rule.quota || ''}
                    onChange={(e) => updateACL(i, { quota: e.target.value || undefined })}
                    placeholder="quota"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-2"
                  />
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--fg-muted)]">
                  <input
                    type="checkbox"
                    checked={Boolean(rule.allowTempExport)}
                    onChange={(e) => updateACL(i, { allowTempExport: e.target.checked || undefined })}
                    className="h-3.5 w-3.5 accent-[var(--fg)]"
                  />
                  <span>allowTempExport</span>
                </label>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
