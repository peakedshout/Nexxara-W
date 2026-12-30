import { Activity, AlertTriangle, CheckCircle2, RefreshCw, RotateCcw, XCircle } from 'lucide-react'
import type { OpsServiceResult, OpsVerifyReport } from '../../api/opsApi'
import { Badge, Button, HelpTip } from '../../design-system/primitives'

export interface OpsVerifyReportProps {
  zh: boolean
  verifyReport: OpsVerifyReport | null
  serviceResult: OpsServiceResult | null
  actionBusy: boolean
  latestBackup?: string
  onDismissVerify: () => void
  onDismissServiceResult: () => void
  onRestartService: () => void
  onRollbackLatest: (backupPath: string) => void
}

export function OpsVerifyReportBanners({
  zh,
  verifyReport,
  serviceResult,
  actionBusy,
  latestBackup,
  onDismissVerify,
  onDismissServiceResult,
  onRestartService,
  onRollbackLatest,
}: OpsVerifyReportProps) {
  return (
    <>
      {verifyReport && (
        <div className="nx-card space-y-3 rounded-2xl p-4 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <Activity className="h-4 w-4" />
              <span>{zh ? '配置生效检测报告' : 'Live Verification Report'}</span>
              <HelpTip term="ops_verify" size="xs" />
              <Badge tone="ok">{zh ? `通过 ${verifyReport.passed}` : `${verifyReport.passed} pass`}</Badge>
              {verifyReport.warnings > 0 && (
                <Badge tone="warn">{zh ? `提醒 ${verifyReport.warnings}` : `${verifyReport.warnings} warn`}</Badge>
              )}
              {verifyReport.failed > 0 && (
                <Badge tone="err">{zh ? `异常 ${verifyReport.failed}` : `${verifyReport.failed} fail`}</Badge>
              )}
            </div>
            <div className="flex items-center gap-2">
              {verifyReport.checks.some((c) => c.id === 'service_active' && c.status !== 'pass') && (
                <Button size="sm" variant="primary" disabled={actionBusy} onClick={onRestartService}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  {zh ? '立即重启服务' : 'Restart Now'}
                </Button>
              )}
              <button
                type="button"
                onClick={onDismissVerify}
                className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
              >
                {zh ? '收起' : 'Dismiss'}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {verifyReport.checks.map((ck) => (
              <div key={ck.id} className="nx-subtle flex items-start gap-2.5 rounded-xl p-3">
                {ck.status === 'pass' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                ) : ck.status === 'warn' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn)]" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--fg)]">{ck.label}</span>
                    <span className="nx-mono text-[10.5px] uppercase text-[var(--fg-muted)]">{ck.category}</span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">{ck.summary}</div>
                  {ck.detail && (
                    <div className="nx-mono mt-0.5 truncate text-[10.5px] text-[var(--fg-subtle)]" title={ck.detail}>
                      {ck.detail}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {serviceResult && (
        <div className="nx-card space-y-2.5 rounded-2xl p-4 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <span>
                systemctl {serviceResult.action} {serviceResult.serviceName} → {serviceResult.serviceActive}
              </span>
              {!serviceResult.ok && latestBackup && (
                <Button size="sm" variant="secondary" onClick={() => onRollbackLatest(latestBackup)}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  {zh ? '一键回滚最近备份' : 'Rollback Latest Backup'}
                </Button>
              )}
            </div>
            <button
              type="button"
              onClick={onDismissServiceResult}
              className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              {zh ? '关闭' : 'Close'}
            </button>
          </div>
          {serviceResult.output && (
            <pre className="nx-subtle nx-mono max-h-32 overflow-auto rounded-lg p-2.5 text-[11.5px] whitespace-pre-wrap">
              {serviceResult.output}
            </pre>
          )}
          {serviceResult.logs && (
            <pre className="nx-subtle nx-mono max-h-56 overflow-auto rounded-lg p-2.5 text-[11px] whitespace-pre-wrap">
              {serviceResult.logs}
            </pre>
          )}
        </div>
      )}
    </>
  )
}
