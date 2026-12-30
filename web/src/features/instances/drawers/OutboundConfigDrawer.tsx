import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { AlertTriangle, Link2, Sparkles } from "lucide-react"
import type { ClusterTransportPolicy } from "../../../api/types"
import { TransportPolicyFields } from "../../../components/TransportPolicyFields"
import { Button, CopyButton, Drawer, HelpTip } from "../../../design-system/primitives"
import {
  defaultOutboundByProtocol,
  genUUID,
  parseShareURIToOutbound,
  SOCKOPT_DOMAIN_STRATEGIES,
  SS_METHODS,
  STREAM_NETWORKS,
  UTLS_FINGERPRINTS,
  VLESS_FLOWS,
  VMESS_SECURITIES,
  type AnyObj,
} from "../../../lib/xraySchemas"
import { useConnectionStore } from "../../../stores/connectionStore"
import { useStepUpVaultStore } from "../../../stores/stepUpVaultStore"
import { useUIStore } from "../../../stores/uiStore"
import { OutboundTlsSection } from "./OutboundTlsSection"
import { BufferedCsvInput, Field, SectionTitle, type TransportRef } from "./shared"

export function OutboundConfigDrawer({
  open,
  initial,
  transports,
  otherOutboundTags,
  onClose,
  onSave,
}: {
  open: boolean
  initial: AnyObj | null
  transports: TransportRef[]
  otherOutboundTags: string[]
  onClose: () => void
  onSave: (next: AnyObj) => void
}) {
  const { lang, notify } = useUIStore()
  const zh = lang === 'zh'
  const { getClient, hasExtension } = useConnectionStore()
  const activePeerId = useStepUpVaultStore((s) => s.activePeerId)
  const [draft, setDraft] = useState<AnyObj>({})
  const [shareUri, setShareUri] = useState('')
  const [generatedWgPub, setGeneratedWgPub] = useState('')

  useEffect(() => {
    if (open && initial) {
      setDraft(structuredClone(initial))
      setShareUri('')
      setGeneratedWgPub('')
    }
  }, [open, initial])

  const streamPeek = (draft.streamSettings || {}) as AnyObj
  const netPeek = String(streamPeek.network || 'tcp')
  const { data: clusterNodes } = useQuery({
    queryKey: ['cluster', 'nodes', activePeerId],
    queryFn: () => getClient(activePeerId).clusterNodes(),
    enabled: open && hasExtension('cluster') && netPeek === 'nexxara',
    staleTime: 10_000,
  })

  const liveExportTargets = useMemo(() => {
    const set = new Set<string>()
    for (const node of clusterNodes || []) {
      if (node.state !== 'online') continue
      for (const ex of node.exports || []) {
        const key = ex.endpointKey || (ex.kind && ex.name ? `${ex.kind}:${ex.name}` : '')
        if (key) set.add(key)
      }
    }
    return Array.from(set).sort()
  }, [clusterNodes])

  if (!open) return null

  const patch = (fn: (d: AnyObj) => void) => {
    setDraft((prev) => {
      const next = structuredClone(prev)
      fn(next)
      return next
    })
  }

  const handleImportURI = () => {
    const res = parseShareURIToOutbound(shareUri)
    if (res.error) {
      notify('err', zh ? '链接解析失败' : 'URI parse failed', res.error)
      return
    }
    setDraft(res.outbound)
    setShareUri('')
    notify('ok', zh ? '已自动填充节点参数' : 'Imported node settings')
  }

  const proto = String(draft.protocol || 'freedom')
  const settings = (draft.settings || {}) as AnyObj
  const vnext0 = ((settings.vnext as AnyObj[] | undefined) || [])[0] || {}
  const user0 = ((vnext0.users as AnyObj[] | undefined) || [])[0] || {}
  const server0 = ((settings.servers as AnyObj[] | undefined) || [])[0] || {}
  const wgPeer0 = ((settings.peers as AnyObj[] | undefined) || [])[0] || {}
  const stream = (draft.streamSettings || {}) as AnyObj
  const net = String(stream.network || 'tcp')
  const sec = String(stream.security || 'none')
  const mux = (draft.mux || {}) as AnyObj
  const proxySettings = (draft.proxySettings || {}) as AnyObj
  const isPeerProto = ['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http'].includes(proto)
  const canUseVision = proto === 'vless' && (net === 'tcp' || net === 'raw') && (sec === 'tls' || sec === 'reality') && !mux.enabled
  const hasIncompatibleFlow = proto === 'vless' && Boolean(user0.flow) && !canUseVision
  const hasIncompatibleMux = Boolean(mux.enabled) && (net === 'nexxara' || (proto === 'vless' && Boolean(user0.flow)))
  const fixIncompatibleOptions = () => {
    patch((d) => {
      if (d.protocol === 'vless') {
        const st = (d.settings || {}) as AnyObj
        const vn = ((st.vnext as AnyObj[] | undefined) || [])[0]
        const u0 = ((vn?.users as AnyObj[] | undefined) || [])[0]
        if (vn && u0 && u0.flow && !((net === 'tcp' || net === 'raw') && (sec === 'tls' || sec === 'reality'))) {
          const nextU = { ...u0 }
          delete nextU.flow
          d.settings = { ...st, vnext: [{ ...vn, users: [nextU] }] }
        }
      }
      if (net === 'nexxara' || (proto === 'vless' && Boolean(user0.flow))) {
        delete d.mux
      }
    })
    notify('ok', zh ? '已自动清理不兼容的 Flow / Mux 配置' : 'Cleared incompatible Flow / Mux settings')
  }

  const setStreamField = (fn: (st: AnyObj) => void) => {
    patch((d) => {
      if (!d.streamSettings || typeof d.streamSettings !== 'object') d.streamSettings = { network: 'tcp', security: 'none' }
      fn(d.streamSettings as AnyObj)
    })
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={zh ? `出站详细配置 · ${String(draft.tag || '')}` : `Outbound · ${String(draft.tag || '')}`}
      widthClass="max-w-2xl"
    >
      <div className="space-y-6 text-[12.5px]">
        {/* Quick Share Link Import */}
        <div className="nx-subtle space-y-2 rounded-xl p-3">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--fg-secondary)]">
            <Link2 className="h-3.5 w-3.5" />
            {zh ? '一键导入标准分享链接（vless:// · vmess:// · trojan:// · ss://）' : 'Import Share URI (vless / vmess / trojan / ss)'}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={shareUri}
              onChange={(e) => setShareUri(e.target.value)}
              placeholder="vless://... | vmess://... | trojan://... | ss://..."
              className="nx-input nx-mono min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-[11.5px]"
            />
            <Button size="sm" variant="primary" disabled={!shareUri.trim()} onClick={handleImportURI}>
              {zh ? '解析填充' : 'Import'}
            </Button>
          </div>
        </div>

        {/* 1. Core Identity */}
        <section className="space-y-3">
          <SectionTitle>{zh ? '基础设置' : 'General'}</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={zh ? '标签 (tag)' : 'Tag'}>
              <input
                type="text"
                value={String(draft.tag || '')}
                onChange={(e) => patch((d) => { d.tag = e.target.value })}
                className="nx-input nx-mono w-full rounded-lg px-3 py-1.5"
              />
            </Field>
            <Field label={zh ? '出站协议' : 'Protocol'}>
              <select
                value={proto}
                onChange={(e) => setDraft(defaultOutboundByProtocol(e.target.value, String(draft.tag || `${e.target.value}-out`)))}
                className="nx-input w-full rounded-lg px-3 py-1.5"
              >
                <option value="freedom">{zh ? 'Freedom (直连出口)' : 'Freedom (Direct)'}</option>
                <option value="blackhole">{zh ? 'Blackhole (拦截丢弃)' : 'Blackhole (Block)'}</option>
                <option value="vless">VLESS</option>
                <option value="vmess">VMess</option>
                <option value="trojan">Trojan</option>
                <option value="shadowsocks">Shadowsocks / SS2022</option>
                <option value="socks">SOCKS5</option>
                <option value="http">HTTP</option>
                <option value="wireguard">WireGuard</option>
                <option value="dns">DNS</option>
              </select>
            </Field>
            <Field label={zh ? '出口网卡 IP (sendThrough)' : 'sendThrough'}>
              <input
                type="text"
                value={String(draft.sendThrough || '')}
                onChange={(e) => patch((d) => { d.sendThrough = e.target.value || undefined })}
                placeholder="0.0.0.0"
                className="nx-input nx-mono w-full rounded-lg px-3 py-1.5"
              />
            </Field>
          </div>
        </section>

        {/* 2. Protocol-Specific Settings */}
        <section className="space-y-3 border-t border-[var(--border)] pt-5">
          <SectionTitle>{zh ? `协议参数 (${proto.toUpperCase()})` : `${proto.toUpperCase()} Settings`}</SectionTitle>

          {proto === 'freedom' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="domainStrategy">
                <select
                  value={String(settings.domainStrategy || 'AsIs')}
                  onChange={(e) => patch((d) => { d.settings = { ...settings, domainStrategy: e.target.value } })}
                  className="nx-input w-full rounded-lg px-2.5 py-1.5"
                >
                  <option value="AsIs">AsIs</option>
                  <option value="UseIP">UseIP</option>
                  <option value="UseIPv4">UseIPv4</option>
                  <option value="UseIPv6">UseIPv6</option>
                </select>
              </Field>
              <Field label={zh ? '重定向地址 (redirect，可选)' : 'Redirect'}>
                <input
                  type="text"
                  value={String(settings.redirect || '')}
                  onChange={(e) => patch((d) => { d.settings = { ...settings, redirect: e.target.value || undefined } })}
                  placeholder="127.0.0.1:80"
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                />
              </Field>
              <Field label="Fragment packets (tlshello / 1-3)">
                <input
                  type="text"
                  value={String((settings.fragment as AnyObj | undefined)?.packets || '')}
                  onChange={(e) =>
                    patch((d) => {
                      if (!e.target.value.trim()) {
                        const next = { ...settings }
                        delete next.fragment
                        d.settings = next
                      } else {
                        d.settings = { ...settings, fragment: { ...((settings.fragment as AnyObj) || { length: '100-200', interval: '10-20' }), packets: e.target.value } }
                      }
                    })
                  }
                  placeholder="tlshello"
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                />
              </Field>
              <Field label="Fragment length / interval">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={String((settings.fragment as AnyObj | undefined)?.length || '')}
                    onChange={(e) =>
                      patch((d) => {
                        d.settings = { ...settings, fragment: { ...((settings.fragment as AnyObj) || { packets: 'tlshello' }), length: e.target.value } }
                      })
                    }
                    placeholder="100-200"
                    className="nx-input nx-mono rounded-lg px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    value={String((settings.fragment as AnyObj | undefined)?.interval || '')}
                    onChange={(e) =>
                      patch((d) => {
                        d.settings = { ...settings, fragment: { ...((settings.fragment as AnyObj) || { packets: 'tlshello' }), interval: e.target.value } }
                      })
                    }
                    placeholder="10-20"
                    className="nx-input nx-mono rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </Field>
            </div>
          )}

          {proto === 'blackhole' && (
            <Field label={zh ? '响应方式 (response.type)' : 'Response Type'}>
              <select
                value={String((settings.response as AnyObj | undefined)?.type || 'none')}
                onChange={(e) => patch((d) => { d.settings = { response: { type: e.target.value } } })}
                className="nx-input w-full rounded-lg px-2.5 py-1.5"
              >
                <option value="none">{zh ? '直接丢弃 (none)' : 'Drop (none)'}</option>
                <option value="http">{zh ? '返回 HTTP 403 (http)' : 'HTTP 403 (http)'}</option>
              </select>
            </Field>
          )}

          {(proto === 'vless' || proto === 'vmess') && (
            <div className="space-y-3">
              {(hasIncompatibleFlow || hasIncompatibleMux) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-300">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    {zh
                      ? '检测到互斥配置：xtls-rprx-vision 需 TCP/Raw + TLS/REALITY 且与 Mux 互斥；nexxara 总线须留空 Flow 且不建议开启 Mux。'
                      : 'Conflicting settings: xtls-rprx-vision requires TCP/Raw + TLS/REALITY and conflicts with Mux; nexxara bus requires empty Flow and no Mux.'}
                  </span>
                  <Button size="sm" variant="secondary" onClick={fixIncompatibleOptions}>
                    {zh ? '一键修复' : 'Auto-Fix'}
                  </Button>
                </div>
              )}
              {net === 'nexxara' && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-500/8 px-3 py-2 text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                  {zh
                    ? '当前使用 nexxara 集群总线：地址（nexxara.local）与端口（1）为只读协议占位，不会真实拨号；请保持 UUID 与出口节点完全一致，并在下方选择集群目标 target 与传输模式。'
                    : 'Using nexxara cluster bus: Address (nexxara.local) and Port (1) are read-only Xray placeholders. Keep UUID identical to the exit node and configure target & mode below.'}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={net === 'nexxara' ? (zh ? '服务器地址（占位，不拨号）' : 'Address (Placeholder)') : (zh ? '服务器地址' : 'Address')}>
                  <input
                    type="text"
                    readOnly={net === 'nexxara'}
                    value={String(vnext0.address || '')}
                    onChange={(e) => patch((d) => { d.settings = { vnext: [{ ...vnext0, address: e.target.value }] } })}
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 read-only:cursor-not-allowed read-only:opacity-60"
                  />
                </Field>
                <Field label={net === 'nexxara' ? (zh ? '端口（占位，不拨号）' : 'Port (Placeholder)') : (zh ? '端口' : 'Port')}>
                  <input
                    type="text"
                    inputMode="numeric"
                    readOnly={net === 'nexxara'}
                    value={vnext0.port === undefined || vnext0.port === '' ? '' : String(vnext0.port)}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 5)
                      patch((d) => { d.settings = { vnext: [{ ...vnext0, port: digits ? Number(digits) : 0 }] } })
                    }}
                    placeholder="443"
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 read-only:cursor-not-allowed read-only:opacity-60"
                  />
                </Field>
                <Field label="UUID">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={String(user0.id || '')}
                      onChange={(e) =>
                        patch((d) => {
                          d.settings = { vnext: [{ ...vnext0, users: [{ ...user0, id: e.target.value }] }] }
                        })
                      }
                      className="nx-input nx-mono min-w-0 flex-1 rounded-lg px-2.5 py-1.5"
                    />
                    {Boolean(user0.id) && <CopyButton text={String(user0.id)} />}
                  </div>
                </Field>
                    {proto === 'vless' ? (
                  <>
                    <Field label={canUseVision ? 'Flow' : (zh ? 'Flow（当前传输不可用）' : 'Flow (Unavailable)')}>
                      <select
                        value={String(user0.flow || '')}
                        disabled={!canUseVision && !user0.flow}
                        title={!canUseVision ? (zh ? '需 TCP/Raw + TLS/REALITY 且未开启 Mux' : 'Requires TCP/Raw + TLS/REALITY with Mux disabled') : undefined}
                        onChange={(e) =>
                          patch((d) => {
                            const flowVal = e.target.value || undefined
                            d.settings = { vnext: [{ ...vnext0, users: [{ ...user0, encryption: String(user0.encryption || 'none'), flow: flowVal }] }] }
                            if (flowVal) delete d.mux
                          })
                        }
                        className="nx-input w-full rounded-lg px-2.5 py-1.5 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {VLESS_FLOWS.map((f) => (
                          <option key={f || 'none'} value={f} disabled={Boolean(f) && !canUseVision}>
                            {f || (canUseVision ? (zh ? '无' : 'none') : (zh ? '无（需 TLS/REALITY 且无 Mux）' : 'none (needs TLS/REALITY, no Mux)'))}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <div className="sm:col-span-2">
                      <Field label={zh ? 'VLESS 加密参数 (encryption，默认 none)' : 'VLESS Encryption (default none)'}>
                        <input
                          type="text"
                          value={String(user0.encryption || 'none')}
                          onChange={(e) =>
                            patch((d) => {
                              d.settings = { vnext: [{ ...vnext0, users: [{ ...user0, encryption: e.target.value || 'none' }] }] }
                            })
                          }
                          placeholder="none"
                          className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                        />
                      </Field>
                    </div>
                  </>
                ) : (
                  <Field label={zh ? '加密方式 (security)' : 'Security'}>
                    <select
                      value={String(user0.security || 'auto')}
                      onChange={(e) =>
                        patch((d) => {
                          d.settings = { vnext: [{ ...vnext0, users: [{ ...user0, security: e.target.value }] }] }
                        })
                      }
                      className="nx-input w-full rounded-lg px-2.5 py-1.5"
                    >
                      {VMESS_SECURITIES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </Field>
                )}
              </div>
            </div>
          )}

          {(proto === 'trojan' || proto === 'shadowsocks' || proto === 'socks' || proto === 'http') && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={zh ? '服务器地址' : 'Address'}>
                <input
                  type="text"
                  value={String(server0.address || '')}
                  onChange={(e) => patch((d) => { d.settings = { servers: [{ ...server0, address: e.target.value }] } })}
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                />
              </Field>
              <Field label={zh ? '端口' : 'Port'}>
                <input
                  type="text"
                  inputMode="numeric"
                  value={server0.port ? String(server0.port) : ''}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 5)
                    patch((d) => { d.settings = { servers: [{ ...server0, port: digits ? Number(digits) : 0 }] } })
                  }}
                  placeholder="443"
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                />
              </Field>
              {proto === 'shadowsocks' && (
                <Field label={zh ? '加密算法' : 'Method'}>
                  <select
                    value={String(server0.method || '2022-blake3-aes-128-gcm')}
                    onChange={(e) => patch((d) => { d.settings = { servers: [{ ...server0, method: e.target.value }] } })}
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                  >
                    {SS_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </Field>
              )}
              {(proto === 'trojan' || proto === 'shadowsocks') && (
                <Field label={zh ? '密码 / 密钥' : 'Password'}>
                  <input
                    type="text"
                    value={String(server0.password || '')}
                    onChange={(e) => patch((d) => { d.settings = { servers: [{ ...server0, password: e.target.value }] } })}
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                  />
                </Field>
              )}
              {(proto === 'socks' || proto === 'http') && (() => {
                const srvUser0 = ((server0.users as AnyObj[] | undefined) || [])[0] || {}
                return (
                  <>
                    <Field label={zh ? '认证用户名 (可选)' : 'Username (Optional)'}>
                      <input
                        type="text"
                        value={String(srvUser0.user || '')}
                        onChange={(e) =>
                          patch((d) => {
                            const user = e.target.value
                            const pass = String(srvUser0.pass || '')
                            const nextSrv = { ...server0 }
                            if (user || pass) nextSrv.users = [{ user, pass }]
                            else delete nextSrv.users
                            d.settings = { servers: [nextSrv] }
                          })
                        }
                        placeholder="user"
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                      />
                    </Field>
                    <Field label={zh ? '认证密码 (可选)' : 'Password (Optional)'}>
                      <input
                        type="text"
                        value={String(srvUser0.pass || '')}
                        onChange={(e) =>
                          patch((d) => {
                            const user = String(srvUser0.user || '')
                            const pass = e.target.value
                            const nextSrv = { ...server0 }
                            if (user || pass) nextSrv.users = [{ user, pass }]
                            else delete nextSrv.users
                            d.settings = { servers: [nextSrv] }
                          })
                        }
                        placeholder="pass"
                        className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                      />
                    </Field>
                  </>
                )
              })()}
              {proto === 'shadowsocks' && (
                <label className="flex cursor-pointer items-center gap-2 sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={Boolean(server0.uot)}
                    onChange={(e) => patch((d) => { d.settings = { servers: [{ ...server0, uot: e.target.checked || undefined }] } })}
                  />
                  <span>UDP over TCP (UoT)</span>
                </label>
              )}
            </div>
          )}

          {proto === 'wireguard' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Secret Key">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={String(settings.secretKey || '')}
                      onChange={(e) => patch((d) => { d.settings = { ...settings, secretKey: e.target.value } })}
                      className="nx-input nx-mono min-w-0 flex-1 rounded-lg px-2.5 py-1.5"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        try {
                          const res = await getClient().keygen({ type: 'wireguard' })
                          if (res.privateKey) {
                            patch((d) => { d.settings = { ...settings, secretKey: res.privateKey } })
                            setGeneratedWgPub(res.publicKey || '')
                            notify('ok', zh ? '已生成 WireGuard 密钥对' : 'WireGuard keypair generated')
                          }
                        } catch (err) {
                          notify('err', zh ? '生成失败' : 'Keygen failed', err instanceof Error ? err.message : String(err))
                        }
                      }}
                    >
                      <Sparkles className="h-3.5 w-3.5" /> {zh ? '生成' : 'Gen'}
                    </Button>
                  </div>
                </Field>
                <Field label={zh ? '本地虚拟 IP (address)' : 'Local Address'}>
                  <BufferedCsvInput
                    value={(settings.address as string[] | undefined) || []}
                    onCommit={(arr) => patch((d) => { d.settings = { ...settings, address: arr } })}
                    placeholder="10.0.0.2/32, fd00::2/128"
                  />
                </Field>
                <Field label="Peer Endpoint">
                  <input
                    type="text"
                    value={String(wgPeer0.endpoint || '')}
                    onChange={(e) => patch((d) => { d.settings = { ...settings, peers: [{ ...wgPeer0, endpoint: e.target.value }] } })}
                    placeholder="host:51820"
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                  />
                </Field>
                <Field label="Peer Public Key">
                  <input
                    type="text"
                    value={String(wgPeer0.publicKey || '')}
                    onChange={(e) => patch((d) => { d.settings = { ...settings, peers: [{ ...wgPeer0, publicKey: e.target.value }] } })}
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                  />
                </Field>
                <Field label="Pre-Shared Key (Optional)">
                  <input
                    type="text"
                    value={String(wgPeer0.preSharedKey || '')}
                    onChange={(e) => patch((d) => { d.settings = { ...settings, peers: [{ ...wgPeer0, preSharedKey: e.target.value.trim() || undefined }] } })}
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                  />
                </Field>
                <Field label="Allowed IPs">
                  <BufferedCsvInput
                    value={(wgPeer0.allowedIPs as string[] | undefined) || ['0.0.0.0/0']}
                    onCommit={(arr) => patch((d) => { d.settings = { ...settings, peers: [{ ...wgPeer0, allowedIPs: arr }] } })}
                    placeholder="0.0.0.0/0, ::/0"
                  />
                </Field>
                <Field label="MTU / KeepAlive (s)">
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      value={Number(settings.mtu || 1420)}
                      onChange={(e) => patch((d) => { d.settings = { ...settings, mtu: Number(e.target.value) || 1420 } })}
                      placeholder="1420"
                      className="nx-input nx-mono rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      type="number"
                      min={0}
                      value={Number(wgPeer0.keepAlive || 0) || ''}
                      onChange={(e) =>
                        patch((d) => {
                          const n = Number(e.target.value)
                          d.settings = { ...settings, peers: [{ ...wgPeer0, keepAlive: n > 0 ? n : undefined }] }
                        })
                      }
                      placeholder="25"
                      className="nx-input nx-mono rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                </Field>
                <Field label="Reserved (3 bytes, e.g. 0, 0, 0)">
                  <BufferedCsvInput
                    value={Array.isArray(settings.reserved) ? (settings.reserved as number[]).map(String) : []}
                    onCommit={(arr) =>
                      patch((d) => {
                        const nums = arr.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 255)
                        const next = { ...settings }
                        if (nums.length > 0) next.reserved = nums
                        else delete next.reserved
                        d.settings = next
                      })
                    }
                    placeholder="0, 0, 0"
                  />
                </Field>
              </div>
              {generatedWgPub && (
                <div className="nx-subtle flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-[11.5px]">
                  <span className="truncate">
                    <span className="text-[var(--fg-muted)]">{zh ? '对应服务端公钥：' : 'Public Key: '}</span>
                    <span className="nx-mono font-medium">{generatedWgPub}</span>
                  </span>
                  <CopyButton text={generatedWgPub} />
                </div>
              )}
            </div>
          )}
        </section>

        {/* 3. StreamSettings (Transport + Security) */}
        {isPeerProto && (
          <section className="space-y-3 border-t border-[var(--border)] pt-5">
            <SectionTitle>{zh ? '传输方式与安全层' : 'Transport & Security'}</SectionTitle>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={zh ? '传输协议 (network)' : 'Network'}>
                <select
                  value={net}
                  onChange={(e) => {
                    const v = e.target.value
                    patch((d) => {
                      if (!d.streamSettings || typeof d.streamSettings !== 'object') d.streamSettings = { network: 'tcp', security: 'none' }
                      const st = d.streamSettings as AnyObj
                      st.network = v
                      if (v === 'nexxara') {
                        st.security = 'none'
                        delete st.tlsSettings
                        delete st.realitySettings
                        delete d.mux
                        st.nexxaraSettings = {
                          backend: transports.length > 0 ? transports[0].name : 'cluster',
                          target: 'egress:default',
                          mode: 'auto',
                          selector: 'lowest_rtt',
                        }
                        if (d.protocol === 'vless') {
                          const s = (d.settings || {}) as AnyObj
                          const vn = ((s.vnext as AnyObj[] | undefined) || [])[0] || { address: 'nexxara.local', port: 1, users: [{ id: genUUID(), encryption: 'none' }] }
                          const u0 = ((vn.users as AnyObj[] | undefined) || [])[0] || { id: genUUID(), encryption: 'none' }
                          const nextU = { ...u0 }
                          delete nextU.flow
                          d.settings = { ...s, vnext: [{ ...vn, address: vn.address || 'nexxara.local', port: vn.port || 1, users: [nextU] }] }
                        }
                      } else {
                        const wasNexxara = Boolean(st.nexxaraSettings)
                        delete st.nexxaraSettings
                        if (wasNexxara && (d.protocol === 'vless' || d.protocol === 'vmess')) {
                          const s = (d.settings || {}) as AnyObj
                          const vn = ((s.vnext as AnyObj[] | undefined) || [])[0]
                          if (vn && vn.address === 'nexxara.local' && Number(vn.port) === 1) {
                            d.settings = { ...s, vnext: [{ ...vn, address: 'example.com', port: 443 }] }
                          }
                        }
                        if (v === 'ws' && !st.wsSettings) st.wsSettings = { path: '/ws' }
                        if (v === 'grpc' && !st.grpcSettings) st.grpcSettings = { serviceName: 'nx' }
                        if (v === 'xhttp' && !st.xhttpSettings) st.xhttpSettings = { path: '/xhttp', mode: 'auto' }
                        if (v === 'httpupgrade' && !st.httpupgradeSettings) st.httpupgradeSettings = { path: '/upgrade' }
                        if (v === 'kcp' && !st.kcpSettings) st.kcpSettings = { mtu: 1350, tti: 50, congestion: true, header: { type: 'none' } }
                        if (v !== 'tcp' && v !== 'raw' && d.protocol === 'vless') {
                          const s = (d.settings || {}) as AnyObj
                          const vn = ((s.vnext as AnyObj[] | undefined) || [])[0]
                          const u0 = ((vn?.users as AnyObj[] | undefined) || [])[0]
                          if (vn && u0 && u0.flow) {
                            const nextU = { ...u0 }
                            delete nextU.flow
                            d.settings = { ...s, vnext: [{ ...vn, users: [nextU] }] }
                          }
                        }
                      }
                    })
                  }}
                  className="nx-input w-full rounded-lg px-3 py-1.5"
                >
                  {STREAM_NETWORKS.map((n) => (
                    <option key={n.value} value={n.value}>{zh ? n.labelZh : n.labelEn}</option>
                  ))}
                </select>
              </Field>

              {net !== 'nexxara' && (
                <Field label={zh ? '传输安全 (security)' : 'Security'}>
                  <select
                    value={sec}
                    onChange={(e) => {
                      const v = e.target.value
                      setStreamField((st) => {
                        st.security = v
                        if (v === 'tls' && !st.tlsSettings) st.tlsSettings = { serverName: '', fingerprint: 'chrome' }
                        if (v === 'reality' && !st.realitySettings) st.realitySettings = { serverName: 'www.microsoft.com', fingerprint: 'chrome', publicKey: '', shortId: '', spiderX: '/' }
                        if (v !== 'tls') delete st.tlsSettings
                        if (v !== 'reality') delete st.realitySettings
                      })
                      if (v === 'none' && proto === 'vless') {
                        patch((d) => {
                          const s = (d.settings || {}) as AnyObj
                          const vn = ((s.vnext as AnyObj[] | undefined) || [])[0]
                          const u0 = ((vn?.users as AnyObj[] | undefined) || [])[0]
                          if (vn && u0 && u0.flow) {
                            const nextU = { ...u0 }
                            delete nextU.flow
                            d.settings = { ...s, vnext: [{ ...vn, users: [nextU] }] }
                          }
                        })
                      }
                    }}
                    className="nx-input w-full rounded-lg px-3 py-1.5"
                  >
                    <option value="none">{zh ? '无加密 (none)' : 'None'}</option>
                    <option value="tls">TLS</option>
                    <option value="reality">REALITY</option>
                  </select>
                </Field>
              )}
            </div>

            {net === 'nexxara' && (() => {
              const nx = (stream.nexxaraSettings as AnyObj | undefined) || {}
              const resolvedBackend = String(nx.backend || (transports.some((t) => t.name === nx.endpoint) ? nx.endpoint : 'cluster'))
              const isClusterBus = resolvedBackend === 'cluster' || resolvedBackend === 'default'
              return (
                <div className="nx-subtle space-y-3 rounded-xl p-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Field label={zh ? '传输总线 (backend)' : 'Data Bus (backend)'}>
                      <select
                        value={resolvedBackend}
                        onChange={(e) =>
                          setStreamField((st) => {
                            const prev = { ...((st.nexxaraSettings as AnyObj) || {}) }
                            prev.backend = e.target.value
                            if (e.target.value === 'default' || e.target.value === 'cluster') {
                              if (prev.mode === 'nxrpc' || prev.mode === 'nxrpc_reverse') prev.mode = 'auto'
                            } else {
                              if (!prev.mode || ['auto', 'direct', 'p2p', 'relay', 'hybrid', 'p2p_only', 'relay_only'].includes(String(prev.mode))) {
                                prev.mode = 'nxrpc'
                              }
                            }
                            st.nexxaraSettings = prev
                          })
                        }
                        className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
                      >
                        <option value="cluster">{zh ? 'cluster（共享集群总线）' : 'cluster (Cluster Bus)'}</option>
                        <option value="default">{zh ? 'default（默认总线别名）' : 'default (Default Bus)'}</option>
                        {transports.map((t) => (
                          <option key={t.name} value={t.name}>{t.name}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label={zh ? '目标节点 / 表达式 (target)' : 'Target'}>
                      <input
                        type="text"
                        value={String(nx.target || '')}
                        onChange={(e) => setStreamField((st) => { st.nexxaraSettings = { ...((st.nexxaraSettings as AnyObj) || {}), target: e.target.value } })}
                        placeholder={isClusterBus ? 'egress:default / egress:* / service:nas / peer:<id>' : 'intranet-agent-01 / exit.example.com:5207'}
                        className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
                      />
                    </Field>
                    <Field label={zh ? '传输模式 (mode)' : 'Mode'}>
                      <select
                        value={String(nx.mode || (isClusterBus ? 'auto' : 'nxrpc'))}
                        onChange={(e) => setStreamField((st) => { st.nexxaraSettings = { ...((st.nexxaraSettings as AnyObj) || {}), mode: e.target.value } })}
                        className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                      >
                        {isClusterBus ? (
                          <>
                            <option value="auto">auto ({zh ? '直连→打洞→中继自动回退' : 'Direct -> P2P -> Relay'})</option>
                            <option value="direct">direct ({zh ? '仅直连（不可达即报错）' : 'Direct only'})</option>
                            <option value="p2p">p2p ({zh ? '仅直连/打洞（禁止中继）' : 'Direct/P2P only, no relay'})</option>
                            <option value="relay">relay ({zh ? '强制 E2EE 中继' : 'Force E2EE Relay'})</option>
                            <option value="hybrid">hybrid ({zh ? 'auto 等价别名' : 'Alias of auto'})</option>
                          </>
                        ) : (
                          <>
                            <option value="nxrpc">nxrpc ({zh ? '正向转发' : 'Forward'})</option>
                            <option value="nxrpc_reverse">nxrpc_reverse ({zh ? '反向穿透' : 'Reverse'})</option>
                          </>
                        )}
                      </select>
                    </Field>
                  </div>

                  {isClusterBus && liveExportTargets.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-[var(--fg-muted)]">{zh ? '当前集群在线出口：' : 'Online exports:'}</span>
                      {liveExportTargets.map((ep) => (
                        <button
                          key={ep}
                          type="button"
                          onClick={() => setStreamField((st) => { st.nexxaraSettings = { ...((st.nexxaraSettings as AnyObj) || {}), target: ep } })}
                          className="nx-mono rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg)]"
                        >
                          {ep}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setStreamField((st) => { st.nexxaraSettings = { ...((st.nexxaraSettings as AnyObj) || {}), target: 'egress:*' } })}
                        className="nx-mono rounded-md border border-dashed border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
                      >
                        egress:*
                      </button>
                    </div>
                  )}

                  {isClusterBus && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <Field label={zh ? '选路算法 (selector)' : 'Selector'}>
                        <select
                          value={String(nx.selector || 'lowest_rtt')}
                          onChange={(e) => setStreamField((st) => { st.nexxaraSettings = { ...((st.nexxaraSettings as AnyObj) || {}), selector: e.target.value } })}
                          className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                        >
                          <option value="lowest_rtt">lowest_rtt</option>
                          <option value="round_robin">round_robin</option>
                          <option value="weighted">weighted</option>
                          <option value="random">random</option>
                        </select>
                      </Field>
                      <Field label={zh ? '目标逻辑出口 (endpoint，可选)' : 'Remote Endpoint (Opt)'}>
                        <input
                          type="text"
                          value={String(nx.endpoint || '')}
                          onChange={(e) =>
                            setStreamField((st) => {
                              const prev = { ...((st.nexxaraSettings as AnyObj) || {}) }
                              if (e.target.value.trim()) prev.endpoint = e.target.value
                              else delete prev.endpoint
                              st.nexxaraSettings = prev
                            })
                          }
                          placeholder={zh ? '留空自动从 target 展开' : 'Auto-resolved from target'}
                          className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[12px]"
                        />
                      </Field>
                      <label className="mt-5 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--fg-secondary)]">
                        <input
                          type="checkbox"
                          checked={nx.shortcut !== false}
                          onChange={(e) => setStreamField((st) => { st.nexxaraSettings = { ...((st.nexxaraSettings as AnyObj) || {}), shortcut: e.target.checked } })}
                          className="h-3.5 w-3.5 accent-[var(--fg)]"
                        />
                        <span>{zh ? '允许链式捷径 (shortcut)' : 'Allow chain shortcut'}</span>
                      </label>
                    </div>
                  )}

                  {isClusterBus && (
                    <div className="border-t border-[var(--border)] pt-2.5">
                      <TransportPolicyFields
                        value={nx.transportPolicy as ClusterTransportPolicy | undefined}
                        onChange={(tp) =>
                          setStreamField((st) => {
                            const prev = { ...((st.nexxaraSettings as AnyObj) || {}) }
                            if (tp) prev.transportPolicy = tp
                            else delete prev.transportPolicy
                            st.nexxaraSettings = prev
                          })
                        }
                        zh={zh}
                        mode="override"
                        compact
                        title={zh ? '出站传输协议策略覆盖 (transportPolicy · 可选)' : 'Outbound Transport Policy Override (Optional)'}
                      />
                    </div>
                  )}
                </div>
              )
            })()}

            {(net === 'tcp' || net === 'raw') && (() => {
              const tcpSt = (stream.tcpSettings || stream.rawSettings || {}) as AnyObj
              const hdr = (tcpSt.header || {}) as AnyObj
              const hdrType = String(hdr.type || 'none')
              const req = (hdr.request || {}) as AnyObj
              const reqHeaders = (req.headers || {}) as AnyObj
              return (
                <div className="nx-subtle space-y-2.5 rounded-xl p-3">
                  <Field label={zh ? 'TCP 伪装头 (header.type)' : 'TCP Header Masquerade'}>
                    <select
                      value={hdrType}
                      onChange={(e) =>
                        setStreamField((st) => {
                          const key = net === 'raw' ? 'rawSettings' : 'tcpSettings'
                          const prev = { ...((st[key] as AnyObj) || {}) }
                          if (e.target.value === 'http') {
                            prev.header = { type: 'http', request: { path: ['/'], headers: { Host: ['www.bing.com'] } } }
                          } else {
                            delete prev.header
                          }
                          if (Object.keys(prev).length) st[key] = prev
                          else delete st[key]
                        })
                      }
                      className="nx-input w-full rounded-md px-2.5 py-1.5 text-[12px]"
                    >
                      <option value="none">{zh ? '无伪装 (none)' : 'None'}</option>
                      <option value="http">HTTP</option>
                    </select>
                  </Field>
                  {hdrType === 'http' && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label="HTTP Path">
                        <BufferedCsvInput
                          value={(req.path as string[] | undefined) || ['/']}
                          onCommit={(arr) =>
                            setStreamField((st) => {
                              const key = net === 'raw' ? 'rawSettings' : 'tcpSettings'
                              const prev = structuredClone((st[key] as AnyObj) || {})
                              const h = (prev.header as AnyObj) || { type: 'http' }
                              h.request = { ...((h.request as AnyObj) || {}), path: arr.length ? arr : ['/'] }
                              prev.header = h
                              st[key] = prev
                            })
                          }
                        />
                      </Field>
                      <Field label="HTTP Host">
                        <BufferedCsvInput
                          value={(reqHeaders.Host as string[] | undefined) || []}
                          onCommit={(arr) =>
                            setStreamField((st) => {
                              const key = net === 'raw' ? 'rawSettings' : 'tcpSettings'
                              const prev = structuredClone((st[key] as AnyObj) || {})
                              const h = (prev.header as AnyObj) || { type: 'http' }
                              const r = (h.request as AnyObj) || {}
                              r.headers = { ...((r.headers as AnyObj) || {}), Host: arr }
                              h.request = r
                              prev.header = h
                              st[key] = prev
                            })
                          }
                        />
                      </Field>
                    </div>
                  )}
                </div>
              )
            })()}

            {net === 'ws' && (
              <div className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-3 sm:grid-cols-3">
                <Field label="WS Path">
                  <input
                    type="text"
                    value={String((stream.wsSettings as AnyObj | undefined)?.path || '/ws')}
                    onChange={(e) => setStreamField((st) => { st.wsSettings = { ...((st.wsSettings as AnyObj) || {}), path: e.target.value } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label="WS Host">
                  <input
                    type="text"
                    value={String((stream.wsSettings as AnyObj | undefined)?.host || ((stream.wsSettings as AnyObj | undefined)?.headers as AnyObj | undefined)?.Host || '')}
                    onChange={(e) =>
                      setStreamField((st) => {
                        const prev = { ...((st.wsSettings as AnyObj) || {}) }
                        if (e.target.value.trim()) prev.host = e.target.value.trim()
                        else delete prev.host
                        if (prev.headers && typeof prev.headers === 'object') {
                          const hdrs = { ...(prev.headers as AnyObj) }
                          delete hdrs.Host
                          prev.headers = Object.keys(hdrs).length ? hdrs : undefined
                        }
                        st.wsSettings = prev
                      })
                    }
                    placeholder="example.com"
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label={zh ? '心跳周期 (s)' : 'Heartbeat (s)'}>
                  <input
                    type="number"
                    min={0}
                    value={Number((stream.wsSettings as AnyObj | undefined)?.heartbeatPeriod || 0) || ''}
                    onChange={(e) =>
                      setStreamField((st) => {
                        const prev = { ...((st.wsSettings as AnyObj) || {}) }
                        const n = Number(e.target.value)
                        if (n > 0) prev.heartbeatPeriod = n
                        else delete prev.heartbeatPeriod
                        st.wsSettings = prev
                      })
                    }
                    placeholder="0"
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
              </div>
            )}

            {net === 'grpc' && (
              <div className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-3 sm:grid-cols-3">
                <Field label="serviceName">
                  <input
                    type="text"
                    value={String((stream.grpcSettings as AnyObj | undefined)?.serviceName || '')}
                    onChange={(e) => setStreamField((st) => { st.grpcSettings = { ...((st.grpcSettings as AnyObj) || {}), serviceName: e.target.value } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label="authority">
                  <input
                    type="text"
                    value={String((stream.grpcSettings as AnyObj | undefined)?.authority || '')}
                    onChange={(e) => setStreamField((st) => { st.grpcSettings = { ...((st.grpcSettings as AnyObj) || {}), authority: e.target.value || undefined } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean((stream.grpcSettings as AnyObj | undefined)?.multiMode)}
                    onChange={(e) => setStreamField((st) => { st.grpcSettings = { ...((st.grpcSettings as AnyObj) || {}), multiMode: e.target.checked || undefined } })}
                  />
                  <span>multiMode</span>
                </label>
              </div>
            )}

            {(net === 'xhttp' || net === 'httpupgrade') && (
              <div className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-3 sm:grid-cols-3">
                <Field label="Path">
                  <input
                    type="text"
                    value={String(((stream[`${net}Settings`] as AnyObj | undefined)?.path) || '/')}
                    onChange={(e) =>
                      setStreamField((st) => {
                        st[`${net}Settings`] = { ...((st[`${net}Settings`] as AnyObj) || {}), path: e.target.value }
                      })
                    }
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label="Host">
                  <input
                    type="text"
                    value={String(((stream[`${net}Settings`] as AnyObj | undefined)?.host) || '')}
                    onChange={(e) =>
                      setStreamField((st) => {
                        st[`${net}Settings`] = { ...((st[`${net}Settings`] as AnyObj) || {}), host: e.target.value.trim() || undefined }
                      })
                    }
                    placeholder="example.com"
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                {net === 'xhttp' && (
                  <Field label="Mode">
                    <select
                      value={String((stream.xhttpSettings as AnyObj | undefined)?.mode || 'auto')}
                      onChange={(e) => setStreamField((st) => { st.xhttpSettings = { ...((st.xhttpSettings as AnyObj) || {}), mode: e.target.value } })}
                      className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                    >
                      <option value="auto">auto</option>
                      <option value="packet-up">packet-up</option>
                      <option value="stream-up">stream-up</option>
                      <option value="stream-one">stream-one</option>
                    </select>
                  </Field>
                )}
              </div>
            )}

            {net === 'kcp' && (
              <div className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-3 sm:grid-cols-4">
                <Field label={zh ? '伪装类型' : 'Header'}>
                  <select
                    value={String(((stream.kcpSettings as AnyObj | undefined)?.header as AnyObj | undefined)?.type || 'none')}
                    onChange={(e) => setStreamField((st) => { st.kcpSettings = { ...((st.kcpSettings as AnyObj) || {}), header: { type: e.target.value } } })}
                    className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                  >
                    <option value="none">none</option>
                    <option value="srtp">srtp</option>
                    <option value="utp">utp</option>
                    <option value="wechat-video">wechat-video</option>
                    <option value="dtls">dtls</option>
                    <option value="wireguard">wireguard</option>
                    <option value="dns">dns</option>
                  </select>
                </Field>
                <Field label="Seed">
                  <input
                    type="text"
                    value={String((stream.kcpSettings as AnyObj | undefined)?.seed || '')}
                    onChange={(e) => setStreamField((st) => { st.kcpSettings = { ...((st.kcpSettings as AnyObj) || {}), seed: e.target.value || undefined } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label="MTU">
                  <input
                    type="number"
                    value={Number((stream.kcpSettings as AnyObj | undefined)?.mtu || 1350)}
                    onChange={(e) => setStreamField((st) => { st.kcpSettings = { ...((st.kcpSettings as AnyObj) || {}), mtu: Number(e.target.value) || 1350 } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-[12px]">
                  <input
                    type="checkbox"
                    checked={Boolean((stream.kcpSettings as AnyObj | undefined)?.congestion ?? true)}
                    onChange={(e) => setStreamField((st) => { st.kcpSettings = { ...((st.kcpSettings as AnyObj) || {}), congestion: e.target.checked } })}
                  />
                  <span>congestion</span>
                </label>
              </div>
            )}

            {sec === 'tls' && net !== 'nexxara' && (
              <OutboundTlsSection
                open={open}
                stream={stream}
                zh={zh}
                remoteAddress={String(vnext0.address || server0.address || '')}
                remotePort={Number(vnext0.port || server0.port || 443)}
                setStreamField={setStreamField}
              />
            )}

            {sec === 'reality' && net !== 'nexxara' && (
              <div className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-3 sm:grid-cols-2">
                <Field label="SNI (serverName)" tip="sni">
                  <input
                    type="text"
                    value={String((stream.realitySettings as AnyObj | undefined)?.serverName || '')}
                    onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), serverName: e.target.value } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label={zh ? 'uTLS 客户端指纹 (fingerprint)' : 'uTLS Fingerprint'} tip="fingerprint">
                  <select
                    value={String((stream.realitySettings as AnyObj | undefined)?.fingerprint || 'chrome')}
                    onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), fingerprint: e.target.value } })}
                    className="nx-input w-full rounded-md px-2 py-1.5 text-[12px]"
                  >
                    {UTLS_FINGERPRINTS.filter(Boolean).map((fp) => <option key={fp} value={fp}>{fp}</option>)}
                  </select>
                </Field>
                <Field label="Public Key (pbk)">
                  <input
                    type="text"
                    value={String((stream.realitySettings as AnyObj | undefined)?.publicKey || '')}
                    onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), publicKey: e.target.value } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Short ID (sid)" tip="short_id">
                    <input
                      type="text"
                      value={String((stream.realitySettings as AnyObj | undefined)?.shortId || '')}
                      onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), shortId: e.target.value } })}
                      className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                    />
                  </Field>
                  <Field label="spiderX">
                    <input
                      type="text"
                      value={String((stream.realitySettings as AnyObj | undefined)?.spiderX || '/')}
                      onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), spiderX: e.target.value } })}
                      className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label="mldsa65Verify (Post-Quantum, Optional)">
                    <input
                      type="text"
                      value={String((stream.realitySettings as AnyObj | undefined)?.mldsa65Verify || '')}
                      onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), mldsa65Verify: e.target.value.trim() || undefined } })}
                      placeholder={zh ? '可选 ML-DSA-65 公钥校验' : 'Optional ML-DSA-65 verification key'}
                      className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                    />
                  </Field>
                </div>
              </div>
            )}

            {/* Outbound Sockopt */}
            {net !== 'nexxara' && (() => {
              const so = (stream.sockopt || {}) as AnyObj
              const patchSockopt = (fn: (s: AnyObj) => void) => {
                setStreamField((st) => {
                  const next = { ...((st.sockopt as AnyObj) || {}) }
                  fn(next)
                  for (const k of Object.keys(next)) {
                    if (next[k] === undefined || next[k] === '' || next[k] === false || next[k] === 0) delete next[k]
                  }
                  if (Object.keys(next).length) st.sockopt = next
                  else delete st.sockopt
                })
              }
              return (
                <div className="nx-subtle space-y-2.5 rounded-xl p-3">
                  <div className="text-[11.5px] font-medium text-[var(--fg-secondary)]">
                    {zh ? '底层套接字选项 (sockopt)' : 'Socket Options (sockopt)'}
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <Field label="dialerProxy">
                      <select
                        value={String(so.dialerProxy || '')}
                        onChange={(e) => patchSockopt((s) => { s.dialerProxy = e.target.value || undefined })}
                        className="nx-input nx-mono w-full rounded-md px-2 py-1.5 text-[11.5px]"
                      >
                        <option value="">{zh ? '无' : 'None'}</option>
                        {otherOutboundTags.filter((t) => t && t !== draft.tag).map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="domainStrategy">
                      <select
                        value={String(so.domainStrategy || '')}
                        onChange={(e) => patchSockopt((s) => { s.domainStrategy = e.target.value || undefined })}
                        className="nx-input w-full rounded-md px-2 py-1.5 text-[11.5px]"
                      >
                        {SOCKOPT_DOMAIN_STRATEGIES.map((ds) => (
                          <option key={ds || 'def'} value={ds}>{ds || (zh ? '默认' : 'Default')}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="mark / keepAlive (s)">
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={Number(so.mark || 0) || ''}
                          onChange={(e) => patchSockopt((s) => { s.mark = Number(e.target.value) || undefined })}
                          placeholder="mark"
                          className="nx-input nx-mono rounded-md px-2 py-1.5 text-[11.5px]"
                        />
                        <input
                          type="number"
                          min={0}
                          value={Number(so.tcpKeepAliveInterval || 0) || ''}
                          onChange={(e) => patchSockopt((s) => { s.tcpKeepAliveInterval = Number(e.target.value) || undefined })}
                          placeholder="keepAlive"
                          className="nx-input nx-mono rounded-md px-2 py-1.5 text-[11.5px]"
                        />
                      </div>
                    </Field>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[11.5px]">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="checkbox" checked={Boolean(so.tcpFastOpen)} onChange={(e) => patchSockopt((s) => { s.tcpFastOpen = e.target.checked })} />
                      <span>tcpFastOpen</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="checkbox" checked={Boolean(so.tcpNoDelay)} onChange={(e) => patchSockopt((s) => { s.tcpNoDelay = e.target.checked })} />
                      <span>tcpNoDelay</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="checkbox" checked={Boolean(so.tcpMptcp)} onChange={(e) => patchSockopt((s) => { s.tcpMptcp = e.target.checked })} />
                      <span>tcpMptcp</span>
                    </label>
                  </div>
                </div>
              )
            })()}
          </section>
        )}

        {/* 4. Mux & Proxy Chain */}
        <section className="space-y-3 border-t border-[var(--border)] pt-5">
          <SectionTitle>{zh ? '多路复用与前置代理链' : 'Mux & Proxy Chain'}</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="nx-subtle space-y-2 rounded-xl p-3">
              {(() => {
                const muxDisabledReason =
                  net === 'nexxara'
                    ? (zh ? 'nexxara 集群总线已原生独立多流，无需开启 Xray Mux' : 'nexxara bus uses native independent streams; Xray Mux is disabled')
                    : proto === 'vless' && Boolean(user0.flow)
                      ? (zh ? '已启用 VLESS Vision Flow，与 Mux 互斥' : 'Conflicts with VLESS Vision Flow')
                      : !isPeerProto
                        ? (zh ? '当前直连/黑洞协议不支持 Mux' : 'Not applicable to this outbound protocol')
                        : ''
                const disableMuxToggle = Boolean(muxDisabledReason) && !mux.enabled
                return (
                  <>
                    <label className={`flex items-center justify-between ${disableMuxToggle ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}`}>
                      <span className="inline-flex items-center gap-1">
                        <span>{zh ? '启用 Mux 多路复用' : 'Enable Mux'}</span>
                        <HelpTip term="mux" size="xs" />
                      </span>
                      <input
                        type="checkbox"
                        disabled={disableMuxToggle}
                        checked={Boolean(mux.enabled)}
                        onChange={(e) =>
                          patch((d) => {
                            if (e.target.checked) d.mux = { enabled: true, concurrency: 8 }
                            else delete d.mux
                          })
                        }
                      />
                    </label>
                    {muxDisabledReason && (
                      <p className="text-[11px] text-[var(--fg-muted)]">{muxDisabledReason}</p>
                    )}
                  </>
                )
              })()}
              {Boolean(mux.enabled) && (
                <Field label={zh ? '并发数 (concurrency)' : 'Concurrency'}>
                  <input
                    type="number"
                    value={Number(mux.concurrency || 8)}
                    onChange={(e) => patch((d) => { d.mux = { ...mux, concurrency: Number(e.target.value) || 8 } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1 text-[12px]"
                  />
                </Field>
              )}
            </div>

            <div className="nx-subtle rounded-xl p-3">
              <Field label={zh ? '前置代理出站 (proxySettings.tag)' : 'Dialer Proxy Tag'} tip="proxy_chaining">
                <select
                  value={String(proxySettings.tag || '')}
                  onChange={(e) =>
                    patch((d) => {
                      if (e.target.value) d.proxySettings = { tag: e.target.value }
                      else delete d.proxySettings
                    })
                  }
                  className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                >
                  <option value="">{zh ? '无（直连拨号）' : 'None (Direct)'}</option>
                  {otherOutboundTags.filter((t) => t && t !== draft.tag).map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </Field>
            </div>
          </div>
        </section>

        <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-4">
          <Button variant="secondary" onClick={onClose}>{zh ? '取消' : 'Cancel'}</Button>
          <Button variant="primary" onClick={() => { onSave(draft); onClose() }}>
            {zh ? '确认修改' : 'Apply Changes'}
          </Button>
        </div>
      </div>
    </Drawer>
  )
}
