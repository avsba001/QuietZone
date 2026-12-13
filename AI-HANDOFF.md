# AI 接手入口

## 最新接手状态 · 2026-12-13

独立测试服运行 `e6b4b94`，包含成员拖拽、频道文字聊天、静音修复和麦克风处理设置。先读 [HANDOFF.md](HANDOFF.md) 和 [PROGRESS.md](PROGRESS.md) 顶部，再做真实双端公网媒体验证。下方为历史记录；与最新状态有出入时以顶部为准。


最新：管理员可以把成员拖到目标频道行，成员行增加缩进。见 PROGRESS.md 顶部的双 Chromium 回归记录。

通话 AI 降噪已接入 Go 前端，本机媒体回归通过，已上独立测试服。真实公网双端收音及听感仍待验证，见 PROGRESS.md。

最新：Go 频道音质已上测试服，见 PROGRESS.md。下一步验证真实双声道及公网体验，再接入通话 AI 降噪，避免音乐模式被处理。

最新进度：P2P 和设置已实现，先读 PROGRESS.md 与 HANDOFF.md 顶部。媒体回归命令见 README。真实公网多端和设备切换仍待验证。

更新：旧连接清退和信令校验首版已部署测试服，覆盖先前待实现描述。先读 PROGRESS.md 与 HANDOFF.md 顶部，再测跨设备公网 ICE 和清退异常，勿提交测试部署配置。

本轮已完成双 Chromium + LiveKit 回环测试，详见 PROGRESS.md 顶部。优先处理服务端旧会话强制清理及短期凭证重入问题，再接 P2P。下面的早期未接媒体说明已过时。

最新：Go 已接入 LiveKit 初版，非纯频道预览。服务端回环双向合成音已测，见 PROGRESS.md。客户端主动重连不证明服务端能强制隔离旧连接。下一步先检查重入音轨计数与移人、过期、退出清理，再测浏览器及跨设备。

先完整阅读 AGENTS.md、HANDOFF.md、PROGRESS.md 和 README.md，再检查当前分支。此开发分支未替换正式部署；不要直接部署到公网。

## 两套入口

- 05a：Node HTTPS、LiveKit、`index.html`、`frontend/Room.vue`、`lab/room.js`。保留单房间和既有 P2P/SFU 策略。`npm ci`、`npm run build`、`bash tests/check.sh`。
- 正式路线：Go 1.25、SQLite、`cmd/quietzone`、`frontend/Tree.vue`。PowerShell 用 `$env:QUIETZONE_BUILD_TREE='1'` 构建后运行 `go run ./cmd/quietzone`，本机 8445。频道归属与在线成员已接服务端，语音未接。访客留空，管理员通过环境变量配置，不提交实际口令。
- 模型：仅降噪实验室。私有 HTTP 缓存与 ETag、三个独立 CDN 地址、镜像字节校验；不改变模型或采样策略。

## 下一步

1. 本机 Go 接口和 Chromium 双会话回归已通过。安装测试浏览器用 `npx playwright install chromium --only-shell`，构建频道树后运行 `node tests/channels.mjs`。核对 PR 的 channels 任务，在线刷新会话恢复尚未验证。
2. 正式 Go 端接入按频道隔离的 LiveKit 房间和 P2P 配对，验证切换或移人后旧音轨、订阅和信令失效；实测双端数据包，之后再接入通话降噪。
3. 补齐正式身份、频道管理和权限后再考虑部署。继续遵循 HANDOFF.md 的容量、移动端、隐私及传输限制。

未完成：真实 CDN/浏览器模型路径、跨频道媒体、正式身份、频道编辑、正式 Go 部署。不要把本机预览写成生产可用，也不要提交 private、tls、SQLite 文件、音频或测试口令。
