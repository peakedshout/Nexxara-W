import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Box, Server } from 'lucide-react'
import { useSearchParams } from 'react-router'
import type { LogLevelFilter } from '../../api/types'
import { StructuredLogViewer, type LogSourceSpec } from '../../components/StructuredLogViewer'
import { PageHeader } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import { useIsZh } from '../../lib/i18n'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'

const VALID_LEVELS = new Set<LogLevelFilter>(['', 'debug', 'info', 'warn', 'log', 'error', 'fatal'])

export function LogsPage() {
  const zh = useIsZh()
  const [searchParams, setSearchParams] = useSearchParams()
  const { getClient } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const rawSource = searchParams.get('source') || 'node'
  const rawLevel = (searchParams.get('level') || '').toLowerCase() as LogLevelFilter
  const initialLevel: LogLevelFilter = VALID_LEVELS.has(rawLevel) ? rawLevel : ''

  const { data: instances = [] } = useQuery({
    queryKey: ['instances', activePeerId],
    queryFn: () => getClient(activePeerId).instances().catch(() => []),
    refetchInterval: 10000,
  })

  const instanceOptions = useMemo(
    () =>
      instances
        .map((u) => ({
          path: u.path,
          name: u.path.replace(/^service\//, '').replace(/\.(yaml|yml|json)$/i, '') || u.id,
          state: u.state,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [instances],
  )

  const sourceSpec: LogSourceSpec = useMemo(() => {
    if (rawSource === 'node' || !rawSource.trim()) return { kind: 'node' }
    return { kind: 'instance', path: rawSource }
  }, [rawSource])

  const selectSource = (next: string) => {
    const sp = new URLSearchParams(searchParams)
    if (next === 'node') sp.delete('source')
    else sp.set('source', next)
    setSearchParams(sp, { replace: true })
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 lg:min-h-[600px]">
      <PageHeader
        title={zh ? '结构化运行日志' : 'Structured Logs'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="nx-subtle inline-flex items-center rounded-lg p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => selectSource('node')}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition',
                  sourceSpec.kind === 'node'
                    ? 'bg-[var(--surface)] text-[var(--fg)] shadow-xs'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                )}
              >
                <Server className="h-3.5 w-3.5" />
                {zh ? '节点主日志' : 'Node Logs'}
              </button>
              {instanceOptions.length > 0 && (
                <div className="inline-flex items-center gap-1 pl-1">
                  <Box className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                  <select
                    value={sourceSpec.kind === 'instance' ? sourceSpec.path : ''}
                    onChange={(e) => selectSource(e.target.value || 'node')}
                    className={cn(
                      'nx-mono cursor-pointer rounded-md bg-transparent py-1 pr-2 pl-0.5 text-[12px] outline-none',
                      sourceSpec.kind === 'instance' ? 'font-medium text-[var(--fg)]' : 'text-[var(--fg-muted)]',
                    )}
                  >
                    <option value="">{zh ? '切换实例日志…' : 'Instance logs…'}</option>
                    {instanceOptions.map((it) => (
                      <option key={it.path} value={it.path}>
                        {it.name} ({it.state})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        }
      />

      <StructuredLogViewer source={sourceSpec} zh={zh} initialLevel={initialLevel} />
    </div>
  )
}
