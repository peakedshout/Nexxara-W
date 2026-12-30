export function tierTone(tier?: string): 'info' | 'ok' | 'warn' | 'neutral' {
  if (tier === 'seed') return 'info'
  if (tier === 'member') return 'ok'
  if (tier === 'leaf') return 'warn'
  return 'neutral'
}

export function tierLabel(tier: string | undefined, zh: boolean): string {
  if (tier === 'seed') return zh ? '种子 (seed)' : 'seed'
  if (tier === 'member') return zh ? '成员 (member)' : 'member'
  if (tier === 'leaf') return zh ? '叶端 (leaf)' : 'leaf'
  return tier || '—'
}

export function formatNatType(natType: string | undefined, zh: boolean): string {
  switch (natType) {
    case 'public':
      return zh ? '公网直连' : 'Public'
    case 'cone':
      return zh ? '锥形 NAT' : 'Cone NAT'
    case 'symmetric':
      return zh ? '对称 NAT' : 'Symmetric NAT'
    default:
      return ''
  }
}

export function reachabilityBadgeMeta(
  reach: string | undefined,
  zh: boolean,
): { label: string; tone: 'ok' | 'info' | 'warn' | 'neutral' } | null {
  switch (reach) {
    case 'public':
      return { label: zh ? '公网直连' : 'Public', tone: 'ok' }
    case 'nat':
      return { label: zh ? 'NAT 内网' : 'NAT', tone: 'info' }
    case 'outbound_only':
      return { label: zh ? '仅出站' : 'Outbound Only', tone: 'warn' }
    default:
      return reach ? { label: reach, tone: 'neutral' } : null
  }
}
