# QuietZone

[![Container](https://github.com/avsba001/QuietZone/actions/workflows/container.yml/badge.svg)](https://github.com/avsba001/QuietZone/actions/workflows/container.yml)

小范围自托管网页语音。默认 Docker 镜像运行 Go + Vue 3 频道版，使用 SQLite 保存频道和音质配置；LiveKit 作为第二个容器转发媒体。无需旧版 Node 镜像、Caddy、外部数据库或服务器 GPU。

[接手入口](AGENTS.md) · [技术交接](HANDOFF.md) · [验证进度](PROGRESS.md) · [模型来源](SOURCES.md)

## docker 部署（推荐新装）

Linux 安装 Docker Compose v2.24.4+ 后，单独下载 [compose.yaml](deploy/compose.yaml)，按 [免 Git 部署教程](deploy/README.md) 在同目录生成 .env，执行 `docker compose up -d`。仅启动 QuietZone 和 LiveKit。支持 PUBLIC_IP=auto 动态探测、固定 IPv4、自定义端口、默认自动自签和宿主机 Nginx 反代。[AI 部署任务书](deploy/AI-DEPLOY.md)。此方案与下文的仓库启动脚本二选一，配置文件不同。


首次启动生成 private/lab.env、private/livekit.yaml 和 TLS 证书。脚本显示 ADMIN，仅限管理员使用。PIN 默认为空，访客输入昵称即可进入。已有 PIN 会继续生效。服务目前限可信小范围测试，公网部署请设置 PIN 并限制可访问源。禁止公开 private、tls、data、日志中的令牌和口令。

| 地址或端口 | 用途 |
| --- | --- |
| https://服务器IP:8444/ | Go 频道、设置、语音及图文聊天 |
| https://服务器IP:8444/lab/ | 独立降噪实验室 |
| https://服务器IP:8444/probe-page | 浏览器回环、ICE 和 WSS 诊断 |
| TCP 8444 | 默认 HTTPS、控制信令、LiveKit 信令代理 |
| TCP 7881 / UDP 7882 | LiveKit 媒体，NAT 后请原端口映射 |
| 127.0.0.1:7880 | LiveKit 内部 API，只允许本机访问 |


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


```

本机预览 go run ./cmd/quietzone 默认仅监听 127.0.0.1:8445。启用媒体需配置 QUIETZONE_LIVEKIT_URL、LIVEKIT_API_KEY、LIVEKIT_API_SECRET。设 LIVEKIT_BIN 指向 LiveKit 1.9.9 后用 QUIETZONE_TEST_DENOISE=1 node tests/media.mjs 做本机回归。

GitHub Actions 的 channels 和 test 均通过后，启动实际 amd64 镜像检查，再发布 linux/amd64 和 linux/arm64。main 推送发布 latest，dev 分支推送发布 dev，v 开头的标签发布同名镜像，另有 sha-完整提交号。PR 只检查。latest 表示通过自动验证的主分支，公网音频验收状态见 PROGRESS.md。
