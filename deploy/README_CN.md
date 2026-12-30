# Nexxara-W 交叉编译与生产部署指南

[English](README.md) | **中文**

## 1. 单二进制交叉编译

Nexxara-W 使用纯 Go（`CGO_ENABLED=0`）并内嵌全部前端产物，可在任意开发机一键构建多平台静态二进制：

```bash
# 构建单个目标平台
make build-linux-amd64
make build-linux-arm64
make build-darwin-arm64
make build-windows-amd64

# 一次性打包全部发布平台（生成 tar.gz / zip + SHA256SUMS）
VERSION=v0.1.0 make release

# 或只打包 Linux 常用架构
VERSION=v0.1.0 TARGETS="linux/amd64 linux/arm64" make release
```

产物默认输出至 `dist/release/<VERSION>/`。

## 2. Linux systemd 生产部署

1. 安装单二进制与专用低权用户：
   ```bash
   sudo useradd -r -s /usr/sbin/nologin -m -d /var/lib/nexxara-w nexxara
   sudo install -m 0755 bin/nexxara-w-linux-amd64 /usr/local/bin/nexxara-w
   sudo mkdir -p /etc/nexxara-w
   ```
2. 写入控制面鉴权凭据 `/etc/nexxara-w/env`（权限 `0600`，推荐用 `nexxara-w hash-secret` 生成 `argon2id:` 哈希而非明文）：
   ```bash
   HASH=$(printf 'ReplaceWithStrongRandomPassword' | /usr/local/bin/nexxara-w hash-secret)
   sudo tee /etc/nexxara-w/env >/dev/null <<EOF
   NEXXARA_W_AUTH_USER=admin
   NEXXARA_W_AUTH_PASSWORD=${HASH}
   EOF
   sudo chmod 600 /etc/nexxara-w/env
   ```
3. 安装并启动服务单元（模板见 [nexxara-w.service](systemd/nexxara-w.service)）：
   ```bash
   sudo cp deploy/systemd/nexxara-w.service /etc/systemd/system/nexxara-w.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now nexxara-w
   sudo systemctl status nexxara-w
   ```

## 3. HTTPS 反向代理（必须关闭 SSE 缓冲）

- **Caddy**（自动签发 HTTPS 证书）：参考 [deploy/caddy/Caddyfile](caddy/Caddyfile)，已配置 `flush_interval -1`。
- **Nginx**：参考 [deploy/nginx/nexxara-w.conf](nginx/nexxara-w.conf)，已配置 `proxy_buffering off` 与长连接超时，确保实时遥测/日志 SSE 流与 WebSocket 不断流。

## 4. 生产安全清单

- 仅让 `nexxara-w` 监听 `127.0.0.1:8080`，外网流量经 TLS 反向代理进入。
- 始终使用 `--require-auth`（切勿在公网使用 `--insecure-no-auth`）。
- 仅在受信任节点开启 `admission` / 集群治理，目标节点 Step-Up 令牌通过服务端短令牌 `nxs1.*` 与空闲自动锁定保护，不落盘、不持久化。
