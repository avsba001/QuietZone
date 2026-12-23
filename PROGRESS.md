# 验证进度 · 2026-12-23

## 2026-12-23 · 单文件 Compose 迁移至根目录并退役旧仓库入口

- 主部署文件全部移至仓库根目录：`deploy/compose.yaml` → `compose.yaml`，`deploy/README.md` → `DEPLOY.md`，`deploy/AI-DEPLOY.md` → `AI-DEPLOY.md`，`deploy/sfu-entrypoint.sh` → `sfu-entrypoint.sh`；删除 `deploy/` 目录。
- 彻底退役旧仓库部署：删除旧根目录 `compose.yaml`、`start.sh`、`tests/start-ports.sh` 及无关的未跟踪 `compose.test.yaml`；移除 `sfu-entrypoint.sh` 和内嵌脚本的 `--config` 旧仓库分支、`.gitignore` 中旧 `/deploy/*` 规则及本地旧 `private/` 测试库；同步更新 README、DEPLOY、AI-DEPLOY、HANDOFF、`tests/check.sh`、`tests/compose-standalone.sh`、`tests/sfu-watch.sh` 引用。
- 验证：`go test -count=1 ./...`、`go vet ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs` 通过；正式服务器 Docker Compose v5.8.1 临时渲染根目录 `compose.yaml`，确认 `lab`/`sfu`/`stun` 服务、`STUN=local` 默认、依赖关系及内嵌 SFU 脚本与根目录 `sfu-entrypoint.sh` 一致。未部署或修改正式服务器。

## 2026-12-23 · 补齐一键部署内置 STUN 容器

- 发现根目录 `compose.yaml` 与 `deploy/compose.yaml` 均未包含 STUN，P2P 默认依赖 Google STUN；正式服务器另行运行了 coturn，但一键部署会缺失该服务。
- 两份 Compose 新增 `stun` 服务（`coturn/coturn:4.19.2-alpine`，仅 STUN，默认 UDP 3478；`deploy/compose.yaml` 支持 `STUN_PORT`），并将 `stun` 加入 `lab.depends_on`。`start.sh` 新装默认 `STUN=local`。
- 应用支持 `STUN=local`：根据 `QZ_PUBLIC_IP` 固定值或动态模式 `runtime/public-ip` 当前地址与 `STUN_PORT`（默认 3478）生成 `stun:IP:PORT`；外部完整 URL 与留空关闭行为不变。新增 `TestLocalStun`，覆盖固定/自动地址、端口默认/非法值、外部地址和关闭。
- 文档同步：主 README、`deploy/README.md`（三服务、STUN_PORT 防火墙与可选变量）、`deploy/AI-DEPLOY.md`、HANDOFF 更新。`tests/compose-standalone.sh` 断言三服务、默认 local、自定义/关闭 STUN 与端口；`tests/start-ports.sh` 检查新装 `STUN=local`。
- 本地 `go test -count=1 ./...`、`go vet ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs` 通过；使用正式服务器 Docker Compose 渲染验证 `deploy/compose.yaml` 默认/自定义/关闭 STUN 及根目录 `compose.yaml` 三服务与依赖。GitHub Actions [51363176245](https://github.com/avsba001/QuietZone/actions/runs/51363176245) 的 `test`、`channels`、`publish` 全部成功。未部署或修改正式服务器（其已有 coturn STUN 与外部 `STUN` 配置）。

## 2026-12-23 · 正式服务器部署最新代码与 LiveKit 1.14.1

- 正式服务器 `/opt/quietzone` 升级应用镜像到 `sha-f7600b4894dac149f6eb3aa6a7955b8f190a4d42`（PR #11 后端；合并后的文档提交 `169ec98` 不改变镜像），LiveKit 从 `v1.14.0` 升级到 `v1.14.1`。保持现有 Compose 结构、端口、证书、`private/lab.env` 与数据不变，未切换单文件部署，也未启用 `PUBLIC_IP=auto`。
- 部署前备份到 `backups/before-f7600b4.KrzUFv`（compose.yaml、image-ids.txt、images.txt、channels.sqlite）；加载镜像 ID：应用 `sha256:cc1a5da2575db5e1f53de81e975d74cf31162e59fe2e06e589c490213d3bc664`，LiveKit `sha256:ecf71e0aab7f679f5b249d24f6319f7312933556d93c15403ac9e0c38ad291ed`。仅重建 `lab` 和 `sfu`，`stun` 容器未重建。
- `check.sh` 通过（4 个频道、HTTPS 页面/脚本/模型来源 200、证书 IP 匹配、STUN 回环）；LiveKit 启动日志确认版本 `1.14.1`、nodeIP `203.135.99.6`、TCP/UDP 媒体端口 `11267`。Playwright 外网回归聊天正常，3.5 秒双端入站 RTP 增量 92/88（149→241、198→286），本次候选对使用 TCP 11267 中继路径；UDP 外部路径未在本次回归中单独选中。

## 2026-12-23 · 主 README 切换为单文件 Compose 主部署

- 主 README 只保留单文件 Docker Compose 部署说明，删除旧仓库及 `private/lab.env` 相关说明；单文件 `.env` 变量表、操作步骤和单文件部署教程保持完整。
- `deploy/compose.yaml` 同步透传 `RNNOISE_MODEL_URL`、`GTCRN_MODEL_URL`、`DPDFNET_MODEL_URL`，并支持 `QUIETZONE_TRUSTED_PROXIES` 覆盖（默认 `127.0.0.1`）；`tests/compose-standalone.sh` 增加断言，`deploy/README.md` 补充可选变量。
- 本地 `go test ./...`、`go vet ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs` 通过；使用正式服务器 Docker Compose v5.8.1 临时渲染，验证模型 URL 透传、可信代理覆盖及非法 `SELF_SIGNED` 拒绝。未部署或修改正式服务器配置。

## 2026-12-23 · LiveKit 镜像版本核对与更新

- 核对上游：GitHub Releases/Tags、`git ls-remote` 与 Docker Hub 均无 `v1.15` / `v1.15.0`；官方最新稳定版为 `v1.14.1`（2026-12-16），`master` 源码版本也仍为 `1.14.1`。未采用不存在的 1.15 标签或 `master` 镜像。
- `v1.14.1` 为补丁修复，无升级说明、配置项或协议破坏性变更；将 `compose.yaml` 与 `deploy/compose.yaml` 的 `livekit/livekit-server` 镜像从 `v1.14.0` 更新到 `v1.14.1`（Docker Hub 多架构索引摘要 `sha256:d5156d09b1053fd51a11d4cb568031185813044ea6a93a19363705fa270b1b3c`）。未更新客户端依赖、语音协议或固定 1.9.9 的 `tests/media.mjs` 测试二进制。
- 本地 `go test ./...`、`go vet ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs` 通过。未部署正式服务器，真实容器与双向语音待部署后验证。

## 2026-12-23 · 自动识别公网 IPv4 与手动地址（PR #11 已合并）

- 已同步独立 Compose、仓库启动流程、人工及 AI 文档。缓存有效地址，不更改 .env、口令或频道数据。仅地址变化时重启 LiveKit 进程；按域名自签时证书保持不变，无域名时热加载新 IP 证书。
- go test ./...、go vet ./...、go test -race ./...、bash tests/check.sh、node tests/channels.mjs 通过。前端依赖和构建沿用本分支前一轮 npm ci 与 npm run build。测试通过替身验证三源表决、冷启动、无效缓存、证书、地址不变和变化时的中继行为。未向真实公网地址服务发起探测。
- Compose v2.24.4 和 v2.39.4 验证了两份文档的初始化命令、凭据保护及 Compose 配置。通过模拟 Docker API 检查实际传递给中继的入口脚本，LiveKit v1.14.0 ports 命令确认媒体端口。没有 Docker daemon，真实 LiveKit 启动受 netlink 限制。待配套镜像发布后验证实际 NAT、DDNS 换址和语音恢复。
- PR #11 合并提交 `7c6297b`；GitHub Actions [51298292689](https://github.com/avsba001/QuietZone/actions/runs/51298292689) 的 `test`、`channels`、`publish` 全部成功。合并前本地复跑 `go test ./...`、`go vet ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs` 通过；未部署正式服务器。

## 2026-12-23 · 免 Git 部署及自签开关（PR #11 已合并）

- 新增 deploy/compose.yaml 与教程，复用现有镜像，支持 Web、媒体 TCP/UDP 和 SELF_SIGNED。旧 start.sh 增加自动自签与同机反代切换。未更改正式服务器。
- Compose v2.24.4、v2.39.4 渲染默认、自签、反代及非法值；真实 Go 程序载入渲染环境，11266 上自签 HTTPS 和 127.0.0.1 HTTP 均返回 200。启动脚本测试、go test ./...、bash tests/check.sh、node tests/channels.mjs 通过，Go 禁用 VCS 嵌入。
- 当前环境无 Docker daemon。LiveKit 1.14.0 读取配置后因 netlink 权限受限未完成启动。容器启动、Nginx、NAT 和实际双向通话待验证。

## 2026-12-23 · 自定义启动端口（PR #11 已合并）

- 新装和已有实例都支持三个可选环境变量。保留原密钥、反代绑定地址和未指定端口。新增 tests/start-ports.sh 并接入 tests/check.sh。
- go test ./...、npm ci、npm run build、bash tests/check.sh、node tests/channels.mjs 通过。工作树 VCS 信息读取失败，后两项以 GOFLAGS=-buildvcs=false 复测通过。使用 npm 无头 Chromium。
- 模拟 Docker 命令，检查参数校验、部分更新、旧配置与中断重试。真实 Go 容器模式加载生成的配置，11266 自签 HTTPS 校验证书返回 200，解析 YAML 确认 TCP 11267 和 UDP 11268。未运行真实 Docker、LiveKit 和公网 NAT，待跨网验证。

## 2026-12-23 · 调整开发顺序

第三阶段成员本地静音已合并（PR #8），头像与其他未完成项暂缓。第四阶段优先网络诊断与弱网优化，第五阶段为扩展功能，通话降噪加速（WASM 多线程、WebGPU）移至第六阶段。仅调整规划，未更改现有通话功能。

## 2026-12-23 · 成员本地静音（PR #8，基于 27dd091）

- 仅推进本地静音。频道树和频道成员列表支持右键，成员详情也有按钮。使用在线成员 ID 区分对象，换频道保留，离线或自己重新登录清除。静音时锁定原音量滑块，恢复时按当前总音量播放。未修改管理员闭麦、服务器协议或播报。头像和第三阶段其余未完成项暂缓。
- go test ./...、npm ci、npm run build、bash tests/check.sh、node tests/channels.mjs 通过。首轮新增测试误匹配播放设置按钮，限定 slider 后复跑通过。无头 Chromium 两个上下文验证普通成员右键静音管理员、自己无此选项及另一端状态不变。两路合成音轨使用 SFU 和直连播放器标记，成员 162% × 总音量 50%，两路元素音量均为 81% → 0 → 81%。
- 未连接真实 LiveKit 或 P2P 对端，未测实体设备听感与网络收发包。待联调真实通话与路径切换。
- PR #8 的 `test`、`channels` 检查通过，发布任务在 PR 阶段按预期跳过。2026-12-23 本地解决文档冲突后合并，合并提交 `859064d`，GHCR amd64 镜像已发布（摘要 `sha256:35b521f353c92e29fcc3ae810d2c66dbce01d1c51426e969f21297dcf541022d`）。
- 正式服务器 `/opt/quietzone` 部署前备份 compose、image-ids 和 SQLite 到 `backups/before-859064d.05gAQ7`；加载镜像 ID `8fbd3a28…`，仅重建 `lab`（容器 `77e2a2be…`），`sfu`、`stun` 未重启。
- 正式环境 `check.sh` 通过（4 个频道、HTTPS 页面/脚本/模型来源 200、证书 IP 匹配、STUN 回环）；外网 `tree-ui.mjs` 包含「本地静音」「取消本地静音」「已在本地静音」与频道密码代码；Playwright 外网回归聊天正常，双端语音 3.5 秒入站 RTP 增量 94/95（公网 UDP）。真实设备听感、网络路径切换后的本地静音保留仍待人工验收。


## 2026-12-22 · 第二阶段频道密码（基于 12d9e9b，PR #7）

- 新增管理员密码设置、服务端换频道校验、SQLite 独立权限表、可撤销的 180 天浏览器授权、多层继承及锁图标和密码对话框。保留公开大厅与现有入房、图文、语音及管理流程。未修改播报队列。
- Go 1.25.5 下 go test ./...、go test -race ./...、go vet ./... 通过。TestChannelAccess 使用内存 SQLite 旧版 channel_order，检查重启加载、API 拒绝、偏好 ID 相同但无授权、伪造 Cookie、改密撤销、管理员移动、继承换父级、快照保密和 P2P 绑定及 LiveKit 令牌失效。以下限流修订后本轮重跑 go test ./...、go vet ./... 通过，未重跑 -race。
- 审查发现原限流按会话计数，重新 /api/join 即清零。现改为应用锁内按客户端地址维护一分钟、五次窗口：重新加入、换会话、成功验证都不清零；IPv4 按单地址、IPv6 按 /64 归并；只有直连地址命中 QUIETZONE_TRUSTED_PROXIES 时才读取 X-Forwarded-For，并从右向左取首个不可信地址。access_throttle_test.go 覆盖重新加入与新会话持续 429、不同客户端独立、成功不清零、窗口到期、IPv6 /64 归并、可信代理和不可信来源伪造头；前端及浏览器流程未改。
- npm ci、npm run build、bash tests/check.sh 和 node tests/channels.mjs 通过。Playwright 下载站返回 403，改用 npm 的 @sparticuz/chromium 无头浏览器，未修改项目依赖。两个浏览器上下文覆盖错密留在原频道、记住后刷新重新登录、改密再弹窗，以及已有图文和播报替身回归。
- 修订已推送到 PR #7 的 feat/channel-password 分支，PR 的 `test`、`channels` 检查通过，发布任务按 PR 规则跳过。
- 2026-12-23 通过本地合并（合并提交 `27dd091`）合并 PR #7 并推送 `main`；GitHub Actions [51219729064](https://github.com/avsba001/QuietZone/actions/runs/51219729064) 的 `test`、`channels`、`publish` 均成功，GHCR amd64 镜像摘要 `sha256:5e96b648081b3db9d50feb10a2ae83c27d2b1a24a77bbe8f9709b0dea7cd256c`。
- 正式服务器 `/opt/quietzone` 部署前已备份 compose、image-ids 和 SQLite 到 `backups/before-27dd091.r78UWD`；仅重建 `lab`（容器 `c3618070…`，镜像 ID `b43b1d31…`），`sfu`、`stun` 未重启。
- 正式库已生成 `channel_access`、`channel_grants`（均为空），`channel_order` 原有 4 个频道（ID 1、2、5、6）与顺序保持不变；`/api/tree` 返回 `locked:false`、`passwordInherited:false`，旧版 `channels` 种子表未被删除。
- 正式环境 `check.sh` 通过（4 个频道、HTTPS 页面/脚本/模型来源 200、证书 IP 匹配、STUN 回环）；外网 `tree-ui.mjs` 包含频道密码与语音播报代码（构建路径不同导致 scoped style ID 与本地构建不同），Playwright 外网回归聊天正常，双端语音 3.5 秒入站 RTP 增量 95/88（公网 UDP）。未在正式频道上设置密码以免改动用户频道；真实浏览器密码弹窗、改密撤销授权、真实设备/断流场景仍待人工验收。

## 2026-12-22 · 修复成员提示音播报队列

- `frontend/notify.ts` 改为模块内先进先出队列：`speakChinese` 只入队，当前 utterance 触发 `end`/`error` 后才启动下一条；移除每次播报前的 `speechSynthesis.cancel()`，不再截断正在播放的上一句。浏览器暂停时先 `resume`，单条构造或启动异常会跳过并继续下一条。
- `tests/channels.mjs` 更新语音替身：模拟 `end` 事件并统计 `cancel` 调用；另外直接转译 `notify.ts`，断言连续三次播报只启动第一条、每条结束后依次推进、错误后继续下一条，且 `cancel` 调用数为 0。原有成员进入/离开、开关关闭静默和刷新持久化断言保留。
- 本地 `npm ci`、`npm run build`、`go test ./...`、`bash tests/check.sh`、`node tests/channels.mjs` 通过。无头测试仍使用语音替身，真实设备连续播报听感待验证。
- 已上线正式服务器：提交 `a0dcef1` 推送到 `main`，GitHub Actions [50980067898](https://github.com/avsba001/QuietZone/actions/runs/50980067898) 的 `test`、`channels`、`publish` 均成功；GHCR amd64 镜像摘要 `sha256:29938faef059d2112835bc70eeb5b6547c7801b2b68459587bb673b81cdfa26a`。部署前备份到 `/opt/quietzone/backups/before-a0dcef1.tWw5m8`，仅重建 `lab`（容器 `25bee173…`），`sfu`、`stun` 未重启。
- 正式环境 `check.sh` 通过；外网 `tree-ui.mjs` 摘要与本机构建 `F896FD6C…` 一致，Playwright 外网回归聊天正常，双端语音 3.5 秒入站 RTP 增量 95/95。正式环境真实连续语音听感仍待人工验证。

## 2026-12-22 · 成员进出中文语音提示

- `frontend/notify.ts` 使用浏览器 `speechSynthesis`，以 `zh-CN` 播报当前频道内其他成员的「昵称 进入频道」或「昵称 离开频道」。自己的加入、换频道和首次快照不播报；离开当前频道后由快照差异产生进入或离开。断线或重连时先重置基线，避免恢复快照时批量播报。
- `Tree.vue` 在加入点击时预热语音引擎，在设置弹层新增「成员进出时语音播报」本地开关，默认开启并随现有设置记忆。浏览器不支持 TTS 时静默降级。未改动服务端接口或成员状态推送。
- 本地 Go 1.27.5（ProjectDesk 自带）、npm ci、npm run build、go test ./...、bash tests/check.sh、node tests/channels.mjs 通过。双 Chromium 用测试替身断言 `Guest 进入频道`、管理员移动后 `Guest 进入频道`、退出后 `Guest 离开频道`、`zh-CN` 语言标记、开关关闭后不播报以及刷新后保持关闭。
- 本轮无头验证使用语音替身，未验证真实系统中文语音包听感、浏览器自动播放拦截差异、多人同时变更时的播报顺序。异常断线成员由服务端 45 秒过期后移除，离开播报可能延后。
- 2026-12-22 已上线正式服务器：提交 `bee97bf` 推送到 `main`，GitHub Actions [50967898127](https://github.com/avsba001/QuietZone/actions/runs/50967898127) 的 `test`、`channels`、`publish` 均成功；GHCR amd64 镜像摘要 `sha256:fc973d28694d47a9494d4be405aa0800b6db83bf20f3bad0448467c5e3916855`。正式服务器 `/opt/quietzone` 先备份 compose、image-ids 和 SQLite 到 `backups/before-bee97bf.5xpsK8`，加载镜像后仅重建 `lab`（容器 `6d585f48…`），`sfu`、`stun` 未重建。
- 正式环境 `check.sh` 通过（4 个频道、HTTPS 页面/脚本/模型来源 200、证书 IP 匹配、STUN 回环）；外网 `tree-ui.mjs` 摘要与本机构建 `DEB1A77F…` 一致，Playwright 外网回归聊天正常，双端语音 3.5 秒入站 RTP 增量 94/94，路径为公网 UDP。正式环境真实中文语音听感和长时间通话仍待人工验证。

## 2026-12-21 · 频道界面更新

保留频道树和固定语音栏，详情区按频道聊天、成员、管理员语音网状图切换。增加本地生成的头像、频道插图、主题快捷开关和窄屏频道抽屉，不改动语音链路或服务端权限。

Go、npm ci/build、tests/check.sh、频道流程（含 390 像素抽屉打开、Esc 关闭和无横向溢出）、LiveKit 1.14.0 双 Chromium 的 DEFAULTS、MODERATION、DENOISE 模式通过。桌面和窄屏截图已检查。未做真实手机或正式公网通话验证。

## 游戏负载下的 AI 队列

正式通话移除队列连续 3 秒未清空和 40 块积压触发的故障静音。满队列只跳过新输入，有空位即继续。初始化超时、Worker 报错和采集结束仍按故障处理。未改模型或实验室。

Go、npm ci/build、tests/check.sh、wasm.cjs、channels.mjs 和 QUIETZONE_TEST_DEFAULTS=1 的 media.mjs 通过。Windows LiveKit 1.14.0 双 Chromium 合成麦克风：暂扣 Worker 回包，满 40 块后再等 3.3 秒，释放后继续处理超过 50 块，未自动静音或重启，P2P 接收 RTP 增加 11 包。真实游戏负载、听感未验证，未部署。

## 2026-12-16

## 软静音与管理员强制闭麦

普通静音保留 SFU/P2P 和采集链路，成员列表显示划线麦克风。强制闭麦仍撤销直连和旧语音权限，只听重连时保留已就绪的本地处理源。管理员解除后本人主动开麦。切换频道或处理设置仍会重新建立处理链；断开语音和退出释放采集。首次测试发现静音帧被空消息校验拒绝，已修正并增加权限测试。

Windows Go、npm ci/build、tests/check.sh、tests/channels.mjs、LiveKit 1.14.0 双 Chromium 合成麦克风 tests/media.mjs 的 DEFAULTS、MODERATION、DENOISE 模式通过。DPDFNet 连续三次主动静音与一次强制闭麦、恢复后：采集 1 次，创建 Worker 1 次，终止 0 次；主动断开后确认释放。非 AI 发送方静音稳定后 600 ms 对端 totalAudioEnergy 增量 SFU 3.26e-8，P2P 7.17e-10，解除后均恢复。真人听感、弱网和长时间负载待验证，未部署。

## 管理员语音连接与标签标题 · 2026-12-14

频道和成员详情可查看语音连接网状图。浏览器在管理员在线时每两秒上报接收路径与本地声音检测状态。只有管理员能读取汇总，过期报告和上次入房报告会被过滤。设置中的网页标签标题默认 `quietzone 频道树`，全站共享，SQLite 保存，实时快照同步。留空恢复默认。

Go 测试覆盖标题权限、持久化和状态报告权限、失效。双 Chromium 回归覆盖访客隐藏管理员设置、改标题后同步与恢复默认。使用 LiveKit 1.14.0 和浏览器合成麦克风验证网状图的双向详情，双方轮流断开直连后均显示 SFU，实际接收音轨继续收包。浏览器显示的是播放器状态和声音检测，静音或无人说话时无法单凭画面判断实际听感。正式环境待部署验证。

## 第一阶段修订 · 2026-12-14

桌面无偏好时启用 DPDFNet 和 P2P，保留已保存的选择。成功加入后记住昵称。图片开关同时控制文件、聊天区粘贴和拖入。直连时保留 SFU 接收器并暂停转发和播放，断开后恢复两者。

本机 Go 测试、npm ci、构建、tests/check.sh、tests/channels.mjs、tests/wasm.cjs 通过。Windows 清理 SQLite 时曾占用，等待进程退出后通过。使用现有模型，核对 SHA256SUMS，未重编模型。Windows LiveKit 1.14.0 与双 Chromium 合成麦克风分别运行 tests/media.mjs 的 QUIETZONE_TEST_DEFAULTS、QUIETZONE_TEST_MODERATION、QUIETZONE_TEST_DENOISE 三种模式（各自置 1）通过。默认配置双方轮流关闭直连，两轮恢复后仅 SFU 播放，接收器 RTP 分别增加 21/19 和 23/12 包。未部署，真实代理中断、跨网听感及长时稳定性待验证。

## 开发顺序交接

[HANDOFF.md](HANDOFF.md#阶段性开发顺序) 已记录六阶段计划。第一阶段已发布，第二阶段为频道密码、授权记忆和子频道继承。本次仅更新文档，未开始第二阶段开发。

## 第一阶段 · WebSocket 实时图文聊天

- 移除 1.5 秒状态轮询、服务端历史和旧聊天接口。频道、成员和管理状态由 /api/events 推送。新增全局图片开关、缩略图、预览和本页消息上限。反代须支持新路径。
- Linux 本地 npm ci、npm run build、go test ./...、bash tests/check.sh、双 Chromium tests/channels.mjs 通过。覆盖跨频道隔离、重新加入、断线不补发、刷新清空、条数裁剪、图片收发、开关持久化、权限和格式校验。未验证用户公网反代、移动端或十人并发。
- 新版 tests/media.mjs 以主动状态推送替代轮询等待。下一阶段为频道密码。

## 昵称必填和进入频道自动连接

- 登录拒绝缺失或空白昵称。加入和换频道自动连接语音，同频道手动断开保持断开。登录页提示麦克风权限。
- npm ci、npm run build、go test ./...、HTTPS 和双 Chromium 频道回归通过。CI 的 LiveKit 测试去掉首次人工连接步骤并检查静音后断开、换频道只听。真实设备首次授权仍待实测。

## 闭麦与管理员采集隔离

- 管理操作只更新指定成员状态。自身静音只跟踪本人会话和闭麦版本，独立于模型和采集设置。新增管理员 ID、权限和凭证版本不变的断言。
- 本地 Go、Vue、HTTPS、双浏览器频道测试和 RNNoise 测试通过。网络环境不允许 LiveKit 使用 netlink，新增 QUIETZONE_TEST_MODERATION=1 node tests/media.mjs，需 LiveKit 1.9.9 和模型资源。检查 SFU、直连、强制闭麦期间启用 RNNoise、受限方收包和手动恢复。

## 麦克风音量

- 语音设备新增独立麦克风音量滑块。AudioWorklet 在原有语音检测之前缩放并限制峰值，普通与 AI 路径共用，修改不触发重连。
- Linux 本地 npm ci、npm run build、go test ./...、bash tests/check.sh、双 Chromium tests/channels.mjs 通过。合成音频验证 0% 静音、50% 衰减、200% 放大与峰值限制，150% 设置刷新后保持。真实双端听感和收发包待验证。

## 语音设备列表

- 修复设置页只在打开时枚举一次的问题。支持独立申请麦克风权限、采集成功和设备变更后刷新，显示默认名称、不可见的已保存设备和权限提示。支持的浏览器可单独选择音频输出。
- 本地 Linux 下 npm ci、npm run build、go test ./...、bash tests/check.sh 和双 Chromium tests/channels.mjs 通过。模拟设备覆盖授权、释放、热插拔、拒绝权限及保留选择。Windows 多声卡和真实输出切换待实测。



## 发言模式、强制闭麦与成员音量

- 实时电平、可拖动阈值和成员发言灯已接入。语音检测为电平门限，调节时清除旧回差状态。音量按浏览器标识在收听方本地记忆。强制闭麦撤销旧语音凭证和直连，解除后保持手动静音。
- 本地 Linux 通过 npm ci、npm run build、go test ./...、bash tests/check.sh、node tests/wasm.cjs、sha256sum -c SHA256SUMS。tests/channels.mjs 指定本地 Chromium 通过，覆盖改昵称重入、音量与阈值记忆、管理员操作、离线合成波形、实时振荡器触发和停止、采集释放。
- tests/media.mjs 加入直连中途强制闭麦、只听及手动恢复，已检查语法。本环境未完成 LiveKit 双端收发包与真机听感验证，下一步按 README 在可运行 LiveKit 的主机回归并实测手机。未修改部署主机。

## 清理旧单房间原型

- 删除旧 Node 服务、单房间前端、旧控制测试及其独占的 ws 副本。LiveKit 仅由 npm 依赖打包，不再额外下载 UMD 脚本。npm run build 直接构建频道树，Docker 和 CI 使用相同入口。
- 合并资源回归到 tests/check.sh，覆盖 Go 首页、诊断页、降噪实验室、模型来源及缓存。保留共享样式、现行 Go 连接策略测试、部署配置与实际使用的第三方许可。
- 本地 npm ci、Vue 类型检查与构建、Go 测试、HTTPS 资源回归、RNNoise、SHA256SUMS 和双 Chromium 频道流程通过。未更改用户服务器。下方涉及旧版命令的记录仅作历史参考。

## Docker 默认入口切换为 Go + Vue

- 代码 34f39bf、95ea166，容器测试修正 ce7f32e。工作流 [49125990886](https://github.com/avsba001/QuietZone/actions/runs/49125990886)。旧版 Node 05a 最后可回退标签 sha-9311a47b98fe9a4194905ff4e2375c0f7cfe27c6，已查 GHCR 标签列表。迁移没有登录用户主机，独立测试服记录仍是先前部署。
- 三项任务均成功。匿名读取 latest 索引 sha256:699dda7e1082513ec4d3ff4a09a5b7f1aef306c07cede5f08e6074cd1e09264b，amd64 和 arm64 的入口均为 /quietzone，数据库参数均为 /data/channels.sqlite，revision 为 ce7f32e5c15dad48fd59f3f6a7989513c2074f45。
- 本地 Go 1.25.5 的 go test ./...、go vet ./...、ARM64 交叉编译、Vue 编译和双 Chromium 频道回归通过。旧版 bash tests/check.sh 与 Go 版本 bash tests/go-assets.sh 均通过，覆盖 CDN 哈希与缓存。CI 重新准备模型、执行 RNNoise 测试并检查频道功能。
- 在本地 Go 部署模式验证 auto 自签启动、重启后频道与证书保留、custom、disabled 和 proxy 模式启动；模拟旧版 OpenSSL 证书和密钥前后摘要相同。Chromium 打开首页、实验室、回环页并通过 WSS 探测。接入模拟上游验证 /rtc/v1 转发和两条 /api/direct 信令配对，不代表媒体已传通。
- 首轮容器检查遇到宿主测试用户无法直接读取容器写出的证书，改为 docker cp 仅取公开证书。CI 实际启动 amd64 镜像，检查频道页、接口、模型、SQLite 文件与重启后证书不变。ARM64 仅检查构建和镜像元数据，没有实机运行。
- 下一步按 README 升级测试主机，分别验证两台真实设备的 SFU、P2P、管理员禁用、跨房清退、麦克风及 AI 听感。再处理 HANDOFF.md 中的纯实时聊天、可选频道密码、自由麦和拖动阈值等产品需求。这次迁移没有实现这些功能。

## 历史记录

以下按开发时点记录，若与本轮部署说明冲突，以当前 README 和 HANDOFF 为准。

## 2026-12-13 独立测试服部署

- 应用提交 `e6b4b94` 已部署：频道成员拖拽与缩进、文字聊天、静音修复和麦克风处理设置。发布包 SHA-256 校验通过，仅重建应用容器；部署前后频道树一致，LiveKit 容器未更换。保留回滚副本 `before-e6b4b94.zfBCNK`。
- 经测试服 HTTPS 验证：页面、前端脚本、样式和模型来源接口返回 200；脚本和样式摘要与部署文件一致；未授权发送聊天返回 401。未在该轮部署检查中验证公网双向音频或实际麦克风听感。


## 2026-12-13 麦克风静音与处理设置

- 播放限制不再锁住麦克风控制；静音停止采集并取消发布，P2P 同步撤下。回声消除、自动增益和浏览器降噪独立记忆；AI 只替代浏览器降噪，音乐模式绕过全部处理。
- Windows 双 Chromium + LiveKit 1.9.9 合成麦克风回归通过：模拟播放受限时静音、恢复播放、普通与 AI 采集约束、三模型远端 RTP、P2P/SFU、换房静音保持、旧票拒绝。真实公网麦克风效果仍待验证。


## 2026-12-13 频道文字聊天

- 当前频道最近 50 条纯文本消息，随频道状态刷新，重启清空。服务端校验频道归属、消息长度和发送频率。
- 本机前端构建、Go、双 Chromium 频道功能和 05a 回归通过。已随 `e6b4b94` 部署到独立测试服。


## 2026-12-13 频道树成员拖动和缩进

- 管理员可以拖动其他成员到目标频道行，整行表示加入目标频道，复用现有移人接口；本频道不接收，原频道排序与右键操作保留。成员图标比所属频道图标多缩进约 18 px。
- 前端类型检查和构建、`go test ./...`、`bash tests/check.sh`、`node tests/channels.mjs` 通过。双 Chromium 验证从频道边缘放下成员后远端换房、缩进至少 16 px、访客不可拖动，以及已有频道拖拽和菜单移人。
- 此拖动变更已随 `e6b4b94` 部署。此前 `2db88cb` 的通话 AI 已部署到独立测试服，页面、频道接口、模型及运行库校验通过；真实公网双端收音、降噪听感和长期稳定性仍待验证。


## 通话内 AI 降噪

Windows 双 Chromium 加本机 LiveKit 1.9.9，`QUIETZONE_TEST_DENOISE=1` 运行 `node tests/media.mjs`：RNNoise、GTCRN、DPDFNet 各切换后远端入站 RTP 分别增长 23、30、18 包，确认发布的是处理轨而非采集轨。RNNoise 的 P2P 和 SFU 发送器共享同一处理轨；AI 静音后原始采集轨结束。回退、跨房隔离及旧票检查通过。此测试不代表主观降噪效果、长时稳定或公网表现。

RNNoise 从已发布镜像的校验层提取，`node tests/wasm.cjs` 通过；本次未重跑完整资源构建。Go 版目前使用同源模型文件，未迁移 05a 的 CDN 配置。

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
