# AI 接手入口

先完整阅读 AGENTS.md、HANDOFF.md、PROGRESS.md 和 README.md，再检查当前分支。此开发分支未替换正式部署；不要直接部署到公网。

## 两套入口

- 05a：Node HTTPS、LiveKit、`index.html`、`frontend/Room.vue`、`lab/room.js`。保留单房间和既有 P2P/SFU 策略。`npm ci`、`npm run build`、`bash tests/check.sh`。
- 正式路线：Go 1.25、SQLite、`cmd/quietzone`、`frontend/Tree.vue`。PowerShell 用 `$env:QUIETZONE_BUILD_TREE='1'` 构建后运行 `go run ./cmd/quietzone`，本机 8445。频道归属与在线成员已接服务端，语音未接。访客留空，管理员通过环境变量配置，不提交实际口令。
- 模型：仅降噪实验室。私有 HTTP 缓存与 ETag、三个独立 CDN 地址、镜像字节校验；不改变模型或采样策略。

## 下一步

1. 在两个浏览器会话验证展开、换频道、管理员移动、退出与刷新；补齐 Go 接口自动化回归和 CI。
2. 正式 Go 端接入按频道隔离的 LiveKit 房间和 P2P 配对，验证切换或移人后旧音轨、订阅和信令失效；实测双端数据包，之后再接入通话降噪。
3. 补齐正式身份、频道管理和权限后再考虑部署。继续遵循 HANDOFF.md 的容量、移动端、隐私及传输限制。

未完成：真实 CDN/浏览器模型路径、跨频道媒体、正式身份、频道编辑、正式 Go 部署。不要把本机预览写成生产可用，也不要提交 private、tls、SQLite 文件、音频或测试口令。
