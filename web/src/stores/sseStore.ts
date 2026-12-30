import { create } from 'zustand'
import type { MetricsSnapshot, SSEEvent } from '../api/types'

export type SSEStatus = 'connecting' | 'live' | 'reconnecting' | 'degraded' | 'closed'

export interface TelemetryPoint {
  tsSec: number
  inBps: number
  outBps: number
  goroutines: number
  memMB: number
}

interface SSEState {
  status: SSEStatus
  latestMetrics: MetricsSnapshot | null
  history: TelemetryPoint[]
  recentEvents: SSEEvent[]

  setStatus: (status: SSEStatus) => void
  pushEvent: (ev: SSEEvent) => void
  reset: () => void
}

const MAX_POINTS = 180 // 3 minutes at 1s interval
const MAX_EVENTS = 80

export const useSSEStore = create<SSEState>((set) => ({
  status: 'closed',
  latestMetrics: null,
  history: [],
  recentEvents: [],

  setStatus: (status) => set({ status }),

  pushEvent: (ev) =>
    set((s) => {
      const recentEvents = [ev, ...s.recentEvents].slice(0, MAX_EVENTS)
      if (ev.type === 'metrics' && ev.data && typeof ev.data === 'object') {
        const snap = ev.data as MetricsSnapshot
        let inBps = 0
        let outBps = 0
        for (const inst of snap.instances || []) {
          inBps += (inst.inReadBps || 0) + (inst.inWriteBps || 0)
          outBps += (inst.outReadBps || 0) + (inst.outWriteBps || 0)
        }
        const tsSec = Math.floor((snap.timestamp ? Date.parse(snap.timestamp) : Date.now()) / 1000)
        const point: TelemetryPoint = {
          tsSec,
          inBps,
          outBps,
          goroutines: snap.goroutines || 0,
          memMB: Number(((snap.memAlloc || 0) / (1024 * 1024)).toFixed(2)),
        }
        return {
          latestMetrics: snap,
          history: [...s.history.slice(-(MAX_POINTS - 1)), point],
          recentEvents,
        }
      }
      return { recentEvents }
    }),

  reset: () =>
    set({
      status: 'closed',
      latestMetrics: null,
      history: [],
      recentEvents: [],
    }),
}))
