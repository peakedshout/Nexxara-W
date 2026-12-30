import type { ClusterTransportPolicy, ClusterTransportRule } from '../api/types'

export function cleanTransportPolicy(p?: ClusterTransportPolicy | null): ClusterTransportPolicy | undefined {
  if (!p) return undefined
  const out: ClusterTransportPolicy = {}
  if (p.direct) out.direct = p.direct
  if (p.p2p) out.p2p = p.p2p
  if (p.relay) out.relay = p.relay
  return Object.keys(out).length > 0 ? out : undefined
}

export function hasCustomTransportPolicy(p?: ClusterTransportPolicy | null): boolean {
  if (!p) return false
  return Boolean(
    (p.direct && p.direct !== 'auto') ||
      (p.p2p && p.p2p !== 'auto') ||
      (p.relay && p.relay !== 'auto'),
  )
}

export function transportRuleTone(rule?: ClusterTransportRule): 'neutral' | 'info' | 'warn' | 'err' {
  switch (rule) {
    case 'deny':
      return 'err'
    case 'only_tcp':
    case 'only_udp':
      return 'warn'
    case 'prefer_tcp':
    case 'prefer_udp':
      return 'info'
    default:
      return 'neutral'
  }
}

export function formatTransportRule(rule: ClusterTransportRule | undefined, zh: boolean): string {
  switch (rule) {
    case 'prefer_udp':
      return zh ? '偏好 UDP' : 'Prefer UDP'
    case 'prefer_tcp':
      return zh ? '偏好 TCP' : 'Prefer TCP'
    case 'only_udp':
      return zh ? '仅 UDP' : 'Only UDP'
    case 'only_tcp':
      return zh ? '仅 TCP' : 'Only TCP'
    case 'deny':
      return zh ? '拒绝' : 'Deny'
    case 'auto':
      return 'auto'
    default:
      return zh ? '继承' : 'Inherit'
  }
}

interface RuleSelectProps {
  value?: ClusterTransportRule
  onChange: (val: ClusterTransportRule | undefined) => void
  zh: boolean
  emptyLabel?: string
  includeAuto?: boolean
  disabled?: boolean
  className?: string
}

export function TransportRuleSelect({
  value,
  onChange,
  zh,
  emptyLabel,
  includeAuto = true,
  disabled,
  className = 'nx-input w-full rounded-md px-2 py-1.5 text-[12px]',
}: RuleSelectProps) {
  return (
    <select
      disabled={disabled}
      value={value || ''}
      onChange={(e) => onChange((e.target.value || undefined) as ClusterTransportRule | undefined)}
      className={className}
    >
      <option value="">{emptyLabel || (zh ? '默认 (auto)' : 'Default (auto)')}</option>
      {includeAuto && <option value="auto">{zh ? 'auto（自动择优）' : 'auto (Auto)'}</option>}
      <option value="prefer_udp">{zh ? 'prefer_udp（偏好 UDP，可降级 TCP）' : 'prefer_udp (Prefer UDP, fallback TCP)'}</option>
      <option value="prefer_tcp">{zh ? 'prefer_tcp（偏好 TCP，可降级 UDP）' : 'prefer_tcp (Prefer TCP, fallback UDP)'}</option>
      <option value="only_udp">{zh ? 'only_udp（仅 UDP，禁止 TCP）' : 'only_udp (Only UDP, forbid TCP)'}</option>
      <option value="only_tcp">{zh ? 'only_tcp（仅 TCP，禁止 UDP）' : 'only_tcp (Only TCP, forbid UDP)'}</option>
      <option value="deny">{zh ? 'deny（拒绝该路径）' : 'deny (Deny stage)'}</option>
    </select>
  )
}

interface PolicyFieldsProps {
  value?: ClusterTransportPolicy | null
  onChange: (next: ClusterTransportPolicy | undefined) => void
  zh: boolean
  mode: 'node' | 'override'
  compact?: boolean
  title?: string
  subtitle?: string
}

export function summarizeTransportPolicy(
  policy: ClusterTransportPolicy | null | undefined,
  mode: 'node' | 'override',
  zh: boolean,
): string | null {
  if (!policy) return null
  const describe = (stageLabel: string, rule?: ClusterTransportRule) => {
    if (!rule) return null
    if (mode === 'node' && rule === 'auto') return null
    const mapZh: Record<string, string> = {
      auto: 'auto（默认协商）',
      prefer_udp: 'prefer_udp（优先 UDP/QUIC，可降级 TCP）',
      prefer_tcp: 'prefer_tcp（优先 TCP，可降级 UDP）',
      only_udp: 'only_udp（仅 UDP/QUIC，禁用 TCP）',
      only_tcp: 'only_tcp（仅 TCP，禁用 UDP）',
      deny: 'deny（拒绝该阶段）',
    }
    const mapEn: Record<string, string> = {
      auto: 'auto',
      prefer_udp: 'prefer_udp (UDP first, TCP fallback)',
      prefer_tcp: 'prefer_tcp (TCP first, UDP fallback)',
      only_udp: 'only_udp (UDP only, TCP forbidden)',
      only_tcp: 'only_tcp (TCP only, UDP forbidden)',
      deny: 'deny (stage blocked)',
    }
    return `${stageLabel}: ${(zh ? mapZh : mapEn)[rule] || rule}`
  }
  const parts = [
    describe('Direct', policy.direct),
    describe('P2P', policy.p2p),
    describe('Relay', policy.relay),
  ].filter(Boolean)
  if (parts.length === 0) return null
  return parts.join(' · ')
}

export function TransportPolicyFields({
  value,
  onChange,
  zh,
  mode,
  compact = false,
  title,
  subtitle,
}: PolicyFieldsProps) {
  const cur: ClusterTransportPolicy = value || {}
  const emptyLabel =
    mode === 'override'
      ? zh
        ? '继承节点默认'
        : 'Inherit node default'
      : zh
        ? '默认 (auto)'
        : 'Default (auto)'

  const patchStage = (stage: keyof ClusterTransportPolicy, rule: ClusterTransportRule | undefined) => {
    const next: ClusterTransportPolicy = { ...cur, [stage]: rule }
    onChange(cleanTransportPolicy(next))
  }
  const summary = summarizeTransportPolicy(cur, mode, zh)

  return (
    <div className={compact ? 'space-y-2' : 'nx-subtle space-y-2.5 rounded-xl p-4'}>
      {(title || subtitle) && (
        <div>
          {title && <div className="text-[12.5px] font-medium">{title}</div>}
          {subtitle && <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{subtitle}</div>}
        </div>
      )}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
            {zh ? '直连策略 (direct)' : 'Direct Policy'}
          </label>
          <TransportRuleSelect
            value={cur.direct}
            onChange={(v) => patchStage('direct', v)}
            zh={zh}
            emptyLabel={emptyLabel}
            includeAuto={mode === 'override'}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
            {zh ? 'P2P 打洞策略 (p2p)' : 'P2P Punch Policy'}
          </label>
          <TransportRuleSelect
            value={cur.p2p}
            onChange={(v) => patchStage('p2p', v)}
            zh={zh}
            emptyLabel={emptyLabel}
            includeAuto={mode === 'override'}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
            {zh ? '中继策略 (relay)' : 'Relay Policy'}
          </label>
          <TransportRuleSelect
            value={cur.relay}
            onChange={(v) => patchStage('relay', v)}
            zh={zh}
            emptyLabel={emptyLabel}
            includeAuto={mode === 'override'}
          />
        </div>
      </div>
      {summary && (
        <div className="nx-mono rounded-md border border-[var(--border)] bg-[var(--bg)]/60 px-2.5 py-1.5 text-[11px] text-[var(--fg-secondary)]">
          <span className="mr-1.5 text-[var(--fg-muted)]">{zh ? '策略摘要:' : 'Effective:'}</span>
          {summary}
        </div>
      )}
    </div>
  )
}
