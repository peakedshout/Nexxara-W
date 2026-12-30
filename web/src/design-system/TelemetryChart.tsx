import { useEffect, useRef } from 'react'
import uPlot from 'uplot'
import { formatRate } from '../lib/format'
import type { TelemetryPoint } from '../stores/sseStore'
import { useUIStore } from '../stores/uiStore'

function formatClock24(tsSec: number): string {
  if (!Number.isFinite(tsSec)) return '-'
  const d = new Date(tsSec * 1000)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

export function TelemetryChart({ data, height = 210 }: { data: TelemetryPoint[]; height?: number }) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const plotRef = useRef<uPlot | null>(null)
  const theme = useUIStore((s) => s.theme)
  const lang = useUIStore((s) => s.lang)
  const zh = lang === 'zh'

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const isDark = theme === 'dark'
    const gridStroke = isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)'
    const axisStroke = isDark ? '#71717a' : '#52525b'
    const downLine = isDark ? '#34d399' : '#059669'
    const downFill = isDark ? 'rgba(52, 211, 153, 0.12)' : 'rgba(5, 150, 105, 0.09)'
    const upLine = isDark ? '#38bdf8' : '#0284c7'

    const opts: uPlot.Options = {
      width: Math.max(260, el.clientWidth),
      height,
      cursor: { drag: { x: false, y: false } },
      scales: {
        x: {
          time: true,
          range: (_u, min, max) => {
            if (!Number.isFinite(min) || !Number.isFinite(max)) return [min, max]
            return max - min < 30 ? [max - 30, max] : [min, max]
          },
        },
        y: { auto: true, range: (_, min, max) => [Math.min(0, min), Math.max(1024, max * 1.15)] },
      },
      axes: [
        {
          stroke: axisStroke,
          grid: { stroke: gridStroke, width: 1 },
          ticks: { stroke: gridStroke, width: 1 },
          font: '10px monospace',
          values: (_u, vals) => vals.map((v) => formatClock24(v)),
        },
        {
          stroke: axisStroke,
          grid: { stroke: gridStroke, width: 1 },
          ticks: { stroke: gridStroke, width: 1 },
          size: 62,
          font: '10px monospace',
          values: (_u, vals) => vals.map((v) => formatRate(v)),
        },
      ],
      series: [
        {
          label: zh ? '时间' : 'Time',
          value: (_u, v) => (v == null ? '-' : formatClock24(v)),
        },
        {
          label: zh ? '下行' : 'Down',
          stroke: downLine,
          width: 1.75,
          fill: downFill,
          value: (_u, v) => (v == null ? '-' : formatRate(v)),
        },
        {
          label: zh ? '上行' : 'Up',
          stroke: upLine,
          width: 1.5,
          dash: [4, 4],
          value: (_u, v) => (v == null ? '-' : formatRate(v)),
        },
      ],
    }

    const plot = new uPlot(
      opts,
      [data.map((p) => p.tsSec), data.map((p) => p.inBps), data.map((p) => p.outBps)],
      el,
    )
    plotRef.current = plot

    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w && w > 120 && plotRef.current) {
        plotRef.current.setSize({ width: Math.floor(w), height })
      }
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      plot.destroy()
      plotRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, height, zh])

  useEffect(() => {
    if (!plotRef.current || data.length === 0) return
    plotRef.current.setData([
      data.map((p) => p.tsSec),
      data.map((p) => p.inBps),
      data.map((p) => p.outBps),
    ])
  }, [data])

  return <div ref={containerRef} className="w-full overflow-hidden" />
}
