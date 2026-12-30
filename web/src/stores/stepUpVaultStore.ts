import { create } from 'zustand'

export const STEP_UP_IDLE_PRESETS_MIN = [5, 15, 30, 60] as const
const DEFAULT_TTL_MS = 15 * 60 * 1000 // 15 minutes default RAM-only sliding TTL
const TOUCH_THROTTLE_MS = 30 * 1000 // Avoid per-event store churn; extend at most once every 30s

export interface ExpiredStepUpContext {
  peerId: string
  nodeLabel: string
  ttlMs: number
}

/**
 * Computes effective idle TTL respecting an optional target node cap (stepUpIdleMinutes).
 */
export function resolveStepUpTTLMs(requestedMinutes: number, targetInfo?: unknown): number {
  const safeReq = Math.max(1, Math.min(240, Math.round(requestedMinutes || 15)))
  const nodeCapMin = Number((targetInfo as Record<string, unknown> | undefined)?.stepUpIdleMinutes || 0)
  const effectiveMin = nodeCapMin > 0 ? Math.min(safeReq, nodeCapMin) : safeReq
  return effectiveMin * 60 * 1000
}

interface StepUpVaultState {
  activePeerId: string | null
  activeNodeLabel: string
  /** Strictly in-memory RAM only; NEVER written to localStorage, sessionStorage, or cookies. */
  targetAuthHeader: string
  ttlMs: number
  expiresAt: number
  remainingSec: number
  /** Populated only on natural idle timeout so UI can offer calm inline re-unlock without jarring redirect. */
  expiredContext: ExpiredStepUpContext | null

  enterContext: (peerId: string, nodeLabel: string, targetAuthHeader: string, ttlMs?: number) => void
  touchTTL: () => void
  lock: () => void
  expire: () => void
  clearExpired: () => void
  tick: () => void
}

let countdownInterval: number | null = null
let lastTouchedAt = 0

function stopTimer() {
  if (countdownInterval !== null) {
    window.clearInterval(countdownInterval)
    countdownInterval = null
  }
}

export const useStepUpVaultStore = create<StepUpVaultState>((set, get) => ({
  activePeerId: null,
  activeNodeLabel: '',
  targetAuthHeader: '',
  ttlMs: DEFAULT_TTL_MS,
  expiresAt: 0,
  remainingSec: 0,
  expiredContext: null,

  enterContext: (peerId, nodeLabel, targetAuthHeader, ttlMs = DEFAULT_TTL_MS) => {
    stopTimer()
    const safeTtl = Math.max(60_000, ttlMs)
    const now = Date.now()
    lastTouchedAt = now
    const expiresAt = now + safeTtl
    set({
      activePeerId: peerId,
      activeNodeLabel: nodeLabel || peerId.slice(0, 12),
      targetAuthHeader: targetAuthHeader.trim(),
      ttlMs: safeTtl,
      expiresAt,
      remainingSec: Math.ceil(safeTtl / 1000),
      expiredContext: null,
    })
    countdownInterval = window.setInterval(() => {
      get().tick()
    }, 1000)
  },

  touchTTL: () => {
    const st = get()
    if (!st.activePeerId) return
    const now = Date.now()
    if (now - lastTouchedAt < TOUCH_THROTTLE_MS) return
    lastTouchedAt = now
    const expiresAt = now + st.ttlMs
    set({ expiresAt, remainingSec: Math.ceil(st.ttlMs / 1000) })
  },

  lock: () => {
    stopTimer()
    lastTouchedAt = 0
    set({
      activePeerId: null,
      activeNodeLabel: '',
      targetAuthHeader: '',
      ttlMs: DEFAULT_TTL_MS,
      expiresAt: 0,
      remainingSec: 0,
      expiredContext: null,
    })
  },

  expire: () => {
    stopTimer()
    lastTouchedAt = 0
    const st = get()
    set({
      activePeerId: null,
      activeNodeLabel: '',
      targetAuthHeader: '',
      ttlMs: DEFAULT_TTL_MS,
      expiresAt: 0,
      remainingSec: 0,
      expiredContext: st.activePeerId
        ? { peerId: st.activePeerId, nodeLabel: st.activeNodeLabel, ttlMs: st.ttlMs }
        : null,
    })
  },

  clearExpired: () => {
    set({ expiredContext: null })
  },

  tick: () => {
    const st = get()
    if (!st.activePeerId) {
      stopTimer()
      return
    }
    const left = Math.max(0, Math.ceil((st.expiresAt - Date.now()) / 1000))
    if (left <= 0) {
      get().expire()
    } else if (left !== st.remainingSec) {
      set({ remainingSec: left })
    }
  },
}))
