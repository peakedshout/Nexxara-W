import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '../../design-system/primitives'
import type { AnyObj } from '../../lib/xraySchemas'
import { BufferedCsvInput } from './drawers/shared'
import type { ParsedService } from './instancePresets'

export function XrayDnsSection({
  parsedDoc,
  zh,
  mutateVisualDoc,
}: {
  parsedDoc: ParsedService
  zh: boolean
  mutateVisualDoc: (mutator: (doc: ParsedService) => void) => void
}) {
  const dns = (parsedDoc.xray?.dns || {}) as Record<string, unknown>
  const servers = Array.isArray(dns.servers) ? dns.servers : []
  const hostsObj = (dns.hosts && typeof dns.hosts === 'object' ? dns.hosts : {}) as Record<string, unknown>
  const hostEntries = Object.entries(hostsObj)
  const [newHostDomain, setNewHostDomain] = useState('')
  const [newHostTarget, setNewHostTarget] = useState('')

  const fakednsRaw = parsedDoc.xray?.fakedns
  const fakednsList: AnyObj[] = Array.isArray(fakednsRaw)
    ? (fakednsRaw as AnyObj[])
    : fakednsRaw && typeof fakednsRaw === 'object'
      ? [fakednsRaw as AnyObj]
      : []

  const patchDns = (fn: (d: Record<string, unknown>) => void) => {
    mutateVisualDoc((doc) => {
      const nextDns: Record<string, unknown> = structuredClone((doc.xray?.dns || {}) as Record<string, unknown>)
      fn(nextDns)
      for (const k of Object.keys(nextDns)) {
        const v = nextDns[k]
        if (v === undefined || v === '' || v === false) delete nextDns[k]
        else if (Array.isArray(v) && v.length === 0) delete nextDns[k]
        else if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0) delete nextDns[k]
      }
      const nextXray = { ...(doc.xray || {}) }
      if (Object.keys(nextDns).length > 0) nextXray.dns = nextDns as ParsedService['xray'] extends { dns?: infer D } ? D : never
      else delete nextXray.dns
      doc.xray = Object.keys(nextXray).length > 0 ? nextXray : undefined
    })
  }

  return (
    <div className="space-y-4">
      {/* Global DNS Settings */}
      <section className="nx-subtle space-y-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold">DNS {zh ? '全局策略' : 'Global Settings'}</h3>
          <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(dns.disableCache)}
                onChange={(e) => patchDns((d) => { d.disableCache = e.target.checked })}
              />
              <span>disableCache</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(dns.disableFallback)}
                onChange={(e) => patchDns((d) => { d.disableFallback = e.target.checked })}
              />
              <span>disableFallback</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(dns.disableFallbackIfMatch)}
                onChange={(e) => patchDns((d) => { d.disableFallbackIfMatch = e.target.checked })}
              />
              <span>disableFallbackIfMatch</span>
            </label>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="nx-label mb-1 block">queryStrategy</label>
            <select
              value={String(dns.queryStrategy || 'UseIP')}
              onChange={(e) => patchDns((d) => { d.queryStrategy = e.target.value })}
              className="nx-input w-full rounded-lg px-2.5 py-1.5 text-[12px]"
            >
              <option value="UseIP">UseIP (v4+v6)</option>
              <option value="UseIPv4">UseIPv4</option>
              <option value="UseIPv6">UseIPv6</option>
            </select>
          </div>
          <div>
            <label className="nx-label mb-1 block">{zh ? 'EDNS 客户端 IP (clientIp)' : 'Client IP (EDNS)'}</label>
            <input
              type="text"
              value={String(dns.clientIp || '')}
              onChange={(e) => patchDns((d) => { d.clientIp = e.target.value.trim() || undefined })}
              placeholder="1.2.3.4"
              className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
            />
          </div>
          <div>
            <label className="nx-label mb-1 block">{zh ? 'DNS 流量标签 (tag)' : 'DNS Inbound Tag'}</label>
            <input
              type="text"
              value={String(dns.tag || '')}
              onChange={(e) => patchDns((d) => { d.tag = e.target.value.trim() || undefined })}
              placeholder="dns-in"
              className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
            />
          </div>
        </div>
      </section>

      {/* Structured DNS Servers (preserves both string and object entries!) */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold">
            {zh ? `上游 DNS 服务器 (${servers.length})` : `DNS Servers (${servers.length})`}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => patchDns((d) => { d.servers = [...servers, '1.1.1.1'] })}
            >
              <Plus className="h-3 w-3" /> {zh ? '简洁服务器' : 'Simple Server'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                patchDns((d) => {
                  d.servers = [...servers, { address: '223.5.5.5', domains: ['geosite:cn'], expectIPs: ['geoip:cn'] }]
                })
              }
            >
              <Plus className="h-3 w-3" /> {zh ? '分流 DNS 对象' : 'Scoped DNS Object'}
            </Button>
          </div>
        </div>

        {servers.length === 0 ? (
          <div className="nx-subtle rounded-xl px-4 py-3 text-[12px] text-[var(--fg-muted)]">
            {zh ? '未配置自定义 DNS 服务器（使用系统默认解析）。支持简洁地址（如 https+local://1.1.1.1/dns-query）或带 domains/expectIPs 的分流 DNS 对象。' : 'No custom DNS servers configured.'}
          </div>
        ) : (
          <div className="space-y-2">
            {servers.map((srv, idx) => {
              const isObj = Boolean(srv && typeof srv === 'object')
              const obj = (isObj ? srv : {}) as AnyObj
              return (
                <div key={idx} className="nx-subtle space-y-2 rounded-xl p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="nx-mono rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--fg-muted)]">
                      #{idx + 1} {isObj ? 'OBJ' : 'STR'}
                    </span>
                    <input
                      type="text"
                      value={isObj ? String(obj.address || '') : String(srv || '')}
                      onChange={(e) =>
                        patchDns((d) => {
                          const list = [...servers]
                          if (isObj) list[idx] = { ...obj, address: e.target.value }
                          else list[idx] = e.target.value
                          d.servers = list
                        })
                      }
                      placeholder="1.1.1.1 / https+local://dns.google/dns-query / fakedns"
                      className="nx-input nx-mono min-w-0 flex-1 rounded-md px-2.5 py-1 text-[12px]"
                    />
                    {isObj && (
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={obj.port ? Number(obj.port) : ''}
                        onChange={(e) =>
                          patchDns((d) => {
                            const list = [...servers]
                            const next = { ...obj }
                            const p = Number(e.target.value)
                            if (p > 0) next.port = p
                            else delete next.port
                            list[idx] = next
                            d.servers = list
                          })
                        }
                        placeholder="port (53)"
                        className="nx-input nx-mono w-24 rounded-md px-2 py-1 text-[11.5px]"
                      />
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        patchDns((d) => {
                          const list = [...servers]
                          if (isObj) list[idx] = String(obj.address || '1.1.1.1')
                          else list[idx] = { address: String(srv || '1.1.1.1'), domains: [] }
                          d.servers = list
                        })
                      }
                    >
                      {isObj ? (zh ? '转简洁' : 'To Str') : (zh ? '转分流对象' : 'To Obj')}
                    </Button>
                    <button
                      type="button"
                      onClick={() => patchDns((d) => { d.servers = servers.filter((_, i) => i !== idx) })}
                      className="cursor-pointer p-1 text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {isObj && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <div className="sm:col-span-5">
                        <BufferedCsvInput
                          value={(obj.domains as string[] | undefined) || []}
                          onCommit={(arr) =>
                            patchDns((d) => {
                              const list = [...servers]
                              const next = { ...obj }
                              if (arr.length) next.domains = arr
                              else delete next.domains
                              list[idx] = next
                              d.servers = list
                            })
                          }
                          placeholder={zh ? '匹配域名 (geosite:cn, example.com)' : 'domains (geosite:cn)'}
                          className="nx-input nx-mono w-full rounded-md px-2 py-1 text-[11.5px]"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <BufferedCsvInput
                          value={(obj.expectIPs as string[] | undefined) || []}
                          onCommit={(arr) =>
                            patchDns((d) => {
                              const list = [...servers]
                              const next = { ...obj }
                              if (arr.length) next.expectIPs = arr
                              else delete next.expectIPs
                              list[idx] = next
                              d.servers = list
                            })
                          }
                          placeholder={zh ? '期望 IP (geoip:cn, 1.0.0.0/8)' : 'expectIPs (geoip:cn)'}
                          className="nx-input nx-mono w-full rounded-md px-2 py-1 text-[11.5px]"
                        />
                      </div>
                      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] sm:col-span-2">
                        <input
                          type="checkbox"
                          checked={Boolean(obj.skipFallback)}
                          onChange={(e) =>
                            patchDns((d) => {
                              const list = [...servers]
                              const next = { ...obj }
                              if (e.target.checked) next.skipFallback = true
                              else delete next.skipFallback
                              list[idx] = next
                              d.servers = list
                            })
                          }
                        />
                        <span>skipFallback</span>
                      </label>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Static DNS Hosts */}
      <section className="nx-subtle space-y-2.5 rounded-xl p-4">
        <h3 className="text-[12.5px] font-semibold">{zh ? `静态映射 (dns.hosts · ${hostEntries.length})` : `Static Hosts (${hostEntries.length})`}</h3>
        {hostEntries.map(([domain, val]) => (
          <div key={domain} className="grid grid-cols-12 items-center gap-2 text-[11.5px]">
            <span className="nx-mono col-span-5 truncate rounded bg-[var(--surface)] px-2 py-1">{domain}</span>
            <span className="nx-mono col-span-6 truncate rounded bg-[var(--surface)] px-2 py-1 text-[var(--fg-muted)]">
              {Array.isArray(val) ? val.join(', ') : String(val)}
            </span>
            <button
              type="button"
              onClick={() =>
                patchDns((d) => {
                  const next = { ...hostsObj }
                  delete next[domain]
                  d.hosts = next
                })
              }
              className="col-span-1 flex cursor-pointer justify-end text-red-500"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <input
            type="text"
            value={newHostDomain}
            onChange={(e) => setNewHostDomain(e.target.value)}
            placeholder="domain:example.com / dns.google"
            className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[11.5px] sm:col-span-5"
          />
          <input
            type="text"
            value={newHostTarget}
            onChange={(e) => setNewHostTarget(e.target.value)}
            placeholder="127.0.0.1 或逗号分隔多 IP"
            className="nx-input nx-mono rounded-md px-2.5 py-1.5 text-[11.5px] sm:col-span-5"
          />
          <Button
            size="sm"
            variant="secondary"
            className="sm:col-span-2"
            disabled={!newHostDomain.trim() || !newHostTarget.trim()}
            onClick={() => {
              const vals = newHostTarget.split(',').map((s) => s.trim()).filter(Boolean)
              patchDns((d) => {
                d.hosts = { ...hostsObj, [newHostDomain.trim()]: vals.length > 1 ? vals : vals[0] }
              })
              setNewHostDomain('')
              setNewHostTarget('')
            }}
          >
            <Plus className="h-3 w-3" /> {zh ? '添加' : 'Add'}
          </Button>
        </div>
      </section>

      {/* FakeDNS Pool Configuration */}
      <section className="nx-subtle space-y-2.5 rounded-xl p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-[12.5px] font-semibold">FakeDNS</h3>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              mutateVisualDoc((d) => {
                const next = [...fakednsList, { ipPool: fakednsList.length === 0 ? '198.18.0.0/15' : 'fc00::/18', poolSize: 65535 }]
                d.xray = { ...(d.xray || {}), fakedns: next }
              })
            }
          >
            <Plus className="h-3 w-3" /> {zh ? '添加 FakeDNS 地址池' : 'Add FakeDNS Pool'}
          </Button>
        </div>
        {fakednsList.map((pool, idx) => (
          <div key={idx} className="grid grid-cols-12 items-center gap-2">
            <input
              type="text"
              value={String(pool.ipPool || '')}
              onChange={(e) =>
                mutateVisualDoc((d) => {
                  const next = [...fakednsList]
                  next[idx] = { ...next[idx], ipPool: e.target.value }
                  d.xray = { ...(d.xray || {}), fakedns: next }
                })
              }
              placeholder="198.18.0.0/15"
              className="nx-input nx-mono col-span-7 rounded-md px-2.5 py-1.5 text-[12px]"
            />
            <input
              type="number"
              min={1}
              value={Number(pool.poolSize || 65535)}
              onChange={(e) =>
                mutateVisualDoc((d) => {
                  const next = [...fakednsList]
                  next[idx] = { ...next[idx], poolSize: Number(e.target.value) || 65535 }
                  d.xray = { ...(d.xray || {}), fakedns: next }
                })
              }
              placeholder="65535"
              className="nx-input nx-mono col-span-4 rounded-md px-2.5 py-1.5 text-[12px]"
            />
            <button
              type="button"
              onClick={() =>
                mutateVisualDoc((d) => {
                  const next = fakednsList.filter((_, i) => i !== idx)
                  const x = { ...(d.xray || {}) }
                  if (next.length) x.fakedns = next
                  else delete x.fakedns
                  d.xray = Object.keys(x).length ? x : undefined
                })
              }
              className="col-span-1 flex cursor-pointer justify-end text-red-500"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </section>
    </div>
  )
}

export function XrayPolicySection({
  parsedDoc,
  zh,
  mutateVisualDoc,
}: {
  parsedDoc: ParsedService
  zh: boolean
  mutateVisualDoc: (mutator: (doc: ParsedService) => void) => void
}) {
  const pol = (parsedDoc.xray?.policy || {}) as Record<string, unknown>
  const levels = (pol.levels && typeof pol.levels === 'object' ? pol.levels : {}) as Record<string, AnyObj>
  const lvl0 = levels['0'] || {}
  const sys = (pol.system && typeof pol.system === 'object' ? pol.system : {}) as AnyObj

  const patchLevel0 = (key: string, val: unknown) => {
    mutateVisualDoc((d) => {
      const nextPol = structuredClone((d.xray?.policy || {}) as Record<string, unknown>)
      const nextLevels = { ...((nextPol.levels as Record<string, AnyObj>) || {}) }
      const nextL0 = { ...(nextLevels['0'] || {}) }
      if (val === undefined || val === '' || val === false) delete nextL0[key]
      else nextL0[key] = val
      if (Object.keys(nextL0).length) nextLevels['0'] = nextL0
      else delete nextLevels['0']
      if (Object.keys(nextLevels).length) nextPol.levels = nextLevels
      else delete nextPol.levels
      const nextX = { ...(d.xray || {}) }
      if (Object.keys(nextPol).length) nextX.policy = nextPol as ParsedService['xray'] extends { policy?: infer P } ? P : never
      else delete nextX.policy
      d.xray = Object.keys(nextX).length ? nextX : undefined
    })
  }

  const patchSystem = (key: string, checked: boolean) => {
    mutateVisualDoc((d) => {
      const nextPol = structuredClone((d.xray?.policy || {}) as Record<string, unknown>)
      const nextSys = { ...((nextPol.system as AnyObj) || {}) }
      if (checked) nextSys[key] = true
      else delete nextSys[key]
      if (Object.keys(nextSys).length) nextPol.system = nextSys
      else delete nextPol.system
      const nextX = { ...(d.xray || {}) }
      if (Object.keys(nextPol).length) nextX.policy = nextPol as ParsedService['xray'] extends { policy?: infer P } ? P : never
      else delete nextX.policy
      d.xray = Object.keys(nextX).length ? nextX : undefined
    })
  }

  return (
    <section className="nx-subtle space-y-3 rounded-xl p-4">
      <div>
        <div className="text-[12.5px] font-medium">
          {zh ? 'Xray 连接超时与统计策略 (xray.policy · Level 0)' : 'Xray Policy (Level 0 & System Stats)'}
        </div>
        <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
          {zh ? '留空采用 Xray 内核默认值（handshake=4s, connIdle=300s, uplinkOnly=2s, downlinkOnly=5s）。' : 'Leave blank for Xray defaults.'}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {(
          [
            ['handshake', 'handshake (s)', '4'],
            ['connIdle', 'connIdle (s)', '300'],
            ['uplinkOnly', 'uplinkOnly (s)', '2'],
            ['downlinkOnly', 'downlinkOnly (s)', '5'],
            ['bufferSize', 'bufferSize (KB)', '512'],
          ] as const
        ).map(([key, label, ph]) => (
          <div key={key}>
            <label className="nx-label mb-1 block">{label}</label>
            <input
              type="number"
              min={0}
              value={lvl0[key] !== undefined ? Number(lvl0[key]) : ''}
              onChange={(e) => patchLevel0(key, e.target.value !== '' ? Number(e.target.value) : undefined)}
              placeholder={ph}
              className="nx-input nx-mono w-full rounded-lg px-2.5 py-1.5 text-[12px]"
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-4 pt-1 text-[11.5px]">
        {(
          [
            ['statsInboundUplink', 'Inbound Uplink'],
            ['statsInboundDownlink', 'Inbound Downlink'],
            ['statsOutboundUplink', 'Outbound Uplink'],
            ['statsOutboundDownlink', 'Outbound Downlink'],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={Boolean(sys[k])} onChange={(e) => patchSystem(k, e.target.checked)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </section>
  )
}
