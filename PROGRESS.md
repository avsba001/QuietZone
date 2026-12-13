# 验证进度 · 2026-12-13

## 2026-12-13 频道树成员拖动和缩进

- 管理员可以拖动其他成员到目标频道行，整行表示加入目标频道，复用现有移人接口；本频道不接收，原频道排序与右键操作保留。成员图标比所属频道图标多缩进约 18 px。
- 前端类型检查和构建、`go test ./...`、`bash tests/check.sh`、`node tests/channels.mjs` 通过。双 Chromium 验证从频道边缘放下成员后远端换房、缩进至少 16 px、访客不可拖动，以及已有频道拖拽和菜单移人。
- 此拖动变更未部署。此前 `2db88cb` 的通话 AI 已部署到独立测试服，页面、频道接口、模型及运行库校验通过；真实公网双端收音、降噪听感和长期稳定性仍待验证。


## 通话内 AI 降噪

Windows 双 Chromium 加本机 LiveKit 1.9.9，`QUIETZONE_TEST_DENOISE=1` 运行 `node tests/media.mjs`：RNNoise、GTCRN、DPDFNet 各切换后远端入站 RTP 分别增长 23、30、18 包，确认发布的是处理轨而非采集轨。RNNoise 的 P2P 和 SFU 发送器共享同一处理轨；AI 静音后原始采集轨结束。回退、跨房隔离及旧票检查通过。此测试不代表主观降噪效果、长时稳定或公网表现。

RNNoise 从已发布镜像的校验层提取，`node tests/wasm.cjs` 通过；本次未重跑完整资源构建。Go 版目前使用同源模型文件，未迁移 05a 的 CDN 配置，也未部署新版测试服务器。

## 2026-12-13 · 频道音质

Windows Go 测试、Vue 构建、tests/channels.mjs、tests/media.mjs 和 bash tests/check.sh 通过。双 Chromium 合成输入、本机 LiveKit：第 7 档 SFU 与 P2P 发送上限 64000，SFU 改档入站 RTP 增量 30/19，音乐第 9 档发送上限 128000，静音端未重新采集，分房 2 秒增量 0/0。修正移回时断开回调先执行的竞态。测试服已备份升级，内部 HTTPS 检查 5 个原频道结构及默认 48 kbps，前端资源摘要匹配。未验证真实双声道、各档实测速率及 DTX 效果。

## 2026-12-13 · P2P 与设置

- Windows 双 Chromium + LiveKit 1.9.9 合成麦克风，`node tests/media.mjs`：首段双向入站 RTP 增量 19/19；双方开启后各有一个直连播放器，单方关闭、强制关闭直连 PC、管理员禁止均恢复单个 SFU 播放器并继续收包。分房 2 秒 0/0，移回和解除静音后增量 19/32。首次强关未收到关闭事件，增加独立检查后通过。频道与设置持久化回归通过。未实测跨网 NAT、真实声卡切换、丢包劣化及 TURN。

## 2026-12-13 · SFU 主动清退

Windows 双 Chromium 合成麦克风 + 本机 LiveKit 1.9.9，node tests/media.mjs：入站 RTP 增量 18/31，分房 2 秒 0/0，移回及解除静音增量 19/33。冻结访客频道快照后管理员移人，旧连接断开且旧票校验 401。测试服已更新应用和反代，服务器内部 HTTPS 验证频道接口和前端 200、无票信令 401。未验证公网 ICE、服务端 API 故障恢复及跨设备收音。

## 2026-12-13 · 频道管理及浏览器媒体回归

- Windows、Go 1.25、LiveKit 1.9.9 回环，两个 Chromium 上下文使用合成麦克风。`node tests/media.mjs`：同房入站音频 RTP 增量 19/32；一端静音切房，稳定后 2 秒增量 0/0；管理员移回后接收端增量 18，静音端未重新申请采集，解除静音后另一端增量 32。手动断开再切房没有自动重连。初测发现页面残留 audio 元素，现按应用绑定的轨道清理并结合 RTP 判断。未测真实公网、异常客户端、强制撤销和 P2P。Windows LiveKit 无 CPU 监控，不据此估算容量。
- `go test ./...`、频道树构建、`node tests/channels.mjs` 和 `bash tests/check.sh` 通过。新增管理员拖拽改层级、循环保护、SQLite 重启测试、人数配置及角色回归。

当前基线为 QuietZone 05a。接手先看 [HANDOFF.md](HANDOFF.md) 和 [README.md](README.md)。以下区分功能实现、实验观察和线上联调。

## Go 频道树首版

### 2026-12-13 Go + LiveKit 1.9.9 回环测试

- 同机两个 Python RTC 客户端，48 kHz 单声道合成音频，频道 1 双向 4 秒非静音接收帧 392/397；一端切至 3 并主动断开重连，稳定 1 秒后观察 3 秒增量 0/0；返回 1 重连 4 秒增量 786/392。此为解码帧而非 RTP 包，未测跨设备。需按轨道和帧时长复核重入计数、Opus 参数冲突告警、管理员移人及旧连接强制清理。

- 2026-12-13 最新：Windows Go 1.25.0 `go test ./...` 通过。频道树构建后 `node tests/channels.mjs` 通过两个独立 Chromium 会话的折叠展开、切换、管理员移动、退出后刷新。测试使用 18445 和内存 SQLite，不验证语音。新增 channels CI，远端结果待验证。
- 以下为此前记录：

- Vue 构建通过，本机 HTTP 返回 SQLite 初始频道及父子关系。成员会话仅驻内存。浏览器交互与跨频道语音仍待验证。
- 05a 的 tests/check.sh 本轮在本机 TLS 校验处停止。

## 已验证

- [首个成功发布的工作流](https://github.com/avsba001/QuietZone/actions/runs/49071040255) 对应 e04639508006cf0d3af477756f0f788867386123。test、publish 均成功。可回滚至 ghcr.io/avsba001/quietzone:sha-e04639508006cf0d3af477756f0f788867386123。匿名读取 latest 索引确认 linux/amd64、linux/arm64。首次 CI 失败原因是 curl 在证书生成前启动，随后修复。
- 已核对 latest 与 sha 标签均可匿名读取。首发索引 sha256:ac5912eaa17e975409fa154a148cb9b07f1189102c09907b6577b66f80778457。下载 amd64 的网页层，层摘要及 SHA256SUMS 全部匹配，rn.wasm 和页面脚本存在。尚未验证 ARM64 实机。
- 重新拉取并校验 ONNX、ORT Web、LiveKit JS 和 RNNoise 源文件，编译 WASM，合成帧输出非零。CI 测 HTTPS、WSS 控制、错误 PIN、10 人各分配 8 个对端、第 11 人拒绝、管理员禁止直连。这里的配对数量不代表实际打通的媒体连接数。
- 用户实测 Chrome 158 在自签 HTTPS 页面能用麦克风及 WSS。无 STUN 时两端候选均为零，加入 STUN 后同页回环发收各 956 包。未推断其他浏览器或跨设备结果。

### 04 版用户 PC 单线程短测

| 模型 | 音频时长 | 平均 RTF | P95 每 10 ms 输入块 | 缓冲异常 |
| --- | ---: | ---: | ---: | ---: |
| RNNoise | 9.89 s | 0.062 | 0.90 ms | 0 |
| GTCRN | 13.80 s | 0.131 | 2.90 ms | 2 |
| DPDFNet | 24.60 s | 0.172 | 2.30 ms | 0 |

RTF 不等于总 CPU 占用。DPDFNet 初始化约 17.14 秒，包含加载时间。未确认长时稳定性或主观音质。正式默认模型未定。

### 05a 原型

- Chromium 模拟输入下 GTCRN 和 DPDFNet 的 WASM 2、4 线程均有输出，受限环境出现过积压。软件 GPU 路径 GTCRN 有非零输出。DPDFNet 曾超出 storage buffer 限制，强制 Split 和 Concat 使用 CPU 后仅跑通短帧，尚未证明有效语音输出。无可用 GPU 的初始化回退已观察到。
- 测试沙箱启动 LiveKit 时报 netlinkrib: operation not permitted。仅模拟 SDK 连接验证了管理员关闭直连动作，未打通实际双端媒体。不能把控制测试写作 SFU 或 P2P 通话通过。

### 2026-12-13：降噪模型缓存

- 修复 `/lab/` 模型静态响应要求重新验证却没有 ETag 的问题。ONNX/WASM 现在提供内容 ETag；Worker 和推理会话仍按原流程重建。
- Windows（Git Bash、Node 26）运行 `bash tests/check.sh` 通过。HTTPS 回归以两个 ONNX 和一个 WASM 占位文件验证首次返回 200、切回返回无响应体的 304、同长度内容替换后返回 200 和新 ETag，以及缺失资源仍返回 404。
- `bash prepare.sh` 在本机命令时限内未完成，`node tests/wasm.cjs` 未运行。还未验证真实浏览器、反代或线上容器。部署后在 `/lab/` 打开浏览器网络面板，取消勾选「停用缓存」，依次运行 GTCRN → DPDFNet → GTCRN，确认切回时 ONNX/WASM 走本地缓存或 304、不再传输文件；若使用自签证书，另核对证书信任状态。

### 2026-12-13：独立模型 CDN 配置

- 三种模型分别支持部署环境变量指定 HTTPS 文件 URL，留空保持同源。镜像内文件仍保留，用作默认来源及 CDN 完整性校验基准。
- `bash tests/check.sh` 通过：真实 HTTPS 服务检查来源清单、两个 CDN 源与一个本地源的混合配置、源只加入 Worker CSP；模拟 Worker Fetch 验证三个文件来源及校验拒绝篡改内容。
- 尚未验证公开 CDN 的实际 CORS 和浏览器推理。部署后用当前镜像的原始文件配置 CDN，检查网络面板中的实际下载来源，切换三个模型，并确认关闭配置后恢复同源。

### 2026-12-13：Vue 房间界面

- 首页改为 Vue 3 + TypeScript 单房间界面：加入、成员与线路状态、静音、恢复播放、退出和明暗主题。继续使用 05a 测试口令及媒体后端，未实现正式身份、频道树或通话内降噪。
- Windows 本地 `npm run build` 和 `bash tests/check.sh` 通过，覆盖类型检查、HTTPS 首页与资源、既有信令策略和模型缓存回归。尚未验证真实浏览器画面及双端媒体通话。
- 本机预览卡在加载提示：Vite 库模式保留了 `process.env.NODE_ENV`，浏览器无 `process`。构建时替换为生产常量，HTTPS 回归同时检查前端产物不再引用该变量。

### 访客与本机预览

- 新部署默认允许留空加入；已有部署可将 PIN 置空。本机预览不依赖麦克风、WebRTC 或 LiveKit，管理员仍由服务端鉴权。

## 接手后的第一轮验收

1. 在 Linux 真机按 README 拉取，记录镜像 digest、docker compose ps、日志中是否监听成功，确认 7880 不对公网开放。测试数据删除密钥、IP、JWT 后再分享。
2. 两台电脑戴耳机，管理员和普通成员分别进入，双方关闭直连，确认双向 SFU 音频和实际收发包递增。先解决自签 WSS、LiveKit 授权及 ICE 路由异常。
3. 开启直连，验证 P2P 有声、对应 SFU 订阅停止。管理员禁用及用户自停后检查切回耗时、丢音和双播。手机加入后始终 SFU。验证 WebRTC Protect、无 UDP、断线重连。
4. 在相同输入下比较单线程、2/4 线程和真实 GPU，留存脱敏指标；连续运行至少 30 分钟，关注 RTF、P95、待处理量与缓冲异常。
5. 通过后将本地降噪输出接入通话，补齐质量统计、TURN/TLS、TCP 控制。后续再推进身份、频道及不保留记录的图文聊天。

更新记录请写明版本、设备、复现方式、结论和下一步。每轮只把有证据的条目移入已验证区。
