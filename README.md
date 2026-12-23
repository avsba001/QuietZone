# QuietZone

[![Container](https://github.com/avsba001/QuietZone/actions/workflows/container.yml/badge.svg)](https://github.com/avsba001/QuietZone/actions/workflows/container.yml)

小范围自托管网页语音。默认 Docker 镜像运行 Go + Vue 3 频道版，使用 SQLite 保存频道和音质配置；LiveKit 作为第二个容器转发媒体。无需旧版 Node 镜像、Caddy、外部数据库或服务器 GPU。

[接手入口](AGENTS.md) · [技术交接](HANDOFF.md) · [验证进度](PROGRESS.md) · [模型来源](SOURCES.md)

## 免 Git 部署（推荐新装）

Linux 安装 Docker Compose v2.24.4+ 后，单独下载 [compose.yaml](deploy/compose.yaml)，按 [免 Git 部署教程](deploy/README.md) 在同目录生成 .env，执行 `docker compose up -d`。仅启动 QuietZone 和 LiveKit。支持 PUBLIC_IP=auto 动态探测、固定 IPv4、自定义端口、默认自动自签和宿主机 Nginx 反代。[AI 部署任务书](deploy/AI-DEPLOY.md)。此方案与下文的仓库启动脚本二选一，配置文件不同。

## Linux 仓库部署

需要 Git、OpenSSL、Docker Engine 和 Docker Compose v2。使用 Linux host 网络，先确认端口空闲。请把示例 IP 换成客户端能够访问的服务器 IPv4。

```bash
git clone https://github.com/avsba001/QuietZone.git
cd QuietZone
bash start.sh 192.0.2.10
docker compose ps
docker compose logs --tail 30 lab
```

首次启动生成 private/lab.env、private/livekit.yaml 和 TLS 证书。脚本显示 ADMIN，仅限管理员使用。PIN 默认为空，访客输入昵称即可进入。已有 PIN 会继续生效。服务目前限可信小范围测试，公网部署请设置 PIN 并限制可访问源。禁止公开 private、tls、data、日志中的令牌和口令。

| 地址或端口 | 用途 |
| --- | --- |
| https://服务器IP:8444/ | Go 频道、设置、语音及图文聊天 |
| https://服务器IP:8444/lab/ | 独立降噪实验室 |
| https://服务器IP:8444/probe-page | 浏览器回环、ICE 和 WSS 诊断 |
| TCP 8444 | 默认 HTTPS、控制信令、LiveKit 信令代理 |
| TCP 7881 / UDP 7882 | LiveKit 媒体，NAT 后请原端口映射 |
| 127.0.0.1:7880 | LiveKit 内部 API，只允许本机访问 |

### 仓库方式选择公网地址

首次安装和已有实例更改地址均可用以下命令（任选其一）。手动模式仍可在首次安装时使用位置参数。后续不传变量会沿用保存的配置。

```bash
# 动态公网，DOMAIN 是可选的已有 DDNS 域名
PUBLIC_IP=auto DOMAIN=voice.example.com bash start.sh
# 固定公网或指定 NAT 入口，清除域名
PUBLIC_IP=192.0.2.10 DOMAIN= bash start.sh
```

自动模式需要新版镜像和配套的 compose.yaml、deploy/sfu-entrypoint.sh。每 5 分钟核对地址，变化时重启 LiveKit 进程。请查看[探测来源、缓存与证书说明](deploy/README.md#自动探测还是手动填写)。共享 NAT 入口和出口不同时请手动指定。DOMAIN 只影响应用证书，不更新 DNS。

### 自签 HTTPS 开关（仓库启动脚本）

新装默认 SELF_SIGNED=true。已有实例不指定时，保留当前证书模式，包括 custom。可与三个端口变量一起传入。

```bash
# 新装，使用宿主机 Nginx 反代到 http://127.0.0.1:11266
SELF_SIGNED=false WEB_PORT=11266 bash start.sh 192.0.2.10

# 已有代理实例切回应用自签 HTTPS，恢复对外监听
SELF_SIGNED=true bash start.sh
```

显式切换将重设 QUIETZONE_TLS 和可信代理配置。false 使用 proxy，仅信任 127.0.0.1；true 使用 auto 并清除反代信任。自备证书用户请先备份并按下方配置节维护。此开关不安装 Nginx，不删除证书。

### 自定义端口和 NAT 快速部署

三个可选变量均为**本机监听端口**，在运行 start.sh 时传入，无需编辑 Compose、重新编译或安装 Nginx。初次访问使用应用自动生成的自签 HTTPS 证书。首次默认 PIN 为空，开放公网前请按下方配置说明设置访客口令并限制来源。

| 启动变量 | 首次默认 | 持久化位置 |
| --- | --- | --- |
| WEB_PORT | 8444/TCP | private/lab.env 的 QUIETZONE_LISTEN |
| MEDIA_TCP_PORT | 7881/TCP | private/livekit.yaml 的 rtc.tcp_port |
| MEDIA_UDP_PORT | 7882/UDP | private/livekit.yaml 的 rtc.udp_port |

在仓库目录选用以下一条命令。新装请替换示例公网 IPv4，媒体端口按服务商实际分配值填写。

```bash
# 新装，Web 11266，媒体 TCP 11267 和 UDP 11268
WEB_PORT=11266 MEDIA_TCP_PORT=11267 MEDIA_UDP_PORT=11268 bash start.sh 192.0.2.10

# 已有实例只改网页端口，保留原监听地址和媒体端口
WEB_PORT=11266 bash start.sh

# 日常启动，沿用上次保存的端口
bash start.sh
```

例如公网 11266 → 本机 8444，保持 WEB_PORT 默认即可。公网 11266 → 本机 11266 时设置 WEB_PORT=11266。两种情况均访问 `https://公网IP:11266/`。NAT 下媒体 TCP、UDP 分别按同号映射，记得同步安全组和主机防火墙。关闭公网 7880。端口范围 1–65535，两个 TCP 端口不可相同或占用内部 TCP 7880。请先确认端口空闲。

变量通过命令前缀传入，单独写进根目录 .env 不生效。已有实例不传的端口保持原配置。脚本沿用原有镜像拉取和启动流程，修改媒体端口会重建服务并中断通话。手工定制了复杂 LiveKit YAML 时请先备份，并按实际结构维护。使用外部反代时，WEB_PORT 修改的是应用上游端口，需要同步反代，保持回环监听。

管理员右键管理频道和音质，支持拖拽移动成员。默认全服 10 人，PC 默认开启 P2P，双方均允许 才会交换候选，最多 8 条。P2P 可能暴露公网地址，关闭后仍可能用 UDP。手机仅走 SFU。STUN 默认使用 Google，可在 private/lab.env 中修改或置空。频道音质支持继承、Opus 十档与自定义 6–320 kbps，默认 48 kbps 为发送上限。PC 通话可选择三种本地降噪，默认 DPDFNet，双声道和音乐模式绕过。多线程和 WebGPU 仅在实验室提供。

## 加入频道

管理员和普通成员都必须填写昵称，不能只填空白字符。启用语音服务时，登录进入大厅、切换频道或被管理员移动后自动连接语音。首次使用按浏览器提示授权麦克风。静音和强制闭麦会跨频道保留。手动断开后，在当前频道可点「连接语音」重试。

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
- 管理员点击成员 → 强制闭麦。对方会断开直连并以只听权限重连，可能短暂中断收听。已启动的麦克风和降噪 Worker 在同频道闭麦期间保留，解除后需本人取消静音。状态由 WebSocket 推送。限制只作用于本次登录，退出重新加入后失效。

## 从 05a 升级

1. 记下当前 `docker compose images` 和 `git rev-parse HEAD`，备份 private/、tls/ 和已有 data/。不要在启动后覆盖这些目录。旧版 05a 没有频道数据库，首次运行新镜像将生成 data/channels.sqlite。
2. 独立 Go 测试服的数据库不会自动导入。若要沿用，请先停止写入，用 SQLite 的 .backup 复制到空的 data/channels.sqlite。不得直接覆盖现有库。启动脚本检测到 private/channels.sqlite 且目标不存在时会暂停以免误建空库。
3. 进入原仓库，执行下面的升级命令。已有配置无需重输 IP。升级会中断当前语音会话。

```bash
git pull --ff-only
bash start.sh
docker compose ps
docker compose logs --tail 30 lab
```

保留服务名 lab 和 sfu。数据库目录挂载至 /data，证书挂载至 /suite/tls。应用升级可只运行 `docker compose pull lab && docker compose up -d --no-deps lab`。停止使用 `docker compose down`。

回滚时在项目根目录 .env 设置 QUIETZONE_TAG=sha-完整提交号，执行上述只更新应用的命令。旧 05a 可使用 sha-9311a47b98fe9a4194905ff4e2375c0f7cfe27c6（以已发布标签为准）。旧版不读 Go 频道库。切回新版本前去掉固定标签。若曾迁移数据库结构，使用与目标版本对应的停服备份。

## 配置

在 private/lab.env 配置，变更后运行 `docker compose up -d --no-deps --force-recreate lab`。

| 设置 | 说明 |
| --- | --- |
| HOSTS | 逗号分隔的证书域名或 IP。手动切换入口使用上方 PUBLIC_IP 命令同步中继地址 |
| ADMIN / PIN | 管理员与可选服务器访客密码，二者不得相同 |
| SECRET | 与 LiveKit 的 voicekey 一致，不要单独修改 |
| STUN / QUIETZONE_DISABLE_P2P | STUN 地址；后者设为 1 时全局禁止直连 |
| QUIETZONE_TLS=auto | 默认。启动时复用兼容的自签证书，在过期前一天内重启或新增地址时重签。核对应用日志中的 SHA256 |
| QUIETZONE_TLS=custom | 自备 tls/cert.pem（完整链）和 tls/key.pem，不自动更新 |
| QUIETZONE_TLS=proxy | 同时设置 QUIETZONE_LISTEN=127.0.0.1:8444，由宿主机反代终止 HTTPS |
| QUIETZONE_TLS=disabled | 纯 HTTP/WS，仅限隔离测试；非本机浏览器通常无法使用麦克风，口令没有传输保护 |
| QUIETZONE_LISTEN | 应用监听地址，默认 :8444 |
| QUIETZONE_TRUSTED_PROXIES | 可选，逗号分隔的可信反代 IP 或 CIDR。仅当直连地址命中时才用 X-Forwarded-For 确定频道密码限流客户端（从右向左取首个不可信地址）；留空只按直连地址。反代必须覆盖或追加真实客户端地址，不能原样透传客户端自带值 |

反代必须将 /rtc、/rtc/、/api/direct、/api/events 和 /probe 连同其他路径全部转到 Go，保留原始 Host（含端口）及 WebSocket Upgrade，透传 COOP/COEP。禁止把 /rtc 直接转给 LiveKit 绕过会话校验。反代部署时设置 QUIETZONE_TRUSTED_PROXIES，否则所有用户会共用代理地址的频道密码尝试额度。自签证书只是测试便利功能，建议正式使用受信任的证书。外部 HTTPS 代理仍需要媒体端口。

## 自定义降噪模型 CDN

部署管理员可在 `private/lab.env` 中独立配置三个完整的 HTTPS 下载地址。只需填写要外置的模型；未配置或留空的模型仍从容器下载。

```dotenv
RNNOISE_MODEL_URL=https://cdn.example.com/quietzone/rn.wasm
GTCRN_MODEL_URL=https://cdn.example.com/quietzone/gtcrn_simple.onnx
DPDFNET_MODEL_URL=https://cdn.example.com/quietzone/dpdfnet_baseline.onnx
```

用已包含此功能的镜像部署后，修改配置并执行 `docker compose up -d --no-deps --force-recreate lab`。

- 上传与所用 QuietZone 镜像中 `lab/` 下完全相同的文件。浏览器校验 SHA-256，校验或下载失败会报错，不会静默改从容器下载。升级镜像时若模型变更，先上传新文件并使用新的版本化 URL。
- CDN 须直接返回文件（不重定向），使用浏览器信任的 HTTPS 证书，并发送 `Access-Control-Allow-Origin: *` 或允许 QuietZone 页面来源。建议为版本化文件开启 CDN 缓存。RNNoise 的 `rn.wasm` 包含模型及其推理代码；ONNX Runtime、Worker 和通话资源仍由容器提供。
- 下载地址会公开给访问降噪实验室的浏览器，不要在 URL 中放访问令牌或其他密钥。客户端直接连接 CDN，CDN 可见客户端地址，但不会收到麦克风音频。

## 开发和发布

需要 Go 1.25、Node 22、Python 3、Bash、OpenSSL、curl、tar、unzip 和 sha256sum。前端构建产物和模型均不入 Git。前端只有频道树入口。LiveKit 客户端由 npm 锁文件管理，随 Vue 打包。

```bash
npm ci
npm run build
bash tests/check.sh
go test ./...
npx playwright install chromium --only-shell
node tests/channels.mjs
python3 -m venv /tmp/quietzone-build
source /tmp/quietzone-build/bin/activate
pip install ziglang==0.13.0
bash prepare.sh
node tests/wasm.cjs
docker build -t quietzone:local .
bash tests/container.sh quietzone:local
```

本机预览 go run ./cmd/quietzone 默认仅监听 127.0.0.1:8445。启用媒体需配置 QUIETZONE_LIVEKIT_URL、LIVEKIT_API_KEY、LIVEKIT_API_SECRET。设 LIVEKIT_BIN 指向 LiveKit 1.9.9 后用 QUIETZONE_TEST_DENOISE=1 node tests/media.mjs 做本机回归。

GitHub Actions 的 channels 和 test 均通过后，启动实际 amd64 镜像检查，再发布 linux/amd64 和 linux/arm64。main 推送发布 latest，dev 分支推送发布 dev，v 开头的标签发布同名镜像，另有 sha-完整提交号。PR 只检查。latest 表示通过自动验证的主分支，公网音频验收状态见 PROGRESS.md。
