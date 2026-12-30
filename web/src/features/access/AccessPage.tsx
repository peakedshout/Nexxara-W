import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Activity, ArrowUpRight, Plus, QrCode, RefreshCw, Terminal } from 'lucide-react'
import QRCode from 'qrcode'
import { useNavigate } from 'react-router'
import { bffApi } from '../../api/client'
import { Badge, Button, CopyButton, EmptyState, PageHeader, stateTone } from '../../design-system/primitives'
import {
  buildEndpointShareURI,
  fetchAllIngressEndpoints,
  type IngressEndpoint,
} from '../../lib/ingressEndpoints'
import { summarizeStreamBadges } from '../../lib/xraySchemas'
import { useConnectionStore } from '../../stores/connectionStore'
import { useStepUpVaultStore } from '../../stores/stepUpVaultStore'
import { useUIStore } from '../../stores/uiStore'

export function AccessPage() {
  const navigate = useNavigate()
  const { lang, notify } = useUIStore()
  const zh = lang === 'zh'
  const { getClient, hasExtension, mode } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)

  const [displayHost, setDisplayHost] = useState(() => {
    const h = window.location.hostname
    return h && h !== '127.0.0.1' && h !== 'localhost' ? h : '127.0.0.1'
  })

  const [probes, setProbes] = useState<Record<string, { ok: boolean; ms: number }>>({})
  const [probingId, setProbingId] = useState<string | null>(null)
  const [qrModal, setQrModal] = useState<{ title: string; uri: string; dataUrl: string } | null>(null)

  const { data: endpoints = [], refetch, isFetching } = useQuery({
    queryKey: ['ingress-endpoints', activePeerId],
    queryFn: () => fetchAllIngressEndpoints(getClient(), { hasGraph: hasExtension('graph') }),
  })

  const buildURI = (ep: IngressEndpoint) => buildEndpointShareURI(ep, displayHost)

  const openQR = async (ep: IngressEndpoint) => {
    const uri = buildURI(ep)
    const dataUrl = await QRCode.toDataURL(uri, {
      width: 240,
      margin: 2,
      color: { dark: '#09090b', light: '#ffffff' },
    })
    setQrModal({ title: `${ep.protocol.toUpperCase()} · ${ep.tag}`, uri, dataUrl })
  }

  const testConnectivity = async (ep: IngressEndpoint) => {
    setProbingId(ep.id)
    try {
      const res = await bffApi.probeLocalPort('127.0.0.1', ep.port)
      setProbes((prev) => ({ ...prev, [ep.id]: { ok: res.reachable, ms: res.latencyMs } }))
      if (res.reachable) notify('ok', ep.tag, `${res.latencyMs.toFixed(1)} ms`)
      else notify('err', zh ? '端口未响应' : 'Port unreachable', res.error)
    } catch (err) {
      notify('err', zh ? '检测失败' : 'Probe failed', err instanceof Error ? err.message : String(err))
    } finally {
      setProbingId(null)
    }
  }

  const primaryMixed = endpoints.find((e) => e.protocol === 'mixed')
  const primarySocks = endpoints.find((e) => e.protocol === 'socks' || e.protocol === 'socks5') || primaryMixed
  const primaryHttp = endpoints.find((e) => e.protocol === 'http') || primaryMixed
  const fmtAuth = (ep?: IngressEndpoint) =>
    ep?.authUser ? `${encodeURIComponent(ep.authUser)}:${encodeURIComponent(ep.authPass || '')}@` : ''
  const shellCmd = [
    primaryHttp ? `export HTTP_PROXY="http://${fmtAuth(primaryHttp)}${displayHost}:${primaryHttp.port}"` : null,
    primaryHttp ? `export HTTPS_PROXY="http://${fmtAuth(primaryHttp)}${displayHost}:${primaryHttp.port}"` : null,
    primarySocks ? `export ALL_PROXY="socks5h://${fmtAuth(primarySocks)}${displayHost}:${primarySocks.port}"` : null,
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <div className="space-y-5">
      <PageHeader
        title={zh ? '客户端接入与分享' : 'Client Access & Share'}
        actions={
          <>
            <div className="flex items-center gap-1.5">
              <span className="nx-label">{zh ? '接入主机' : 'Host'}</span>
              <input
                type="text"
                value={displayHost}
                onChange={(e) => setDisplayHost(e.target.value)}
                className="nx-input nx-mono h-8 w-36 rounded-lg px-2.5 text-[12px]"
              />
            </div>
            <Button variant="secondary" onClick={() => void refetch()}>
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            </Button>
            <Button variant="primary" onClick={() => navigate('/instances')}>
              <Plus className="h-3.5 w-3.5" />
              {zh ? '在实例页新建入口' : 'Create in Instances'}
            </Button>
          </>
        }
      />

      <p className="text-[12px] text-[var(--fg-muted)]">
        {zh
          ? '汇总当前节点所有活跃入站端口，提供分享 URI、二维码与终端代理环境变量；如需新建或修改原生 Proxy / Forward / Xray 入口，请前往「实例」页。'
          : 'Lists active inbound endpoints on this node with share URIs, QR codes, and shell proxy exports. Create or edit native Proxy / Forward / Xray instances in the Instances page.'}
      </p>

      {endpoints.length === 0 ? (
        <EmptyState
          icon={<QrCode className="h-6 w-6" />}
          title={zh ? '当前节点暂无活跃客户端接入端口' : 'No active client ingress endpoints'}
          action={
            <Button variant="primary" onClick={() => navigate('/instances')}>
              <Plus className="h-3.5 w-3.5" />
              {zh ? '前往实例页创建' : 'Open Instances'}
            </Button>
          }
        />
      ) : (
        <div data-tour="access-endpoints" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {endpoints.map((ep) => {
            const uri = buildURI(ep)
            const probe = probes[ep.id]
            const badges = ep.engine === 'xray' ? summarizeStreamBadges(ep.spec) : []
            return (
              <div key={ep.id} className="nx-card nx-card-hover flex flex-col justify-between rounded-xl p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={stateTone(ep.status)} dot>{ep.protocol.toUpperCase()}</Badge>
                      <span className="truncate text-[13.5px] font-medium">{ep.tag}</span>
                      {ep.engine === 'proxy' && <Badge tone="ok" className="text-[10px]">PROXY</Badge>}
                      {ep.engine === 'forward' && <Badge tone="info" className="text-[10px]">L4</Badge>}
                      {ep.authUser && <Badge tone="neutral" className="text-[10px]">{zh ? '鉴权' : 'Auth'}</Badge>}
                      {badges.map((b) => (
                        <Badge key={b} tone="neutral" className="text-[10px]">{b}</Badge>
                      ))}
                    </div>
                    {probe && (
                      <Badge tone={probe.ok ? 'ok' : 'err'}>
                        {probe.ok ? `${probe.ms.toFixed(1)} ms` : zh ? '不可达' : 'Fail'}
                      </Badge>
                    )}
                  </div>

                  <div className="nx-subtle nx-mono mt-3 flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-[12px]">
                    <span className="truncate">
                      {displayHost}:{ep.port}
                      {ep.target ? ` → ${ep.target}` : ''}
                    </span>
                    {ep.instancePath && (
                      <button
                        type="button"
                        onClick={() => navigate(`/instances?path=${encodeURIComponent(ep.instancePath)}`)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 text-[10.5px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
                      >
                        {ep.instancePath.replace(/^service\//, '')}
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <div className="nx-mono mt-2 truncate text-[11px] text-[var(--fg-muted)]">{uri}</div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => void openQR(ep)}>
                      <QrCode className="h-3.5 w-3.5" />
                      {zh ? '二维码' : 'QR'}
                    </Button>
                    {mode === 'embedded' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={probingId === ep.id}
                        onClick={() => void testConnectivity(ep)}
                      >
                        <Activity className="h-3.5 w-3.5" />
                        {probingId === ep.id ? '...' : zh ? '端口探测' : 'Probe'}
                      </Button>
                    )}
                  </div>
                  <CopyButton text={uri} />
                </div>
              </div>
            )
          })}
        </div>
      )}

      {shellCmd && (
        <div className="nx-card rounded-xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-[13px] font-medium">
              <Terminal className="h-4 w-4 text-[var(--fg-muted)]" />
              <span>{zh ? '终端代理环境变量 (Shell Export)' : 'Shell Proxy Environment'}</span>
            </div>
            <CopyButton text={shellCmd} />
          </div>
          <pre className="nx-subtle nx-mono overflow-x-auto rounded-lg p-3.5 text-[12px] leading-relaxed text-[var(--fg-secondary)]">
            {shellCmd}
          </pre>
        </div>
      )}

      {/* QR Code Modal */}
      {qrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs" onClick={() => setQrModal(null)}>
          <div className="nx-card w-full max-w-sm rounded-2xl p-6 text-center shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="text-[14px] font-semibold">{qrModal.title}</div>
            <div className="mt-4 inline-flex rounded-xl bg-white p-3">
              <img src={qrModal.dataUrl} alt="QR Code" className="h-56 w-56" />
            </div>
            <div className="nx-subtle nx-mono mt-4 break-all rounded-lg p-2.5 text-left text-[11px] text-[var(--fg-secondary)]">
              {qrModal.uri}
            </div>
            <div className="mt-4 flex justify-center gap-2">
              <CopyButton text={qrModal.uri} />
              <Button size="sm" variant="primary" onClick={() => setQrModal(null)}>
                {zh ? '关闭' : 'Close'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
