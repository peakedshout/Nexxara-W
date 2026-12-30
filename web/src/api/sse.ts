import type { NexxaraApiClient } from './client'

export interface ParsedSSEFrame {
  id?: string
  event: string
  data: string
}

export interface SSEStreamOptions {
  client: NexxaraApiClient
  path: string
  onFrame: (frame: ParsedSSEFrame) => void
  onStatus: (status: 'connecting' | 'live' | 'reconnecting' | 'degraded' | 'closed') => void
  onError?: (err: Error) => void
}

/**
 * Pure fetch-based SSE reader with Authorization header / HttpOnly cookie support.
 * Never passes Bearer tokens in URL query parameters (?token=).
 */
export function startFetchSSE(opts: SSEStreamOptions): () => void {
  let stopped = false
  let attempt = 0
  let controller: AbortController | null = null
  let timer: number | null = null

  const clearTimer = () => {
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
  }

  const scheduleReconnect = () => {
    if (stopped) return
    attempt++
    const baseMs = Math.min(15000, 1000 * Math.pow(2, Math.min(attempt - 1, 4)))
    const jitter = Math.floor(Math.random() * 400)
    opts.onStatus('reconnecting')
    timer = window.setTimeout(() => {
      void connect()
    }, baseMs + jitter)
  }

  const connect = async () => {
    if (stopped) return
    controller?.abort()
    controller = new AbortController()
    opts.onStatus(attempt === 0 ? 'connecting' : 'reconnecting')

    const url = opts.client.resolveApiPath(opts.path)
    const headers = opts.client.buildHeaders('GET', { Accept: 'text/event-stream' })

    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers,
        credentials: opts.client.cfg.mode === 'direct' ? 'omit' : 'same-origin',
        signal: controller.signal,
      })

      if (resp.status === 501) {
        opts.onStatus('degraded')
        return
      }
      if (!resp.ok || !resp.body) {
        throw new Error(`SSE HTTP ${resp.status}`)
      }

      attempt = 0
      opts.onStatus('live')

      const reader = resp.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (!stopped) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        let sepIdx = buffer.indexOf('\n\n')
        while (sepIdx !== -1) {
          const rawBlock = buffer.slice(0, sepIdx)
          buffer = buffer.slice(sepIdx + 2)
          const parsed = parseSSEBlock(rawBlock)
          if (parsed) {
            opts.onFrame(parsed)
          }
          sepIdx = buffer.indexOf('\n\n')
        }
      }
      if (!stopped) scheduleReconnect()
    } catch (err) {
      if (stopped || (err instanceof DOMException && err.name === 'AbortError')) {
        return
      }
      opts.onError?.(err instanceof Error ? err : new Error(String(err)))
      scheduleReconnect()
    }
  }

  const onVisibility = () => {
    if (!stopped && document.visibilityState === 'visible' && timer !== null) {
      clearTimer()
      attempt = 0
      void connect()
    }
  }
  const onUnload = () => {
    stopped = true
    clearTimer()
    controller?.abort()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', onUnload)
  window.addEventListener('beforeunload', onUnload)
  void connect()

  return () => {
    stopped = true
    clearTimer()
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onUnload)
    window.removeEventListener('beforeunload', onUnload)
    controller?.abort()
    opts.onStatus('closed')
  }
}

export function parseSSEBlock(block: string): ParsedSSEFrame | null {
  const lines = block.replace(/\r\n/g, '\n').split('\n')
  let event = 'message'
  let id: string | undefined
  const dataLines: string[] = []

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let val = colon === -1 ? '' : line.slice(colon + 1)
    if (val.startsWith(' ')) val = val.slice(1)
    if (field === 'event') event = val
    else if (field === 'id') id = val
    else if (field === 'data') dataLines.push(val)
  }
  if (dataLines.length === 0) return null
  return { id, event, data: dataLines.join('\n') }
}
