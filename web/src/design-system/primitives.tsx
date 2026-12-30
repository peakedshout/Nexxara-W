import React, { useEffect, useState } from 'react'
import { Check, Copy, Eye, EyeOff, X } from 'lucide-react'
import { cn } from '../lib/format'

export type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'err'

const DOT_TONES: Record<Tone, string> = {
  neutral: 'bg-zinc-400',
  info: 'bg-sky-500',
  ok: 'bg-emerald-500',
  warn: 'bg-amber-500',
  err: 'bg-red-500',
}

const BADGE_TONES: Record<Tone, string> = {
  neutral: 'border-[var(--border)] bg-[var(--subtle)] text-[var(--fg-secondary)]',
  info: 'border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400',
  ok: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  warn: 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  err: 'border-red-500/25 bg-red-500/10 text-red-600 dark:text-red-400',
}

export function stateTone(state?: string): Tone {
  const s = (state || '').toLowerCase()
  if (['online', 'ready', 'running', 'active', 'direct', 'direct_udp', 'ok', 'healthy', 'valid'].includes(s)) return 'ok'
  if (['absent', 'relay', 'relay_only', 'degraded', 'starting', 'reloading', 'warning'].includes(s)) return 'warn'
  if (['revoked', 'error', 'failed', 'stopped', 'offline', 'block', 'blackhole'].includes(s)) return 'err'
  return 'neutral'
}

export function Badge({
  tone = 'neutral',
  dot = false,
  className,
  children,
}: {
  tone?: Tone
  dot?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium',
        BADGE_TONES[tone],
        className,
      )}
    >
      {dot && <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT_TONES[tone])} />}
      {children}
    </span>
  )
}

export function StatCard({
  label,
  value,
  sub,
  className,
}: {
  label: React.ReactNode
  value: React.ReactNode
  sub?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('nx-card rounded-xl p-4', className)}>
      <div className="nx-label flex items-center gap-1">{label}</div>
      <div className="nx-mono mt-2 text-[22px] font-medium tracking-[-0.02em] text-[var(--fg)]">{value}</div>
      {sub && <div className="nx-mono mt-1 truncate text-[11px] text-[var(--fg-muted)]">{sub}</div>}
    </div>
  )
}

export function PageHeader({
  title,
  actions,
}: {
  title: string
  actions?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--fg)]">{title}</h1>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
}) {
  const styles = {
    primary:
      'bg-[var(--accent-bg)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] border border-transparent font-medium',
    secondary:
      'bg-[var(--surface)] text-[var(--fg)] border border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--elevated)]',
    ghost:
      'bg-transparent text-[var(--fg-muted)] border border-transparent hover:text-[var(--fg)] hover:bg-[var(--elevated)]',
    danger:
      'bg-transparent text-red-500 border border-red-500/30 hover:bg-red-500/10',
  }
  const sizes = {
    sm: 'h-7 px-2.5 text-[11.5px] rounded-md gap-1.5',
    md: 'h-8 px-3 text-[12.5px] rounded-lg gap-1.5',
  }
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'inline-flex cursor-pointer items-center justify-center transition duration-150 disabled:cursor-not-allowed disabled:opacity-40',
        styles[variant],
        sizes[size],
        className,
      )}
    />
  )
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to execCommand fallback for non-HTTPS LAN origins
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-9999px'
    ta.style.left = '-9999px'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    const ok = await copyTextToClipboard(text)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    }
  }
  return (
    <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={copy}>
      {copied ? <Check className="h-3 w-3 shrink-0 text-emerald-500" /> : <Copy className="h-3 w-3 shrink-0" />}
      {label && <span>{copied ? '✓' : label}</span>}
    </Button>
  )
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  cancelLabel: string
  busy?: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onCancel])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-4 backdrop-blur-[1px]"
      onClick={() => {
        if (!busy) onCancel()
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="nx-confirm-title"
        className="nx-card w-full max-w-md space-y-4 rounded-xl p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1.5">
          <h3 id="nx-confirm-title" className="text-[14px] font-semibold text-[var(--fg)]">
            {title}
          </h3>
          <p className="text-[12.5px] leading-relaxed text-[var(--fg-secondary)]">{description}</p>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button size="sm" variant="secondary" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button size="sm" variant="danger" disabled={busy} onClick={() => void onConfirm()}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function Drawer({
  open,
  onClose,
  title,
  widthClass = 'max-w-xl',
  headerExtra,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  widthClass?: string
  headerExtra?: React.ReactNode
  children: React.ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]">
      <div className="flex-1" onClick={onClose} />
      <aside className={cn('nx-card flex h-full w-full max-w-[100vw] flex-col border-l shadow-2xl', widthClass)}>
        <div className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 sm:px-5">
          <h2 className="truncate text-[14px] font-semibold">{title}</h2>
          <div className="flex shrink-0 items-center gap-2">
            {headerExtra}
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-5">{children}</div>
      </aside>
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  action,
}: {
  icon: React.ReactNode
  title: string
  action?: React.ReactNode
}) {
  return (
    <div className="nx-card flex flex-col items-center justify-center rounded-xl px-6 py-14 text-center">
      <div className="mb-3 text-[var(--fg-muted)]">{icon}</div>
      <div className="text-[13.5px] font-medium text-[var(--fg-secondary)]">{title}</div>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function SkeletonBlock({ className }: { className?: string }) {
  return <div className={cn('nx-skeleton rounded-lg', className)} />
}

export function PasswordInput({
  className,
  wrapperClassName,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  wrapperClassName?: string
}) {
  const [visible, setVisible] = useState(false)
  return (
    <div className={cn('relative w-full', wrapperClassName)}>
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        className={cn(className, 'w-full pr-8')}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide secret' : 'Show secret'}
        className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-[var(--fg-muted)] transition hover:text-[var(--fg)]"
      >
        {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
    </div>
  )
}

export { HelpTip, TermTooltip } from './HelpTip'
