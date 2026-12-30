import { X } from 'lucide-react'
import { cn } from '../lib/format'
import { useUIStore } from '../stores/uiStore'

export function ToastViewport() {
  const toasts = useUIStore((s) => s.toasts)
  const dismissToast = useUIStore((s) => s.dismissToast)

  if (toasts.length === 0) return null

  return (
    <div className="fixed right-3 bottom-3 left-3 z-[60] flex flex-col gap-2 sm:right-5 sm:bottom-5 sm:left-auto sm:w-80">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="nx-card flex items-start justify-between gap-2 rounded-xl px-3.5 py-2.5 text-[12px] shadow-2xl"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-medium">
              <span
                className={cn(
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  toast.kind === 'ok' && 'bg-emerald-500',
                  toast.kind === 'err' && 'bg-red-500',
                  toast.kind === 'warn' && 'bg-amber-500',
                  toast.kind === 'info' && 'bg-sky-400',
                )}
              />
              <span className="truncate">{toast.title}</span>
            </div>
            {toast.detail && (
              <div className="mt-0.5 break-words pl-3.5 text-[11px] text-[var(--fg-muted)]">{toast.detail}</div>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  )
}
