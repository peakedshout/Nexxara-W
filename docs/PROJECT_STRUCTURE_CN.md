# Nexxara-W 项目目录结构与模块职责说明

[English](PROJECT_STRUCTURE.md) | **中文**

> 本文档对应当前零历史包袱、单二进制内嵌架构（Core OpenAPI `v1.0.0` + 8 扩展微内核 + `argon2id` 哈希凭据）。

## 1. 顶层目录总览

```text
Nexxara-W/
├── cmd/nexxara-w/              # 单二进制主入口：挂载 8 个 Core 扩展、BFF 网关与内嵌前端
├── internal/
│   ├── bff/                    # BFF 网关：gateway{,_auth,_local_profiles}.go、geo.go（Geo 缓存/上游拉取/分片推送）、ops{,_session_actions}.go、certs.go、进程指标
│   ├── embedweb/               # go:embed 静态资源打包与 SPA Fallback（构建产物落在 internal/embedweb/dist/）
│   ├── examplesapi/            # Core examples.FS 场景模板查询接口
│   ├── hostnode/               # 同进程本机 Nexxara-core 节点生命周期管理（ForceBuiltin, 零副作用启动）
│   ├── pkiapi/                 # PKI 证书只读解析校验（绝不接收或保存 CA 私钥）
│   ├── profiles/               # 远端节点档案库（惰性初始化 AES-256-GCM 0600 加密）
│   └── sshops/                 # SSH 运维后端：dial.go、ops{,_config,_service}.go、runtime_cluster.go、certs.go、verify.go
├── web/
│   ├── openapi/                # 与 Nexxara-core/api/openapi.yaml 同步的 OpenAPI 契约
│   └── src/
│       ├── api/                # schema.d.ts 生成类型、统一 4 模式路由客户端（含 Tier-2 代理重写）、opsApi、fetch-SSE
│       ├── components/         # 跨业务域共享复合组件：ClusterRuntimeFormFields、ConnectionsTable、FlowInspectorDrawer、DiagnosticBanner、PathBadge、TransportPolicyFields
│       ├── design-system/      # AppShell、HeaderContextSwitcher（全局节点/Peer 切换）、HelpTip、命令面板（⌘K）、TelemetryChart（uPlot）、基础原语
│       ├── features/
│       │   ├── access/         # 入网客户端视图（端点测速、分享链接、二维码）
│       │   ├── assets/         # AssetsPage 顶级节点资产页（Geo 数据资产与托管 TLS 证书统一清单）
│       │   ├── auth/           # ConnectPage + ConnectProfileDrawer + ConnectDirectRemoteForm
│       │   ├── cluster/        # ClusterPage + ClusterGovernanceTab + ClusterAdmissionTab + ClusterNodeDetailDrawer + ClusterRuntimeConfigTab + ClusterRoutingTab + ClusterNatProbeModal
│       │   ├── dashboard/      # 总览大屏（节点状态、诊断横幅、实时吞吐曲线、集群对端、本地入口、进程遥测）
│       │   ├── flows/          # FlowsPage 全局实时流量观测台（路径分布、筛选、共享连接表与 Hop Trace 抽屉）
│       │   ├── instances/      # InstancesPage + XrayVisualWorkbench + Proxy/Forward 编辑器 + CreateInstanceDrawer + drawers/ 协议抽屉
│       │   ├── ops/            # OpsPage + OpsSavedHostsCard + OpsVerifyReport + OpsModals + ManagerConfigForm + ClusterRuntimeOpsPanel + CertsPanel/CertsGenerateMode
│       │   └── topology/       # 多尺度可视化拓扑工作台（见下文）
│       ├── lib/                # layout/{types,algorithms,l3Builder,l4Builder}.ts、diagnostics.ts、sessions.ts、clusterRuntimeForm.ts、i18n.ts、url.ts、glossary.ts、xraySchemas.ts、format.ts
│       ├── providers/          # SSEBridge（自动在 Tier-2 远程接管下优雅降级为轮询）
│       ├── router/             # 客户端路由与守卫
│       └── stores/             # connectionStore、sseStore、stepUpVaultStore（仅 RAM 短令牌 nxs1.* 滑动锁）、uiStore
├── tests/
│   ├── e2e/                    # Go -race 全量集成测试（4 节点真 mTLS 联邦 + 工作台）
│   └── sim/                    # 一键 4 节点真实 mTLS 仿真集群（测试令牌 exit-hk=hk123 / entry-gw=gw123）
├── scripts/
│   ├── run_regression.sh           # 隔离环境（独立 HOME / XDG_CONFIG_HOME）一键全量回归门禁脚本
│   ├── e2e_browser.mjs             # 8 组单机真实鼠标 CDP 浏览器 E2E
│   ├── e2e_multinode_browser.mjs   # 9 组 4 节点真 mTLS / Step-Up (nxs1.*) / 顶栏切换 / 准入批量 / 证书 409 / 真实打流浏览器 E2E
│   └── e2e_auth_setup_browser.mjs  # 4 组 --require-auth 鉴权门禁 / CSRF / 空目录初始化向导浏览器 E2E
├── docs/                       # 项目目录结构与模块职责说明文档
└── Makefile                    # 统一构建、类型检查、单测、仿真、回归与多平台交叉编译入口
```

## 2. 拓扑模块（`web/src/features/topology/` 与 `web/src/lib/layout/`）职责划分

| 文件 | 核心职责 |
| :--- | :--- |
| [web/src/lib/layout/](../web/src/lib/layout/algorithms.ts) | 按层级拆分的纯 TS 布局与构图内核：`algorithms.ts`（Sugiyama/放射/力导向）、`l4Builder.ts`、`l3Builder.ts`、`types.ts` |
| [topologyModel.ts](../web/src/features/topology/topologyModel.ts) | 节点配色语义 `ACCENTS`、L2 节点摘要与构图、L4 组网模板、双向 BFS 上下游链路追踪、防重叠落点与边标签格式化 |
| [meshCompiler.ts](../web/src/features/topology/meshCompiler.ts) | L4 离线编排器编译与动态 `fflate` ZIP 双文件打包导出 |
| [l2GraphActions.ts](../web/src/features/topology/l2GraphActions.ts) | L2 图形连线归一化、节点编辑与复制/删连操作 |
| [TopologyToolbar.tsx](../web/src/features/topology/TopologyToolbar.tsx) / [TopologyLeftRail.tsx](../web/src/features/topology/TopologyLeftRail.tsx) | 顶部尺度/布局工具栏与左侧节点定位/模板栏 |
| [GraphNodeCard.tsx](../web/src/features/topology/GraphNodeCard.tsx) | 统一函数式入/出参卡片、`FitViewController`、右键上下文菜单 `NodeContextMenu`、缓冲型 CSV 输入框 |
| [FloatingEdge.tsx](../web/src/features/topology/FloatingEdge.tsx) | 动态贴边贝塞尔/平行边展开、可点击边标签、实时流量动态线宽与动画、链路淡化 |
| [TopologyInspector.tsx](../web/src/features/topology/TopologyInspector.tsx) / [TopologyModals.tsx](../web/src/features/topology/TopologyModals.tsx) | 右侧属性面板与懒加载弹窗集合（跨实例配对、L1 协议抽屉、YAML 预览、L4 导出与部署命令指引） |
| [TopologyPage.tsx](../web/src/features/topology/TopologyPage.tsx) | 顶层工作台编排器：尺度切换、未保存离开拦截、40 步 Undo/Redo 快照栈与 SSE 遥测叠加 |

## 3. 常用开发与验证命令

| 命令 | 用途 |
| :--- | :--- |
| `make build` | 构建前端（写入 `internal/embedweb/dist/`）并编译单二进制 `bin/nexxara-w` |
| `make regression` | 在隔离 `HOME`/`XDG_CONFIG_HOME` 中一键跑完 `go vet`、`go test -race`、`tsc`、Vitest、单二进制构建与 13 组无头 Chrome E2E |
| `make vet && make test` | Go `vet` + Go `-race` 单测 + `tsc --noEmit` + `vitest`（13 组单测） |
| `make test-e2e` | 运行 Go 4 节点 mTLS 联邦与全工作台 `-race` 集成测试 |
| `make sim-multinode` | 在 `0.0.0.0:18080` 启动隔离的 4 节点真实 mTLS 仿真集群 |
| `make test-browser` | 运行 8 组单机真实鼠标浏览器 E2E |
| `make test-browser-multinode` | 自动拉起 4 节点仿真器并运行 9 组多节点与全流程浏览器 E2E |
| `make test-browser-auth` | 在空临时目录拉起 `--require-auth` 实例并运行 4 组鉴权/CSRF/初始化向导浏览器 E2E |
