# Nexxara-W

[English](README.md) | **中文**

**Nexxara-W**（`github.com/peakedshout/Nexxara-W`）是面向 [**Nexxara-core**](https://github.com/peakedshout/Nexxara-core)（微内核 + 三层集群席位 `seed`/`member`/`leaf` + 五维正交供给，OpenAPI 3.0.3 `v1.0.0`）的独立单二进制 Web 控制平面与轻量化 Go BFF 管理网关。

## 核心能力

- **单一产物、单进程、零副作用启动（`bin/nexxara-w`）**
  - 内嵌全量前端构建产物，启动不自动写工作区、不预启代理、不生成默认密码；所有初始化均由用户在界面显式触发。
  - 完整挂载 Core 全部 8 个扩展：`admission`、`cluster`、`forward`、`graph`、`nxrpc`、`proxy`、`ssh`、`xray`。
  - 支持 **本机同进程节点**（`sdk.NewNode(ForceBuiltin: true)`）、**Hub 远端多目标代管**（AES-256-GCM `0600` 档案库 + TOFU 指纹钉扎 + 跨 NAT `0x02 Admin Stream`）及 **纯直连模式**。
- **顶栏全局上下文切换与诊断直达修复引擎**
  - 顶栏内置 **全局节点/Peer 切换器**，支持在本地节点、已保存远程 Profile 与在线集群 Peer（原地触发 Tier-2 Step-Up 接管）之间无缝切换并保持当前业务路由。
  - 内置诊断引擎在总览、集群与流量页统一检测证书缺失 `hop` 声明、锚点失联/分区、`POLICY_DENIED` 传输策略拒绝、实例运行错误、对称型 NAT、`ReverseLink` 单锚点备链未生效与高比例中继回退，并提供一键定位修复入口。
- **实时流量与路径观测台（`/flows`）**
  - 跨引擎统一会话表（`Direct` / `P2P · QUIC` / `P2P · TCP` / `Relay · E2EE` / `Local · Mem`），展示服务端单调速率、传输路径比例分布筛选、友好实例名映射及结构化 **Hop Trace** 链路追踪抽屉（与实例页「连接」Tab 共享同一内核）。
- **L4 → L3 → L2 → L1 多尺度可视化拓扑编排**
  - **L4 集群尺度**：三层节点（`seed` / `member` / `leaf`）、控制面联邦与数据面叠边、`叶端` 按需显隐、右侧面板 15s 缓存按需远端只读摘要、3 套组网模板、一键编译导出各节点 `service.yaml` + `manager.yaml` ZIP 包，支持直接部署到本机与生成节点落地启动命令。
  - **L3 多实例尺度**：跨实例互联配对（`nxrpc_reverse` / `nxrpc_forward` / 端口级联 / P2P 隧道）、外部节点接入、新建/启停/重启/删除实例。
  - **L2 单实例尺度**：可视化入站/路由器/出站/隧道编排、反向连线自动归一化、编译前 YAML 预览（区分 `warning`/`error`）与热重载；双击节点下钻 **L1 协议抽屉**（含一键自签/上传托管 TLS 证书与 `409 CERT_IN_USE` 保护）。
  - **高效交互**：单步撤销/重做（`Ctrl+Z` / `Ctrl+Shift+Z`）、未保存离开确认拦截、悬停/选中上下游全链路高亮追踪、节点右键菜单、快捷搜索聚焦、双语术语内联提示（`?`）与 SSE 实时遥测增量联动。
- **三层集群治理、运行时热配置与服务端强制 Step-Up 接管**
  - 在线骨干节点与可折叠/多选的本机挂靠叶端（`Attached Leaves`，支持批量断开/拉黑）实时观测、`seed` 实时签发与回显 ACL 策略、`ext/admission` 动态黑白名单（含 `allowlist` 防自锁提示与一键导入在线节点）、`resolve?detail=true` 选路候选对比与 NAT / P2P 探测诊断。
  - **运行时动态配置热生效（`runtime/cluster.yaml`）**：无需重启进程即可在线热更新 `reachability`、`visibility`、`tags`、`hop`、`trustAdminCert`、双边 `transportPolicy`（`direct` / `p2p` / `relay`）、`controlLink` 控制面链路策略（`transport` / `discoverAddrs` / `failback` 与种子协议冲突提示）、`reverseLink` 主备控制链冗余（`auto` / `dual` / `cross_anchor` / `single` 与 `preferTransport`）、`mux`、`exports` 及中继治理上限。
  - **服务端强制 Tier-2 Step-Up 接管**：通过 `POST /proxy/auth/login` 换取短时 `nxs1.*` 会话令牌（仅驻留浏览器内存），支持类 `sudo` 滑动空闲锁与退出即时服务端吊销（`POST /proxy/auth/logout`）、到期/吊销后自动切回只读并提供顶栏原地重解锁、且自动将 SSE 降级为轮询。
- **节点资产管理与双引擎 Geo 分流（`/assets`、`/instances`）**
  - **Geo 数据资产（`geodata/*.dat`）**：支持控制端缓存通过 jsDelivr CDN / GitHub Releases / 自定义 URL 拉取（可选镜像前缀、HTTP/SOCKS5 代理、单文件勾选、`.sha256sum` 与 ETag 304 校验）、离线 `.dat` 导入、1.5 MiB Gzip 分片推送（直连与集群代理兼容）、节点侧持久化 `source`/`tags` 元数据编辑（`PATCH /api/v1/assets/geo/{name}`）、分组检索及 `409 GEO_ASSET_IN_USE` 引用直达。
  - **托管 TLS 证书（`certs/`）**：清单式列表管理，支持 X25519 / WireGuard / 自增命名自签证书生成、PEM 上传、系统/集群 CA 证书只读保护（`403 SYSTEM_CERT_PROTECTED`）及二次确认删除。
  - **双引擎路由（`xray` 与原生 `proxy`）**：统一两行式路由规则卡片、节点 Geo 资产就绪提示与分组自动补全，以及统一的 `AsIs` / `IPOnDemand` 域名策略。
- **独立 SSH 运维模式（`/ops`）**
  - 独立全屏远程运维工作台（支持私钥/密码/SSH Agent、跳板机、SOCKS5/HTTP 代理、TOFU 主机指纹校验与 sudo 提权）。
  - 支持 `manager.yaml` 与 `runtime/cluster.yaml` 可视化/YAML 编辑（与在线集群页共享配置表单内核与本地预检）、PKI 证书签发核验、systemd 服务启停与日志查看、远端生效检测、自动 `.bak` 备份回滚，以及通过 SSH 隧道零暴露接入远端控制面。

## 快速开始

### 构建与启动单二进制

```bash
make build
# 本地开发免密启动（仅受控内网）
./bin/nexxara-w --listen 0.0.0.0:8080 --insecure-no-auth

# 开启控制面鉴权启动（推荐对外使用）
./bin/nexxara-w --listen 0.0.0.0:8080 --require-auth --auth-user admin --auth-pass 'YourStrongPass'
```

### 一键启动 4 节点真实 mTLS 仿真集群

无需手动签发证书，在隔离临时目录内一键拉起 `seed-coord` + `entry-gw (outbound_only)` + `exit-hk (hop+exports)` + `leaf-c1 (leaf)` 完整集群（默认监听 `:18080`，远程接管测试令牌：`exit-hk` 为 `hk123`，`entry-gw` 为 `gw123`）：

```bash
make sim-multinode
```

## 测试与质量门禁

```bash
make regression              # 隔离环境全量回归：go vet + go test -race + tsc + Vitest + 构建 + 鉴权(A1-A4)/多节点(M1-M9) Chrome E2E
make vet                     # Go 静态检查
make test                    # Go 单元测试 (-race) + TypeScript 类型检查 + Vitest（13 组单测）
make test-e2e                # Go 4 节点真 mTLS 联邦 + 工作台 -race 集成测试
make test-browser            # 8 组单机真实鼠标 CDP 浏览器 E2E
make test-browser-multinode  # 9 组 4 节点多节点/Step-Up (nxs1.*)/顶栏切换/准入批量/托管证书/打流浏览器 E2E
make test-browser-auth       # 4 组鉴权门禁/CSRF/首次初始化向导/登出重登浏览器 E2E
```

## 项目结构

详见 [项目目录结构与模块职责说明](docs/PROJECT_STRUCTURE_CN.md)：

- `cmd/nexxara-w/`：单二进制统一入口（挂载 8 个 Core 扩展、BFF 网关与内嵌静态资源）
- `internal/`：Go 后端层（`bff` 鉴权/代理/Geo 缓存与分片推送/运维路由/进程指标、`sshops` SSH 运维/配置预检/PKI/服务控制、`hostnode` 本机嵌入管理、`profiles` 加密档案库、`pkiapi`、`examplesapi`、`embedweb`）
- `web/src/`：React 19 + TypeScript + Vite 前端（`api/`、`stores/`、`design-system/`、`components/` 跨模块共享内核、`lib/` 纯函数与布局/诊断引擎、`features/{dashboard,flows,topology,instances,assets,cluster,access,ops,auth}/`）
- `tests/`：`tests/e2e/` Go 集成测试、`tests/sim/` 4 节点真实 mTLS 仿真器
- `scripts/`：零额外 npm 依赖的真实 Headless Chrome CDP 端到端测试套件、跨平台发版打包脚本 `release.sh` 与隔离回归入口 `run_regression.sh`

## 文档导航

- [安全策略与鉴权模型（Security Policy）](SECURITY.md)
- [第三方开源许可证声明（Third-Party Licenses）](THIRD_PARTY_LICENSES.md)
- [变更记录（Changelog）](CHANGELOG.md)
- [交叉编译与生产部署指南（systemd / Nginx / Caddy）](deploy/README_CN.md)
- [项目目录结构与模块职责说明](docs/PROJECT_STRUCTURE_CN.md)
