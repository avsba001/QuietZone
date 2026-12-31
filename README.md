# QuietZone

[![Container](https://github.com/avsba001/QuietZone/actions/workflows/container.yml/badge.svg)](https://github.com/avsba001/QuietZone/actions/workflows/container.yml)

小范围自托管网页语音。默认 Docker 镜像运行 Go + Vue 3 频道版，使用 SQLite 保存频道和音质配置；LiveKit 作为媒体转发容器，内置 STUN（coturn）供 P2P 探测。无需外部数据库或服务器 GPU。

[接手入口](AGENTS.md) · [技术交接](HANDOFF.md) · [验证进度](PROGRESS.md) · [模型来源](SOURCES.md)

## 单文件 Docker Compose 部署

需要 Linux Docker Engine 和 Docker Compose v2.24.4+。只需 [compose.yaml](compose.yaml)（保存到部署目录并保持文件名）和同目录的 `.env`，无需 Git、源码、编译或额外 Nginx 容器；默认启动 QuietZone、LiveKit 和内置 STUN（coturn）。完整说明、NAT/DDNS、反代和验收见 [部署教程](DEPLOY.md)，交给服务器 AI 的任务书见 [AI-DEPLOY.md](AI-DEPLOY.md)。

```bash
mkdir -p /opt/quietzone && cd /opt/quietzone
# 从本仓库下载 compose.yaml，保存为当前目录的 compose.yaml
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
docker compose config --quiet && docker compose pull && docker compose up -d
docker compose ps
docker compose logs --tail 30 lab sfu stun
```

- `PUBLIC_IP=auto` 动态探测公网 IPv4，或改为真实入口 IPv4；`DOMAIN` 为已有域名，可留空，DDNS 需另行维护。
- 三个端口默认 8444 / 7881 / 7882（以上示例为 11266 / 11267 / 11268），内置 STUN 默认 UDP 3478（`STUN_PORT`）；均为宿主机实际监听端口，NAT 映射和防火墙按 `DEPLOY.md` 配置，不要公开 7880/TCP。启动后访问 `https://入口IP:WEB_PORT/`。
- `SELF_SIGNED=true` 自动管理自签 HTTPS；`SELF_SIGNED=false` 仅监听 127.0.0.1 供同机 Nginx 反代。`QZ_ADMIN`、`QZ_SECRET` 必填；`QZ_PIN` 可留空（留空时访客无需口令），三者只保存在服务器 `.env`，禁止提交或公开。

| 地址或端口（以示例端口为例） | 用途 |
| --- | --- |
| https://入口IP:11266/ | Go 频道、设置、语音及图文聊天 |
| https://入口IP:11266/lab/ | 独立降噪实验室 |
| https://入口IP:11266/probe-page | 浏览器回环、ICE 和 WSS 诊断 |
| TCP 11266（WEB_PORT） | HTTPS、控制信令、LiveKit 信令代理 |
| TCP 11267（MEDIA_TCP_PORT）/ UDP 11268（MEDIA_UDP_PORT） | LiveKit 媒体，NAT 按实际映射放行 |
| UDP 3478（STUN_PORT，默认） | 内置 coturn STUN，供浏览器 P2P ICE 探测；防火墙需放行 |
| 127.0.0.1:7880/TCP | LiveKit 内部 API，只允许本机访问 |


### 可选：TeamSpeak 3 双向桥接（`ts3` profile）

默认 `docker compose up -d` 仍只启动 `lab`、`sfu`、`stun`，原有端口、镜像和网页通话不变。启用前请先按 [方案 B 调研与限制](docs/ts3-bridge/README.md) 确认官方 TS3 服务器许可（Unlicensed 仅限非商业、每虚拟服务器最多 32 槽）和商业使用要求。

在 `.env` 追加共享令牌后显式启用 profile：

```bash
printf 'QZ_TS3_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env
docker compose --profile ts3 pull
docker compose --profile ts3 up -d
docker compose --profile ts3 ps
```

- profile 额外启动官方 TeamSpeak 3 Server 和 `ghcr.io/avsba001/quietzone-ts3-bridge:${QUIETZONE_TS3_TAG:-latest}` 两个独立容器；`QZ_TS3_TOKEN` 启用 QuietZone 桥接接口并供 bridge 使用，未设置/留空时默认部署的接口保持关闭。
- 需额外放行语音 UDP `QZ_TS3_VOICE_PORT`（默认 9987）；TS3 查询端口 `QZ_TS3_QUERY_PORT`（默认 19011）和文件传输端口 `QZ_TS3_FILETRANSFER_PORT`（默认 19033）只绑定 `127.0.0.1`。持久目录为 `ts3-data/`（TS3）和 `ts3-bridge-data/`（包含 TS3 identity 私钥，按密钥保护，备份时纳入）。
- 桥接会同步 QuietZone 的公开频道树（名称/层级/顺序）与成员所在频道；**锁定/密码频道不向 TS3 开放**，解锁后才会镜像重建；TS3-only 频道保留。首次启用会在 TS3 创建缺失频道并复用同名公开频道。ServerQuery 使用的 `serveradmin` 密码需写入 `QZ_TS3_QUERY_PASSWORD`（不设时回退 `QZ_SECRET`；复用已有 TS3 数据时必须填写当前 `serveradmin` 密码）。
- `SELF_SIGNED=true` 时 bridge 会等待并信任 `tls/cert.pem`；`SELF_SIGNED=false` 时必须同时设置 `QZ_TS3_QUIETZONE_URL=http://127.0.0.1:${WEB_PORT}`（与 `WEB_PORT` 相同），因为应用只监听本机 HTTP。可选变量：`QZ_TS3_VOICE_PORT`（默认 9987）、`QZ_TS3_QUERY_PORT`（默认 19011）、`QZ_TS3_QUERY_PASSWORD`、`QZ_TS3_FILETRANSFER_PORT`（默认 19033）、`QZ_TS3_INTERVAL_MS`（默认 1000）、`QUIETZONE_TS3_TAG`（默认 latest）。`QZ_TS3_CHANNEL` 仅为旧单频道模式保留，多频道镜像不使用它限定范围。
- 该扩展为可选 `ts3` profile；`quietzone` 与 `quietzone-ts3-bridge` 镜像由 main/dev/tag 的容器工作流发布，部署前确认目标 tag 已发布且可拉取；对应 tag 未发布时 `pull` 会失败。当前未验真实设备听感与 TS3 原生客户端本地音量 UI；完整部署步骤见 [TS3 部署教程](docs/ts3-bridge/DEPLOY.md)。

> TS3 profile 的完整从零部署步骤、许可与端口、备份回滚和排错见 [TS3 部署教程](docs/ts3-bridge/DEPLOY.md) 与 [AI 部署任务书](docs/ts3-bridge/AI-DEPLOY.md)。

## 加入频道

管理员和普通成员都必须填写昵称，不能只填空白字符。启用语音服务时，登录进入大厅、切换频道或被管理员移动后自动连接语音。首次使用按浏览器提示授权麦克风。静音和强制闭麦会跨频道保留。手动断开后，在当前频道可点「连接语音」重试。

登录成功后服务器设置 HttpOnly、SameSite=Strict 的 `qz_session` 会话 Cookie（HTTPS 下带 Secure，不设置 Max-Age），页面刷新后会复用同一会话，自动恢复原成员、所在频道和语音连接，并继续接收频道事件；不会重新生成成员。登录表单默认勾选「在此浏览器保持登录 30 天」：勾选时服务器另设 `qz_remember` 持久 Cookie（HttpOnly、SameSite=Strict，HTTPS 下带 Secure，30 天有效），SQLite 只保存随机令牌摘要及成员 ID/昵称/权限/偏好；关闭浏览器或 QuietZone 重启后，30 天内重新打开页面会自动恢复同一成员、管理员/访客权限和偏好（30 天从登录时固定计算，重新加入可续期）。取消勾选则该次登录不持久化，关闭浏览器后需要重新加入。Cookie 都不保存口令，浏览器脚本不能读取。点击「退出」会撤销会话和持久登录、删除数据库令牌并清除两个 Cookie；修改 `QZ_ADMIN` 或 `QZ_PIN` 会使绑定旧凭据的持久登录失效。在线会话仍在无活动 45 秒后过期，但有效持久登录可自动重建。同一浏览器多个标签页共享登录，但同一时刻只有一个当前标签页持有事件连接和语音：新标签页或切回的标签页会自动接管并连接语音，原标签页进入待命并显示「此页待命」及「在此页继续」；关闭占用页后，可见的待命页会自动接管，无需刷新。页面从后台恢复或浏览器前进/后退缓存恢复时会重连事件与语音；切换只改变标签页角色，不新建成员、不增加占用名额。

## 实时频道聊天

- 登录后通过 /api/events 接收频道树、成员、管理状态和同频道消息。反向代理须支持此路径的 WebSocket 升级。旧客户端请刷新网页，旧的 POST /api/chat 已移除。
- 文字每条最多 500 字，文字和图片合计每秒最多发送一条。服务端只向当时在线的同频道成员转发，不保存聊天记录，不补发历史。短暂断线自动重连，不重发未确认的消息。
- 设置 → 频道聊天可选本页保留 10、25、50（默认）、100 或 200 条。图片编码数据另限约 16 MiB，超过时提前移除旧消息。仅条数偏好写入本地存储。换频道、退出或刷新清空消息。
- 管理员在设置 → 频道聊天勾选「允许全服图片聊天」。默认关闭，开关保存在 SQLite。关闭后禁止新图片，已收到的图片仍按本页保留规则显示。可在聊天框粘贴截图、拖入或选择单张 JPEG、PNG、WebP 文件（不超过 10 MiB），浏览器缩放并转为静态 JPEG，最长边 1600 像素，发送上限 512 KiB。点击缩略图放大。

## 语音设备

麦克风音量独立于播放音量，范围 0–200%，默认 100%，在本浏览器记忆。增益在降噪后、语音检测前生效。调高可能放大噪声或产生失真。0% 输出静音，仍采集麦克风。主动静音时保留麦克风采集、降噪和现有直连，发送静音且不改已保存音量。频道树的划线麦克风表示静音。要停止采集，请点击「断开语音」或退出。

打开「设置 → 语音设备」，点击「授权麦克风并刷新设备」并允许访问，无需先加入通话。页面会短暂打开麦克风，读取列表后释放临时音轨。系统默认项显示浏览器返回的名称。若浏览器支持单独授权输出，可点击「选择其他扬声器」。若仍缺设备，请检查 HTTPS、站点权限和操作系统权限。页面只能显示浏览器提供的设备，名称和数量可能与系统不同。

## 发言与成员音量

- 右键其他成员，选择「本地静音」，或在成员详情点击同名按钮。只有你听不到该成员，划线扬声器表示本地静音。「取消本地静音」恢复原成员音量。切换频道保留静音，任一方退出重登后清除。

- 连接语音并开麦后，打开「设置 → 发言模式」查看实时输入电平。默认自由麦。选「语音检测」后，把白色滑块拖到环境噪声上方、正常说话音量下方。初始阈值 −45 dBFS，低于阈值 5 dB 持续 300 毫秒后关闭。检测依据是音量，键盘声也可能触发。关闭时输出静音，仍采集麦克风；断开语音才停止采集。
- 频道树中的绿灯表示检测到声音。其他成员的指示取自本机收到的音频，仅当前通话频道可用。点击成员调节本地音量（0–200%），0% 表示仅自己听不到。超过 100% 可能失真。音量按对方的浏览器随机标识保存在本机，对方改昵称仍生效，换浏览器或清除站点数据后会重置。
- 管理员点击成员 → 强制闭麦。对方会断开直连并以只听权限重连，可能短暂中断收听。已启动的麦克风和降噪 Worker 在同频道闭麦期间保留，解除后需本人取消静音；解除时页脚会提示点击「取消静音」恢复发言，这是防误开麦设计，无需刷新页面。状态由 WebSocket 推送。限制只作用于本次登录，退出重新加入后失效。


## 管理员网络诊断

管理员点击「语音连接」打开当前频道成员连接图；点击成员间的连线可查看两个方向的接收状态与诊断指标。

- **P2P 直连方向**：显示该方向接收端浏览器的 WebRTC 统计——往返延迟、抖动、丢包率、接收码率、候选路径类型（host/srflx/prflx/relay）与协议（UDP/TCP）。
- **SFU 转发方向**：往返延迟与候选路径来自该接收端到 SFU 的连接（是客户端↔SFU 的一段，不是端到端 A↔B 的延迟）；抖动、丢包率和接收码率来自该方向对应的远端音轨。界面会注明「SFU 诊断」。
- 每个 SFU 方向还显示该接收端的 P2P 直连结果：若尝试过但失败，显示原因（超时、ICE 失败/断开、SDP 协商失败、播放失败、对端关闭等）、耗时、ICE/连接/候选收集/信令状态、本地已收集候选类型、远端候选数量、STUN/TURN 错误码及失败候选对类型/状态；若未尝试，说明原因（本端关闭 P2P、移动端、受限、未配对等）。这些是各端本机尝试的诊断，不包含 IP、端口或 STUN 地址。
- 混合路径按各方向当前路径分别显示；任一端浏览器未提供统计时该方向显示采集提示。频道内没有任何直连/混用连线时会自动显示纯 SFU 连线；有直连时，纯 SFU 连线可勾选「显示全部 SFU」或点击成员查看。

两端各自每 2 秒采样并随链路报告上报，只有管理员能收到汇总，数据超过 8 秒未更新即不展示。诊断仅用于观察，不改变通话或路由。

## 单文件 Compose 变量（.env）

单文件部署只读取部署目录的 `.env`，由 `compose.yaml` 转成容器环境。

| 变量 | 默认/要求 | 作用 |
| --- | --- | --- |
| PUBLIC_IP | 必填 | `auto` 或客户端可访问的入口 IPv4；生成容器 `QZ_PUBLIC_IP` 与 `HOSTS` |
| DOMAIN | 可选，默认空 | 已有 DNS 域名；写入 `DOMAIN` 与 `HOSTS`，不更新 DNS |
| SELF_SIGNED | 仅 `true`/`false`，默认 `true` | `true` 映射 `QUIETZONE_TLS=auto`；`false` 映射 `proxy` 且仅监听 127.0.0.1 |
| WEB_PORT | 默认 8444 | 应用本机监听端口，映射为 `QUIETZONE_LISTEN` |
| MEDIA_TCP_PORT / MEDIA_UDP_PORT | 默认 7881 / 7882 | LiveKit 的 `rtc.tcp_port` / `rtc.udp_port` |
| QZ_ADMIN / QZ_SECRET | 必填 | 分别映射为容器 `ADMIN` / `SECRET`；`QZ_SECRET` 同时用作 LiveKit `voicekey` |
| QZ_PIN | 可选，默认空 | 访客口令，映射为容器 `PIN`；留空时访客无需口令即可加入，管理员仍需 `QZ_ADMIN` |
| STUN | 默认 `local` | `local` 使用内置 STUN，按 `PUBLIC_IP` 或自动探测到的当前公网 IPv4 生成地址；填完整 `stun:host:port` 使用外部服务；留空关闭 |
| STUN_PORT | 默认 3478 | 内置 coturn 的 UDP 监听端口，`STUN=local` 时用于生成 STUN 地址 |
| QUIETZONE_DISABLE_P2P | 默认 0 | 设为 1 时全服禁用 P2P |
| QUIETZONE_TRUSTED_PROXIES | 仅 `SELF_SIGNED=false`，默认 `127.0.0.1` | 可信反代 IP 或 CIDR，用于解析 `X-Forwarded-For` 做频道密码限流 |
| RNNOISE_MODEL_URL / GTCRN_MODEL_URL / DPDFNET_MODEL_URL | 可选，默认空 | 自定义模型 HTTPS 来源（同下方 CDN 说明） |
| QUIETZONE_TAG | 默认 latest | 固定 QuietZone 镜像 tag |
| QZ_TS3_TOKEN | 默认空；启用 `ts3` profile 时必填 | 共享令牌，映射为 lab 的 `QUIETZONE_BRIDGE_TOKEN` 和 bridge 的 `QUIETZONE_BRIDGE_TOKEN` |
| QUIETZONE_TS3_TAG | 默认 latest | 可选 TS3 bridge 镜像 tag |

`SELF_SIGNED=false` 时模板自动设置 `QUIETZONE_TRUSTED_PROXIES=127.0.0.1`（可在 `.env` 中同名覆盖）。反代必须将 /rtc、/rtc/、/api/direct、/api/events 和 /probe 连同其他路径全部转到 Go，保留原始 Host（含端口）及 WebSocket Upgrade，透传 COOP/COEP。禁止把 /rtc 直接转给 LiveKit 绕过会话校验。确保 `QUIETZONE_TRUSTED_PROXIES` 覆盖真实代理来源，否则所有用户会共用代理地址的频道密码尝试额度。自签证书只是测试便利功能，建议正式使用受信任的证书。外部 HTTPS 代理仍需要媒体端口和 STUN UDP 端口。

## 自定义降噪模型 CDN

单文件部署在部署目录 `.env` 中配置三个完整的 HTTPS 下载地址。只需填写要外置的模型；未配置或留空的模型仍从容器下载。

```dotenv
RNNOISE_MODEL_URL=https://cdn.example.com/quietzone/rn.wasm
GTCRN_MODEL_URL=https://cdn.example.com/quietzone/gtcrn_simple.onnx
DPDFNET_MODEL_URL=https://cdn.example.com/quietzone/dpdfnet_baseline.onnx
```

用已包含此功能的镜像部署后，修改配置并执行 `docker compose up -d --no-deps --force-recreate lab`。

- 上传与所用 QuietZone 镜像中 `lab/` 下完全相同的文件。浏览器校验 SHA-256，校验或下载失败会报错，不会静默改从容器下载。升级镜像时若模型变更，先上传新文件并使用新的版本化 URL。
- CDN 须直接返回文件（不重定向），使用浏览器信任的 HTTPS 证书，并发送 `Access-Control-Allow-Origin: *` 或允许 QuietZone 页面来源。建议为版本化文件开启 CDN 缓存。RNNoise 的 `rn.wasm` 包含模型及其推理代码；ONNX Runtime、Worker 和通话资源仍由容器提供。
- 下载地址会公开给访问降噪实验室的浏览器，不要在 URL 中放访问令牌或其他密钥。客户端直接连接 CDN，CDN 可见客户端地址，但不会收到麦克风音频。

## 开发与发布

本机开发用 `go run ./cmd/quietzone`，默认仅监听 `127.0.0.1:8445`，数据库为 `data/preview.sqlite`。继续使用已有预览库时用 `-db 路径` 指定。Compose 仍使用容器内的 `/data/channels.sqlite`。启用媒体需配置 QUIETZONE_LIVEKIT_URL、LIVEKIT_API_KEY、LIVEKIT_API_SECRET。设 LIVEKIT_BIN 指向 LiveKit 1.9.9 后用 QUIETZONE_TEST_DENOISE=1 node tests/media.mjs 做本机回归。

GitHub Actions 的 channels 和 test 均通过后，启动实际 amd64 镜像检查，再发布 linux/amd64 和 linux/arm64。main 推送发布 latest，dev 分支推送发布 dev，v 开头的标签发布同名镜像，另有 sha-完整提交号。PR 只检查。latest 表示通过自动验证的主分支，公网音频验收状态见 PROGRESS.md。