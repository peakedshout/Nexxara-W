import { useEffect, useState } from 'react'
import { CheckCircle2, Code2, RefreshCw, Save, Sliders } from 'lucide-react'
import { opsApi, type OpsClusterRuntimeResponse, type OpsValidationResult } from '../../api/opsApi'
import type { ClusterRuntimeConfig } from '../../api/types'
import { ClusterRuntimeFormFields } from '../../components/ClusterRuntimeFormFields'
import { Badge, Button } from '../../design-system/primitives'
import {
  joinCsv,
  parseClusterRuntimeYAML,
  serializeClusterRuntimeYAML,
  splitCsv,
} from '../../lib/clusterRuntimeForm'

interface Props {
  sessionId: string
  configPath: string
  tier?: 'seed' | 'member' | 'leaf'
  zh: boolean
  onSaved?: (cfg: ClusterRuntimeConfig | null) => void
}

export function ClusterRuntimeOpsPanel({ sessionId, configPath, tier, zh, onSaved }: Props) {
  const [resp, setResp] = useState<OpsClusterRuntimeResponse | null>(null)
  const [rawYaml, setRawYaml] = useState('')
  const [origRawYaml, setOrigRawYaml] = useState('')
  const [doc, setDoc] = useState<ClusterRuntimeConfig | null>({})
  const [tagsText, setTagsText] = useState('')
  const [parseErr, setParseErr] = useState('')
  const [mode, setMode] = useState<'form' | 'yaml'>('form')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [validation, setValidation] = useState<OpsValidationResult | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)

  const isDirty = rawYaml !== origRawYaml

  const loadRuntime = async () => {
    setLoading(true)
    setMsg(null)
    setValidation(null)
    try {
      const r = await opsApi.readClusterRuntime(sessionId, configPath)
      setResp(r)
      setRawYaml(r.rawYaml || '')
      setOrigRawYaml(r.rawYaml || '')
      const parsed = parseClusterRuntimeYAML(r.rawYaml || '')
      setDoc(parsed.doc)
      setTagsText(joinCsv(parsed.doc?.tags))
      setParseErr(parsed.error)
      onSaved?.(parsed.doc)
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadRuntime()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, configPath])

  const patchDoc = (updater: (prev: ClusterRuntimeConfig) => ClusterRuntimeConfig) => {
    const next = updater(doc || {})
    setDoc(next)
    setRawYaml(serializeClusterRuntimeYAML(next))
    setParseErr('')
  }

  const handleRawChange = (nextRaw: string) => {
    setRawYaml(nextRaw)
    const parsed = parseClusterRuntimeYAML(nextRaw)
    setDoc(parsed.doc)
    setTagsText(joinCsv(parsed.doc?.tags))
    setParseErr(parsed.error)
  }

  const handleValidate = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const res = await opsApi.validateClusterRuntime(sessionId, rawYaml, configPath)
      setValidation(res)
      setMsg({
        tone: res.ok ? 'ok' : 'err',
        text: res.ok
          ? zh
            ? 'runtime/cluster.yaml 校验通过（含证书授权核对）'
            : 'runtime/cluster.yaml validation passed (including cert authorization)'
          : zh
            ? 'runtime/cluster.yaml 校验发现问题，请查看下方详情'
            : 'Validation found issues — see details below',
      })
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const handleSave = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const res = await opsApi.saveClusterRuntime(sessionId, {
        path: configPath,
        rawYaml,
        expectedEtag: resp?.exists ? resp.etag : undefined,
        createBackup: true,
      })
      setOrigRawYaml(rawYaml)
      setResp((prev) => ({
        runtimePath: res.configPath,
        exists: true,
        etag: res.etag,
        rawYaml,
        config: (doc as Record<string, unknown>) || null,
        backups: res.backups || prev?.backups || [],
      }))
      onSaved?.(doc)
      setMsg({
        tone: 'ok',
        text: zh
          ? `已直写 ${res.configPath}；若服务此前未启动或崩溃，请点上方「重启服务」拉起节点。`
          : `Saved ${res.configPath}; click Restart above if the daemon is stopped or crashed.`,
      })
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="py-12 text-center text-[13px] text-[var(--fg-muted)]">
        {zh ? '正在通过 SSH 读取远端 runtime/cluster.yaml…' : 'Loading remote runtime/cluster.yaml via SSH…'}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold">
              {zh ? '集群运行态配置 (runtime/cluster.yaml)' : 'Cluster Runtime Config (runtime/cluster.yaml)'}
            </h3>
            {resp && (
              <Badge tone={resp.exists ? 'ok' : 'warn'}>
                {resp.exists ? (zh ? '已存在' : 'Exists') : zh ? '尚未创建' : 'Not Created'}
              </Badge>
            )}
            {isDirty && <Badge tone="warn">{zh ? '未保存' : 'Unsaved'}</Badge>}
          </div>
          <p className="nx-mono text-[11px] text-[var(--fg-muted)]">
            {resp?.runtimePath || 'runtime/cluster.yaml'}{' '}
            {zh
              ? '· 直接走 SSH 读写，服务未启动或崩溃时也可随时修改'
              : '· Direct SSH read/write even when nexxara service is stopped or failed'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="nx-subtle inline-flex rounded-lg p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => setMode('form')}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 ${
                mode === 'form' ? 'bg-[var(--surface)] font-medium text-[var(--fg)]' : 'text-[var(--fg-muted)]'
              }`}
            >
              <Sliders className="h-3 w-3" /> {zh ? '表单' : 'Form'}
            </button>
            <button
              type="button"
              onClick={() => setMode('yaml')}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 ${
                mode === 'yaml' ? 'bg-[var(--surface)] font-medium text-[var(--fg)]' : 'text-[var(--fg-muted)]'
              }`}
            >
              <Code2 className="h-3 w-3" /> YAML
            </button>
          </div>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void loadRuntime()}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleValidate()}>
            <CheckCircle2 className="h-3.5 w-3.5" />
            {zh ? '校验' : 'Check'}
          </Button>
          <Button size="sm" variant="primary" disabled={busy || Boolean(parseErr)} onClick={() => void handleSave()}>
            <Save className="h-3.5 w-3.5" />
            {zh ? (isDirty ? '保存 cluster.yaml *' : '保存 cluster.yaml') : isDirty ? 'Save *' : 'Save'}
          </Button>
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-[12px] ${
            msg.tone === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      {validation && validation.issues.length > 0 && (
        <div className="nx-subtle space-y-1.5 rounded-xl p-3 text-[12px]">
          {validation.issues.map((iss, idx) => (
            <div key={idx} className={iss.severity === 'error' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'}>
              <span className="nx-mono">
                [{iss.severity.toUpperCase()}] {iss.field ? `${iss.field}: ` : ''}
                {iss.message}
              </span>
            </div>
          ))}
        </div>
      )}

      {mode === 'yaml' || !doc ? (
        <div className="space-y-2">
          {parseErr && <Badge tone="err">{parseErr}</Badge>}
          <textarea
            rows={22}
            spellCheck={false}
            value={rawYaml}
            onChange={(e) => handleRawChange(e.target.value)}
            placeholder={'reachability: outbound_only\nvisibility: summary\nhop:\n  enable: false\nseeds:\n  - name: seed-1\n    addrs:\n      - tcp://seed.example.com:5203\n'}
            className="nx-input nx-mono w-full rounded-xl p-3.5 text-[12.5px] leading-relaxed"
          />
        </div>
      ) : (
        <ClusterRuntimeFormFields
          value={doc}
          onPatch={patchDoc}
          zh={zh}
          mode="ops"
          tier={tier}
          showRelaySection
          showExtendedOpsSections
          tagsText={tagsText}
          onTagsTextChange={(raw) => {
            setTagsText(raw)
            patchDoc((p) => ({ ...p, tags: splitCsv(raw) }))
          }}
        />
      )}
    </div>
  )
}
