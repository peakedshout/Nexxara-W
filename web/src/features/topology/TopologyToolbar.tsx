import type { Node } from '@xyflow/react'
import { Code2, Globe, Play, Plus, Redo2, RefreshCw, Search, Shuffle, Trash2, Undo2 } from 'lucide-react'
import { Badge, Button, HelpTip } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import type { LayoutAlgorithm, StarNodeData } from '../../lib/graphLayout'
import { getAccent, type Dimension } from './topologyModel'

export interface TopologyToolbarProps {
  zh: boolean
  dim: Dimension
  algo: LayoutAlgorithm
  services: string[]
  selectedService: string
  searchQuery: string
  searchOpen: boolean
  searchMatches: Node<StarNodeData>[]
  isL4Planner: boolean
  includeLeaves: boolean
  isGraphDirty: boolean
  canUndo: boolean
  canRedo: boolean
  canDeleteSelected: boolean
  nodeDisplayLabel: (n: Node<StarNodeData>) => string
  onSwitchDimension: (d: Dimension) => void
  onSwitchService: (svc: string) => void
  onSearchQueryChange: (q: string) => void
  onSearchOpenChange: (open: boolean) => void
  onFocusNode: (nodeId: string) => void
  onApplyAlgorithm: (a: LayoutAlgorithm) => void
  onUndo: () => void
  onRedo: () => void
  onDiscard: () => void
  onDeleteSelected: () => void
  onRefresh: () => void
  onToggleLeaves: () => void
  onTogglePlanner: () => void
  onCompileMesh: () => void
  onOpenCreateInstance: () => void
  onPreviewL2: () => void
  onApplyL2: () => void
}

export function TopologyToolbar({
  zh,
  dim,
  algo,
  services,
  selectedService,
  searchQuery,
  searchOpen,
  searchMatches,
  isL4Planner,
  includeLeaves,
  isGraphDirty,
  canUndo,
  canRedo,
  canDeleteSelected,
  nodeDisplayLabel,
  onSwitchDimension,
  onSwitchService,
  onSearchQueryChange,
  onSearchOpenChange,
  onFocusNode,
  onApplyAlgorithm,
  onUndo,
  onRedo,
  onDiscard,
  onDeleteSelected,
  onRefresh,
  onToggleLeaves,
  onTogglePlanner,
  onCompileMesh,
  onOpenCreateInstance,
  onPreviewL2,
  onApplyL2,
}: TopologyToolbarProps) {
  return (
    <div className="nx-card flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2">
      {/* Left: View Scale Switcher + Service Selector + Quick Node Search */}
      <div className="flex flex-wrap items-center gap-2">
        <div data-tour="topo-modes" className="nx-subtle inline-flex items-center rounded-lg p-0.5 text-[12px]">
          {([
            ['L4', zh ? '集群' : 'Cluster'],
            ['L3', zh ? '多实例' : 'Instances'],
            ['L2', zh ? '单实例' : 'Instance'],
          ] as const).map(([d, label]) => (
            <button
              key={d}
              type="button"
              onClick={() => onSwitchDimension(d)}
              className={cn(
                'cursor-pointer rounded-md px-3 py-1 font-medium transition',
                dim === d ? 'bg-[var(--surface)] text-[var(--fg)] shadow-xs' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <HelpTip term={dim === 'L4' ? 'topo_l4' : dim === 'L3' ? 'topo_l3' : 'topo_l2'} size="xs" />

        {dim === 'L2' && services.length > 0 && (
          <select
            value={selectedService}
            onChange={(e) => onSwitchService(e.target.value)}
            className="nx-input nx-mono h-7 rounded-lg px-2.5 text-[12px]"
          >
            {services.map((p) => (
              <option key={p} value={p}>
                {p.replace(/^service\//, '')}
              </option>
            ))}
          </select>
        )}

        {/* Quick Node Search & Focus */}
        <div className="relative">
          <div className="nx-input flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11.5px]">
            <Search className="h-3 w-3 text-[var(--fg-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => onSearchOpenChange(true)}
              onBlur={() => window.setTimeout(() => onSearchOpenChange(false), 160)}
              onChange={(e) => {
                onSearchQueryChange(e.target.value)
                onSearchOpenChange(true)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchMatches[0]) {
                  onFocusNode(searchMatches[0].id)
                  onSearchQueryChange('')
                  onSearchOpenChange(false)
                }
              }}
              placeholder={zh ? '定位节点...' : 'Find node...'}
              className="w-24 bg-transparent text-[11.5px] transition-all outline-none placeholder:text-[var(--fg-muted)] focus:w-36"
            />
          </div>
          {searchOpen && searchMatches.length > 0 && (
            <div className="nx-card absolute left-0 z-40 mt-1 w-56 overflow-hidden rounded-xl p-1 shadow-xl">
              {searchMatches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    onFocusNode(m.id)
                    onSearchQueryChange('')
                    onSearchOpenChange(false)
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] hover:bg-[var(--elevated)]"
                >
                  <span className="nx-mono truncate font-medium">{nodeDisplayLabel(m)}</span>
                  <span className="shrink-0 text-[10px] text-[var(--fg-muted)]">
                    {getAccent(m.data.kind, m.data.spec)[zh ? 'zh' : 'en']}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Layout Switcher + Undo/Redo + Context Actions */}
      <div data-tour="topo-apply" className="flex flex-wrap items-center gap-1.5">
        <div className="nx-subtle inline-flex items-center rounded-lg p-0.5 text-[11.5px]">
          {([
            ['layered-lr', zh ? '横向' : 'LR'],
            ['layered-tb', zh ? '纵向' : 'TB'],
            ['radial', zh ? '放射' : 'Radial'],
            ['force', zh ? '力导向' : 'Force'],
          ] as const).map(([a, label]) => (
            <button
              key={a}
              type="button"
              onClick={() => onApplyAlgorithm(a)}
              className={cn(
                'cursor-pointer rounded-md px-2.5 py-1 transition',
                algo === a ? 'bg-[var(--surface)] font-medium text-[var(--fg)] shadow-xs' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {(dim === 'L2' || isL4Planner) && (
          <div className="inline-flex items-center gap-1">
            <Button size="sm" variant="secondary" disabled={!canUndo} onClick={onUndo} title={zh ? '撤销 (Ctrl+Z)' : 'Undo (Ctrl+Z)'}>
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="secondary" disabled={!canRedo} onClick={onRedo} title={zh ? '重做 (Ctrl+Shift+Z)' : 'Redo (Ctrl+Shift+Z)'}>
              <Redo2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}

        {isGraphDirty && (dim === 'L2' || isL4Planner) && (
          <>
            <Badge tone="warn" dot>
              {zh ? '未保存' : 'Modified'}
            </Badge>
            <Button size="sm" variant="secondary" onClick={onDiscard} title={zh ? '放弃画布更改' : 'Discard changes'}>
              {zh ? '放弃更改' : 'Discard'}
            </Button>
          </>
        )}

        {canDeleteSelected && (
          <Button size="sm" variant="danger" onClick={onDeleteSelected} title={zh ? '删除选中' : 'Delete'}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}

        <Button size="sm" variant="secondary" onClick={onRefresh} title={zh ? '刷新' : 'Refresh'}>
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>

        {dim === 'L4' && (
          <>
            {!isL4Planner && (
              <Button
                size="sm"
                variant={includeLeaves ? 'primary' : 'secondary'}
                onClick={onToggleLeaves}
                title={zh ? '在集群图中显示本机挂靠的在线叶端' : 'Show attached leaf peers on cluster graph'}
              >
                <Globe className="h-3.5 w-3.5" /> {zh ? '叶端' : 'Leaves'}
              </Button>
            )}
            <Button
              size="sm"
              variant={isL4Planner ? 'primary' : 'secondary'}
              onClick={onTogglePlanner}
              title={zh ? '切换离线 Mesh 组网编排模式（仅用于编译配置包，不影响运行态）' : 'Toggle offline Mesh Planner mode'}
            >
              <Shuffle className="h-3.5 w-3.5" /> {isL4Planner ? (zh ? '退出编排' : 'Exit Planner') : zh ? '离线编排' : 'Mesh Planner'}
            </Button>
            {isL4Planner && (
              <Button size="sm" variant="primary" onClick={onCompileMesh}>
                <Play className="h-3.5 w-3.5" /> {zh ? '生成配置包' : 'Compile Bundle'}
              </Button>
            )}
          </>
        )}

        {dim === 'L3' && (
          <Button size="sm" variant="primary" onClick={onOpenCreateInstance}>
            <Plus className="h-3.5 w-3.5" /> {zh ? '新建实例' : 'New Instance'}
          </Button>
        )}

        {dim === 'L2' && selectedService && (
          <>
            <Button size="sm" variant="secondary" onClick={onPreviewL2}>
              <Code2 className="h-3.5 w-3.5" /> YAML
            </Button>
            <Button size="sm" variant="primary" onClick={onApplyL2}>
              <Play className="h-3.5 w-3.5" /> {zh ? '应用' : 'Apply'}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
