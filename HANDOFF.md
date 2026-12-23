# QuietZone 开发交接

## 动态公网 IPv4 与免 Git 部署（PR #11 已合并）

独立使用 deploy/compose.yaml，人工与 AI 说明见 deploy/README.md 和 deploy/AI-DEPLOY.md。仓库部署用 start.sh 和根目录 compose.yaml。两种方式可手动指定 PUBLIC_IP 或设置 auto。自动模式需要配套新版应用镜像。公网 IP 和域名不参与用户认证。

应用的 cmd/quietzone/public_ip.go 通过三个 IPv4 HTTPS 来源取多数结果。每 5 分钟探测，失败保留缓存，冷启动无缓存时每 30 秒重试。runtime/public-ip 是单独共享的地址文件，sfu 只读。deploy/sfu-entrypoint.sh 通过 --node-ip 把有效地址交给 LiveKit，变化时重启中继进程。修改脚本须同步独立 Compose 中转义过的内嵌脚本，并跑 tests/compose-standalone.sh。DOMAIN 为已有域名，DNS 更新交给外部 DDNS。

## 部署端口（PR #11 已合并）

新装可单独使用 deploy/compose.yaml 和本地 .env，详见 deploy/README.md。默认 profile 通过 extends 选择 SELF_SIGNED=true 或 false，运行 lab、sfu、stun 三个服务；STUN 由内置 coturn 提供，`STUN=local` 按当前公网 IPv4 生成地址，默认 UDP 3478。旧仓库部署与免 Git 部署配置独立。start.sh 也支持 SELF_SIGNED，省略时保留已有模式。start.sh 通过 WEB_PORT、MEDIA_TCP_PORT、MEDIA_UDP_PORT 指定本机端口，未指定沿用已有配置。详见 README 的 NAT 示例。媒体端口变化时通过 private/.recreate-sfu 标记重建，失败后下次启动重试。不得将 private 下的配置或标记提交到仓库。

## 成员进出中文语音提示

`frontend/notify.ts` 定义 `VoiceAnnouncements`，根据 `/api/events` 的成员快照差异，用 `speechSynthesis`（`zh-CN`）播报当前频道内其他成员的进入和离开。只在当前频道内提示；自己的加入、切换频道以及首次基线不播报；`closeEvents` 时重置基线，避免重连快照批量播报。不依赖服务端事件类型。

`speakChinese` 使用模块内先进先出队列，上一条 utterance 的 `end`/`error` 事件触发后才播下一条，不调用 `speechSynthesis.cancel()`，避免连续提示互相打断。

设置弹层中的「成员进出时语音播报」保存在 `quietzone.settings.v1` 的 `announce` 字段，默认开启。用户点击加入时预热语音引擎；环境不支持 TTS 时静默降级。测试替身下的断言和待验证项见 PROGRESS.md。

## 管理员语音连接和网页标题

`frontend/VoiceLinks.vue` 显示管理员所选频道的成员连接。`/api/voice-links` 接收浏览器自己的接收方向、路径和声音检测结果，按频道和入房版本校验。只有管理员收到汇总。报告保存在会话内，超过八秒不展示。状态用于排查通话，听感仍需真人验证。

管理员在「设置 → 网页标签标题」保存全站标题。`/api/site-title` 写入 SQLite 的 `site_settings`，设置通过频道快照同步。默认值为 `quietzone 频道树`，清空保存恢复默认。

## 阶段性开发顺序

**第一阶段与第二阶段已发布，第三阶段成员本地静音已合并，其余未完成项暂缓。下一阶段为网络诊断与弱网优化。** 交接时更新下表状态，测试结果、未验证项和提交记录写入 [PROGRESS.md](PROGRESS.md)。

| 阶段 | 状态 | 开发范围与验收重点 |
| --- | --- | --- |
| 一 · 实时通信 | 已发布 [6d68d68](https://github.com/avsba001/QuietZone/commit/6d68d687fbf960d6ed873a2af95e6a1bc1236025) | WebSocket 推送频道和成员状态，转发同频道文字和图片。服务端不保留历史，断线不补发。支持全服图片开关和浏览器消息条数设置。 |
| 二 · 频道密码 | 已发布 [27dd091](https://github.com/avsba001/QuietZone/commit/27dd0919cc6c53a150863898c76e3f47ffe9f02e) | 频道密码可选，名称和成员始终可见。无密码直接进入，有密码显示锁，双击提示输入。浏览器可长期记住授权，改密后旧授权失效。子频道默认独立，可选继承。管理员可免密移动成员。 |
| 三 · 成员与提示音 | 部分完成（本地静音 PR #8） | 右键成员或打开成员详情可切换本地静音，解除后恢复该成员原音量；现有中文进出播报保持不变。暂缓自定义头像（浏览器保存、服务端仅会话缓存）、其余提示音样式及其他剩余项。 |
| 四 · 网络诊断与弱网优化 | 已有基础回退，待完善 | 在主界面检测 WebRTC 异常并提示排查 WebRTC Protect。验证强制 TCP、TURN/TLS、UDP 限速和弱网下的回退与恢复冷却。 |
| 五 · 扩展功能 | 预留 | 接收端降噪、屏幕共享、音乐共享。具体实现顺序待定。 |
| 六 · 通话降噪加速 | 实验室已有，待接入正式通话 | 在 PC 通话中接入 WASM 多线程和 WebGPU。沿用上游采样路径，验证不支持加速时的回退、长时间负载和听感。手机保持普通语音。 |

AFK、可选端到端加密（E2EE）尚未排期。Silero VAD 和项目许可证仍待决定。

## 部署与分支 · 2026-12-13

Go 服务和 Vue 频道树是唯一应用入口。旧 Node 05a 单房间原型已从主分支清理，可从 Git 历史找回。frontend/room.css 仍由 tree.ts 引用。保留 /lab/ 和 /probe-page。旧版本部署记录详见 PROGRESS.md。

- Dockerfile 的 Node 阶段编译 frontend/tree.ts 和 Tree.vue，Go 阶段交叉编译 cmd/quietzone。最终镜像从 scratch 启动 /quietzone -container，使用文件系统中的前端和 AI 资源。模型由 prepare.sh 在 CI 中构建，手动构建先按 README 准备资源。
- Linux 双容器服务名继续用 lab、sfu。private/lab.env 的 ADMIN、PIN、STUN、SECRET 兼容旧版。tls/ 保留证书；新 data/ 保存 SQLite。已有独立部署须自行确认数据库路径后停服备份导入，不要盲目替换。外部 LiveKit 配置用 QUIETZONE_LIVEKIT_URL、LIVEKIT_API_KEY、LIVEKIT_API_SECRET 覆盖默认值。
- cmd/quietzone/deploy.go 管理启动模式、证书、诊断和安全响应头。无 -container 的开发入口只监听本机。代理必须保留原 Host 并支持 WebSocket。/rtc 和 /api/direct 经过 Go 会话验证，不允许反代绕过 Go。
- 主分支发布 latest、sha-完整提交号；dev 分支推送发布 dev；v 标签发布同名镜像。应用镜像与测试服实际版本分别确认。测试方法见 README，进度以 PROGRESS.md 顶部为准。

## 第二阶段 · 频道密码（2026-12-22 实现，2026-12-23 已发布）

- 登录仍只校验服务器口令，进入公开的默认大厅（ID 1）。管理员在频道详情或右键菜单设独立密码、取消密码或继承父频道。子频道默认独立，音质继承与密码继承互不影响。继承频道换父级时跟随新父级，移到顶级前须取消继承。
- 管理员 POST /api/channel-password，参数 channel、action（set / inherit / clear），set 另传 password。频道树只新增 locked 和 passwordInherited 两个公开标记。双击先尝试 /api/switch，403 后弹窗，再提交 password 与可选 remember。管理员可直接进入和移动成员，移动不签发授权。改密保留当前通话，离开后再次进入须重新验证。
- SQLite 新增 channel_access 与 channel_grants，不重建 channel_order。密码用 PBKDF2-HMAC-SHA256（60 万次，随机盐），长期授权用 192 位随机令牌，数据库只存 SHA-256 摘要。Secure、HttpOnly、SameSite=Strict Cookie 限 /api/switch，有效期 180 天。同一密码来源共用授权，改密或清除密码在同一事务内撤销该来源授权。共享设备勿勾选记住。Pref 仅用于偏好。
- 密码计算在应用锁外运行，结束后复核会话、频道及密码来源。密码尝试在应用锁内按客户端地址计数，重新加入或换会话不清零，成功验证也不清零；一分钟窗口最多五次。IPv4 按单地址、IPv6 按 /64 归并。默认只信直连地址；反代部署须在 QUIETZONE_TRUSTED_PROXIES 指定可信代理地址或 CIDR，服务端仅对可信代理解析 X-Forwarded-For，并从右向左取首个不可信地址。全进程最多同时计算两次。升级前备份 SQLite。回退到旧应用会忽略频道密码，不能依赖旧版继续保护频道。

## 第一阶段实现说明 · 2026-12-14

登录后使用 /api/events，首帧携带会话令牌。cmd/quietzone/chat.go 在应用锁内按顺序推送状态和同频道消息。每个在线连接仅有有界发送队列，慢连接溢出断开。12 秒心跳，45 秒会话过期。HTTP 保留初始快照、管理操作和语音授权。revision 防止旧响应覆盖新状态，epoch 区分离开后重进同一频道。更新成员状态时记得调用 notify。语音传输仍为 LiveKit 和可选直连。

图片策略由管理员通过 /api/images 修改，SQLite chat_settings 只保存全局开关。frontend/chat.ts 负责浏览器图片转换，Tree.vue 只在内存保留消息。严禁把正文、图片、首帧令牌写入日志或存储。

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

部署管理员可在 `private/lab.env` 分别设置 `RNNOISE_MODEL_URL`、`GTCRN_MODEL_URL`、`DPDFNET_MODEL_URL`。服务端提供无缓存的来源清单，CDN 源仅加入降噪 Worker 的 `connect-src`。浏览器直连 HTTPS CDN，拒绝重定向，以镜像内对应文件的 SHA-256 为准；留空走同源，不做失败回退。不要把运行库或通话音频迁到此下载路径。配置与 CORS 要求见 README。

## 迁移前 Go 独立测试服记录 · 2026-12-13

- 独立测试服运行应用提交 `e6b4b94`；未替换正式环境。部署只重建 Go 应用，LiveKit 未重启，原有频道数据和证书保留。旧应用和前端文件已留回滚副本；使用环境现有配置，勿提交私有部署文件。
- 频道聊天在 `cmd/quietzone/chat.go` 和 `frontend/Tree.vue`。仅当前频道可读写，随频道状态约每 1.5 秒刷新；每频道内存保留最近 50 条，进程重启清空。管理员拖拽移人复用现有移人接口。
- 主动静音同步禁用共用发送轨并将门限输出置零，不改音量偏好。/api/events 同步会话 muted 标识，不能修改 forced。只在同频道且采集参数不变的管理权限切换时保留现有处理源，发布其克隆，断开或退出释放源；播放受限不再阻止静音。回声消除和自动增益可与 AI 同开；AI 与浏览器降噪不叠加。音乐模式绕过这些处理；手机和双声道仍不运行 AI。
- 下一步：用两个真实设备和不同网络验证双向收音、静音与恢复、各模型听感和长时稳定性，以及公网 ICE 路径。HTTPS 与本地合成麦克风测试不代表这些项目已验收。


通话 AI 首版：`frontend/denoise.ts` 复用 48 kHz AudioWorklet 与单线程 WASM Worker，输出一条音轨供 SFU 和 P2P 共用。桌面默认 DPDFNet，手机、音乐模式和双声道绕过。失败停止发布并提示静音，不回落到原始麦克风。Go 部署要随前端打包 `prepare.sh` 产出的模型和运行库，以及 `lab/audio.js`、`lab/engine.js`。下一步验证测试服资源与真实麦克风、长时负载和听感。

频道音质：Go 端 cmd/quietzone/audio.go、SQLite channel_audio、管理员 POST /api/audio，前端 AudioProfile.vue、profile.ts、Tree.vue 和 direct.ts。修改生效时保留静音重连。音乐模式后续应默认绕过 AI 降噪；FEC 与带宽自适应仍由 WebRTC 协商，未实现独立开关。

最新：Go 版已接入可选 P2P 与 SFU 回退。反代需转发 /api/direct 的 WebSocket Upgrade 并保留原始 Host。手机、禁用策略和关闭直连的客户端仅使用 SFU。管理员限制按会话生效。桌面每人最多 8 条；桌面首次使用默认开启，主动静音保留直连，管理员强制闭麦撤销直连。下一步跨网络验证、故障恢复冷却及通话降噪。

最新：Go 对切换、移人、退出和过期发起 LiveKit RemoveParticipant，并按频道及身份版本校验信令。入口 /rtc 和 /rtc/ 必须转给 Go 并支持 WebSocket 升级；LiveKit API 仅允许后端访问，禁止客户端直连绕过校验。清退失败有限重试，非强一致。下一步测公网媒体路径及异常恢复。
