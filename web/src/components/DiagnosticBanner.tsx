import { useState } from 'react'
import { AlertTriangle, ArrowUpRight, ChevronDown, ChevronUp, Info, XCircle } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Badge, Button } from '../design-system/primitives'
import { cn } from '../lib/format'
import type { DiagnosticItem } from '../lib/diagnostics'

export interface DiagnosticBannerProps {
  items: DiagnosticItem[]
  zh: boolean
  maxVisible?: number
}

export function DiagnosticBanner({ items, zh, maxVisible = 2 }: DiagnosticBannerProps) {
  const navigate = useNavigate()
  const [expanded, setExpanded] = useState(false)

  if (items.length === 0) return null

  const visible = expanded ? items : items.slice(0, maxVisible)
  const hiddenCount = items.length - visible.length

  return (
    <div className="space-y-2">
      {visible.map((item) => {
        const isErr = item.severity === 'error'
        const isWarn = item.severity === 'warn'
        return (
          <div
            key={item.id}
            className={cn(
              'flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-[12px]',
              isErr
                ? 'border-rose-500/35 bg-rose-500/8'
                : isWarn
                  ? 'border-amber-500/35 bg-amber-500/8'
                  : 'border-sky-500/30 bg-sky-500/8',
            )}
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              {isErr ? (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500 dark:text-rose-400" />
              ) : isWarn ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500 dark:text-amber-300" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-500 dark:text-sky-400" />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[var(--fg)]">{item.title}</span>
                  <Badge tone={isErr ? 'err' : isWarn ? 'warn' : 'info'} className="nx-mono text-[10px]">
                    {item.code}
                  </Badge>
                </div>
                <p className="break-words leading-relaxed text-[var(--fg-secondary)]">{item.detail}</p>
              </div>
            </div>

            {item.actions.length > 0 && (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {item.actions.map((act) => (
                  <Button
                    key={act.to + act.label}
                    size="sm"
                    variant="secondary"
                    onClick={() => navigate(act.to)}
                  >
                    <span>{act.label}</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </Button>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {items.length > maxVisible && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
          >
            {expanded ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                {zh ? '收起诊断项' : 'Show fewer diagnostics'}
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                {zh ? `展开其余 ${hiddenCount} 条诊断项` : `Show ${hiddenCount} more diagnostic(s)`}
              </>
            )}
          </button>
        </div>
      )}
    </div>
  )
}
