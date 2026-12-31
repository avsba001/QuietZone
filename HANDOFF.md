# QuietZone 开发交接

## 动态公网 IPv4 与免 Git 部署（PR #11 已合并）

唯一部署入口为根目录 `compose.yaml`，说明见 `DEPLOY.md` 和 `AI-DEPLOY.md`。只需 `compose.yaml` 与同目录 `.env`；支持手动指定 `PUBLIC_IP` 或设置 `auto`。自动模式需要配套新版应用镜像。公网 IP 和域名不参与用户认证。

应用的 cmd/quietzone/public_ip.go 通过三个 IPv4 HTTPS 来源取多数结果。每 5 分钟探测，失败保留缓存，冷启动无缓存时每 30 秒重试。runtime/public-ip 是单独共享的地址文件，sfu 只读。compose.yaml 内的 sfu.entrypoint 通过 --node-ip 把有效地址交给 LiveKit，变化时重启中继进程。修改脚本后跑 tests/compose-standalone.sh 和 tests/sfu-watch.sh。DOMAIN 为已有域名，DNS 更新交给外部 DDNS。

## 部署端口

使用根目录 `compose.yaml` 与同目录 `.env`，详见 `DEPLOY.md`。默认 profile 通过 extends 选择 `SELF_SIGNED=true` 或 `false`，运行 lab、sfu、stun 三个服务；STUN 由内置 coturn 提供，`STUN=local` 按当前公网 IPv4 生成地址，默认 UDP 3478（`STUN_PORT` 可改端口），外部 STUN URL 或留空仍受支持。端口与防火墙说明见 `DEPLOY.md`，配置模板见 `compose.yaml`；不得提交 `.env`、`tls/`、`data/` 或 `runtime/`。

## 成员进出中文语音提示

`frontend/notify.ts` 定义 `VoiceAnnouncements`，根据 `/api/events` 的成员快照差异，用 `speechSynthesis`（`zh-CN`）播报当前频道内其他成员的进入和离开。只在当前频道内提示；自己的加入、切换频道以及首次基线不播报；`closeEvents` 时重置基线，避免重连快照批量播报。不依赖服务端事件类型。

`speakChinese` 使用模块内先进先出队列，上一条 utterance 的 `end`/`error` 事件触发后才播下一条，不调用 `speechSynthesis.cancel()`，避免连续提示互相打断。

设置弹层中的「成员进出时语音播报」保存在 `quietzone.settings.v1` 的 `announce` 字段，默认开启。用户点击加入时预热语音引擎；环境不支持 TTS 时静默降级。测试替身下的断言和待验证项见 PROGRESS.md。

## 管理员语音连接和网页标题

`frontend/VoiceLinks.vue` 显示管理员所选频道的成员连接。`/api/voice-links` 接收浏览器自己的接收方向、路径、声音检测结果和 P2P 直连诊断，按频道和入房版本校验。只有管理员收到汇总。报告保存在会话内，超过八秒不展示。状态用于排查通话，听感仍需真人验证。

2026-12-31 增加链路诊断：`frontend/direct.ts` 为每个直连 `RTCPeerConnection` 每 2 秒采样 `getStats()`，经共享 `link-stats.ts` 从候选对/inbound-rtp 提取往返延迟、抖动、丢包率、接收码率、本地/远端候选类型和协议，写入 `directDiagnostics`。`frontend/sfu-stats.ts` 为 SFU 方向按接收端采样：RTT/候选路径来自该客户端到 SFU 的 subscriber PC `getStats()`，抖动/丢包/接收码率来自 LiveKit 远端音轨的 `getRTCStatsReport()`；明确这是客户端↔SFU 链路而非端到端 A↔B，且每条远端音轨单独计算码率。`Tree.vue` 对 `route:p2p` 附带 `directDiagnostics`，对 `route:sfu` 附带 `sfuDiagnostics`。服务端 `link_report.go` 的 `cleanLinkDiagnostics` 对 p2p 与 sfu 方向保留清洗后的 diag（未解析路径丢弃），数值按范围校验（RTT/抖动 0–600000ms、丢包 0–100%、码率 0–100000kbps），候选类型仅 host/srflx/prflx/relay、协议仅 udp/tcp，非法字段丢弃。`VoiceLinks.vue` 点击连线后显示双向诊断卡；P2P 标注「直连诊断」，SFU 标注「SFU 诊断」并说明 RTT/候选路径为接收端到 SFU，混合路径按方向显示。每个 SFU 方向还显示该端的 P2P 直连尝试结果：`direct.ts` 在超时、ICE/连接失败或断开、SDP 协商失败、播放/发送失败、对端关闭等路径生成 `P2PFailure`（阶段原因、耗时、ICE/连接/候选收集/信令状态、本地候选类型、远端候选数量、STUN/TURN 错误码、失败候选对类型/状态、候选对数量），不采集 IP/端口/STUN 地址；`Tree.vue` 对 SFU 方向附加失败结果，若未失败/未尝试则给出本端关闭、移动端、受限、未配对等原因。服务端 `cleanP2PFailure` 只保留 SFU 方向并校验状态/原因/范围/枚举；`/api/voice-links` 请求体上限提高到 32 KiB 以容纳多成员报告。`VoiceLinks.vue` 在方向卡显示「P2P 直连失败/未尝试」及摘要。`tests/media.mjs` 在真实 P2P 与 SFU 切换场景断言诊断卡；`link_report_test.go` 覆盖 p2p/sfu 保留与未解析路径清除。

发布与正式验证（2026-12-31，commit `7668b06`）：main 容器 run [52880933189](https://github.com/avsba001/QuietZone/actions/runs/52880933189)、TS3 run [52880933186](https://github.com/avsba001/QuietZone/actions/runs/52880933186) 成功；`sha-7668b06a523273d0a4322f2f80f472b23ee9b48b` 镜像已部署到正式测试实例，切换前备份 `/opt/quietzone/backups/before-voice-diagnostics-release.AdYf77`。正式 HTTPS 两页 P2P 直连实测点击直连线后两方向均显示 RTT、抖动、丢包率、接收码率、候选路径（实测 `<1 ms`/`1 ms`、3.0 ms、0.0%、30 kbps、`host ↔ host · UDP`）；首轮采样码率可能短暂为 `—`，约 2 秒后出现；测试后成员清零、`check.sh` 与备份校验通过。本地 Windows `tests/media.mjs` 因 LiveKit Windows 基线音频超时未完成；容器 CI 的 `tests/media.mjs` 含诊断断言并已通过。

SFU 诊断发布与正式验证（2026-12-31，commit `322c934`、`a0686f5`）：新增 SFU 方向诊断并在无任何直连/混用连线时默认显示纯 SFU 连线。CI：`322c934` 容器 run [52882863352](https://github.com/avsba001/QuietZone/actions/runs/52882863352)、TS3 run [52882863241](https://github.com/avsba001/QuietZone/actions/runs/52882863241)；`a0686f5` 容器 run [52884000204](https://github.com/avsba001/QuietZone/actions/runs/52884000204)、TS3 run [52884000233](https://github.com/avsba001/QuietZone/actions/runs/52884000233)，均成功并发布 `sha-322c934…`、`sha-a0686f5…`。正式 HTTPS 两页强制 SFU 实测（不勾选显示全部）：纯 SFU 连线自动可见，点击后两方向显示 RTT 26/24 ms、抖动 3.0 ms、丢包 0.0%、接收码率 79/66 kbps、候选路径 `prflx ↔ host · TCP` 与 `srflx ↔ prflx · UDP`；P2P 回归显示 RTT 1/`<1` ms、抖动 3.0/2.0 ms、丢包 0.0%、码率 28/28 kbps、`host ↔ host · UDP`。注意：SFU 的 RTT/候选路径是接收端↔SFU 两段链路，不是端到端 A↔B；不包含 SFU 内部耗时。测试后成员 0、`check.sh` 与备份校验通过。

P2P 失败诊断发布与验证（2026-12-31，commit `e1014de`）：CI 容器 run [52886230510](https://github.com/avsba001/QuietZone/actions/runs/52886230510)、TS3 run [52886230449](https://github.com/avsba001/QuietZone/actions/runs/52886230449) 成功；`sha-e1014de…` 已部署（备份 `before-p2p-failure-release.kiOcW7`）。正式 HTTPS 验证：强制关闭直连后回退 SFU，两方向出现「P2P 直连失败」及耗时/状态/候选/候选对摘要；本端关闭 P2P 时显示「P2P 未尝试 · 本端已关闭 P2P 直连」；P2P 成功路径回归正常且不显示失败块。测试后成员 0、`check.sh` 与备份校验通过。只采集类型/状态/计数，不采集 IP/端口/URL/错误文本。

管理员在「设置 → 网页标签标题」保存全站标题。`/api/site-title` 写入 SQLite 的 `site_settings`，设置通过频道快照同步。默认值为 `quietzone 频道树`，清空保存恢复默认。

## 阶段性开发顺序

**第一阶段与第二阶段已发布，第三阶段成员本地静音已合并，其余未完成项暂缓。下一阶段为网络诊断与弱网优化。** 交接时更新下表状态，测试结果、未验证项和提交记录写入 [PROGRESS.md](PROGRESS.md)。

| 阶段 | 状态 | 开发范围与验收重点 |
| --- | --- | --- |
| 一 · 实时通信 | 已发布 [6d68d68](https://github.com/avsba001/QuietZone/commit/6d68d687fbf960d6ed873a2af95e6a1bc1236025) | WebSocket 推送频道和成员状态，转发同频道文字和图片。服务端不保留历史，断线不补发。支持全服图片开关和浏览器消息条数设置。 |
| 二 · 频道密码 | 已发布 [27dd091](https://github.com/avsba001/QuietZone/commit/27dd0919cc6c53a150863898c76e3f47ffe9f02e) | 频道密码可选，名称和成员始终可见。无密码直接进入，有密码显示锁，双击提示输入。浏览器可长期记住授权，改密后旧授权失效。子频道默认独立，可选继承。管理员可免密移动成员。 |
| 三 · 成员与提示音 | 部分完成（本地静音 PR #8） | 右键成员或打开成员详情可切换本地静音，解除后恢复该成员原音量；现有中文进出播报保持不变。暂缓自定义头像（浏览器保存、服务端仅会话缓存）、其余提示音样式及其他剩余项。 |
| 四 · 网络诊断与弱网优化 | 已有基础回退，待完善 | 在主界面检测 WebRTC 异常并提示排查 WebRTC Protect。验证强制 TCP、TURN/TLS、UDP 限速和弱网下的回退与恢复冷却。 |
| 五 · 扩展功能 | 预留 | 接收端降噪、屏幕共享、音乐共享。TeamSpeak 3 双向桥接作为独立可选扩展单独排期，详见下节。 |
| 六 · 通话降噪加速 | 实验室已有，待接入正式通话 | 在 PC 通话中接入 WASM 多线程和 WebGPU。沿用上游采样路径，验证不支持加速时的回退、长时间负载和听感。手机保持普通语音。 |

AFK、可选端到端加密（E2EE）尚未排期。Silero VAD 和项目许可证仍待决定。

### 独立可选扩展 · TeamSpeak 3 双向桥接（方案 B）

**已确认方案并合并到 `main`（发布 tag `666c154`）；已落地虚拟成员登记、双向名册同步、1+1/2+2 与逐频道音频、多频道树/成员路由（ServerQuery，公开频道同步、密码频道保守屏蔽）、真实 QuietZone 浏览器的 P2P 与逐人静音/音量验收，以及可选 `ts3` Compose profile 与 linux/amd64 bridge 镜像构建；正式服务器先备份后完成联合实测，并按用户要求保留为多频道测试部署（`ts3-channels-8a3ca49` bridge，备份 `before-ts3-channels.4uRDV9`）。浏览器自动化已验证强制停桥后的 P2P 通话保持、租约清理与重启恢复（含 TS3 反洪泛退避与 ghost identity 等待）。默认关闭；部署教程为正式 Docker Compose + 已发布镜像流程，main 容器工作流已发布 `quietzone` 与 `quietzone-ts3-bridge` 的 `sha-666c154…`/`latest`，正式测试实例已切换到官方不可变 tag；TS3 工作流会在 main push 与相关 PR 上运行。后续 `e26f758` 新增登录 Cookie 持久化并发布/部署为 `sha-e26f758…`；后续 `c2577e4` 增加默认勾选的 30 天记住登录并发布/部署为 `sha-c2577e4…`；后续 `7668b06` 增加管理员语音连接直连诊断并发布/部署为 `sha-7668b06…`；后续 `322c934` 增加 SFU 转发诊断、`a0686f5` 让纯 SFU 连线默认显示，并发布/部署为 `sha-a0686f5…`；后续 `e1014de` 增加 SFU 回退时的 P2P 失败诊断并发布/部署为 `sha-e1014de…`；后续 `1845320` 修复多标签页共享登录导致旧标签语音必须刷新的问题（自动接管/待命、重连与解除闭麦提示）并发布/部署为 `sha-1845320…`，同代码文档提交 `70fecd4` 的 CI 全绿。2026-12-30 已补齐正常 SIGTERM、TS3 重启、LiveKit 断连、bridge token 轮换故障矩阵（自动化 + 正式环境）并修复 TS3/LiveKit 重连与 web→TS3 音频恢复；详见 PROGRESS.md。** 不改变主线顺序。调研记录与首阶段架构见 [docs/ts3-bridge/README.md](docs/ts3-bridge/README.md)。计划通过 Compose 按需启用官方 TS3 Server 和桥接服务。网页用户继续登录 QuietZone，TS3 用户用原版客户端连接官方服务端，无需插件。关闭扩展时保持原有部署和端口，桥接故障不得中断网页用户之间的通话。

正式服务器第一次实测前已备份到 `/opt/quietzone/backups/before-ts3-profile.lMQgJT`，测试后曾恢复原配置；随后备份到 `before-ts3-live.zsJ1bH` 并保留 `ts3-live-6805987` 测试部署；多频道测试部署前备份到 `/opt/quietzone/backups/before-ts3-channels.4uRDV9`；正式发布切换前备份到 `/opt/quietzone/backups/before-ts3-release.oSYkqj`；故障矩阵发布前再次备份到 `/opt/quietzone/backups/before-ts3-fault-deploy.X7LMX7`（SQLite integrity ok，SHA256SUMS 全通过）。当前正式测试实例的 `lab` 与 `ts3-bridge` 均为官方发布 tag `sha-1845320badc502b4d4fbce13363dc3dfdf6a02c6`（2026-12-31 多标签页语音接管发布；切换前备份 `before-multitab-voice-release.kjgyow`），`sfu`/`stun` 未重建（容器 ID 未变）；`ts3` 随各次发布重建过。同代码文档提交 `70fecd4` 已由 CI 重新构建发布 `sha-70fecd4…`（未重复部署，代码与 `1845320` 相同）。故障矩阵期间已轮换正式 `.env` 的 `QZ_TS3_TOKEN`（新值只在正式 `.env`，旧值保留在备份中），并完成全四场景验证。如需回到多标签页修复发布前用 `before-multitab-voice-release.kjgyow`；更早备份 `before-p2p-failure-release.kiOcW7`、`before-sfu-visible-release.zY6RLn`、`before-sfu-diagnostics-release.ez3M66`、`before-voice-diagnostics-release.AdYf77`、`before-remember-login-release.Outd7L`、`before-login-cookie-release.YTDsYV`、`before-ts3-fault-deploy.X7LMX7`、`before-ts3-release.oSYkqj`、`before-ts3-live.zsJ1bH` 保留；取消扩展用 `before-ts3-profile.lMQgJT`。ServerQuery 密码只存正式 `.env` 的 `QZ_TS3_QUERY_PASSWORD`，改 TS3 serveradmin 密码须同步并重启 ts3/bridge。每名网页用户在 TS3 侧拥有独立身份和连接，每名 TS3 用户在 QuietZone 侧映射为独立成员和 LiveKit 参与者。保留每位发言者的独立音轨，禁止将多人混成一个机器人输出。按来源过滤已转发的音频，防止回声和重复播放。用稳定身份关联音量偏好，避免同名用户或重连后复用的临时编号导致设置串用。

**首轮验收**使用同一频道的网页用户 A、B 和 TS3 用户 C、D。

| 验收项 | 通过条件 |
| --- | --- |
| 双端独立显示 | 两端均列出四名成员，每人只出现一次。同时发言可区分，退出后对应成员消失，重连不重复。 |
| 单独静音 | A 在网页右键静音 C，仍能听到 B、D。C 在 TS3 静音 B，仍能听到 A、D。两项操作都只影响操作者本人，解除静音恢复原音量。 |
| 独立音量 | A 分别调整 C、D，C 用 TS3 原生控件分别调整 A、B。每次仅目标成员在本机的播放音量变化，其他听众不受影响。 |
| 通话与故障隔离 | 双向通话无回声、无重复播放。网页降噪后的声音能传到 TS3。停掉桥接后 A、B 仍能通话，原有 P2P 和 SFU 路径可用。 |

先核查官方授权、第三方客户端库兼容性、同一网关多身份并发和槽位占用。单频道原型通过后再评估频道树、密码、管理权限与文字消息同步。跨频道转发前必须验证双方入会权限和换频道后的音频隔离。

## 部署与分支

Go 服务和 Vue 频道树是唯一应用入口。frontend/room.css 仍由 tree.ts 引用。保留 /lab/ 和 /probe-page。

- Dockerfile 的 Node 阶段编译 frontend/tree.ts 和 Tree.vue，Go 阶段交叉编译 cmd/quietzone。最终镜像从 scratch 启动 /quietzone -container，使用文件系统中的前端和 AI 资源。模型由 prepare.sh 在 CI 中构建，手动构建先按 README 准备资源。
- 部署服务为 lab、sfu、stun（host 网络）。tls/ 保存证书，data/ 保存 SQLite，runtime/ 共享 public-ip；.env 与运行时数据不提交。已有独立部署须自行确认数据库路径后停服备份导入，不要盲目替换。
- cmd/quietzone/deploy.go 管理启动模式、证书、诊断和安全响应头。无 -container 的开发入口只监听本机。代理必须保留原 Host 并支持 WebSocket。/rtc 和 /api/direct 经过 Go 会话验证，不允许反代绕过 Go。
- 主分支发布 latest、sha-完整提交号；dev 分支推送发布 dev；v 标签发布同名镜像。应用镜像与测试服实际版本分别确认。测试方法见 README，进度以 PROGRESS.md 顶部为准。
- 正式服务器已使用根目录 `compose.yaml` + `.env` 单文件部署，保留原有固定地址、端口、证书与数据；`QZ_PIN` 可为空（留空时访客无需口令），`QZ_ADMIN` 与 `QZ_SECRET` 必填。受限网络下 Docker 的 `registry-mirrors` 只加速 Docker Hub，不代理 GHCR；可先从 `ghcr.nju.edu.cn` 拉取同名 tag，再 `docker tag` 为 `ghcr.io/...` 供 Compose 使用。

## 第二阶段 · 频道密码（2026-12-22 实现，2026-12-23 已发布）

- 登录仍只校验服务器口令，进入公开的默认大厅（ID 1）。管理员在频道详情或右键菜单设独立密码、取消密码或继承父频道。子频道默认独立，音质继承与密码继承互不影响。继承频道换父级时跟随新父级，移到顶级前须取消继承。
- 管理员 POST /api/channel-password，参数 channel、action（set / inherit / clear），set 另传 password。频道树只新增 locked 和 passwordInherited 两个公开标记。双击先尝试 /api/switch，403 后弹窗，再提交 password 与可选 remember。管理员可直接进入和移动成员，移动不签发授权。改密保留当前通话，离开后再次进入须重新验证。
- SQLite 新增 channel_access 与 channel_grants，不重建 channel_order。密码用 PBKDF2-HMAC-SHA256（60 万次，随机盐），长期授权用 192 位随机令牌，数据库只存 SHA-256 摘要。Secure、HttpOnly、SameSite=Strict Cookie 限 /api/switch，有效期 180 天。同一密码来源共用授权，改密或清除密码在同一事务内撤销该来源授权。共享设备勿勾选记住。Pref 仅用于偏好。
- 密码计算在应用锁外运行，结束后复核会话、频道及密码来源。密码尝试在应用锁内按客户端地址计数，重新加入或换会话不清零，成功验证也不清零；一分钟窗口最多五次。IPv4 按单地址、IPv6 按 /64 归并。默认只信直连地址；反代部署须在 QUIETZONE_TRUSTED_PROXIES 指定可信代理地址或 CIDR，服务端仅对可信代理解析 X-Forwarded-For，并从右向左取首个不可信地址。全进程最多同时计算两次。升级前备份 SQLite。回退到旧应用会忽略频道密码，不能依赖旧版继续保护频道。

## 第一阶段实现说明 · 2026-12-14

登录后使用 /api/events，首帧携带会话令牌。cmd/quietzone/chat.go 在应用锁内按顺序推送状态和同频道消息。每个在线连接仅有有界发送队列，慢连接溢出断开。12 秒心跳，45 秒会话过期。HTTP 保留初始快照、管理操作和语音授权。revision 防止旧响应覆盖新状态，epoch 区分离开后重进同一频道。更新成员状态时记得调用 notify。语音传输仍为 LiveKit 和可选直连。

图片策略由管理员通过 /api/images 修改，SQLite chat_settings 只保存全局开关。frontend/chat.ts 负责浏览器图片转换，Tree.vue 只在内存保留消息。严禁把正文、图片、首帧令牌写入日志或存储。

## 登录 Cookie 与 30 天记住登录 · 2026-12-30

- `/api/join` 返回 JSON token 的同时设置 `qz_session` 会话 Cookie：`HttpOnly`、`SameSite=Strict`、`Path=/`；在 HTTPS 直连或可信反向代理 `X-Forwarded-Proto: https` 时带 `Secure`，无 `Max-Age`（浏览器会话 Cookie）。Cookie 只存随机令牌，不存口令。
- 登录表单新增默认勾选的「在此浏览器保持登录 30 天」。勾选时 `/api/join` 另设 `qz_remember`：HttpOnly、SameSite=Strict、Path=/、HTTPS 下 Secure、Max-Age 30 天；SQLite `login_tokens` 只保存随机令牌的 SHA-256 摘要及 member_id/name/admin/pref/credential/expires。未勾选不设置并清除旧持久登录及数据库记录。
- 无有效内存会话的 `/api/tree` 会验证 `qz_remember`：有效则复用同 member ID 的在线会话，或新建同 ID/角色/偏好会话并签发新的 `qz_session`；因此关闭浏览器、45 秒内存会话过期或 QuietZone 重启后，30 天内重新打开页面会自动恢复同一成员和权限（30 天从登录时固定计算，重新加入可续期）。事件的 4001 过期路径刷新并重连；`/api/leave` 撤销会话、`login_tokens` 记录并清除两个 Cookie。修改 `QZ_ADMIN`/`QZ_PIN` 会使绑定旧凭据的持久登录失效。
- REST（`/api/*`）、`/api/events` 与 `/api/direct` 接受 Cookie 鉴权；`Authorization: Bearer` 仍优先，兼容旧客户端。事件 WebSocket 首帧发送空 token 时回退 Cookie；同会话被新 WebSocket 接管时旧连接收到关闭码 4002。
- `frontend/Tree.vue`：`refresh()` 通过 Cookie 返回的 `self` 恢复登录；首次挂载发现会话后连接事件；`pagehide` 只断开语音/事件，不再调用 `/api/leave`；4001 过期后刷新并重连；显式「退出」仍调用 `/api/leave` 撤销会话并由服务端清除两个 Cookie。刷新强制重新连接 WebSocket，聊天记录仍不保留。
- 多标签页（2026-12-31）：localStorage 租约（`quietzone.tabLeader`，心跳 2s、9s 过期）+ BroadcastChannel 协调；前台/获焦/点击的标签自动接管事件与语音，原标签进入待命（页脚「此页待命」、聊天区提示与「在此页继续」按钮）；待命页不持有 WS/语音；pagehide 释放租约，pageshow（bfcache）刷新后重新申领；占用页关闭后可见待命页自动接管；4002 仅作兜底并转为待命，不再提示刷新。详见本节后文「多标签页接管与语音恢复」。
- 限制：同一浏览器多标签页共享登录且同一时刻只有一个标签持有事件/语音；30 天持久登录是管理员/访客口令级别的凭据，共享浏览器请取消勾选。bfcache 与 LiveKit 非主动断线重试未做专门故障注入，真实设备听感仍未验证。
- 本地验证：`go vet ./...`、`go test ./...`、`npm ci`、`npm run build`、`tests/check.sh`、`tests/channels.mjs`、`npm test --prefix bridge/ts3` 全部通过。`session_cookie_test.go` 覆盖会话恢复、退出/失效清除、45 秒过期、Bearer 优先、纯 HTTP 与代理 Secure、直连信令 Cookie；`session_remember_test.go` 覆盖 30 天 Cookie 属性、关闭会话/服务重启后恢复同成员/偏好/权限、退出清除、凭据轮换失效、取消勾选清除和过期拒绝。`tests/channels.mjs` 增加默认勾选断言、`qz_remember` 属性、清除会话 Cookie 后用持久登录恢复同成员及退出同时清除两个 Cookie。
- 发布与正式验证（commit `c2577e4`）：main 容器 run [52664605852](https://github.com/avsba001/QuietZone/actions/runs/52664605852)、TS3 run [52664605904](https://github.com/avsba001/QuietZone/actions/runs/52664605904) 成功；`sha-c2577e4ed3a2eec7ef4744a1b937991eb3c2bcdd` 镜像已发布（quietzone `sha256:72230d…`、bridge `sha256:8dfe9e…`）并部署到正式测试实例，切换前备份 `/opt/quietzone/backups/before-remember-login-release.Outd7L`。正式 HTTPS 验证登录默认勾选、`qz_remember` 的 HttpOnly/Secure/SameSite=Strict/Path=/ 和 30 天有效期；关闭页面等待 47 秒让内存会话过期后重新打开，恢复同一管理员成员（`admin:true`）与偏好并签发新 `qz_session`，Cookie 鉴权聊天正常；退出后两个 Cookie 均清除；测试后成员 0、5 服务 running、`check.sh` 通过、备份校验通过。

## 多标签页接管与语音恢复 · 2026-12-31

- 现象与排查：用户反馈语音有时被禁用、必须刷新浏览器；管理员曾多次强制闭麦/解除试图恢复。正式 SFU 日志与浏览器复现确认：①同一浏览器两个标签页共享 30 天登录，后连接标签接管事件 WebSocket，旧标签收到 4002 后挂断语音并停在“未连接语音”，必须刷新；②管理员解除闭麦后按设计保持手动静音（按钮「取消静音」），点击即可恢复，连续 3 次实测正常；③日志另见一次 Edge 118 被服务端移除后未自动重连。多标签页是稳定复现、确实必须刷新才能恢复的路径。
- 修复（commit `1845320`）：`frontend/Tree.vue` 用 localStorage 租约 + BroadcastChannel 协调标签页，只有当前标签持有事件 WS 与语音。新标签/切回/点击的标签自动接管（原标签 hangup 并待命）；待命页显示页脚状态、聊天提示与「在此页继续」按钮，不重复占用成员。`pagehide` 释放租约、`pageshow` 刷新后重新申领；占用页关闭后可见待命页自动接管。`voicePaused` 区分主动断开；LiveKit 非主动断开后延迟 1.5s 重试一次；标签恢复可见时重连事件、语音与 AudioContext。4002 仅作兜底，转为待命。
- 管理员解除闭麦后页脚显示「管理员已解除闭麦，请点击『取消静音』恢复发言」；取消静音/再次闭麦/退出时清除。保持原有防误开麦策略，不自动开麦。
- 验证：本地 `npm run build`、`go test ./...`、`tests/channels.mjs`（新增同 context 多标签页：tab2 打开接管、切回旧页、关闭占用页自动接管、成员不重复）通过。容器 CI run [52992050200](https://github.com/avsba001/QuietZone/actions/runs/52992050200) 成功（含 `tests/media.mjs`）；TS3 工作流 run [52992050124](https://github.com/avsba001/QuietZone/actions/runs/52992050124) 的 `ts3-ui` 因 TS3 反洪泛 3329 失败，其余 9 job 通过。文档提交 `70fecd4`（同代码）触发重跑：容器 run [52993885178](https://github.com/avsba001/QuietZone/actions/runs/52993885178)（test/channels/publish）与 TS3 run [52993885223](https://github.com/avsba001/QuietZone/actions/runs/52993885223)（10/10）全部成功，确认上次为 TS3 环境偶发反洪泛。
- 正式环境验证（`sha-1845320badc502b4d4fbce13363dc3dfdf6a02c6`，备份 `/opt/quietzone/backups/before-multitab-voice-release.kjgyow`）：同浏览器双标签管理员：标签1已连接语音 → 标签2自动恢复并接管、标签1待命、成员数仍 1 → 切回标签1无需刷新恢复语音、标签2待命 → 标签2占用时关闭，标签1自动恢复语音，全程成员数 1，PASSED。重跑 3 轮强制闭麦/解除：解除后页脚提示取消静音，点击后立即恢复。测试后 5 服务 running、成员 0、`check.sh` 退出 0、备份校验通过；bridge 启动日志两次 `1541` 后恢复，smoke 通过。
- 未验证/边界：bfcache `pageshow` 恢复、LiveKit 非主动断线的 1.5s 重试只有构建与代码路径验证，未做专门故障注入；真实耳机听感仍未验证；TS3 工作流重跑已通过。


## 加入与语音连接 · 2026-12-14

前端和 /api/join 都要求非空昵称。语音服务可用时，首次登录及频道 ID 改变自动连接，保留静音和管理员闭麦。主动断开后，同频道状态更新与设置修改不恢复连接。tests/media.mjs 的管理员测试路径同时检查首次自动连接及断开后换频道自动连接。

## 发言控制已实现 · 2026-12-13

Tree.vue 管理输入模式和成员音量。frontend/voice.ts 将普通或 AI 输出送入 lab/voice-gate.js，处理后同轨发布 SFU 和直连。默认自由麦，检测模式按音量开关，不做语义识别。远端绿灯使用播放增益之前的电平。浏览器 128 位随机偏好 ID 随加入上报，仅登录成员可见，不能用于鉴权。同浏览器多标签共享偏好。

POST /api/moderate 限管理员，mute / release 均撤销旧连接、递增语音版本和闭麦版本。客户端即使漏掉中间状态也要保持静音。只听凭证不可发布，闭麦时拒绝 P2P。限制按会话，非永久封禁。新增检查见 tests/channels.mjs 和 moderate_test.go。下一步用真实 LiveKit 和两台设备验证两种路径中途闭麦、恢复与音量切换。

## 需求记录与待开发项目

以下是小范围私有部署的目标，勿将计划写成已实现。

1. 口令可选、输入昵称即可加入。用户已取消正式账号与身份密钥方案。随机 UUID 只用于偏好识别，不能授予身份权限。浏览器保存自定义头像，服务端限会话缓存，独立成员音量与静音偏好本地记忆。
2. 频道树保留名称与成员可见性。无密码直接进，有密码显示锁，双击弹框。支持长期记住授权、密码变更失效、子频道可选继承且默认独立。管理员可移人入密码频道、强制闭麦。解除限制后用户主动开麦。普通成员不能创建临时频道。
3. 图文实时转发已实现，详见第一阶段。
4. 自由麦和语音检测，取消 PTT。增加实时 dBFS 音量条和可拖动触发阈值、延迟与回差。暂不做环境噪声自动校准。默认自由麦，Silero VAD 待定。音频开启和采集需尊重手动与管理员静音。
5. 全服 10 人，PC 每人最多 8 条直连，手机仅 SFU 普通通话。用户或管理员禁用即禁止 P2P，提醒公网 IP 暴露。另测 UDP QoS、强制 TCP、TURN/TLS、WebRTC Protect 提示、弱网劣化与冷却。关闭 P2P 不保证只走 TCP。不使用 WebSocket 语音。
6. 通话内目前单线程，WASM 多线程与 WebGPU 仅在实验室。保留上游采样路径，见 SOURCES.md。后续验证长时间稳定性、真实设备听感。接收端降噪、屏幕与音乐共享预留。AFK、可选 E2EE 仍待实现；成员进出中文语音提示已实现，仅在当前频道通过浏览器 TTS 播报。项目许可待定。

## 降噪资源缓存

切换模型或 WebGPU 初始化回退仍会重建 Worker 和推理会话，不保留模型状态。`/lab/` 的 ONNX 与 WASM 使用浏览器私有 HTTP 缓存及基于内容的 SHA-256 ETag；内容不变时返回无响应体的 304，内容变化时返回新文件。HTML、脚本、信令与音频数据的缓存策略不变。若反代改写 Cache-Control 或移除 ETag，需按进度文档检查浏览器网络记录。

部署管理员可在部署目录 `.env` 中分别设置 `RNNOISE_MODEL_URL`、`GTCRN_MODEL_URL`、`DPDFNET_MODEL_URL`。服务端提供无缓存的来源清单，CDN 源仅加入降噪 Worker 的 `connect-src`。浏览器直连 HTTPS CDN，拒绝重定向，以镜像内对应文件的 SHA-256 为准；留空走同源，不做失败回退。不要把运行库或通话音频迁到此下载路径。配置与 CORS 要求见 README。

## 语音链路与验收

- 频道音质由 cmd/quietzone/audio.go 和 SQLite channel_audio 管理。修改后保留静音状态重连。FEC 与带宽自适应由 WebRTC 协商。
- 通话降噪在浏览器执行，SFU 和 P2P 共用处理后的音轨。音乐模式绕过降噪。管理端强制闭麦时撤销直连。
- 换频道、移人、退出或会话过期时，Go 调用 LiveKit RemoveParticipant，失败有限重试。反代须将 /rtc 和 /rtc/ 交给 Go 校验身份，LiveKit 管理 API 仅供后端访问。
- 仍需跨网络双设备验证收音、静音恢复、模型听感、长时稳定性与 ICE 路径。