import { describe, expect, it } from 'vitest'
import type { LogEntry } from '../api/types'
import {
  buildLogQueryString,
  extractLogComponents,
  filterLogEntriesClient,
  formatLogEntryText,
  maxLogSeq,
  mergeLogEntries,
  parseNDJSONChunk,
} from './logs'

const mkEntry = (overrides: Partial<LogEntry> = {}): LogEntry => ({
  seq: 1,
  time: '2026-12-27T12:00:00.123Z',
  level: 'INFO',
  component: 'cluster',
  msg: 'peer connected',
  attrs: { peerId: 'peer-1' },
  ...overrides,
})

describe('structured log helpers', () => {
  it('builds log query strings cleanly', () => {
    expect(buildLogQueryString()).toBe('')
    expect(
      buildLogQueryString({
        tail: 200,
        afterSeq: 42,
        level: 'warn',
        component: 'cluster',
        q: 'timeout',
        format: 'json',
        follow: true,
      }),
    ).toBe('?tail=200&afterSeq=42&level=warn&component=cluster&q=timeout&format=json&follow=true')
  })

  it('parses NDJSON chunks across split boundaries and falls back for plain lines', () => {
    const line1 = JSON.stringify(mkEntry({ seq: 10, level: 'WARN', msg: 'warn event' }))
    const line2 = JSON.stringify(mkEntry({ seq: 11, level: 'ERROR', msg: 'err event' }))
    const split = Math.floor(line2.length / 2)

    const p1 = parseNDJSONChunk('', `${line1}\n${line2.slice(0, split)}`)
    expect(p1.entries).toHaveLength(1)
    expect(p1.entries[0].seq).toBe(10)
    expect(p1.remainder).toBe(line2.slice(0, split))

    const p2 = parseNDJSONChunk(p1.remainder, `${line2.slice(split)}\nlegacy plain text\n`)
    expect(p2.entries).toHaveLength(2)
    expect(p2.entries[0].seq).toBe(11)
    expect(p2.entries[1].msg).toBe('legacy plain text')
    expect(p2.remainder).toBe('')
  })

  it('deduplicates merged entries by seq and respects ring capacity', () => {
    const prev = [mkEntry({ seq: 1 }), mkEntry({ seq: 2 })]
    const next = mergeLogEntries(prev, [mkEntry({ seq: 2 }), mkEntry({ seq: 3 }), mkEntry({ seq: 4 })], 3)
    expect(next.map((e) => e.seq)).toEqual([2, 3, 4])
    expect(maxLogSeq(next)).toBe(4)
  })

  it('filters entries by minimum level, component, and keyword across attrs', () => {
    const list = [
      mkEntry({ seq: 1, level: 'DEBUG', component: 'api', msg: 'trace' }),
      mkEntry({ seq: 2, level: 'INFO', component: 'cluster', msg: 'sync ok', attrs: { peerId: 'hk-1' } }),
      mkEntry({ seq: 3, level: 'WARN', component: 'cluster', msg: 'reconnecting', attrs: { code: 'W42' } }),
      mkEntry({ seq: 4, level: 'ERROR', component: 'xray', msg: 'dial failed' }),
    ]

    expect(filterLogEntriesClient(list, { level: 'warn' }).map((e) => e.seq)).toEqual([3, 4])
    expect(filterLogEntriesClient(list, { component: 'cluster' }).map((e) => e.seq)).toEqual([2, 3])
    expect(filterLogEntriesClient(list, { q: 'W42' }).map((e) => e.seq)).toEqual([3])
    expect(extractLogComponents(list)).toEqual(['cluster', 'api', 'xray'])
    expect(formatLogEntryText(list[2])).toContain('[cluster] reconnecting code=W42')
  })
})
