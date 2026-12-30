import type { Node } from '@xyflow/react'
import { Cable, ChevronRight, Globe, Shuffle } from 'lucide-react'
import type { MeshNodeSpec } from '../../api/types'
import { cn } from '../../lib/format'
import type { StarNodeData } from '../../lib/graphLayout'
import { ACCENTS, type Dimension } from './topologyModel'

export interface TopologyLeftRailProps {
  zh: boolean
  dim: Dimension
  instanceEngine?: string
  isL4Planner: boolean
  nodes: Node<StarNodeData>[]
  services: string[]
  selectedNodeId: string | null
  nodeDisplayLabel: (n: Node<StarNodeData>) => string
  onFocusNode: (nodeId: string) => void
  onNodeDoubleClick: (n: Node<StarNodeData>) => void
  onAddClusterNode: (role: MeshNodeSpec['role']) => void
  onApplyMeshPreset: (preset: 'direct' | 'chain' | 'multi_exit') => void
  onDrillServiceL2: (servicePath: string) => void
  onOpenAddExternal: () => void
  onAddL2Component: (kind: 'inbound' | 'outbound' | 'transport' | 'router', protoOrType: string) => void
}

export function TopologyLeftRail({
  zh,
  dim,
  instanceEngine,
  isL4Planner,
  nodes,
  services,
  selectedNodeId,
  nodeDisplayLabel,
  onFocusNode,
  onNodeDoubleClick,
  onAddClusterNode,
  onApplyMeshPreset,
  onDrillServiceL2,
  onOpenAddExternal,
  onAddL2Component,
}: TopologyLeftRailProps) {
  return (
    <div
      data-tour="topo-palette"
      className="nx-card order-2 flex max-h-64 min-h-0 flex-col gap-3 overflow-auto rounded-xl p-3 lg:order-1 lg:col-span-2 lg:max-h-none"
    >
      {dim === 'L4' && (
        <>
          <div className="space-y-1">
            <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-[var(--fg-muted)]">
              <span>{zh ? `集群节点 (${nodes.length})` : `Nodes (${nodes.length})`}</span>
              {!isL4Planner && (
                <span className="nx-mono text-[10px] font-normal text-emerald-500 dark:text-emerald-400">LIVE</span>
              )}
            </div>
            {nodes.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => onFocusNode(n.id)}
                onDoubleClick={() => onNodeDoubleClick(n)}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition',
                  selectedNodeId === n.id
                    ? 'bg-[var(--elevated)] font-medium text-[var(--fg)]'
                    : 'text-[var(--fg-secondary)] hover:bg-[var(--elevated)]/60',
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      n.data.status === 'online' || n.data.status === 'ready' ? 'bg-emerald-400' : 'bg-zinc-500',
                    )}
                  />
                  <span className="nx-mono truncate">{nodeDisplayLabel(n)}</span>
                </span>
                {n.data.drillTarget && <ChevronRight className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />}
              </button>
            ))}
          </div>

          {isL4Planner && (
            <>
              <div className="space-y-1.5 border-t border-[var(--border)] pt-2.5">
                <div className="px-1 text-[11px] font-semibold text-[var(--fg-muted)]">
                  {zh ? '添加规划节点' : 'Add Draft Node'}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['entry', 'transit', 'egress', 'gateway'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => onAddClusterNode(r)}
                      className="nx-subtle cursor-pointer rounded-lg px-2 py-1.5 text-center text-[11.5px] font-medium hover:border-[var(--border-strong)]"
                    >
                      + {ACCENTS[r][zh ? 'zh' : 'en']}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1 border-t border-[var(--border)] pt-2.5">
                <div className="px-1 text-[11px] font-semibold text-[var(--fg-muted)]">
                  {zh ? '组网模板' : 'Templates'}
                </div>
                {([
                  ['direct', zh ? '双节点直连' : 'Direct Pair'],
                  ['chain', zh ? '三跳中转' : '3-Hop Chain'],
                  ['multi_exit', zh ? '多出口网关' : 'Multi-Exit'],
                ] as const).map(([k, title]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => onApplyMeshPreset(k)}
                    className="nx-subtle w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-[11.5px] font-medium hover:border-[var(--border-strong)]"
                  >
                    {title}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {dim === 'L3' && (
        <>
          <div className="space-y-1">
            <div className="px-1 text-[11px] font-semibold text-[var(--fg-muted)]">
              {zh ? `本地实例 (${services.length})` : `Instances (${services.length})`}
            </div>
            {services.map((p) => {
              const targetNodeId = nodes.find((n) => n.data.instancePath === p || n.id === p)?.id || p
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => onFocusNode(targetNodeId)}
                  onDoubleClick={() => onDrillServiceL2(p)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] transition',
                    selectedNodeId === targetNodeId
                      ? 'bg-[var(--elevated)] font-medium text-[var(--fg)]'
                      : 'text-[var(--fg-secondary)] hover:bg-[var(--elevated)]/60',
                  )}
                >
                  <span className="nx-mono truncate">{p.replace(/^service\//, '').replace(/\.yaml$/, '')}</span>
                  <ChevronRight className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
                </button>
              )
            })}
          </div>
          <div className="space-y-1.5 border-t border-[var(--border)] pt-2.5">
            <div className="px-1 text-[11px] font-semibold text-[var(--fg-muted)]">{zh ? '外部参照' : 'External'}</div>
            <button
              type="button"
              onClick={onOpenAddExternal}
              className="nx-subtle flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium hover:border-amber-500/50"
            >
              <Globe className="h-3.5 w-3.5 text-amber-400" />
              <span>{zh ? '添加外部实例' : 'Add External'}</span>
            </button>
          </div>
        </>
      )}

      {dim === 'L2' && (
        <>
          <div>
            <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> {zh ? '入站' : 'Inbound'}
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {(instanceEngine === 'proxy'
                ? ([
                    ['mixed', 'MIXED'],
                    ['socks5', 'SOCKS5'],
                    ['http', 'HTTP'],
                    ['cluster', zh ? '集群出口' : 'Cluster'],
                    ['transport', zh ? '传输隧道' : 'Transport'],
                  ] as const)
                : instanceEngine === 'forward'
                  ? ([
                      ['listen', zh ? '本地监听' : 'Listen'],
                      ['cluster', zh ? '集群端点' : 'Cluster'],
                      ['transport', zh ? '传输隧道' : 'Transport'],
                    ] as const)
                  : ([
                      ['vless', 'VLESS'],
                      ['vmess', 'VMESS'],
                      ['trojan', 'TROJAN'],
                      ['shadowsocks', 'SS2022'],
                      ['socks', 'SOCKS'],
                      ['http', 'HTTP'],
                    ] as const)
              ).map(([p, label]) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onAddL2Component('inbound', p)}
                  className="nx-subtle cursor-pointer rounded-lg px-2 py-1.5 text-center text-[11.5px] font-medium hover:border-emerald-500/50"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-[var(--border)] pt-2.5">
            <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-amber-400">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> {zh ? '路由' : 'Routing'}
            </div>
            <button
              type="button"
              onClick={() => onAddL2Component('router', 'router')}
              className="nx-subtle mt-1.5 flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] font-medium hover:border-amber-500/50"
            >
              <Shuffle className="h-3 w-3 shrink-0 text-amber-400" />
              <span>+ {zh ? '路由器 (Router)' : 'Router'}</span>
            </button>
          </div>
          <div className="border-t border-[var(--border)] pt-2.5">
            <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-violet-400">
              <span className="h-1.5 w-1.5 rounded-full bg-violet-400" /> {zh ? '出站' : 'Outbound'}
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {(instanceEngine === 'proxy'
                ? ([
                    ['direct', zh ? '直连' : 'Direct'],
                    ['block', zh ? '拦截' : 'Block'],
                    ['cluster', zh ? '集群出口' : 'Cluster'],
                    ['transport', zh ? '传输后端' : 'Transport'],
                  ] as const)
                : instanceEngine === 'forward'
                  ? ([
                      ['direct', zh ? '直连' : 'Direct'],
                      ['cluster', zh ? '集群目标' : 'Cluster'],
                      ['transport', zh ? '传输后端' : 'Transport'],
                    ] as const)
                  : ([
                      ['freedom', zh ? '直连' : 'Direct'],
                      ['blackhole', zh ? '拦截' : 'Block'],
                      ['vless', 'VLESS'],
                      ['vmess', 'VMess'],
                      ['trojan', 'Trojan'],
                      ['shadowsocks', 'SS2022'],
                    ] as const)
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onAddL2Component('outbound', key)}
                  className="nx-subtle cursor-pointer rounded-lg px-2 py-1.5 text-center text-[11.5px] font-medium hover:border-violet-500/50"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-[var(--border)] pt-2.5">
            <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-cyan-400">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" /> {zh ? '隧道' : 'Tunnel'}
            </div>
            <div className="mt-1.5 space-y-1">
              {([
                ['nxrpc_forward', zh ? 'nxrpc 正向' : 'nxrpc Forward'],
                ['nxrpc_reverse_server', zh ? 'nxrpc 反向服务端' : 'nxrpc Rev Srv'],
                ['nxrpc_reverse_client', zh ? 'nxrpc 反向客户端' : 'nxrpc Rev Cli'],
                ['ssh_forward', zh ? 'SSH 正向隧道' : 'SSH Forward'],
                ['ssh_reverse_server', zh ? 'SSH 反向服务端' : 'SSH Rev Srv'],
                ['ssh_reverse_client', zh ? 'SSH 反向客户端' : 'SSH Rev Cli'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onAddL2Component('transport', key)}
                  className="nx-subtle flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] font-medium hover:border-cyan-500/50"
                >
                  <Cable className="h-3 w-3 shrink-0 text-cyan-400" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
