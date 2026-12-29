# QuietZone 单文件 Docker Compose 部署

适用于 Linux Docker Engine 和 Docker Compose v2.24.4 及以上。仅需 [compose.yaml](compose.yaml) 和本机生成的 `.env`，无需 Git、源码、编译或额外的 Nginx 容器。默认运行 lab、sfu 和 stun 三个服务。请使用默认 profile，不要开启 template 或全部 profiles。

[AI 部署任务书](AI-DEPLOY.md)

## 1. 下载并配置

把 compose.yaml 放到服务器上的新目录，例如 `/opt/quietzone`。已有实例不要直接覆盖。以下命令在这个目录执行，根据下表选择地址模式并调整端口。需要 OpenSSL 生成随机口令。

```bash
docker compose version
(
set -eu
umask 077
test -f compose.yaml
set -C
secret=$(openssl rand -hex 32)
admin=$(openssl rand -hex 16)
pin=$(openssl rand -hex 8)
cat > .env <<EOF_ENV
PUBLIC_IP=auto
DOMAIN=
WEB_PORT=11266
MEDIA_TCP_PORT=11267
MEDIA_UDP_PORT=11268
SELF_SIGNED=true
QZ_ADMIN=$admin
QZ_PIN=$pin
QZ_SECRET=$secret
EOF_ENV
)
```

若已有 .env，命令会拒绝覆盖。后续直接编辑 .env 即可。WEB_PORT、MEDIA_TCP_PORT、MEDIA_UDP_PORT 省略时依次为 8444、7881、7882；STUN_PORT 省略为 3478。使用 1–65535 内未占用的十进制端口，两个 TCP 端口不得相同或使用内部 TCP 7880。手动模式填写客户端可访问的公网 IPv4，不含协议和端口。

- 独立 IP 或 NAT 同号映射，示例访问地址为 `https://公网IP:11266/`。防火墙按实际协议放行：网页 TCP WEB_PORT、媒体 TCP/UDP 端口和 STUN UDP `STUN_PORT`（默认 3478）。限制来源。
- 如果公网 TCP 11266 映射到本机 TCP 8444，设 WEB_PORT=8444，浏览器仍访问 11266。媒体端口分别按同号映射，示例为 TCP 11267、UDP 11268；内置 STUN 默认 UDP 3478，可直接放行 `STUN_PORT`。不要公开 7880。
- `SELF_SIGNED=true` 为默认值，由 QuietZone 自动生成并复用自签证书。通过可信 SSH 终端运行 `openssl x509 -in tls/cert.pem -noout -fingerprint -sha256`，核对浏览器证书指纹。需要浏览器默认信任时使用域名证书和反代。
- `SELF_SIGNED=false` 供同一宿主机的 Nginx 使用。应用仅在 127.0.0.1 提供 HTTP，外部由 Nginx 终止 HTTPS。只放行外部 HTTPS、媒体端口和 STUN UDP 端口，不要放行后端 Web 端口。此模式不自动安装 Nginx。使用小写 true 或 false。
- QZ_ADMIN 为管理员口令，QZ_SECRET 是内部密钥；QZ_PIN 为访客口令，可留空，留空时访客无需口令即可加入（管理员仍需 QZ_ADMIN）。只给朋友访客口令。不要公开 .env 或完整的 docker compose config 输出。
- 可选变量：`STUN`（默认 `local`，使用内置 STUN；可改为完整 `stun:host:port` 外部地址或留空关闭）、`STUN_PORT`（默认 3478，内置 STUN 的 UDP 端口）、`QUIETZONE_DISABLE_P2P=1`（禁用 P2P）、`QUIETZONE_TAG`（固定镜像 tag）、`RNNOISE_MODEL_URL` / `GTCRN_MODEL_URL` / `DPDFNET_MODEL_URL`（自定义模型 HTTPS 源）、`QUIETZONE_TRUSTED_PROXIES`（仅 `SELF_SIGNED=false`，默认 `127.0.0.1`，填同机可信反代 IP 或 CIDR）。

### 自动探测还是手动填写

| 场景 | PUBLIC_IP | DOMAIN |
| --- | --- | --- |
| 动态公网，出入口 IP 相同，有 DDNS | `auto` | 例如 `voice.example.com` |
| 动态公网，直接用 IP 访问 | `auto` | 留空 |
| 固定 IP、共享 NAT、出口与入口不同 | 真实入口 IPv4，例如 `192.0.2.10`（示例须替换） | 可留空 |

`PUBLIC_IP=auto` 需要同时使用本版 Compose 和包含动态地址功能的 QuietZone 镜像。旧镜像无法向中继提供地址，升级时先确认目标版本已发布。手动填写时不向外部地址查询服务发送请求。**不要把域名写入 PUBLIC_IP。**

- 应用启动时和此后每 5 分钟通过 IPv4 HTTPS 查询 api.ipify.org、checkip.amazonaws.com、ipv4.icanhazip.com。查询服务会看到服务器出口 IP。至少两个来源返回相同的有效公网 IPv4 才采纳。多出口或受限环境建议手动指定。
- 确认地址变化后只重启 LiveKit 进程，语音可能短暂中断，必要时重新连接。地址不变、请求失败或结果无共识都不会触发切换。地址保存在 `runtime/public-ip`。重启时探测失败可沿用缓存；首次无缓存且探测失败，等待 30 秒再试，此时网页和语音还未就绪。
- 自动模式配置 DOMAIN 后，自签证书以该域名为准，换 IP 时证书不变，使用域名访问。留空则按公网 IP 签发，换 IP 后新 HTTPS 连接使用新证书，请重新核对指纹。过期前仍需安排重启续签。反代模式由 Nginx 管理证书。
- DOMAIN 不会替你更新 DNS。请另行设置 DDNS，使 A 记录跟随入口地址。自动探测无法解决 CGNAT 无入站、缺少端口映射或出入口不同的问题。
- 手动与自动可以互切。只改 .env 中的 PUBLIC_IP 和 DOMAIN，保留密钥，然后执行 `docker compose up -d`。手动模式忽略缓存。迁移到新机器时不要复制旧机器的 runtime 目录。

## 2. 启动与验证

```bash
docker compose config --quiet && docker compose pull && docker compose up -d
docker compose ps
docker compose logs --tail 30 lab sfu stun
```

自动模式下，先查看 lab 日志中的 `public IPv4 published to SFU`，再运行 `cat runtime/public-ip`，对照服务商或路由器公网入口。若不符，切回手动模式。

启动后在私密终端用 `grep -E '^QZ_(ADMIN|PIN)=' .env` 查看口令。管理员和访客分别输入昵称及对应口令。两台设备从不同网络进入同一频道，关闭 P2P 并重连，确认双向收听正常，验证服务器中继。


## 可选：TeamSpeak 3 扩展（`ts3` profile）

默认 `docker compose up -d` 不启动扩展。确认官方 TS3 Server 许可后，在 `.env` 追加 `QZ_TS3_TOKEN=$(openssl rand -hex 32)`（以及 `QZ_TS3_QUERY_PASSWORD`，见下），执行 `docker compose --profile ts3 pull && docker compose --profile ts3 up -d`。会新增官方 TS3 Server 与独立 bridge 容器；语音 UDP 端口 `QZ_TS3_VOICE_PORT`（默认 9987）需在防火墙放行，查询端口 `QZ_TS3_QUERY_PORT`（默认 19011）/文件端口 `QZ_TS3_FILETRANSFER_PORT`（默认 19033）只监听 127.0.0.1。持久目录为 `ts3-data/` 和 `ts3-bridge-data/`。bridge 会同步 QuietZone 的公开频道树/成员所在频道；锁定或密码频道不向 TS3 开放，解锁后才镜像重建，已有同名公开频道会被复用，TS3-only 频道保留。

- 自签模式使用 `tls/cert.pem`；`SELF_SIGNED=false` 时设置 `QZ_TS3_QUIETZONE_URL=http://127.0.0.1:${WEB_PORT}`。ServerQuery 使用 `serveradmin` 账号：在 `.env` 设置 `QZ_TS3_QUERY_PASSWORD`（不设回退 `QZ_SECRET`；复用已有 TS3 数据时必须与当前 serveradmin 密码一致）。修改 TS3 的 serveradmin 密码时需同步更新此变量并重启 `ts3`、`ts3-bridge`。`QZ_TS3_CHANNEL` 仅为旧单频道模式保留。
- 不要在没有 `QZ_TS3_TOKEN` 的情况下启用 profile；bridge 会因配置缺失退出。可单独执行 `docker compose --profile ts3 logs --tail 100 ts3-bridge` 排查。`quietzone-ts3-bridge` 镜像由 main/dev/tag 的容器工作流发布，使用前确认目标 tag 已发布。
- 取消扩展时移除 profile 参数并用默认 `docker compose up -d` 启动；保留 `ts3-data/`、`ts3-bridge-data/` 以便日后恢复。备份时连同这两个目录、`.env`、`compose.yaml`、`data/`、`tls/` 一起保存。

> TS3 profile 的完整从零部署、端口/许可、备份回滚和排错见 [TS3 部署教程](docs/ts3-bridge/DEPLOY.md) 与 [TS3 AI 部署任务书](docs/ts3-bridge/AI-DEPLOY.md)。

## 3. 可选 Nginx 反代

仅在 SELF_SIGNED=false 时使用。域名解析至服务器，替换下面的域名、证书路径及后端端口。适用于 Nginx 直接接收客户端连接且与应用共享宿主机网络。独立桥接容器中的 127.0.0.1 不指向宿主机。

```nginx
server {
    listen 443 ssl;
    server_name voice.example.com;
    ssl_certificate /etc/letsencrypt/live/voice.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/voice.example.com/privkey.pem;
    location / {
        proxy_pass http://127.0.0.1:11266;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }
}
```

执行 `nginx -t && systemctl reload nginx`，再访问 `https://voice.example.com/`。所有路径包括 /rtc 都转发给 lab，保留 WebSocket 和 COOP/COEP。不要把 /rtc 直接转到 LiveKit。

## 4. 修改与更新

修改 .env 后运行 `docker compose config --quiet && docker compose up -d`。更新镜像执行 `docker compose pull && docker compose up -d`。配置变化可能中断通话，提前通知成员。备份时停止写入，保存 .env、compose.yaml、data/、tls/；启用 TS3 profile 时同时保存 ts3-data/ 和 ts3-bridge-data/。