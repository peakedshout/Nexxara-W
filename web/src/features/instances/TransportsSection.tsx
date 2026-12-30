import { Cable, Plus, Trash2 } from 'lucide-react'
import { Button } from '../../design-system/primitives'
import { genHex } from '../../lib/xraySchemas'
import type { ParsedService, TransportItem } from './instancePresets'

export interface TransportsSectionProps {
  transports: TransportItem[]
  onMutate: (mutator: (doc: ParsedService) => void) => void
  zh: boolean
}

export function TransportsSection({ transports, onMutate, zh }: TransportsSectionProps) {
  const addNxrpc = () =>
    onMutate((d) => {
      const list = [...(d.transports || [])]
      list.push({
        name: `nxrpc-${list.length + 1}`,
        type: 'nxrpc_forward',
        networks: [{ network: 'tcp', address: '127.0.0.1:5207' }],
        cryptos: [{ crypto: 'aes-256-gcm', keyRaws: [genHex(32)] }],
      })
      d.transports = list
    })

  const addSSH = () =>
    onMutate((d) => {
      const list = [...(d.transports || [])]
      list.push({
        name: `ssh-${list.length + 1}`,
        type: 'ssh_forward',
        ssh: {
          addr: 'bastion.example.com:22',
          username: 'ops',
          privateKeyPath: './ssh_ed25519.key',
          hostKeyFingerprint: 'SHA256:...',
          keepAliveSec: 20,
        },
      })
      d.transports = list
    })

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Cable className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
            {zh ? `传输隧道后端 (${transports.length})` : `Transports (${transports.length})`}
          </h3>
          <p className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
            {zh
              ? '声明实例级点对点隧道后端（nxrpc / SSH），供入站或出站的 transport 协议通过名称 (backend) 引用；集群总线 (cluster) 无需在此声明。'
              : 'Declare instance-local tunnel backends (nxrpc / SSH) referenced by protocol: transport inbounds/outbounds via backend name.'}
          </p>
        </div>
        <div className="flex gap-1.5">
          <Button size="sm" variant="secondary" onClick={addNxrpc}>
            <Plus className="h-3 w-3" /> nxrpc
          </Button>
          <Button size="sm" variant="secondary" onClick={addSSH}>
            <Plus className="h-3 w-3" /> SSH
          </Button>
        </div>
      </div>

      {transports.length === 0 ? (
        <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
          {zh
            ? '暂无实例级传输后端。如需通过 SSH 跳板机或独立 nxrpc 隧道转发流量，点击上方「+ nxrpc」或「+ SSH」添加后，即可在入站/出站的 backend 下拉框中选择。'
            : 'No instance-local transport backends configured. Add an nxrpc or SSH backend above to select it in inbound/outbound backend fields.'}
        </div>
      ) : (
        <div className="space-y-2">
          {transports.map((tr, idx) => {
            const net0 = (tr.networks && tr.networks[0]) || { network: 'tcp', address: '' }
            const cr0 = (tr.cryptos && tr.cryptos[0]) || { crypto: 'aes-256-gcm', keyRaws: [''] }
            return (
              <div key={idx} className="nx-subtle space-y-2 rounded-xl p-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    type="text"
                    value={tr.name || ''}
                    onChange={(e) =>
                      onMutate((d) => {
                        const list = [...(d.transports || [])]
                        list[idx] = { ...list[idx], name: e.target.value }
                        d.transports = list
                      })
                    }
                    placeholder="backend-name"
                    className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[12px] sm:col-span-3"
                  />
                  <select
                    value={tr.type || 'nxrpc_forward'}
                    onChange={(e) => {
                      const tp = e.target.value
                      onMutate((d) => {
                        const list = [...(d.transports || [])]
                        if (tp.startsWith('ssh_')) {
                          list[idx] = {
                            name: list[idx].name,
                            type: tp,
                            ssh:
                              tp === 'ssh_reverse_server'
                                ? { listenAddr: '0.0.0.0:2222', authorizedKeys: [] }
                                : tp === 'ssh_reverse_client'
                                  ? {
                                      addr: 'public.example.com:2222',
                                      username: 'agent',
                                      privateKeyPath: './ssh_ed25519.key',
                                      hostKeyFingerprint: 'SHA256:...',
                                      remoteBind: 'service-web:0',
                                    }
                                  : {
                                      addr: 'bastion.example.com:22',
                                      username: 'ops',
                                      privateKeyPath: './ssh_ed25519.key',
                                      hostKeyFingerprint: 'SHA256:...',
                                      keepAliveSec: 20,
                                    },
                          }
                        } else {
                          list[idx] = {
                            name: list[idx].name,
                            type: tp,
                            ...(tp === 'nxrpc_reverse_client' ? { nodeName: 'intranet-01' } : {}),
                            networks: [{ network: 'tcp', address: '127.0.0.1:5207' }],
                            cryptos: [{ crypto: 'aes-256-gcm', keyRaws: [genHex(32)] }],
                          }
                        }
                        d.transports = list
                      })
                    }}
                    className="nx-input rounded-md px-2 py-1.5 text-[12px] sm:col-span-3"
                  >
                    <option value="nxrpc_forward">{zh ? 'nxrpc 正向隧道' : 'nxrpc Forward'}</option>
                    <option value="nxrpc_reverse_server">{zh ? 'nxrpc 反向服务端' : 'nxrpc Rev Server'}</option>
                    <option value="nxrpc_reverse_client">{zh ? 'nxrpc 反向客户端' : 'nxrpc Rev Client'}</option>
                    <option value="ssh_forward">{zh ? 'SSH 正向隧道 (direct-tcpip)' : 'SSH Forward'}</option>
                    <option value="ssh_reverse_server">{zh ? 'SSH 反向服务端' : 'SSH Rev Server'}</option>
                    <option value="ssh_reverse_client">{zh ? 'SSH 反向客户端' : 'SSH Rev Client'}</option>
                  </select>
                  {tr.type?.startsWith('ssh_') ? (
                    <input
                      type="text"
                      value={tr.type === 'ssh_reverse_server' ? tr.ssh?.listenAddr || '' : tr.ssh?.addr || ''}
                      onChange={(e) =>
                        onMutate((d) => {
                          const list = [...(d.transports || [])]
                          const cur = list[idx].ssh || {}
                          list[idx] = {
                            ...list[idx],
                            ssh:
                              tr.type === 'ssh_reverse_server'
                                ? { ...cur, listenAddr: e.target.value }
                                : { ...cur, addr: e.target.value },
                          }
                          d.transports = list
                        })
                      }
                      placeholder={tr.type === 'ssh_reverse_server' ? '0.0.0.0:2222' : 'bastion.example.com:22'}
                      className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[11.5px] sm:col-span-5"
                    />
                  ) : (
                    <>
                      <select
                        value={net0.network || 'tcp'}
                        onChange={(e) =>
                          onMutate((d) => {
                            const list = [...(d.transports || [])]
                            list[idx] = { ...list[idx], networks: [{ ...net0, network: e.target.value }] }
                            d.transports = list
                          })
                        }
                        className="nx-input rounded-md px-2 py-1.5 text-[12px] sm:col-span-2"
                      >
                        <option value="tcp">tcp</option>
                        <option value="quic">quic</option>
                        <option value="tls">tls</option>
                        <option value="ws">ws</option>
                        <option value="wss">wss</option>
                      </select>
                      <input
                        type="text"
                        value={net0.address || ''}
                        onChange={(e) =>
                          onMutate((d) => {
                            const list = [...(d.transports || [])]
                            list[idx] = { ...list[idx], networks: [{ ...net0, address: e.target.value }] }
                            d.transports = list
                          })
                        }
                        className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[11.5px] sm:col-span-3"
                      />
                    </>
                  )}
                  <div className="flex justify-end sm:col-span-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        onMutate((d) => {
                          const next = (d.transports || []).filter((_, i) => i !== idx)
                          d.transports = next.length > 0 ? next : undefined
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    </Button>
                  </div>
                </div>
                {tr.type?.startsWith('ssh_') ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <input
                      type="text"
                      value={tr.ssh?.username || ''}
                      onChange={(e) =>
                        onMutate((d) => {
                          const list = [...(d.transports || [])]
                          list[idx] = { ...list[idx], ssh: { ...(list[idx].ssh || {}), username: e.target.value || undefined } }
                          d.transports = list
                        })
                      }
                      placeholder="username"
                      className="nx-input nx-mono rounded-md px-2.5 py-1 text-[11.5px] sm:col-span-3"
                    />
                    <input
                      type="text"
                      value={tr.type === 'ssh_reverse_server' ? tr.ssh?.authorizedKeysPath || '' : tr.ssh?.privateKeyPath || ''}
                      onChange={(e) =>
                        onMutate((d) => {
                          const list = [...(d.transports || [])]
                          const cur = list[idx].ssh || {}
                          list[idx] = {
                            ...list[idx],
                            ssh:
                              tr.type === 'ssh_reverse_server'
                                ? { ...cur, authorizedKeysPath: e.target.value || undefined }
                                : { ...cur, privateKeyPath: e.target.value || undefined },
                          }
                          d.transports = list
                        })
                      }
                      placeholder={tr.type === 'ssh_reverse_server' ? 'authorizedKeysPath' : 'privateKeyPath (./ssh_ed25519.key)'}
                      className="nx-input nx-mono rounded-md px-2.5 py-1 text-[11.5px] sm:col-span-4"
                    />
                    <input
                      type="text"
                      value={tr.type === 'ssh_reverse_client' ? tr.ssh?.remoteBind || '' : tr.ssh?.hostKeyFingerprint || ''}
                      onChange={(e) =>
                        onMutate((d) => {
                          const list = [...(d.transports || [])]
                          const cur = list[idx].ssh || {}
                          list[idx] = {
                            ...list[idx],
                            ssh:
                              tr.type === 'ssh_reverse_client'
                                ? { ...cur, remoteBind: e.target.value || undefined }
                                : { ...cur, hostKeyFingerprint: e.target.value || undefined },
                          }
                          d.transports = list
                        })
                      }
                      placeholder={tr.type === 'ssh_reverse_client' ? 'remoteBind (service-web:0)' : 'hostKeyFingerprint (SHA256:...)'}
                      className="nx-input nx-mono rounded-md px-2.5 py-1 text-[11.5px] sm:col-span-5"
                    />
                  </div>
                ) : (
                  tr.type !== 'tunnel' && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      {tr.type === 'nxrpc_reverse_client' && (
                        <input
                          type="text"
                          value={tr.nodeName || ''}
                          onChange={(e) =>
                            onMutate((d) => {
                              const list = [...(d.transports || [])]
                              list[idx] = { ...list[idx], nodeName: e.target.value }
                              d.transports = list
                            })
                          }
                          placeholder="nodeName"
                          className="nx-input nx-mono rounded-md px-2.5 py-1 text-[11.5px] sm:col-span-3"
                        />
                      )}
                      <input
                        type="text"
                        value={cr0.keyRaws?.[0] || ''}
                        onChange={(e) =>
                          onMutate((d) => {
                            const list = [...(d.transports || [])]
                            list[idx] = { ...list[idx], cryptos: [{ ...cr0, keyRaws: [e.target.value] }] }
                            d.transports = list
                          })
                        }
                        placeholder={zh ? '共享密钥 (32位)' : 'Shared Key'}
                        className="nx-input nx-mono rounded-md px-2.5 py-1 text-[11.5px] sm:col-span-9"
                      />
                    </div>
                  )
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
