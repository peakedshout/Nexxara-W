import type { AnyObj } from '../xraySchemas'

export type LayoutAlgorithm = 'radial' | 'force' | 'layered-lr' | 'layered-tb'

export interface LayoutNodeInput {
  id: string
  kind?: string
  width?: number
  height?: number
}

export interface LayoutEdgeInput {
  source: string
  target: string
}

export interface BilingualText {
  zh: string
  en: string
}

export interface StarNodeData extends Record<string, unknown> {
  kind: string
  label: string
  labelI18n?: BilingualText
  status?: string
  subtitle?: string
  subtitleI18n?: BilingualText
  inputs?: string[]
  outputs?: string[]
  metricText?: string
  metricI18n?: BilingualText
  badges?: string[]
  spec: AnyObj
  instancePath?: string
  peerId?: string
  drillTarget?: { dim: 'L3' | 'L2' | 'L1'; path?: string; peerId?: string }
}

export function hasSavedPositions(nodes: { position?: { x?: number; y?: number } }[]): boolean {
  if (nodes.length === 0) return false
  let nonZero = 0
  for (const n of nodes) {
    if (!n.position) return false
    if ((n.position.x ?? 0) !== 0 || (n.position.y ?? 0) !== 0) nonZero++
  }
  return nodes.length === 1 || nonZero > 0
}
