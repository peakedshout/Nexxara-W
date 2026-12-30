import { Globe2, ShieldCheck } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { PageHeader } from '../../design-system/primitives'
import { cn } from '../../lib/format'
import { useUIStore } from '../../stores/uiStore'
import { GeoAssetsPanel } from '../instances/GeoAssetsPanel'
import { XrayCertAssetsPanel } from '../instances/XrayCertAssetsPanel'

type AssetTab = 'geo' | 'certs'

export function AssetsPage() {
  const { lang } = useUIStore()
  const zh = lang === 'zh'
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const tab: AssetTab = rawTab === 'certs' ? 'certs' : 'geo'

  const selectTab = (next: AssetTab) => {
    if (next === 'geo') setSearchParams({}, { replace: true })
    else setSearchParams({ tab: next }, { replace: true })
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <PageHeader title={zh ? '节点资产' : 'Node Assets'} />
        <p className="text-[12px] text-[var(--fg-muted)]">
          {zh
            ? '管理当前节点工作区共享的 Geo 路由数据（geodata/）与 TLS 证书密钥（certs/），以及控制端统一 Geo 缓存与分片分发。'
            : 'Manage workspace-shared Geo routing data (geodata/), TLS certificates & keys (certs/), and control-plane Geo cache distribution.'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] pb-3">
        {(
          [
            ['geo', zh ? 'Geo 路由数据 (geoip / geosite)' : 'Geo Routing Data', <Globe2 key="g" className="h-3.5 w-3.5" />],
            ['certs', zh ? 'TLS 证书与密钥' : 'TLS Certs & Keys', <ShieldCheck key="c" className="h-3.5 w-3.5" />],
          ] as const
        ).map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => selectTab(id)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium transition',
              tab === id
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--subtle)] text-[var(--fg-secondary)] hover:text-[var(--fg)]',
            )}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>

      <div className="nx-card rounded-xl p-5">
        {tab === 'geo' ? <GeoAssetsPanel zh={zh} /> : <XrayCertAssetsPanel zh={zh} />}
      </div>
    </div>
  )
}
