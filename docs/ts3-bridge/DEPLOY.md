
# QuietZone + TeamSpeak 3 双向桥接部署教程

适用于 Linux Docker Engine、Docker Compose v2.24.4+。与 [main 部署教程](../../DEPLOY.md) 一样，只需要单个 `compose.yaml` 和本机 `.env`，无需 Git、源码或编译；启用 `ts3` profile 后额外启动官方 TeamSpeak 3 Server 与 `ts3-bridge`，默认仍只运行 `lab`、`sfu`、`stun`。

[AI 部署任务书](AI-DEPLOY.md) · [方案与验收记录](README.md) · [组件 README](../../bridge/ts3/README.md)

> **适用版本**：本教程面向合并到 `main` 后的正式发布镜像，按 Docker Compose 部署。先确认 `ghcr.io/avsba001/quietzone` 与 `ghcr.io/avsba001/quietzone-ts3-bridge` 的目标 tag 已由 main 容器工作流发布并可拉取；镜像未发布时不要在本教程流程中改为源码构建。故障矩阵（正常 SIGTERM、TS3 重启、LiveKit 断连、bridge token 轮换）已通过自动化与正式测试实例验证；真实设备听感、TS3 原生客户端本地音量仍需人工验收。

## 0. 许可、镜像与端口

### 许可

官方 TeamSpeak 3 Server 3.13.9 的 Unlicensed 许可仅限非商业使用，每个虚拟服务器最多 32 个语音槽；商业使用需另行确认授权。每个网页用户在 TS3 侧也占一个语音槽，请为原版 TS3 用户和管理连接预留余量。启用 `ts3` profile 即接受 `TS3SERVER_LICENSE=accept`；不确认许可时不要启用。

### 镜像

- QuietZone `lab` 与 bridge 必须来自**包含桥接功能的正式发布镜像**。`.github/workflows/container.yml` 的 publish 作业在 main/dev/tag 上构建并推送 `ghcr.io/avsba001/quietzone`（linux/amd64、linux/arm64）和 `ghcr.io/avsba001/quietzone-ts3-bridge`（linux/amd64）；main→`latest`、dev→`dev`、tag→同名 tag 及 sha。部署前确认目标 tag 已发布且可拉取；不要把未验证的 `latest` 当作固定版本。
- 只把旧 `main` 镜像与 `ts3` profile 搭配时，`/api/bridge/members` 不存在，桥接不可用；必须换到包含桥接功能的发布版本。
- 默认 `.env` 可不写镜像 tag（都为 `latest`）。生产部署建议显式设置 `QUIETZONE_TAG=<发布 tag>` 与 `QUIETZONE_TS3_TAG=<同一发布 tag>`，使用同一次发布；不要只固定其中一个。
- 本教程的部署流程只使用 `docker compose pull/up`；本地源码构建仅用于开发分支验证，不属于正式部署步骤。

### 端口

在默认三服务端口外，额外需要：

- `QZ_TS3_VOICE_PORT`：TS3 语音 UDP 端口，默认 9987；本教程示例用 11269 以避免与常见 9987 冲突。必须对外放行，且不能与 `MEDIA_UDP_PORT`、`STUN_PORT` 或宿主已有服务冲突。
- `QZ_TS3_QUERY_PORT`：ServerQuery raw TCP，仅绑定 `127.0.0.1`，默认 19011。不要对公网开放。
- `QZ_TS3_FILETRANSFER_PORT`：TS3 文件传输 TCP，仅绑定 `127.0.0.1`，默认 19033。不要对公网开放。

宿主机已有独立 TeamSpeak 或 ServerQuery 占用 9987/10011 时，保留它不动，给本扩展选其他语音/查询/文件端口即可。

## 1. 下载并配置

把同版本的 `compose.yaml` 放到服务器的部署目录（例如 `/opt/quietzone`）；已有实例不要直接覆盖或覆盖既有 `.env`。以下命令在部署目录执行：

~~~bash
docker compose version
(
set -eu
umask 077
test -f compose.yaml
set -C
secret=$(openssl rand -hex 32)
admin=$(openssl rand -hex 16)
pin=$(openssl rand -hex 8)
ts3token=$(openssl rand -hex 32)
ts3query=$(openssl rand -hex 24)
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
QZ_TS3_TOKEN=$ts3token
QZ_TS3_QUERY_PASSWORD=$ts3query
QZ_TS3_VOICE_PORT=11269
QZ_TS3_QUERY_PORT=19011
QZ_TS3_FILETRANSFER_PORT=19033
EOF_ENV
)
~~~

默认镜像 tag 为 `latest`。正式部署建议在 `.env` 再追加 `QUIETZONE_TAG=<发布 tag>` 和 `QUIETZONE_TS3_TAG=<同一发布 tag>`（同一次发布，不要只固定其中一个）。`QZ_PIN` 可留空（访客无需口令）；`QZ_ADMIN`、`QZ_SECRET`、`QZ_TS3_TOKEN` 与 `QZ_TS3_QUERY_PASSWORD` 必须保密。

关键变量：

- `QZ_TS3_TOKEN`：QuietZone 桥接接口与 bridge 的共享令牌；Compose 同时注入 `lab` 的 `QUIETZONE_BRIDGE_TOKEN` 和 bridge 的 `QUIETZONE_BRIDGE_TOKEN`。留空时接口关闭，bridge 会因缺少令牌退出。
- `QZ_TS3_QUERY_PASSWORD`：TS3 `serveradmin` 密码，同时用于 TS3 容器和 bridge 的 ServerQuery 登录；未设置时回退 `QZ_SECRET`。**新装**可直接用上面生成的随机值；**复用已有 TS3 数据**时必须填当前 `serveradmin` 密码（可查原部署的首次启动日志或部署记录，不要在聊天或公开日志中打印），不能换成不匹配的新随机值。
- `QZ_TS3_VOICE_PORT`：TS3 语音端口；换端口后 `.env` 与防火墙/NAT 一起改。
- `QZ_TS3_QUERY_PORT` / `QZ_TS3_FILETRANSFER_PORT`：只绑定本机的管理/文件端口；冲突时换空闲端口，无需对外放行。
- `QZ_TS3_QUIETZONE_URL`：bridge 访问 QuietZone 的地址；默认按 `https://127.0.0.1:${WEB_PORT}` 推导，通常不用设置。`SELF_SIGNED=false` 时应用只在回环提供 HTTP，应设置 `QZ_TS3_QUIETZONE_URL=http://127.0.0.1:${WEB_PORT}`（替换实际端口）。
- `QUIETZONE_TS3_TAG` / `QUIETZONE_TAG`：分别固定 bridge 与 QuietZone 镜像；升级前确认两者兼容。
- `QZ_TS3_CHANNEL`：仅为旧单频道模式保留，当前多频道镜像不再用它选择映射频道；所有未锁定公开频道都会同步。`QZ_TS3_INTERVAL_MS` 可选，默认 1000ms。

`SELF_SIGNED=true` 时 bridge 会等待并信任 `tls/cert.pem`（入口脚本等待证书后设置 `NODE_EXTRA_CA_CERTS`，不关闭 TLS 校验）。`SELF_SIGNED=false` 与反向代理要求同 [main 部署教程](../../DEPLOY.md)。`PUBLIC_IP`、`DOMAIN` 的自动/手动选择也沿用 main 教程。

已有 QuietZone 部署升级时，先按第 4 节备份；不要覆盖已有的 `tls/`、`data/`、`ts3-data/`、`ts3-bridge-data/` 或旧 `.env` 中的密钥。只新增/调整上面的 TS3 变量和镜像 tag，并使用本版本 `compose.yaml`。

防火墙至少放行：网页 TCP `WEB_PORT`、媒体 TCP/UDP、STUN UDP、以及 TS3 语音 UDP `QZ_TS3_VOICE_PORT`。不要公开 `7880`、`QZ_TS3_QUERY_PORT`、`QZ_TS3_FILETRANSFER_PORT` 或 TS3 的内部查询端口。

## 2. 启动与验证

在部署目录执行（正式发布镜像）：

~~~bash
docker compose config --quiet && docker compose --profile ts3 pull && docker compose --profile ts3 up -d
docker compose --profile ts3 ps
docker compose --profile ts3 logs --tail 60 ts3-bridge
~~~

预期五个服务 `lab`、`sfu`、`stun`、`ts3`、`ts3-bridge` 为 running；`ts3-bridge` 日志出现 `TS3 bridge started (multi-channel mirror)`，且没有反复出现 `401`、`521`、`524`、`3329` 或 `TS3 bridge tick failed`。仅用默认 `docker compose up -d` 不会启动 TS3 两个服务。

基础检查：

~~~bash
# 自签模式；SELF_SIGNED=false 时把 https 改为 http 并去掉 --cacert
curl --cacert tls/cert.pem -s -o /dev/null -w '%{http_code}' -X POST \
  -H 'Content-Type: application/json' --data '{"members":[]}' \
  https://127.0.0.1:11266/api/bridge/members
echo
# 期望输出 401（无令牌被拒绝）
ss -lunp | grep -E ':(11269|19011|19033)\b' || true
~~~

频道/成员验证：

1. 浏览器打开 QuietZone，确认原有公开频道存在；用原版 TS3 客户端连接服务器的公网地址/域名和 `QZ_TS3_VOICE_PORT`。
2. TS3 中应出现与 QuietZone 公开频道同名的频道树（名称、父子关系一致）；QuietZone 频道 1 复用 TS3 默认频道。锁定或设置了密码的 QuietZone 频道不会出现在 TS3，解锁后才会重新镜像。
3. 网页用户切换 QuietZone 频道后，其 TS3 身份应移动到对应 TS3 频道；TS3 用户切换频道后应在 QuietZone 对应频道出现。
4. 同频道网页与 TS3 用户应能双向听到；跨频道不应互通。网页端逐人本地静音/音量应只影响本页对应成员。
5. 若表现不符，先看 `docker compose --profile ts3 logs --tail 100 ts3-bridge`；频道树首次同步需要几秒，查询限流会放慢初始创建。

## 3. 可选 Nginx 反代

只在 `SELF_SIGNED=false` 时使用。Nginx 配置、WebSocket/COOP/COEP 和 `/rtc` 规则与 [main 部署教程](../../DEPLOY.md#3-可选-nginx-反代) 相同；TS3 部署还需：

- 在 `.env` 设置 `QZ_TS3_QUIETZONE_URL=http://127.0.0.1:${WEB_PORT}`（替换实际 WEB_PORT）。
- 保持 TS3 语音 UDP `QZ_TS3_VOICE_PORT` 对外可达；反代只负责网页 HTTPS，不代理 TS3 语音或 ServerQuery。
- 查询/文件端口继续只监听 `127.0.0.1`，不要加入 Nginx 或防火墙放行。

## 4. 修改、升级、备份与回滚

修改 `.env` 后执行 `docker compose config --quiet && docker compose --profile ts3 up -d`；只改变量时不必重新拉镜像。镜像升级前固定新 `QUIETZONE_TAG` / `QUIETZONE_TS3_TAG`。

### 备份（升级或改配置前）

为保证 TS3 数据一致，先停扩展再复制；`lab` 可以保持运行，SQLite 用在线备份：

~~~bash
docker compose --profile ts3 stop ts3-bridge ts3
stamp="backups/before-ts3.$(date +%Y%m%dT%H%M%S)"
mkdir -p "$stamp" && chmod 700 "$stamp"
for item in compose.yaml .env tls private data runtime ts3-data ts3-bridge-data; do
  [ -e "$item" ] && cp -a "$item" "$stamp"/
done
python3 - "$stamp/data/channels.sqlite" data/channels.sqlite <<'PY'
import sqlite3, sys
src = sqlite3.connect('file:' + sys.argv[2] + '?mode=ro', uri=True)
dst = sqlite3.connect(sys.argv[1])
src.backup(dst)
print('sqlite', dst.execute('pragma integrity_check').fetchone()[0])
dst.close(); src.close()
PY
( cd "$stamp" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS )
docker compose --profile ts3 up -d
~~~

备份目录包含 `ts3-bridge-data/`（TS3 identity 私钥与频道映射）和 `ts3-data/`，必须按密钥保护，不进仓库。已有备份保留到新版本验收通过再清理。

### 升级与回滚

- 升级：备份后修改 tag，执行 `docker compose --profile ts3 pull && docker compose --profile ts3 up -d`。保留 `data/`、`ts3-data/`、`ts3-bridge-data/`，不要清空；验证五个服务、频道树、成员移动和音频后再宣告完成。
- 回滚到上一版本：停 `ts3-bridge`、`ts3`，恢复备份的 `compose.yaml`、`.env`（或至少恢复旧 tag），必要时恢复 `ts3-data/` 与 `ts3-bridge-data/`，再 `docker compose --profile ts3 up -d`。不要用较新的数据库覆盖旧数据。
- 回滚到纯 `main` 默认三服务：

~~~bash
docker compose --profile ts3 stop ts3-bridge ts3
docker compose --profile ts3 rm -sf ts3-bridge ts3
# 恢复启用 TS3 前的 compose.yaml 与 .env（或移除 ts3 变量）
docker compose up -d
~~~

`ts3-data/`、`ts3-bridge-data/` 默认保留以便恢复；如需删除需单独确认。移除桥接令牌后接口关闭，虚拟成员最多 15 秒后过期。

- 修改 `QZ_TS3_QUERY_PASSWORD`、TS3 `serveradmin` 密码或 `QZ_TS3_TOKEN` 前先备份；查询密码必须与 TS3 当前 serveradmin 一致，并重启 `ts3` 与 `ts3-bridge`。更换共享令牌会同时影响 `lab` 与 bridge；先停 bridge，更新 `.env` 后 `docker compose --profile ts3 up -d lab ts3-bridge`。故障矩阵已验证：旧令牌立即 401、新令牌桥接恢复；但 QuietZone 内存会话会随 `lab` 重启失效，网页用户需要重新加入，不支持零中断轮换。

## 5. 常见问题

- **bridge 启动即退出，提示缺少 `QUIETZONE_BRIDGE_TOKEN` / `TS3_QUERY_PASSWORD`**：`.env` 未设置 `QZ_TS3_TOKEN` / `QZ_TS3_QUERY_PASSWORD`，或 `.env` 不在 compose 目录。补齐后 `docker compose --profile ts3 up -d`。
- **`docker compose pull` 找不到 `quietzone-ts3-bridge:<tag>`**：该 tag 尚未发布到 GHCR，或 `QUIETZONE_TS3_TAG` 写错。确认 main/dev/tag 的容器工作流已成功并等待发布完成，或改用已发布的 tag；本部署流程不使用本地构建镜像。
- **出现 `524`、`3329`、`ClientIsFlooding`**：ServerQuery 或语音连接触发 TS3 反洪泛。确认只运行一个 `ts3-bridge` 实例、没有手动高频查询或反复重启，等待封禁时间过去。桥接内部按 400ms 间隔发送查询命令并在短 524 后重试，不要调小该间隔。
- **`521 too many clones already connected`**：强杀/重启 bridge 后旧 TS3 identity 仍在线。桥接会等待旧身份超时后重连；不要连续重启容器或同时启动多个使用同一 identity 文件的 bridge。
- **ServerQuery 登录失败或 bridge 日志有 `not connected`**：`QZ_TS3_QUERY_PASSWORD` 与 TS3 当前 `serveradmin` 密码不一致。复用已有 TS3 数据时使用原部署的 serveradmin 密码；全新安装则让 TS3 与 bridge 使用同一个 `QZ_TS3_QUERY_PASSWORD`。
- **QuietZone 的频道在 TS3 看不到**：锁定/密码频道按设计不向 TS3 开放；解锁后最多一个同步周期创建。确认没有第二个 bridge 实例，且查询账号有管理权限（镜像默认 `serveradmin`）。
- **TS3 能进但网页听不到/跨频道有声音**：确认双方在相互映射的频道，`QUIETZONE_LIVEKIT_URL`、`LIVEKIT_API_KEY`、`LIVEKIT_API_SECRET` 正确，`QZ_TS3_VOICE_PORT` 对客户端可达且未被其他进程占用；查看 bridge 日志和宿主 `ss -lunp`。
- **自签模式下 bridge 日志有 TLS/证书错误**：确认 `tls/cert.pem` 已生成、`./tls` 挂载到 bridge 的 `/suite/tls` 且 `QZ_TS3_QUIETZONE_URL` 仍为 `https://127.0.0.1:WEB_PORT`；`SELF_SIGNED=false` 时才改为 HTTP 回环 URL。
- **TS3 报槽位满**：32 槽限制包含网页用户对应的 TS3 身份；减少并发或使用合规授权。

## 6. 当前限制与验收边界

- 本次合并后 main 容器工作流已实际运行并发布两个镜像（`sha-e575d60374488fed29052eff1a45232ddb26522b` 与 `latest`，digest 已核对）；以后每次部署前仍须确认目标 tag 已发布且可拉取。功能验证和正式发布是两道门，未完成发布确认前不要对公网长期使用。
- 锁定/密码频道不向 TS3 同步；不提供跨系统管理员移动/文字消息同步；已有同名公开 TS3 频道会被复用并随 QuietZone 改名/移动；TS3-only 频道保留。
- 已由自动化/正式测试验证：正常 SIGTERM 停桥、TS3 容器重启、LiveKit 停止/恢复、bridge token 轮换（需重启 QuietZone，网页需重新加入）。尚未验证：查询密码轮换、多实例、TS3 原生客户端本地音量 UI、真实设备听感/延迟/CPU、虚拟成员计入 `maxUsers`/槽位预算、跨重登稳定 identity。
- 自动化测试使用 fake microphone 与协议 TS3 客户端；人工听感和用户环境验收仍需执行。完整验收记录见 [PROGRESS.md](../../PROGRESS.md) 与 [方案文档](README.md)。
