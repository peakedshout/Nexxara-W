import { useEffect, useState } from "react"
import { AlertTriangle, Dices, Plus, Sparkles, Trash2 } from "lucide-react"
import type { ClusterTransportPolicy } from "../../../api/types"
import { TransportPolicyFields } from "../../../components/TransportPolicyFields"
import { Button, CopyButton, Drawer, HelpTip } from "../../../design-system/primitives"
import {
  defaultInboundByProtocol,
  genBase64Key,
  genHex,
  genUUID,
  SS_METHODS,
  STREAM_NETWORKS,
  VLESS_FLOWS,
  type AnyObj,
} from "../../../lib/xraySchemas"
import { useConnectionStore } from "../../../stores/connectionStore"
import { useUIStore } from "../../../stores/uiStore"
import { InboundTlsCertSection } from "./InboundTlsCertSection"
import { BufferedCsvInput, Field, SectionTitle, type TransportRef } from "./shared"

export function InboundConfigDrawer({
  open,
  initial,
  transports,
  onClose,
  onSave,
}: {
  open: boolean
  initial: AnyObj | null
  transports: TransportRef[]
  onClose: () => void
  onSave: (next: AnyObj) => void
}) {
  const { lang, notify } = useUIStore()
  const { getClient } = useConnectionStore()
  const zh = lang === 'zh'
  const [draft, setDraft] = useState<AnyObj>({})

  const [generatedRealityPub, setGeneratedRealityPub] = useState('')
  const [generatedWgPub, setGeneratedWgPub] = useState('')

  useEffect(() => {
    if (open && initial) {
      setDraft(structuredClone(initial))
      setGeneratedRealityPub('')
      setGeneratedWgPub('')
    }
  }, [open, initial])

  if (!open) return null

  const patch = (fn: (d: AnyObj) => void) => {
    setDraft((prev) => {
      const next = structuredClone(prev)
      fn(next)
      return next
    })
  }

  const proto = String(draft.protocol || 'vless')
  const settings = (draft.settings || {}) as AnyObj
  const stream = (draft.streamSettings || {}) as AnyObj
  const net = String(stream.network || 'tcp')
  const sec = String(stream.security || 'none')
  const sniffing = (draft.sniffing || {}) as AnyObj
  const sockopt = (stream.sockopt || {}) as AnyObj
  const clients = (settings.clients as AnyObj[] | undefined) || []
  const accounts = (settings.accounts as AnyObj[] | undefined) || []
  const wgPeers = (settings.peers as AnyObj[] | undefined) || []
  const isNexxara = net === 'nexxara'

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
      title={zh ? `入站详细配置 · ${String(draft.tag || '')}` : `Inbound · ${String(draft.tag || '')}`}
      widthClass="max-w-2xl"
    >
      <div className="space-y-6 text-[12.5px]">
        {/* 1. Core Identity */}
        <section className="space-y-3">
          <SectionTitle>{zh ? '基础设置' : 'General'}</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={zh ? '标签 (tag)' : 'Tag'}>
              <input
                type="text"
                value={String(draft.tag || '')}
                onChange={(e) => patch((d) => { d.tag = e.target.value })}
                className="nx-input nx-mono w-full rounded-lg px-3 py-1.5"
              />
            </Field>
            <Field label={zh ? '入站协议' : 'Protocol'}>
              <select
                value={proto}
                onChange={(e) => {
                  const nextProto = e.target.value
                  const rebuilt = defaultInboundByProtocol(nextProto, String(draft.tag || `${nextProto}-in`), Number(draft.port || 5210))
                  if (draft.streamSettings) {
                    rebuilt.streamSettings = draft.streamSettings
                    if ((draft.streamSettings as AnyObj).network === 'nexxara') {
                      delete rebuilt.listen
                      delete rebuilt.port
                    }
                  }
                  setDraft(rebuilt)
                }}
                className="nx-input w-full rounded-lg px-3 py-1.5"
              >
                <option value="vless">VLESS</option>
                <option value="vmess">VMess</option>
                <option value="trojan">Trojan</option>
                <option value="shadowsocks">Shadowsocks / SS2022</option>
                <option value="socks">SOCKS5</option>
                <option value="http">HTTP</option>
                <option value="dokodemo-door">Dokodemo-door (任意门转发)</option>
                <option value="wireguard">WireGuard</option>
              </select>
            </Field>

            {!isNexxara && (
              <>
                <Field label={zh ? '监听地址 (listen)' : 'Listen'}>
                  <input
                    type="text"
                    value={String(draft.listen || '0.0.0.0')}
                    onChange={(e) => patch((d) => { d.listen = e.target.value })}
                    placeholder="0.0.0.0 / 127.0.0.1"
                    className="nx-input nx-mono w-full rounded-lg px-3 py-1.5"
                  />
                </Field>
                <Field label={zh ? '监听端口 (port)' : 'Port'}>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draft.port ? String(draft.port) : ''}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 5)
                      patch((d) => { d.port = digits ? Number(digits) : 0 })
                    }}
                    placeholder="5210"
                    className="nx-input nx-mono w-full rounded-lg px-3 py-1.5"
                  />
                </Field>
              </>
            )}
          </div>
        </section>

        {/* 2. Protocol-Specific Settings */}
        <section className="space-y-3 border-t border-[var(--border)] pt-5">
          <SectionTitle>{zh ? `协议参数 (${proto.toUpperCase()})` : `${proto.toUpperCase()} Settings`}</SectionTitle>

          {/* VLESS / VMess / Trojan Multi-Client Manager */}
          {(proto === 'vless' || proto === 'vmess' || proto === 'trojan') && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[var(--fg-muted)]">{zh ? `客户端列表 (${clients.length})` : `Clients (${clients.length})`}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    patch((d) => {
                      const st = (d.settings || {}) as AnyObj
                      const list = [...((st.clients as AnyObj[] | undefined) || [])]
                      if (proto === 'vless') list.push({ id: genUUID(), flow: '', email: '' })
                      else if (proto === 'vmess') list.push({ id: genUUID(), alterId: 0, email: '' })
                      else list.push({ password: genUUID(), email: '' })
                      d.settings = { ...st, clients: list, ...(proto === 'vless' ? { decryption: st.decryption || 'none' } : {}) }
                    })
                  }
                >
                  <Plus className="h-3 w-3" /> {zh ? '添加用户' : 'Add Client'}
                </Button>
              </div>

              {proto === 'vless' && !((net === 'tcp' || net === 'raw') && (sec === 'tls' || sec === 'reality')) && clients.some((c) => Boolean(c.flow)) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-300">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    {zh
                      ? '检测到不兼容的 VLESS Flow：xtls-rprx-vision 仅支持 TCP/Raw + TLS/REALITY，当前传输层必须留空。'
                      : 'Incompatible VLESS Flow detected: xtls-rprx-vision requires TCP/Raw + TLS/REALITY and must be cleared.'}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      patch((d) => {
                        const list = (((d.settings as AnyObj)?.clients as AnyObj[]) || []).map((c) => {
                          const next = { ...c }
                          delete next.flow
                          return next
                        })
                        d.settings = { ...(d.settings as AnyObj), clients: list }
                      })
                    }
                  >
                    {zh ? '一键清除 Flow' : 'Clear Flow'}
                  </Button>
                </div>
              )}

              {clients.map((c, idx) => (
                <div key={idx} className="nx-subtle space-y-2 rounded-xl p-3">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={String(proto === 'trojan' ? c.password || '' : c.id || '')}
                      onChange={(e) =>
                        patch((d) => {
                          const list = [...(((d.settings as AnyObj)?.clients as AnyObj[]) || [])]
                          const key = proto === 'trojan' ? 'password' : 'id'
                          list[idx] = { ...list[idx], [key]: e.target.value }
                          d.settings = { ...(d.settings as AnyObj), clients: list }
                        })
                      }
                      placeholder={proto === 'trojan' ? 'Password' : 'UUID'}
                      className="nx-input nx-mono min-w-0 flex-1 rounded-md px-2.5 py-1.5 text-[11.5px]"
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      title={zh ? '随机生成' : 'Generate'}
                      onClick={() =>
                        patch((d) => {
                          const list = [...(((d.settings as AnyObj)?.clients as AnyObj[]) || [])]
                          const key = proto === 'trojan' ? 'password' : 'id'
                          list[idx] = { ...list[idx], [key]: genUUID() }
                          d.settings = { ...(d.settings as AnyObj), clients: list }
                        })
                      }
                    >
                      <Dices className="h-3.5 w-3.5" />
                    </Button>
                    {clients.length > 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          patch((d) => {
                            const list = (((d.settings as AnyObj)?.clients as AnyObj[]) || []).filter((_, i) => i !== idx)
                            d.settings = { ...(d.settings as AnyObj), clients: list }
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={String(c.email || '')}
                      onChange={(e) =>
                        patch((d) => {
                          const list = [...(((d.settings as AnyObj)?.clients as AnyObj[]) || [])]
                          list[idx] = { ...list[idx], email: e.target.value || undefined }
                          d.settings = { ...(d.settings as AnyObj), clients: list }
                        })
                      }
                      placeholder={zh ? '备注/邮箱 (email，可选)' : 'Email / Note (optional)'}
                      className="nx-input rounded-md px-2.5 py-1 text-[11.5px]"
                    />
                    {proto === 'vless' && (() => {
                      const canUseVision = (net === 'tcp' || net === 'raw') && (sec === 'tls' || sec === 'reality')
                      return (
                        <select
                          value={String(c.flow || '')}
                          disabled={!canUseVision && !c.flow}
                          title={!canUseVision ? (zh ? '仅 TCP/Raw + TLS/REALITY 支持 xtls-rprx-vision' : 'Vision requires TCP/Raw + TLS/REALITY') : undefined}
                          onChange={(e) =>
                            patch((d) => {
                              const list = [...(((d.settings as AnyObj)?.clients as AnyObj[]) || [])]
                              list[idx] = { ...list[idx], flow: e.target.value || undefined }
                              d.settings = { ...(d.settings as AnyObj), clients: list }
                            })
                          }
                          className="nx-input rounded-md px-2 py-1 text-[11.5px] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {VLESS_FLOWS.map((f) => (
                            <option key={f || 'none'} value={f} disabled={Boolean(f) && !canUseVision}>
                              {f ? `flow: ${f}` : canUseVision ? (zh ? '流控：无' : 'Flow: none') : (zh ? '流控：不可用（需 TLS/REALITY）' : 'Flow: N/A (needs TLS/REALITY)')}
                            </option>
                          ))}
                        </select>
                      )
                    })()}
                    {proto === 'vmess' && (
                      <input
                        type="number"
                        value={Number(c.alterId || 0)}
                        onChange={(e) =>
                          patch((d) => {
                            const list = [...(((d.settings as AnyObj)?.clients as AnyObj[]) || [])]
                            list[idx] = { ...list[idx], alterId: Number(e.target.value) || 0 }
                            d.settings = { ...(d.settings as AnyObj), clients: list }
                          })
                        }
                        placeholder="alterId (0)"
                        className="nx-input nx-mono rounded-md px-2.5 py-1 text-[11.5px]"
                      />
                    )}
                  </div>
                </div>
              ))}

              {proto === 'vless' && (
                <Field label={zh ? '解密参数 (decryption)' : 'Decryption'}>
                  <input
                    type="text"
                    value={String(settings.decryption || 'none')}
                    onChange={(e) => patch((d) => { d.settings = { ...((d.settings as AnyObj) || {}), decryption: e.target.value || 'none' } })}
                    placeholder="none"
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                  />
                </Field>
              )}

              {(proto === 'vless' || proto === 'trojan') && (() => {
                const fallbacks = (settings.fallbacks as AnyObj[] | undefined) || []
                return (
                  <div className="space-y-2 border-t border-[var(--border)] pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11.5px] font-medium text-[var(--fg-secondary)]">
                        {zh ? `回落分流 (fallbacks · ${fallbacks.length})` : `Fallbacks (${fallbacks.length})`}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          patch((d) => {
                            const st = (d.settings || {}) as AnyObj
                            const cur = Array.isArray(st.fallbacks) ? [...(st.fallbacks as AnyObj[])] : []
                            cur.push({ dest: 80, xver: 0 })
                            d.settings = { ...st, fallbacks: cur }
                          })
                        }
                      >
                        <Plus className="h-3 w-3" /> {zh ? '添加回落' : 'Add Fallback'}
                      </Button>
                    </div>
                    {fallbacks.map((fb, fIdx) => (
                      <div key={fIdx} className="nx-subtle grid grid-cols-1 gap-1.5 rounded-lg p-2.5 sm:grid-cols-12">
                        <input
                          type="text"
                          value={String(fb.name || '')}
                          onChange={(e) =>
                            patch((d) => {
                              const cur = [...(((d.settings as AnyObj)?.fallbacks as AnyObj[]) || [])]
                              cur[fIdx] = { ...cur[fIdx], name: e.target.value || undefined }
                              d.settings = { ...(d.settings as AnyObj), fallbacks: cur }
                            })
                          }
                          placeholder="SNI name"
                          className="nx-input nx-mono rounded-md px-2 py-1 text-[11px] sm:col-span-2"
                        />
                        <input
                          type="text"
                          value={String(fb.alpn || '')}
                          onChange={(e) =>
                            patch((d) => {
                              const cur = [...(((d.settings as AnyObj)?.fallbacks as AnyObj[]) || [])]
                              cur[fIdx] = { ...cur[fIdx], alpn: e.target.value || undefined }
                              d.settings = { ...(d.settings as AnyObj), fallbacks: cur }
                            })
                          }
                          placeholder="alpn (h2)"
                          className="nx-input nx-mono rounded-md px-2 py-1 text-[11px] sm:col-span-2"
                        />
                        <input
                          type="text"
                          value={String(fb.path || '')}
                          onChange={(e) =>
                            patch((d) => {
                              const cur = [...(((d.settings as AnyObj)?.fallbacks as AnyObj[]) || [])]
                              cur[fIdx] = { ...cur[fIdx], path: e.target.value || undefined }
                              d.settings = { ...(d.settings as AnyObj), fallbacks: cur }
                            })
                          }
                          placeholder="/ws"
                          className="nx-input nx-mono rounded-md px-2 py-1 text-[11px] sm:col-span-3"
                        />
                        <input
                          type="text"
                          value={fb.dest !== undefined ? String(fb.dest) : ''}
                          onChange={(e) =>
                            patch((d) => {
                              const cur = [...(((d.settings as AnyObj)?.fallbacks as AnyObj[]) || [])]
                              const raw = e.target.value.trim()
                              cur[fIdx] = { ...cur[fIdx], dest: /^\d+$/.test(raw) ? Number(raw) : raw }
                              d.settings = { ...(d.settings as AnyObj), fallbacks: cur }
                            })
                          }
                          placeholder="80 / 127.0.0.1:8080"
                          className="nx-input nx-mono rounded-md px-2 py-1 text-[11px] sm:col-span-3"
                        />
                        <input
                          type="number"
                          min={0}
                          max={2}
                          value={Number(fb.xver || 0)}
                          onChange={(e) =>
                            patch((d) => {
                              const cur = [...(((d.settings as AnyObj)?.fallbacks as AnyObj[]) || [])]
                              cur[fIdx] = { ...cur[fIdx], xver: Number(e.target.value) || 0 }
                              d.settings = { ...(d.settings as AnyObj), fallbacks: cur }
                            })
                          }
                          title="xver (0|1|2)"
                          className="nx-input nx-mono rounded-md px-2 py-1 text-[11px] sm:col-span-1"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            patch((d) => {
                              const cur = (((d.settings as AnyObj)?.fallbacks as AnyObj[]) || []).filter((_, i) => i !== fIdx)
                              const nextSt = { ...(d.settings as AnyObj) }
                              if (cur.length) nextSt.fallbacks = cur
                              else delete nextSt.fallbacks
                              d.settings = nextSt
                            })
                          }
                          className="flex cursor-pointer items-center justify-center text-red-500 sm:col-span-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )
              })()}
            </div>
          )}

          {/* Shadowsocks */}
          {proto === 'shadowsocks' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={zh ? '加密算法 (method)' : 'Method'}>
                <select
                  value={String(settings.method || '2022-blake3-aes-128-gcm')}
                  onChange={(e) => patch((d) => { d.settings = { ...settings, method: e.target.value } })}
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                >
                  {SS_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </Field>
              <Field label={zh ? '网络类型 (network)' : 'Network'}>
                <select
                  value={String(settings.network || 'tcp,udp')}
                  onChange={(e) => patch((d) => { d.settings = { ...settings, network: e.target.value } })}
                  className="nx-input w-full rounded-lg px-2.5 py-1.5"
                >
                  <option value="tcp,udp">tcp,udp</option>
                  <option value="tcp">tcp</option>
                  <option value="udp">udp</option>
                </select>
              </Field>
              <div className="sm:col-span-2">
                <Field label={zh ? '密钥 (password)' : 'Password'}>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={String(settings.password || '')}
                      onChange={(e) => patch((d) => { d.settings = { ...settings, password: e.target.value } })}
                      className="nx-input nx-mono flex-1 rounded-lg px-3 py-1.5"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const is256 = String(settings.method || '').includes('256') || String(settings.method || '').includes('chacha')
                        patch((d) => { d.settings = { ...settings, password: genBase64Key(is256 ? 32 : 16) } })
                      }}
                    >
                      <Dices className="h-3.5 w-3.5" /> {zh ? '生成密钥' : 'Keygen'}
                    </Button>
                  </div>
                </Field>
              </div>
            </div>
          )}

          {/* SOCKS5 / HTTP */}
          {(proto === 'socks' || proto === 'http') && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-4">
                {proto === 'socks' && (
                  <>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(settings.udp ?? true)}
                        onChange={(e) => patch((d) => { d.settings = { ...settings, udp: e.target.checked } })}
                      />
                      <span>{zh ? '启用 UDP 转发' : 'Enable UDP'}</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={settings.auth === 'password'}
                        onChange={(e) =>
                          patch((d) => {
                            if (e.target.checked) {
                              d.settings = { ...settings, auth: 'password', accounts: accounts.length ? accounts : [{ user: 'user', pass: genHex(12) }] }
                            } else {
                              const next: AnyObj = { ...settings, auth: 'noauth' }
                              delete next.accounts
                              d.settings = next
                            }
                          })
                        }
                      />
                      <span>{zh ? '启用账号密码认证' : 'Password Auth'}</span>
                    </label>
                  </>
                )}
                {proto === 'http' && (
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(settings.allowTransparent)}
                      onChange={(e) => patch((d) => { d.settings = { ...settings, allowTransparent: e.target.checked } })}
                    />
                    <span>{zh ? '允许透明代理 (allowTransparent)' : 'Allow Transparent'}</span>
                  </label>
                )}
              </div>

              {(proto === 'http' || settings.auth === 'password') && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] text-[var(--fg-muted)]">{zh ? '认证账号（留空则免认证）' : 'Auth Accounts'}</span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        patch((d) => {
                          d.settings = { ...settings, accounts: [...accounts, { user: `user${accounts.length + 1}`, pass: genHex(10) }] }
                        })
                      }
                    >
                      <Plus className="h-3 w-3" /> {zh ? '添加账号' : 'Add Account'}
                    </Button>
                  </div>
                  {accounts.map((acc, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2">
                      <input
                        type="text"
                        value={String(acc.user || '')}
                        onChange={(e) =>
                          patch((d) => {
                            const next = [...accounts]
                            next[idx] = { ...next[idx], user: e.target.value }
                            d.settings = { ...settings, accounts: next }
                          })
                        }
                        placeholder="user"
                        className="nx-input nx-mono col-span-5 rounded-md px-2.5 py-1 text-[12px]"
                      />
                      <input
                        type="text"
                        value={String(acc.pass || '')}
                        onChange={(e) =>
                          patch((d) => {
                            const next = [...accounts]
                            next[idx] = { ...next[idx], pass: e.target.value }
                            d.settings = { ...settings, accounts: next }
                          })
                        }
                        placeholder="pass"
                        className="nx-input nx-mono col-span-6 rounded-md px-2.5 py-1 text-[12px]"
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          patch((d) => {
                            const next = accounts.filter((_, i) => i !== idx)
                            d.settings = { ...settings, accounts: next.length ? next : undefined }
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Dokodemo-door */}
          {proto === 'dokodemo-door' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label={zh ? '转发目标地址' : 'Target Address'}>
                <input
                  type="text"
                  value={String(settings.address || '')}
                  onChange={(e) => patch((d) => { d.settings = { ...settings, address: e.target.value } })}
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                />
              </Field>
              <Field label={zh ? '转发目标端口' : 'Target Port'}>
                <input
                  type="text"
                  inputMode="numeric"
                  value={settings.port ? String(settings.port) : ''}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 5)
                    patch((d) => { d.settings = { ...settings, port: digits ? Number(digits) : 0 } })
                  }}
                  placeholder="80"
                  className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                />
              </Field>
              <Field label={zh ? '协议 (network)' : 'Network'}>
                <select
                  value={String(settings.network || 'tcp,udp')}
                  onChange={(e) => patch((d) => { d.settings = { ...settings, network: e.target.value } })}
                  className="nx-input w-full rounded-lg px-2.5 py-1.5"
                >
                  <option value="tcp,udp">tcp,udp</option>
                  <option value="tcp">tcp</option>
                  <option value="udp">udp</option>
                </select>
              </Field>
              <label className="flex cursor-pointer items-center gap-2 sm:col-span-3">
                <input
                  type="checkbox"
                  checked={Boolean(settings.followRedirect)}
                  onChange={(e) => patch((d) => { d.settings = { ...settings, followRedirect: e.target.checked } })}
                />
                <span>{zh ? '透明代理重定向 (followRedirect)' : 'Follow Redirect (TProxy)'}</span>
              </label>
            </div>
          )}

          {/* WireGuard */}
          {proto === 'wireguard' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Secret Key">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={String(settings.secretKey || '')}
                      onChange={(e) => patch((d) => { d.settings = { ...settings, secretKey: e.target.value } })}
                      className="nx-input nx-mono flex-1 rounded-lg px-2.5 py-1.5"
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
                <Field label="MTU">
                  <input
                    type="number"
                    value={Number(settings.mtu || 1420)}
                    onChange={(e) => patch((d) => { d.settings = { ...settings, mtu: Number(e.target.value) || 1420 } })}
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                  />
                </Field>
                <Field label={zh ? '对端 Public Key' : 'Peer Public Key'}>
                  <input
                    type="text"
                    value={String(wgPeers[0]?.publicKey || '')}
                    onChange={(e) =>
                      patch((d) => {
                        const p0 = wgPeers[0] || { allowedIPs: ['0.0.0.0/0'] }
                        d.settings = { ...settings, peers: [{ ...p0, publicKey: e.target.value }] }
                      })
                    }
                    className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5"
                  />
                </Field>
                <Field label="Allowed IPs">
                  <BufferedCsvInput
                    value={(wgPeers[0]?.allowedIPs as string[] | undefined) || ['0.0.0.0/0']}
                    onCommit={(arr) =>
                      patch((d) => {
                        const p0 = wgPeers[0] || { publicKey: '' }
                        d.settings = { ...settings, peers: [{ ...p0, allowedIPs: arr }] }
                      })
                    }
                    placeholder="0.0.0.0/0"
                  />
                </Field>
              </div>
              {generatedWgPub && (
                <div className="nx-subtle flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-[11.5px]">
                  <span className="truncate">
                    <span className="text-[var(--fg-muted)]">{zh ? '对应客户端公钥：' : 'Public Key: '}</span>
                    <span className="nx-mono font-medium">{generatedWgPub}</span>
                  </span>
                  <CopyButton text={generatedWgPub} />
                </div>
              )}
            </div>
          )}
        </section>

        {/* 3. Transport & Security Layer */}
        <section className="space-y-3 border-t border-[var(--border)] pt-5">
          <SectionTitle>{zh ? '传输方式与安全层' : 'Transport & Security'}</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={zh ? '传输协议 (network)' : 'Network'}>
              <select
                value={net}
                onChange={(e) => {
                  const v = e.target.value
                  patch((d) => {
                    const prevSt = (d.streamSettings || {}) as AnyObj
                    if (v === 'nexxara') {
                      delete d.listen
                      delete d.port
                      if (d.protocol === 'vless' && Array.isArray((d.settings as AnyObj)?.clients)) {
                        const list = ((d.settings as AnyObj).clients as AnyObj[]).map((c) => {
                          const next = { ...c }
                          delete next.flow
                          return next
                        })
                        d.settings = { ...(d.settings as AnyObj), clients: list }
                      }
                      d.streamSettings = {
                        network: 'nexxara',
                        nexxaraSettings:
                          transports.length > 0
                            ? { backend: transports[0].name, endpoint: 'default' }
                            : { backend: 'cluster', endpoint: 'egress:default' },
                      }
                    } else {
                      const nextSt: AnyObj = { network: v, security: prevSt.security && prevSt.security !== 'none' ? prevSt.security : 'none' }
                      if (v !== 'tcp' && v !== 'raw' && d.protocol === 'vless' && Array.isArray((d.settings as AnyObj)?.clients)) {
                        const list = ((d.settings as AnyObj).clients as AnyObj[]).map((c) => {
                          const next = { ...c }
                          delete next.flow
                          return next
                        })
                        d.settings = { ...(d.settings as AnyObj), clients: list }
                      }
                      if (v === 'ws') nextSt.wsSettings = { path: '/ws' }
                      else if (v === 'grpc') nextSt.grpcSettings = { serviceName: 'nx' }
                      else if (v === 'xhttp') nextSt.xhttpSettings = { path: '/xhttp', mode: 'auto' }
                      else if (v === 'httpupgrade') nextSt.httpupgradeSettings = { path: '/upgrade' }
                      else if (v === 'kcp') nextSt.kcpSettings = { mtu: 1350, tti: 50, congestion: true, header: { type: 'none' } }
                      if (prevSt.tlsSettings) nextSt.tlsSettings = prevSt.tlsSettings
                      if (prevSt.realitySettings) nextSt.realitySettings = prevSt.realitySettings
                      d.streamSettings = nextSt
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

            {isNexxara ? (
              <Field label={zh ? '传输总线 (backend)' : 'Data Bus (backend)'}>
                <select
                  value={String((stream.nexxaraSettings as AnyObj | undefined)?.backend || 'default')}
                  onChange={(e) =>
                    setStreamField((st) => {
                      const prev = { ...((st.nexxaraSettings as AnyObj) || {}) }
                      prev.backend = e.target.value
                      st.nexxaraSettings = prev
                    })
                  }
                  className="nx-input nx-mono w-full rounded-lg px-3 py-1.5"
                >
                  <option value="cluster">{zh ? 'cluster（节点共享集群总线）' : 'cluster (Node-Shared Cluster Bus)'}</option>
                  <option value="default">{zh ? 'default（默认总线别名）' : 'default (Default Bus Alias)'}</option>
                  {transports.map((t) => (
                    <option key={t.name} value={t.name}>{`${t.name} (${t.type})`}</option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field label={zh ? '传输安全 (security)' : 'Security'}>
                <select
                  value={sec}
                  onChange={(e) => {
                    const v = e.target.value
                    setStreamField((st) => {
                      st.security = v
                      if (v === 'tls' && !st.tlsSettings) {
                        st.tlsSettings = { serverName: '', alpn: ['h2', 'http/1.1'], certificates: [{ certificateFile: '', keyFile: '' }] }
                      } else if (v === 'reality' && !st.realitySettings) {
                        st.realitySettings = {
                          dest: 'www.microsoft.com:443',
                          serverNames: ['www.microsoft.com'],
                          privateKey: '',
                          shortIds: [genHex(8)],
                          xver: 0,
                        }
                      }
                      if (v !== 'tls') delete st.tlsSettings
                      if (v !== 'reality') delete st.realitySettings
                    })
                    if (v === 'none' && proto === 'vless') {
                      patch((d) => {
                        if (Array.isArray((d.settings as AnyObj)?.clients)) {
                          const list = ((d.settings as AnyObj).clients as AnyObj[]).map((c) => {
                            const next = { ...c }
                            delete next.flow
                            return next
                          })
                          d.settings = { ...(d.settings as AnyObj), clients: list }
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

          {isNexxara && (
            <div className="nx-subtle space-y-2 rounded-xl p-3">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--fg-secondary)]">
                <span>{zh ? '逻辑出口标识 (endpoint · Live Export)' : 'Logical Endpoint (endpoint · Live Export)'}</span>
                <HelpTip term="live_export" size="xs" />
              </div>
              <input
                type="text"
                value={String((stream.nexxaraSettings as AnyObj | undefined)?.endpoint ?? '')}
                onChange={(e) =>
                  setStreamField((st) => {
                    const prev = { ...((st.nexxaraSettings as AnyObj) || {}) }
                    prev.endpoint = e.target.value
                    st.nexxaraSettings = prev
                  })
                }
                placeholder="egress:hk / service:nas / default"
                className="nx-input nx-mono w-full rounded-lg px-3 py-1.5 text-[12px]"
              />
              <TransportPolicyFields
                value={(stream.nexxaraSettings as AnyObj | undefined)?.transportPolicy as ClusterTransportPolicy | undefined}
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
                title={zh ? '出口传输协议策略覆盖 (transportPolicy · 可选)' : 'Export Transport Policy Override (Optional)'}
              />
            </div>
          )}

          {/* Network-Specific Fields */}
          {(net === 'tcp' || net === 'raw') && (() => {
            const tcpSt = (stream.tcpSettings || stream.rawSettings || {}) as AnyObj
            const hdr = (tcpSt.header || {}) as AnyObj
            const hdrType = String(hdr.type || 'none')
            const req = (hdr.request || {}) as AnyObj
            const reqHeaders = (req.headers || {}) as AnyObj
            return (
              <div className="nx-subtle space-y-2.5 rounded-xl p-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label={zh ? 'TCP 伪装头 (header.type)' : 'TCP Header Masquerade'}>
                    <select
                      value={hdrType}
                      onChange={(e) =>
                        setStreamField((st) => {
                          const key = net === 'raw' ? 'rawSettings' : 'tcpSettings'
                          const prev = { ...((st[key] as AnyObj) || {}) }
                          if (e.target.value === 'http') {
                            prev.header = {
                              type: 'http',
                              request: { path: ['/'], headers: { Host: ['www.bing.com'] } },
                            }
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
                  <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-[12px]">
                    <input
                      type="checkbox"
                      checked={Boolean(tcpSt.acceptProxyProtocol)}
                      onChange={(e) =>
                        setStreamField((st) => {
                          const key = net === 'raw' ? 'rawSettings' : 'tcpSettings'
                          const prev = { ...((st[key] as AnyObj) || {}) }
                          if (e.target.checked) prev.acceptProxyProtocol = true
                          else delete prev.acceptProxyProtocol
                          if (Object.keys(prev).length) st[key] = prev
                          else delete st[key]
                        })
                      }
                    />
                    <span>acceptProxyProtocol</span>
                  </label>
                </div>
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
                        placeholder="/, /index.html"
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
                        placeholder="www.bing.com"
                      />
                    </Field>
                  </div>
                )}
              </div>
            )
          })()}

          {net === 'ws' && (
            <div className="nx-subtle grid grid-cols-1 gap-3 rounded-xl p-3 sm:grid-cols-3">
              <Field label="Path">
                <input
                  type="text"
                  value={String((stream.wsSettings as AnyObj | undefined)?.path || '/ws')}
                  onChange={(e) => setStreamField((st) => { st.wsSettings = { ...((st.wsSettings as AnyObj) || {}), path: e.target.value } })}
                  className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                />
              </Field>
              <Field label="Host">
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
              <Field label={zh ? '心跳周期 (heartbeatPeriod)' : 'Heartbeat (s)'}>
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
              <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-[12px]">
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
            <div className="nx-subtle grid grid-cols-3 gap-3 rounded-xl p-3">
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
                      st[`${net}Settings`] = { ...((st[`${net}Settings`] as AnyObj) || {}), host: e.target.value || undefined }
                    })
                  }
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
            <div className="nx-subtle grid grid-cols-3 gap-3 rounded-xl p-3">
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
            </div>
          )}

          {/* Security-Specific Fields (Web-Native TLS Cert Manager + REALITY Keygen) */}
          {sec === 'tls' && !isNexxara && (
            <InboundTlsCertSection open={open} stream={stream} zh={zh} setStreamField={setStreamField} />
          )}

          {sec === 'reality' && !isNexxara && (
            <div className="nx-subtle space-y-3 rounded-xl p-3.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--fg-secondary)]">
                  <span>REALITY X25519</span>
                  <HelpTip term="reality" size="xs" />
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    try {
                      const res = await getClient().keygen({ type: 'reality_x25519' })
                      if (res.privateKey) {
                        setStreamField((st) => {
                          const cur = (st.realitySettings as AnyObj) || { dest: 'www.microsoft.com:443', serverNames: ['www.microsoft.com'] }
                          st.realitySettings = { ...cur, privateKey: res.privateKey, shortIds: [res.shortId || genHex(8)] }
                        })
                        setGeneratedRealityPub(res.publicKey || '')
                        notify('ok', zh ? '已生成 REALITY X25519 密钥对' : 'REALITY keypair generated')
                      }
                    } catch (err) {
                      notify('err', zh ? '生成失败' : 'Keygen failed', err instanceof Error ? err.message : String(err))
                    }
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5" /> {zh ? '一键生成 X25519 密钥对' : 'Generate X25519'}
                </Button>
              </div>
              {generatedRealityPub && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11.5px]">
                  <span className="truncate">
                    <span className="text-emerald-400">{zh ? '客户端 PublicKey (pbk)：' : 'Client pbk: '}</span>
                    <span className="nx-mono font-medium">{generatedRealityPub}</span>
                  </span>
                  <CopyButton text={generatedRealityPub} />
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={zh ? '目标回落 (dest / target)' : 'Target (dest)'}>
                  <input
                    type="text"
                    value={String((stream.realitySettings as AnyObj | undefined)?.dest || (stream.realitySettings as AnyObj | undefined)?.target || 'www.microsoft.com:443')}
                    onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), dest: e.target.value } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label={zh ? 'serverNames (逗号分隔)' : 'serverNames (comma-separated)'} tip="sni">
                  <BufferedCsvInput
                    value={((stream.realitySettings as AnyObj | undefined)?.serverNames as string[] | undefined) || []}
                    onCommit={(arr) =>
                      setStreamField((st) => {
                        st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), serverNames: arr }
                      })
                    }
                    placeholder="www.microsoft.com"
                  />
                </Field>
                <Field label="privateKey">
                  <input
                    type="text"
                    value={String((stream.realitySettings as AnyObj | undefined)?.privateKey || '')}
                    onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), privateKey: e.target.value } })}
                    placeholder="x25519 private key"
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label={zh ? 'shortIds (Hex 逗号分隔)' : 'shortIds (Hex, comma-separated)'} tip="short_id">
                  <BufferedCsvInput
                    value={((stream.realitySettings as AnyObj | undefined)?.shortIds as string[] | undefined) || []}
                    onCommit={(arr) =>
                      setStreamField((st) => {
                        st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), shortIds: arr }
                      })
                    }
                    placeholder="0123456789abcdef"
                  />
                </Field>
                <Field label="xver (0 / 1 / 2)">
                  <input
                    type="number"
                    min={0}
                    max={2}
                    value={Number((stream.realitySettings as AnyObj | undefined)?.xver || 0)}
                    onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), xver: Number(e.target.value) || 0 } })}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label={zh ? '最大时间偏差 ms (maxTimeDiff)' : 'maxTimeDiff (ms)'}>
                  <input
                    type="number"
                    min={0}
                    value={Number((stream.realitySettings as AnyObj | undefined)?.maxTimeDiff || 0) || ''}
                    onChange={(e) =>
                      setStreamField((st) => {
                        const cur = { ...((st.realitySettings as AnyObj) || {}) }
                        const n = Number(e.target.value)
                        if (n > 0) cur.maxTimeDiff = n
                        else delete cur.maxTimeDiff
                        st.realitySettings = cur
                      })
                    }
                    placeholder="0 (unlimited)"
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]"
                  />
                </Field>
                <Field label="minClientVer / maxClientVer">
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={String((stream.realitySettings as AnyObj | undefined)?.minClientVer || '')}
                      onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), minClientVer: e.target.value.trim() || undefined } })}
                      placeholder="min (1.8.0)"
                      className="nx-input nx-mono rounded-md px-2 py-1.5 text-[11.5px]"
                    />
                    <input
                      type="text"
                      value={String((stream.realitySettings as AnyObj | undefined)?.maxClientVer || '')}
                      onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), maxClientVer: e.target.value.trim() || undefined } })}
                      placeholder="max"
                      className="nx-input nx-mono rounded-md px-2 py-1.5 text-[11.5px]"
                    />
                  </div>
                </Field>
                <Field label="mldsa65Seed (Post-Quantum)">
                  <input
                    type="text"
                    value={String((stream.realitySettings as AnyObj | undefined)?.mldsa65Seed || '')}
                    onChange={(e) => setStreamField((st) => { st.realitySettings = { ...((st.realitySettings as AnyObj) || {}), mldsa65Seed: e.target.value.trim() || undefined } })}
                    placeholder={zh ? '可选 ML-DSA-65 种子' : 'Optional ML-DSA-65 seed'}
                    className="nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[11.5px]"
                  />
                </Field>
              </div>
            </div>
          )}
        </section>

        {/* 4. Sniffing & Sockopt */}
        <section className="space-y-3 border-t border-[var(--border)] pt-5">
          <SectionTitle>{zh ? '流量嗅探与底层套接字' : 'Sniffing & Sockopt'}</SectionTitle>
          <div className="nx-subtle space-y-2.5 rounded-xl p-3">
            <label className="flex cursor-pointer items-center justify-between">
              <span className="inline-flex items-center gap-1 font-medium">
                <span>{zh ? '启用流量嗅探 (sniffing)' : 'Enable Sniffing'}</span>
                <HelpTip term="sniffing" size="xs" />
              </span>
              <input
                type="checkbox"
                checked={Boolean(sniffing.enabled)}
                onChange={(e) =>
                  patch((d) => {
                    if (e.target.checked) d.sniffing = { enabled: true, destOverride: ['http', 'tls', 'quic'] }
                    else delete d.sniffing
                  })
                }
              />
            </label>
            {Boolean(sniffing.enabled) && (
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[12px]">
                {(['http', 'tls', 'quic', 'fakedns'] as const).map((k) => {
                  const arr = (sniffing.destOverride as string[] | undefined) || []
                  const checked = arr.includes(k)
                  return (
                    <label key={k} className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          patch((d) => {
                            const cur = ((d.sniffing as AnyObj)?.destOverride as string[]) || []
                            const next = e.target.checked ? [...cur, k] : cur.filter((x) => x !== k)
                            d.sniffing = { ...(d.sniffing as AnyObj), destOverride: next }
                          })
                        }
                      />
                      <span className="nx-mono">{k}</span>
                    </label>
                  )
                })}
                <label className="ml-auto flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(sniffing.routeOnly)}
                    onChange={(e) => patch((d) => { d.sniffing = { ...(d.sniffing as AnyObj), routeOnly: e.target.checked || undefined } })}
                  />
                  <span>routeOnly</span>
                </label>
              </div>
            )}
          </div>

          {!isNexxara && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="TProxy" tip="tproxy">
                <select
                  value={String(sockopt.tproxy || 'off')}
                  onChange={(e) => setStreamField((st) => { st.sockopt = { ...sockopt, tproxy: e.target.value === 'off' ? undefined : e.target.value } })}
                  className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]"
                >
                  <option value="off">off</option>
                  <option value="redirect">redirect</option>
                  <option value="tproxy">tproxy</option>
                </select>
              </Field>
              <label className="nx-subtle flex cursor-pointer items-center justify-between self-end rounded-lg px-3 py-2 text-[12px]">
                <span className="inline-flex items-center gap-1">
                  <span>TCP Fast Open</span>
                  <HelpTip term="tcp_fast_open" size="xs" />
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(sockopt.tcpFastOpen)}
                  onChange={(e) => setStreamField((st) => { st.sockopt = { ...sockopt, tcpFastOpen: e.target.checked || undefined } })}
                />
              </label>
              <label className="nx-subtle flex cursor-pointer items-center justify-between self-end rounded-lg px-3 py-2 text-[12px]">
                <span className="inline-flex items-center gap-1">
                  <span>Proxy Protocol</span>
                  <HelpTip term="proxy_protocol" size="xs" />
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(sockopt.acceptProxyProtocol)}
                  onChange={(e) => setStreamField((st) => { st.sockopt = { ...sockopt, acceptProxyProtocol: e.target.checked || undefined } })}
                />
              </label>
            </div>
          )}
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
