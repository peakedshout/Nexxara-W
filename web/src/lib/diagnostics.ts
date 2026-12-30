import type {
  ClusterConfigView,
  ClusterStatusView,
  LocalSessionRecord,
  ViewManagerLinkUnit,
} from '../api/types'
import { classifyDataPath } from '../components/PathBadge'

export type DiagnosticSeverity = 'error' | 'warn' | 'info'

export interface DiagnosticAction {
  label: string
  to: string
}

export interface DiagnosticItem {
  id: string
  code: string
  severity: DiagnosticSeverity
  title: string
  detail: string
  actions: DiagnosticAction[]
}

export interface EvaluateDiagnosticsInput {
  zh: boolean
  clusterStatus?: ClusterStatusView | null
  clusterConfig?: ClusterConfigView | null
  instances?: ViewManagerLinkUnit[]
  sessions?: LocalSessionRecord[]
}

const POLICY_ERR_RE = /POLICY_DENIED|transport\s*policy|policy\s*denied/i
const GEO_ERR_RE = /GEO_ASSET_MISSING|GEO_CODE_NOT_FOUND|geodata:/i

export function evaluateNodeDiagnostics(input: EvaluateDiagnosticsInput): DiagnosticItem[] {
  const { zh, clusterStatus, clusterConfig, instances = [], sessions = [] } = input
  const items: DiagnosticItem[] = []

  // 1. Cluster runtime warnings (especially CA cert missing hop claim)
  const warnings = clusterConfig?.warnings || []
  const hopWarnings = warnings.filter((w) => /\bhop\b|infra|cert/i.test(w))
  const otherWarnings = warnings.filter((w) => !/\bhop\b|infra|cert/i.test(w))

  if (hopWarnings.length > 0) {
    items.push({
      id: 'hop-cert-warning',
      code: 'CERT_HOP_CLAIM',
      severity: 'warn',
      title: zh ? '节点证书权限与运行配置存在冲突（如缺失 hop 声明）' : 'CA Certificate Claim Mismatch (e.g. missing hop)',
      detail: hopWarnings[0],
      actions: [
        { label: zh ? '前往 SSH 运维签发证书' : 'Re-issue Cert in Ops', to: '/ops' },
        { label: zh ? '查看集群配置' : 'Cluster Config', to: '/cluster?tab=config' },
      ],
    })
  }

  if (otherWarnings.length > 0) {
    items.push({
      id: 'runtime-config-warning',
      code: 'CLUSTER_CONFIG_WARN',
      severity: 'warn',
      title: zh ? '集群运行时配置安全提醒' : 'Cluster Runtime Configuration Warning',
      detail: otherWarnings[0],
      actions: [{ label: zh ? '检查集群配置' : 'Inspect Config', to: '/cluster?tab=config' }],
    })
  }

  // 2. Cluster anchor degraded / partitioned / absent seeds
  if (clusterStatus?.enabled && (clusterStatus.degraded || clusterStatus.partitioned || (clusterStatus.absentSeeds || 0) > 0)) {
    const reasons: string[] = []
    if (clusterStatus.partitioned) reasons.push(zh ? '集群发生分区 (partitioned)' : 'Cluster partitioned')
    if (clusterStatus.degraded) reasons.push(zh ? '节点处于失锚降级态 (degraded)' : 'Node degraded (seed unanchored)')
    if ((clusterStatus.absentSeeds || 0) > 0) {
      reasons.push(zh ? `失联 Seed 数量: ${clusterStatus.absentSeeds}` : `Absent seeds: ${clusterStatus.absentSeeds}`)
    }
    items.push({
      id: 'cluster-degraded',
      code: 'CLUSTER_DEGRADED',
      severity: clusterStatus.partitioned ? 'error' : 'warn',
      title: zh ? '集群控制面健康度下降' : 'Cluster Control-Plane Degraded',
      detail: reasons.join(' · '),
      actions: [
        { label: zh ? '检查 Seed 配置' : 'Check Seeds', to: '/cluster?tab=config' },
        { label: zh ? '查看节点日志' : 'View Logs', to: '/logs?level=warn' },
        { label: zh ? '查看集群拓扑' : 'View Topology', to: '/topology' },
      ],
    })
  }

  // 3. POLICY_DENIED / TransportPolicy rejection in instances or sessions
  const policyErrInst = instances.find((u) => u.lastError && POLICY_ERR_RE.test(u.lastError))
  const policyErrSess = sessions.find((s) => s.status && POLICY_ERR_RE.test(s.status))
  if (policyErrInst || policyErrSess) {
    items.push({
      id: 'policy-denied',
      code: 'POLICY_DENIED',
      severity: 'error',
      title: zh ? '数据面连接被传输策略拒绝 (POLICY_DENIED)' : 'Data-Plane Rejected by TransportPolicy (POLICY_DENIED)',
      detail: policyErrInst
        ? `${policyErrInst.id || policyErrInst.path}: ${policyErrInst.lastError}`
        : zh
          ? `检测到策略拒绝状态 (${policyErrSess?.status})，请核对两端 Direct / P2P / Relay 策略是否冲突或存在 deny。`
          : `Session rejected (${policyErrSess?.status}). Check bilateral Direct / P2P / Relay policies for conflicts or deny rules.`,
      actions: [
        { label: zh ? '调整 TransportPolicy' : 'Edit TransportPolicy', to: '/cluster?tab=config' },
        ...(policyErrInst
          ? [{ label: zh ? '打开异常实例' : 'Open Instance', to: `/instances?path=${encodeURIComponent(policyErrInst.path)}` }]
          : []),
      ],
    })
  }

  // 3b. Missing Geo asset / code error in instances
  const geoErrInst = instances.find((u) => u !== policyErrInst && u.lastError && GEO_ERR_RE.test(u.lastError))
  if (geoErrInst) {
    items.push({
      id: `geo-asset-missing-${geoErrInst.path}`,
      code: 'GEO_ASSET_MISSING',
      severity: 'error',
      title: zh ? `实例缺少 Geo 路由数据资产 (${geoErrInst.id || geoErrInst.path})` : `Missing Geo Asset (${geoErrInst.id || geoErrInst.path})`,
      detail: geoErrInst.lastError || (zh ? '路由规则引用了节点 geodata/ 中不存在的 .dat 文件或分组。' : 'Routing rules reference a missing .dat file or category code.'),
      actions: [
        {
          label: zh ? '前往节点 Geo 资产推送' : 'Push Geo Assets',
          to: '/assets?tab=geo',
        },
        {
          label: zh ? '打开异常实例' : 'Open Instance',
          to: `/instances?path=${encodeURIComponent(geoErrInst.path)}`,
        },
      ],
    })
  }

  // 4. Other instance runtime errors
  const errInstances = instances.filter(
    (u) =>
      u !== policyErrInst &&
      u !== geoErrInst &&
      (Boolean(u.lastError) || u.state === 'error' || u.state === 'failed'),
  )
  if (errInstances.length > 0) {
    const first = errInstances[0]
    items.push({
      id: `instance-err-${first.path}`,
      code: 'INSTANCE_ERROR',
      severity: 'error',
      title:
        errInstances.length === 1
          ? zh
            ? `实例运行异常: ${first.id || first.path}`
            : `Instance Error: ${first.id || first.path}`
          : zh
            ? `${errInstances.length} 个受管实例存在运行错误`
            : `${errInstances.length} Managed Instances Reporting Errors`,
      detail: first.lastError || (zh ? `当前状态: ${first.state}` : `State: ${first.state}`),
      actions: [
        {
          label: zh ? '定位并检查实例' : 'Inspect Instance',
          to: `/instances?path=${encodeURIComponent(first.path)}`,
        },
        {
          label: zh ? '查看实例日志' : 'Instance Logs',
          to: `/logs?source=${encodeURIComponent(first.path)}&level=warn`,
        },
      ],
    })
  }

  // 5. Symmetric NAT warning
  if (clusterStatus?.enabled && clusterStatus.natType === 'symmetric') {
    items.push({
      id: 'nat-symmetric',
      code: 'NAT_SYMMETRIC',
      severity: 'warn',
      title: zh ? '检测到对称型 NAT (Symmetric NAT)' : 'Symmetric NAT Detected',
      detail: zh
        ? '对称型 NAT 环境下 UDP/TCP 直连打洞成功率较低，建议确保集群具备可用 Relay 节点或按需配置 TransportPolicy。'
        : 'Symmetric NAT limits direct P2P hole-punching; ensure healthy Relay nodes or tune TransportPolicy.',
      actions: [
        { label: zh ? '执行 NAT 探测' : 'Run NAT Probe', to: '/cluster?tab=members' },
        { label: zh ? '传输策略配置' : 'TransportPolicy', to: '/cluster?tab=config' },
      ],
    })
  }

  // 6. ReverseLink redundancy check for NAT / outbound_only / leaf nodes
  if (clusterStatus?.enabled && clusterConfig?.runtime) {
    const reach = clusterStatus.reachability || clusterConfig.runtime.reachability
    const isReversePeer = clusterStatus.tier === 'leaf' || reach === 'nat' || reach === 'outbound_only'
    const rlMode = clusterConfig.runtime.reverseLink?.mode
    const seedCount = (clusterConfig.runtime.seeds || []).length
    if (isReversePeer && rlMode === 'cross_anchor' && seedCount < 2) {
      items.push({
        id: 'reverselink-single-anchor',
        code: 'REVERSE_LINK_DEGRADED',
        severity: 'warn',
        title: zh ? 'ReverseLink 备链路未生效（仅配置单个 Seed）' : 'ReverseLink Standby Inactive (Single Seed)',
        detail: zh
          ? '当前 reverseLink.mode 为 cross_anchor，但仅配置了少于 2 个 Seed 锚点，无法建立跨锚点热备控制信道；建议切回 auto/dual 或补充第二 Seed。'
          : 'reverseLink.mode is cross_anchor with fewer than 2 seeds, disabling standby control redundancy; switch to auto/dual or add a second seed.',
        actions: [{ label: zh ? '配置 ReverseLink' : 'Configure ReverseLink', to: '/cluster?tab=config' }],
      })
    }
  }

  // 7. High Relay fallback ratio on active/recent flows
  let relayCount = 0
  let nonRelayTunnel = 0
  for (const s of sessions) {
    const b = classifyDataPath(s.pathType, s.pathTransport).bucket
    if (b === 'relay') relayCount++
    else if (b === 'direct' || b === 'p2p_quic' || b === 'p2p_tcp') nonRelayTunnel++
  }
  const tunnelTotal = relayCount + nonRelayTunnel
  if (tunnelTotal >= 4 && relayCount / tunnelTotal >= 0.7 && clusterConfig?.runtime?.transportPolicy?.p2p !== 'deny') {
    const pct = Math.round((relayCount / tunnelTotal) * 100)
    items.push({
      id: 'high-relay-fallback',
      code: 'RELAY_FALLBACK_HIGH',
      severity: 'info',
      title: zh ? `当前流量中继回退占比较高 (${pct}%)` : `Elevated Relay Fallback Ratio (${pct}%)`,
      detail: zh
        ? `最近 ${tunnelTotal} 条集群会话中有 ${relayCount} 条经由 Relay 转发，建议核对两端 NAT 类型与 TransportPolicy 是否限制了直连/P2P。`
        : `${relayCount} of ${tunnelTotal} cluster flows fell back to Relay; verify peer NAT types and TransportPolicy rules.`,
      actions: [
        { label: zh ? '查看流量路径' : 'Inspect Flows', to: '/flows' },
        { label: zh ? '检查 NAT 与节点' : 'Check NAT & Peers', to: '/cluster?tab=members' },
      ],
    })
  }

  return items
}
