import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { startFetchSSE } from '../api/sse'
import type { SSEEvent } from '../api/types'
import { useConnectionStore } from '../stores/connectionStore'
import { useSSEStore } from '../stores/sseStore'
import { useStepUpVaultStore } from '../stores/stepUpVaultStore'

/**
 * Manages the active fetch-SSE subscription for the connected target,
 * automatically downgrading to polite polling during Tier-2 synchronous cluster proxy sessions.
 */
export function SSEBridge() {
  const qc = useQueryClient()
  const { connected, mode, profileId, directBaseURL, token, getClient } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)
  const { setStatus, pushEvent, reset } = useSSEStore()

  useEffect(() => {
    reset()
    if (!connected) {
      setStatus('closed')
      return
    }

    // Tier-2 cluster proxy is synchronous RPC (501 STREAMING_NOT_SUPPORTED on /events).
    // Automatically downgrade to polite polling.
    if (activePeerId) {
      setStatus('degraded')
      const poll = () => {
        void qc.invalidateQueries({ queryKey: ['node-status'] })
        void qc.invalidateQueries({ queryKey: ['instances'] })
      }
      poll()
      const id = window.setInterval(poll, 6000)
      return () => window.clearInterval(id)
    }

    const client = getClient()
    const path = '/api/v1/events?topics=metrics,instance,graph,cluster'

    let lastInvalidate = 0

    const stop = startFetchSSE({
      client,
      path,
      onStatus: setStatus,
      onFrame: (frame) => {
        try {
          const ev = JSON.parse(frame.data) as SSEEvent
          pushEvent(ev)
          if (ev.type !== 'metrics') {
            const now = Date.now()
            if (now - lastInvalidate > 600) {
              lastInvalidate = now
              if (ev.type === 'instance') void qc.invalidateQueries({ queryKey: ['instances'] })
              if (ev.type === 'cluster') void qc.invalidateQueries({ queryKey: ['cluster'] })
              if (ev.type === 'graph') void qc.invalidateQueries({ queryKey: ['graph'] })
            }
          }
        } catch {
          // ignore keepalive frames
        }
      },
    })

    return () => {
      stop()
    }
  }, [connected, mode, profileId, directBaseURL, token, activePeerId, getClient, qc, setStatus, pushEvent, reset])

  return null
}
