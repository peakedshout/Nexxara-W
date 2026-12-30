import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HelpCircle } from 'lucide-react'
import { cn } from '../lib/format'
import { GLOSSARY, type GlossaryEntry, type GlossaryKey } from '../lib/glossary'
import { useUIStore } from '../stores/uiStore'

interface PopoverCoords {
  top: number
  left: number
}

function usePortalTooltip() {
  const triggerRef = useRef<HTMLElement | null>(null)
  const bubbleRef = useRef<HTMLDivElement | null>(null)
  const openTimer = useRef<number | null>(null)
  const closeTimer = useRef<number | null>(null)

  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [positioned, setPositioned] = useState(false)
  const [coords, setCoords] = useState<PopoverCoords>({ top: 0, left: 0 })

  const clearTimers = useCallback(() => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }, [])

  const scheduleOpen = useCallback(() => {
    clearTimers()
    if (open) return
    openTimer.current = window.setTimeout(() => {
      setOpen(true)
    }, 200)
  }, [clearTimers, open])

  const scheduleClose = useCallback(() => {
    clearTimers()
    if (pinned) return
    closeTimer.current = window.setTimeout(() => {
      setOpen(false)
      setPositioned(false)
    }, 150)
  }, [clearTimers, pinned])

  const togglePin = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      clearTimers()
      if (pinned && open) {
        setPinned(false)
        setOpen(false)
        setPositioned(false)
      } else {
        setPinned(true)
        setOpen(true)
      }
    },
    [clearTimers, open, pinned],
  )

  const dismiss = useCallback(() => {
    clearTimers()
    setPinned(false)
    setOpen(false)
    setPositioned(false)
  }, [clearTimers])

  const updatePosition = useCallback(() => {
    const el = triggerRef.current
    const pop = bubbleRef.current
    if (!el || !pop) return

    const rect = el.getBoundingClientRect()
    const bubbleW = pop.offsetWidth
    const bubbleH = pop.offsetHeight
    if (bubbleW === 0 || bubbleH === 0) return

    const margin = 10
    const gap = 8

    const spaceAbove = rect.top
    const spaceBelow = window.innerHeight - rect.bottom
    const placeTop = spaceAbove >= bubbleH + gap + margin || spaceAbove >= spaceBelow

    const rawLeft = rect.left + rect.width / 2 - bubbleW / 2
    const nextLeft = Math.round(Math.max(margin, Math.min(window.innerWidth - bubbleW - margin, rawLeft)))
    const nextTop = Math.round(
      placeTop
        ? Math.max(margin, rect.top - bubbleH - gap)
        : Math.min(window.innerHeight - bubbleH - margin, rect.bottom + gap),
    )

    setCoords((prev) =>
      Math.abs(prev.top - nextTop) > 0.5 || Math.abs(prev.left - nextLeft) > 0.5
        ? { top: nextTop, left: nextLeft }
        : prev,
    )
    setPositioned(true)
  }, [])

  // Measure synchronously before paint so the popover appears directly in its final pixel position (zero jump/jitter).
  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) return
    const onScrollOrResize = () => updatePosition()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (triggerRef.current?.contains(target) || bubbleRef.current?.contains(target)) return
      dismiss()
    }
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open, dismiss, updatePosition])

  useEffect(() => clearTimers, [clearTimers])

  return {
    triggerRef,
    bubbleRef,
    open,
    pinned,
    positioned,
    coords,
    scheduleOpen,
    scheduleClose,
    togglePin,
    clearTimers,
  }
}

function TooltipPortal({
  entry,
  bubbleRef,
  coords,
  positioned,
  onMouseEnter,
  onMouseLeave,
}: {
  entry: GlossaryEntry
  bubbleRef: React.RefObject<HTMLDivElement | null>
  coords: PopoverCoords
  positioned: boolean
  onMouseEnter: () => void
  onMouseLeave: () => void
}) {
  const lang = useUIStore((s) => s.lang)
  const zh = lang === 'zh'

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={bubbleRef}
      role="tooltip"
      data-testid="nx-helptip-popover"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        top: coords.top,
        left: coords.left,
        opacity: positioned ? 1 : 0,
        pointerEvents: positioned ? 'auto' : 'none',
      }}
      className={cn(
        'fixed z-[90] w-[276px] max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2.5 text-left shadow-xl transition-opacity duration-100',
      )}
    >
      <div className="text-[11.5px] font-semibold tracking-[-0.01em] text-[var(--fg)]">
        {zh ? entry.title.zh : entry.title.en}
      </div>
      <p className="mt-1 text-[11px] leading-[1.55] font-normal text-[var(--fg-secondary)]">
        {zh ? entry.summary.zh : entry.summary.en}
      </p>
      {entry.example && (
        <div className="nx-mono mt-1.5 rounded-md border border-[var(--border)] bg-[var(--subtle)] px-2 py-1 text-[10.5px] text-[var(--fg)]">
          {zh ? entry.example.zh : entry.example.en}
        </div>
      )}
    </div>,
    document.body,
  )
}

/**
 * Minimalist `?` icon trigger for explaining domain/protocol terms on hover (200ms) or click-to-pin.
 * Uses a document.body portal with synchronous pre-paint measurement and viewport clamping (zero jitter).
 */
export function HelpTip({
  term,
  className,
  size = 'sm',
}: {
  term: GlossaryKey
  className?: string
  size?: 'xs' | 'sm'
}) {
  const entry = GLOSSARY[term]
  const { triggerRef, bubbleRef, open, pinned, positioned, coords, scheduleOpen, scheduleClose, togglePin, clearTimers } =
    usePortalTooltip()

  return (
    <>
      <button
        ref={triggerRef as React.RefObject<HTMLButtonElement>}
        type="button"
        aria-label={entry.title.en}
        aria-expanded={open}
        data-helptip-term={term}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocus={scheduleOpen}
        onBlur={scheduleClose}
        onClick={togglePin}
        className={cn(
          'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full align-middle text-[var(--fg-muted)] transition-colors hover:text-[var(--fg)] focus:outline-none',
          pinned && 'text-[var(--fg)]',
          size === 'xs' ? 'h-3.5 w-3.5' : 'h-4 w-4',
          className,
        )}
      >
        <HelpCircle className={size === 'xs' ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
      </button>
      {open && (
        <TooltipPortal
          entry={entry}
          bubbleRef={bubbleRef}
          coords={coords}
          positioned={positioned}
          onMouseEnter={clearTimers}
          onMouseLeave={scheduleClose}
        />
      )}
    </>
  )
}

/**
 * Lightweight hover tooltip wrapper for compact badges/chips (e.g., outbound_only, seed, leaf, hop)
 * without adding extra `?` icon clutter inside dense topology cards or tables.
 */
export function TermTooltip({
  term,
  children,
  className,
}: {
  term: GlossaryKey
  children: React.ReactNode
  className?: string
}) {
  const entry = GLOSSARY[term]
  const { triggerRef, bubbleRef, open, positioned, coords, scheduleOpen, scheduleClose, clearTimers } = usePortalTooltip()

  return (
    <>
      <span
        ref={triggerRef as React.RefObject<HTMLSpanElement>}
        data-helptip-term={term}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        className={cn('inline-flex items-center', className)}
      >
        {children}
      </span>
      {open && (
        <TooltipPortal
          entry={entry}
          bubbleRef={bubbleRef}
          coords={coords}
          positioned={positioned}
          onMouseEnter={clearTimers}
          onMouseLeave={scheduleClose}
        />
      )}
    </>
  )
}
