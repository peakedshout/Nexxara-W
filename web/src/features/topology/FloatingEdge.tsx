import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Position,
  useInternalNode,
  useStore,
  type EdgeProps,
  type InternalNode,
} from '@xyflow/react'

function getNodeCenter(n: InternalNode) {
  const w = n.measured?.width ?? 232
  const h = n.measured?.height ?? 96
  return {
    x: n.internals.positionAbsolute.x + w / 2,
    y: n.internals.positionAbsolute.y + h / 2,
    w,
    h,
    left: n.internals.positionAbsolute.x,
    top: n.internals.positionAbsolute.y,
  }
}

/** Picks the exact nearest side (Top / Bottom / Left / Right) on both source & target based on relative angle. */
function getSmartEdgeParams(source: InternalNode, target: InternalNode) {
  const s = getNodeCenter(source)
  const t = getNodeCenter(target)
  const dx = t.x - s.x
  const dy = t.y - s.y

  let sourcePos: Position
  let targetPos: Position

  // Choose horizontal vs vertical axis weighted slightly by card aspect ratio
  if (Math.abs(dx) * 0.72 >= Math.abs(dy)) {
    if (dx >= 0) {
      sourcePos = Position.Right
      targetPos = Position.Left
    } else {
      sourcePos = Position.Left
      targetPos = Position.Right
    }
  } else {
    if (dy >= 0) {
      sourcePos = Position.Bottom
      targetPos = Position.Top
    } else {
      sourcePos = Position.Top
      targetPos = Position.Bottom
    }
  }

  const anchor = (c: ReturnType<typeof getNodeCenter>, pos: Position) => {
    switch (pos) {
      case Position.Top:
        return { x: c.x, y: c.top }
      case Position.Bottom:
        return { x: c.x, y: c.top + c.h }
      case Position.Left:
        return { x: c.left, y: c.y }
      case Position.Right:
        return { x: c.left + c.w, y: c.y }
    }
  }

  const sp = anchor(s, sourcePos)
  const tp = anchor(t, targetPos)
  return { sx: sp.x, sy: sp.y, tx: tp.x, ty: tp.y, sourcePos, targetPos }
}

export function FloatingEdge({
  id,
  source,
  target,
  label,
  selected,
  data,
}: EdgeProps) {
  const sourceNode = useInternalNode(source)
  const targetNode = useInternalNode(target)

  // Compute parallel/bidirectional edge index between the same pair of nodes so curves & labels never collide
  const parallelInfo = useStore((s) => {
    const siblings = s.edges.filter(
      (e) =>
        (e.source === source && e.target === target) ||
        (e.source === target && e.target === source),
    )
    const idx = siblings.findIndex((e) => e.id === id)
    return { count: siblings.length, idx: idx < 0 ? 0 : idx }
  })

  if (!sourceNode || !targetNode) return null

  const { sx, sy, tx, ty, sourcePos, targetPos } = getSmartEdgeParams(sourceNode, targetNode)

  let edgePath: string
  let labelX: number
  let labelY: number

  if (parallelInfo.count > 1) {
    const spread = (parallelInfo.idx - (parallelInfo.count - 1) / 2) * 38
    const mx = (sx + tx) / 2
    const my = (sy + ty) / 2
    const dx = tx - sx
    const dy = ty - sy
    const len = Math.hypot(dx, dy) || 1
    const nx = -dy / len
    const ny = dx / len
    const cx = mx + nx * spread
    const cy = my + ny * spread
    edgePath = `M ${sx} ${sy} Q ${cx} ${cy} ${tx} ${ty}`
    labelX = 0.25 * sx + 0.5 * cx + 0.25 * tx
    labelY = 0.25 * sy + 0.5 * cy + 0.25 * ty
  } else {
    const [p, lx, ly] = getBezierPath({
      sourceX: sx,
      sourceY: sy,
      sourcePosition: sourcePos,
      targetX: tx,
      targetY: ty,
      targetPosition: targetPos,
      curvature: 0.28,
    })
    edgePath = p
    labelX = lx
    labelY = ly
  }

  const edgeData = (data || {}) as {
    kind?: string
    dimmed?: boolean
    highlighted?: boolean
    liveBps?: number
    onSelectEdge?: (edgeId: string) => void
  }
  const kind = String(edgeData.kind || 'route')
  const dimmed = Boolean(edgeData.dimmed)
  const highlighted = Boolean(edgeData.highlighted)
  const liveBps = Number(edgeData.liveBps || 0)
  const color =
    kind === 'dataplane_direct'
      ? '#10b981'
      : kind === 'dataplane_relay'
        ? '#f59e0b'
        : kind === 'ingress'
          ? '#38bdf8'
          : kind === 'bind' || kind === 'tunnel' || kind === 'instance_link'
            ? '#06b6d4'
            : kind === 'signal' || kind === 'federation'
              ? '#a855f7'
              : kind === 'cascade' || kind === 'leaf_attach'
                ? '#f59e0b'
                : '#10b981'
  const isAnimated =
    liveBps > 0 ||
    highlighted ||
    kind === 'dataplane_direct' ||
    kind === 'dataplane_relay' ||
    kind === 'bind' ||
    kind === 'tunnel' ||
    kind === 'instance_link' ||
    kind === 'signal' ||
    kind === 'ingress' ||
    kind === 'leaf_attach'
  const liveBonus = liveBps > 100_000 ? 0.9 : liveBps > 0 ? 0.45 : 0
  const baseWidth =
    kind === 'federation'
      ? selected || highlighted
        ? 2.2
        : 1.4
      : kind === 'dataplane_direct' || kind === 'dataplane_relay'
        ? selected || highlighted
          ? 3.0
          : 2.2
        : selected
          ? 2.8
          : highlighted
            ? 2.5
            : 1.9
  const strokeWidth = baseWidth + liveBonus
  const opacity = dimmed
    ? 0.16
    : selected || highlighted
      ? 1
      : kind === 'federation'
        ? 0.58
        : 0.88

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: color,
          strokeWidth,
          strokeDasharray:
            kind === 'federation'
              ? '4 4'
              : kind === 'dataplane_relay'
                ? '6 3'
                : kind === 'bind' ||
                    kind === 'tunnel' ||
                    kind === 'instance_link' ||
                    kind === 'signal' ||
                    kind === 'leaf_attach'
                  ? '6 4'
                  : undefined,
          opacity,
        }}
        className={isAnimated ? 'react-flow__edge-path animated' : undefined}
      />
      {/* Directional endpoint dot on target */}
      <circle cx={tx} cy={ty} r={selected || highlighted ? 4.6 : 3.4} fill={color} opacity={opacity} />

      {label && (
        <EdgeLabelRenderer>
          <div
            role="button"
            tabIndex={0}
            onClick={(ev) => {
              ev.stopPropagation()
              edgeData.onSelectEdge?.(id)
            }}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault()
                ev.stopPropagation()
                edgeData.onSelectEdge?.(id)
              }
            }}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'all',
              zIndex: selected || highlighted ? 25 : 10,
              opacity: dimmed ? 0.25 : 1,
            }}
            title={String(label)}
            className={`nodrag nopan max-w-[120px] cursor-pointer truncate rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium shadow-xs backdrop-blur-xs transition ${
              selected
                ? 'border-sky-400 bg-sky-500/15 text-sky-600 ring-1 ring-sky-400/50 dark:text-sky-300'
                : highlighted
                  ? 'border-sky-400/70 bg-[var(--surface)] text-[var(--fg)]'
                  : 'border-[var(--border)] bg-[var(--surface)]/95 text-[var(--fg-secondary)] hover:border-sky-400/60'
            }`}
          >
            {String(label)}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
