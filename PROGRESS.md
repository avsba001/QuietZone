# 验证进度 · 2026-12-31

## 2026-12-31 · 多标签页自动接管、语音恢复与解除闭麦提示

- 用户反馈：语音时不时被禁用、必须刷新浏览器才能恢复；管理员曾 2–3 次强制闭麦并解除尝试恢复。
- 排查结论：
  - 正式 SFU 日志中 13:24 的连续 participant remove 对应管理员手动强制闭麦/解除；复现脚本连续 3 轮强制闭麦→解除，每次 guest 均保持「已连接语音」并可点击「取消静音」恢复发言，解除后保持手动静音是既有防误开麦设计（日志中 audio track 随后重新发布）。
  - 同浏览器双标签页稳定复现：标签1被标签2接管事件 WebSocket 后收到 4002，立即 `hangup()` 并显示“未连接语音 / 请刷新本页接管”，不刷新无法恢复——与“必须刷新”一致；共享 30 天登录后更常见。
  - 另见一次 Edge 118 成员被 SFU 服务端移除后未重连；本次增加非主动断线的自动重试与标签恢复处理。
- 代码改动（commit `1845320`，分支 `fix/multitab-voice`，已合并 main）：
  - `frontend/Tree.vue`：localStorage 租约 `quietzone.tabLeader`（每 1.5–2s 续租、9s 过期）+ BroadcastChannel/storage 事件协调标签页；仅 leader 持有 `/api/events` 与语音。新标签/获焦/可见/指针操作的标签自动 `takeOverTab()` 并连接事件与语音；原 leader 收到 claim 或租约失效后 `stepDownTab()`（hangup + closeEvents）进入待命，显示页脚「此页待命（另一个标签页使用中）」、聊天区提示与「在此页继续」按钮；待命页不连 WS/语音，不重复占用成员。
  - `pagehide` 释放租约并断开语音/事件；`pageshow`（persisted）刷新会话后重新申领；占用页关闭后，可见待命页在下一次 tick/释放消息后自动接管；4002 仅作协调失败兜底（先释放自己的旧租约并进入待命），不再要求刷新。
  - `voicePaused` 区分主动「断开语音」与自动恢复；LiveKit 非主动断线在 hangup 后延迟 1.5s 自动重试一次；标签恢复可见时重连事件/语音并恢复 AudioContext。
  - 管理员解除闭麦时页脚提示「管理员已解除闭麦，请点击『取消静音』恢复发言」；点取消静音、再次闭麦、退出时清除提示；保持原有不自动开麦策略。
  - `tests/channels.mjs`：admin/guest 改用显式 `browser.newContext()`；新增同 context 双标签页测试（新标签页自动登录并接管、旧页待命、切回旧页恢复、关闭占用页自动接管、成员数不重复、聊天仍经 Cookie 鉴权）。
- 本地验证：`npm run build`、`go test ./...`、`tests/channels.mjs` 通过（channels 全流程包含新多标签页测试）。
- CI：代码提交 `1845320` 的容器 run [52992050200](https://github.com/avsba001/QuietZone/actions/runs/52992050200) 成功（包含 `tests/media.mjs`）；TS3 工作流 run [52992050124](https://github.com/avsba001/QuietZone/actions/runs/52992050124) 中 `ts3-ui` 因 TS3 反洪泛 `3329` 失败（其余 9 job 通过）。随后文档提交 `70fecd4`（同代码）触发重跑：容器 run [52993885178](https://github.com/avsba001/QuietZone/actions/runs/52993885178) 的 test/channels/publish 与 TS3 工作流 run [52993885223](https://github.com/avsba001/QuietZone/actions/runs/52993885223) 10/10 job 全部成功，确认上次为 TS3 环境偶发反洪泛；`sha-70fecd4…` 镜像已发布（quietzone `sha256:d0cd0202…`、bridge `sha256:26184801…`），代码与 `1845320` 相同，正式实例保留在 `1845320` 未重复重建。
- 正式发布：镜像 `sha-1845320badc502b4d4fbce13363dc3dfdf6a02c6` 已发布（quietzone digest `sha256:53ea724a3a1306b12df2ea49226386046065a65232395481f10a9879f5348624`，bridge digest `sha256:ac233b0355960fb7c8d4004c7c8577182ba41d04a1fedfae38e31835baa9405c`），通过镜像源拉取并核对 digest 后部署；部署前备份 `/opt/quietzone/backups/before-multitab-voice-release.kjgyow`（SQLite integrity ok，SHA256SUMS 通过）；sfu/stun 容器未替换。
- 正式环境验证（headless Chromium，fake mic，真实 LiveKit/SFU）：
  - 同浏览器双标签页：tab1 连接语音 → tab2 自动恢复登录并接管语音、tab1 显示「此页待命」及「在此页继续」、成员数仍 1 → 切回 tab1 后无需刷新恢复语音、tab2 待命 → tab2 占用时关闭，tab1 自动恢复语音，成员数始终 1。PASSED。
  - 重跑 3 轮管理员强制闭麦/解除：每轮解除后页脚出现「管理员已解除闭麦，请点击『取消静音』恢复发言」，点击取消静音立即恢复；PASSED。
  - 测试后 5 服务 running、成员 0、`check.sh` 退出 0、备份校验通过；bridge 启动日志出现两次 `invalid parameter size (code 1541)` 后自动恢复，smoke 四个频道映射正常。
- 未验证/边界：bfcache `pageshow` 恢复与 LiveKit 非主动断线 1.5s 重试只经过代码/构建验证，未做专门故障注入；真实耳机听感未验证；多标签页同一时刻仅一个标签持有事件/语音。若用户仍遇到语音禁用，需要查看页脚是“待命”、需点击「取消静音」、还是麦克风权限/设备错误。TS3 工作流已重跑并全部通过。

## 2026-12-31 · SFU 回退时显示 P2P 直连失败诊断

- 需求补充：SFU 转发的连线补上 P2P 直连失败的诊断信息。
- 实现（commit `e1014de`，分支 `feat/p2p-failure-diagnostics`，已合并 main）：
  - `direct.ts` 记录每次直连尝试：开始时间、本地已收集候选类型、远端候选数量、STUN/TURN 候选错误码/次数；把超时拆为 `timeout`，并把 ICE/连接/候选收集/信令状态、SDP 协商失败、播放失败、发送初始化失败、音轨结束/静音、连接关闭、对端关闭等作为失败原因。失败时最多等待 500ms 取 `getStats()`，选优先级最高的候选对（failed > in-progress > waiting > frozen > succeeded）记录候选对类型与状态及候选对数量。只采集类型/状态/计数，不保存 IP、端口、STUN/TURN URL 或错误文本。
  - `Tree.vue` 为 SFU 方向附带本端 `p2p` 结果：有失败记录用失败快照；否则按本端状态给出未尝试原因（`disabled-local`、`mobile`、`blocked`、`forced`、`inactive`、`not-attempted`）。直连成功后清除失败记录。
  - 服务端 `linkP2P`/`cleanP2PFailure` 只允许 SFU 方向附带 p2p 结果，校验 state/reason 白名单、数值范围、ICE/连接/收集/信令/候选对状态枚举和候选类型；`/api/voice-links` 请求体上限从 4 KiB 提高到 32 KiB，避免多成员报告超限。
  - `VoiceLinks.vue` 在每个 SFU 方向显示「P2P 直连失败」或「P2P 未尝试」及摘要：原因、耗时、ICE/连接/收集状态、本地候选类型、远端候选数量、STUN/TURN 错误码、失败候选对类型/状态。P2P 直连方向不显示此块。
  - `link_report_test.go` 新增 `TestVoiceLinkP2PFailureSanitized`；`tests/media.mjs` 在直连断开回退 SFU 后断言两方向出现「P2P 直连失败」块。
- 本地验证：`go vet ./...`、`go test ./...`、`npm run build`、`tests/channels.mjs` 通过（本地 Windows `tests/media.mjs` 仍因 LiveKit Windows 基线音频超时未完成，容器 CI 已运行）。
- CI：main 容器 run [52886230510](https://github.com/avsba001/QuietZone/actions/runs/52886230510) 与 TS3 run [52886230449](https://github.com/avsba001/QuietZone/actions/runs/52886230449) 均成功。GHCR `sha-e1014de3646ed46b754bd16d7d9de30f56b5f705` 发布：`quietzone` digest `sha256:319d7669ff86e66e6eb56c5a6cacd804e36d7b3fa1e017bb962d4246f5563d41`，`quietzone-ts3-bridge` digest `sha256:c7756dabefcf0fe0b935169e6862f51473f19c54bd4d704a6dfa175000f6688a`。
- 正式测试实例：确认无在线成员后拉取并核对 digest；备份 `/opt/quietzone/backups/before-p2p-failure-release.kiOcW7`（SQLite integrity ok、SHA256SUMS 通过）；部署 `sha-e1014de…`，`lab`/`ts3-bridge` 重建，`sfu`/`stun` 容器 ID 未变。
- 正式 HTTPS 验证（fake mic）：
  - **强制关闭直连后回退 SFU**：点击 SFU 连线，两方向均出现「P2P 直连失败」；实测摘要为「对端关闭了直连尝试 · 0.1 秒 · ICE connected · 收集 complete · 本地候选 host/srflx · 远端候选 2 · 候选对 host↔host(waiting)」与「直连音轨结束 · 0.1 秒 · ICE closed · 收集 complete · 本地候选 host · 远端候选 3」；同时 SFU 指标仍显示（RTT 23/21 ms、抖动 4.0/3.0 ms、丢包 0.7%/0.0%、76/76 kbps，候选路径 `prflx ↔ host · TCP` / `srflx ↔ prflx · UDP`）。
  - **本端关闭 P2P 后纯 SFU**：两方向显示「P2P 未尝试 · 本端已关闭 P2P 直连」；SFU 指标正常。
  - **P2P 成功回归**：直连线诊断正常显示（RTT `<1`/`<1` ms、抖动 3.0/2.0 ms、丢包 0.0%、30/28 kbps、`host ↔ host · UDP`），且直连方向不出现 P2P 失败块。
  - 测试后：5 服务 running、QZ 成员 0、`check.sh` 退出 0、部署备份 SHA256SUMS 通过。
- 限制：P2P 失败诊断来自本端浏览器的尝试过程，只记录首个触发失败的原因；例如主动关闭连接会显示 `closed`/`track-ended`/`remote-closed`，不是网络根因；候选对统计以浏览器报告为准，可能没有失败候选对；无 IP/端口/服务器地址/错误文本，不能据此判断 NAT 类型或对端内网；纯 SFU 因本端或对端关闭 P2P 时只能显示未尝试或对端关闭；不保存历史。

## 2026-12-31 · SFU 转发链路诊断与纯 SFU 连线默认显示

- 需求补充：2 个经 SFU 转发的用户，在管理员「语音连接」界面点击连线也要看到诊断信息。
- 实现（commit `322c934`、`a0686f5`，分支 `feat/sfu-link-diagnostics`、`fix/sfu-links-visible`，均已合并 main）：
  - 新增 `frontend/link-stats.ts`，统一统计摘要：候选对选中项的 RTT/候选类型/协议、inbound-rtp 的抖动/丢包率/接收码率（按流保存上次字节数与时间）；`direct.ts` 改为复用它，P2P 行为不变。
  - 新增 `frontend/sfu-stats.ts`：每个接收端读取 LiveKit subscriber PC 的 `getStats()` 获取到 SFU 的 RTT 与候选路径，读取每个对端远端音轨的 `getRTCStatsReport()` 获取该方向抖动/丢包率/接收码率；逐对端输出，按音轨 sid 保存码率基线。明确这些是客户端↔SFU 两段链路的指标，不是端到端 A↔B 测量。
  - `Tree.vue` 对 `route:'sfu'` 附带 SFU 诊断；`VoiceLinks.vue` 在 P2P 显示「直连诊断」，SFU 显示「SFU 诊断」并注明 RTT/候选路径为接收端到 SFU；混合路径按方向显示。频道没有任何直连/混用连线时自动显示纯 SFU 连线；有直连时仍可勾选「显示全部 SFU」或点击成员查看。
  - 服务端 `link_report.go` 现在对 p2p 与 sfu 都保留清洗后的 `diag`，未解析路径（空 route）丢弃；范围/枚举校验不变。
  - `tests/media.mjs` 增加 SFU 回退后诊断卡断言；`link_report_test.go` 改为验证 SFU 诊断保留、未解析路径诊断清除；README 更新 P2P/SFU 诊断说明。
- 本地验证：`go test ./...`、`npm run build`、`tests/channels.mjs` 通过；本地 Windows `tests/media.mjs` 仍在基线音频断言超时（LiveKit Windows 环境），改由容器 CI 运行真实媒体测试。
- CI：`322c934` 容器 run [52882863352](https://github.com/avsba001/QuietZone/actions/runs/52882863352)、TS3 run [52882863241](https://github.com/avsba001/QuietZone/actions/runs/52882863241) 成功；`a0686f5` 容器 run [52884000204](https://github.com/avsba001/QuietZone/actions/runs/52884000204)、TS3 run [52884000233](https://github.com/avsba001/QuietZone/actions/runs/52884000233) 成功；两次容器 `test`/`channels`/`publish` 均成功。
- GHCR 镜像：`sha-322c9342934c8b69dd5f9de4feb04ed7a3bff46d`（quietzone `sha256:291b9b3faae0fe7938c36c595f66a3ff6cfdbc91d84ea3bc8684be9304862dab`、bridge `sha256:38be99b0adc9e188226dc2cd3708d76f5f62701315e943be26ae15599fc161b3`）；`sha-a0686f59e917ece2384e60c4477d9bc7434eeeee`（quietzone `sha256:c110d4c5a7240356ddad965b6b802e4749b949940384f4a9a57a340ce7ede918`、bridge `sha256:a12f6791edaaa5eba0fe13e3884e4103a1f1e4b82c0e6ce56628d969a46bf303`）；`latest` 同步。
- 正式测试实例：先部署 `322c934`，备份 `/opt/quietzone/backups/before-sfu-diagnostics-release.ez3M66`；确认 SFU 诊断可用（勾选显示全部 SFU 后点击连线：RTT 23/27 ms、抖动 3.0 ms、丢包 0.0%、接收码率 77/71 kbps、候选路径 `prflx ↔ host · TCP` 与 `srflx ↔ prflx · UDP`），但发现纯 SFU 场景连线默认隐藏。随后部署 `a0686f5`，备份 `/opt/quietzone/backups/before-sfu-visible-release.zY6RLn`。
- 正式 HTTPS 最终验证（fake mic，两页面均禁用 P2P）：不勾选「显示全部 SFU」即可见纯 SFU 连线；点击后两方向显示 RTT 26/24 ms、抖动 3.0 ms、丢包率 0.0%、接收码率 79/66 kbps、候选路径 `prflx ↔ host · TCP` 与 `srflx ↔ prflx · UDP`。同版本 P2P 回归：点击直连线显示 RTT 1/`<1` ms、抖动 3.0/2.0 ms、丢包率 0.0%、码率 28/28 kbps、`host ↔ host · UDP`。
- 测试后检查：5 服务 running、QZ 成员 0、`check.sh` 退出 0、两个新备份 SHA256SUMS 通过。当前正式实例运行 `sha-a0686f5…`。
- 限制/后续：SFU 指标的 RTT/候选路径仅代表接收端到 SFU 的一段链路，不是端到端 A↔B 延迟，也不包含 SFU 内部转发耗时；抖动/丢包/接收码率来自该方向远端音轨的接收端统计；首轮采样接收码率可能短暂为 `—`（约 2 秒后出现）；依赖 LiveKit 客户端私有 `room.engine.pcManager`（当前固定 2.26.3，升级需回归）；混合路径中的纯 SFU 连线仍需勾选显示或点击成员查看。SFU 内部监控、抓包、历史趋势不在本次范围。

## 2026-12-31 · 管理员语音连接：点击直连线显示网络诊断

- 需求：下阶段网络诊断；在管理员「语音连接」界面点击两人之间的直连线时显示诊断信息。
- 实现（commit `7668b06`，分支 `feat/voice-link-diagnostics`，已合并 main）：
  - `frontend/direct.ts` 为每个直连 `RTCPeerConnection` 保存链接，在连接成功后及每 2 秒调用 `getStats()`，提取：候选对 RTT（或 remote-inbound RTT）、inbound-rtp 抖动/丢包率/接收码率（按相邻采样增量计算）、候选对本地/远端候选类型（host/srflx/prflx/relay）和协议（udp/tcp），写入 `directDiagnostics`；直连关闭或 stop 时清理。
  - `Tree.vue` 仅在 `route:'p2p'` 时把该对端的 `diag` 附在 `/api/voice-links` 报告中；SFU/尝试中不附带。
  - `link_report.go` 为 `linkDirection` 增加 `diag`；`cleanLinkDiagnostics` 只保留 p2p 方向的诊断，数值范围校验 RTT/抖动 0–600000ms、丢包 0–100%、码率 0–100000kbps，候选类型/协议白名单，非法字段或非 p2p 的 diag 丢弃；管理员才会收到汇总。
  - `VoiceLinks.vue` 点击连线后的详情标题在 P2P 模式显示「直连诊断 · 每 2 秒刷新」，按两个方向分别显示往返延迟、抖动、丢包率、接收码率、候选路径；保留原有「X 接收 Y」与声音检测文字。SFU/混合路径仍显示路径/收音状态并提示网络指标仅来自 P2P 直连。
  - `tests/media.mjs` 在真实 P2P 场景点击直连线后断言「直连诊断」、两方向诊断卡及数值；`link_report_test.go` 覆盖有效 diag 保留、SFU diag 丢弃、越界/非法候选与协议清洗。
- 本地验证：`go vet ./...`、`go test ./...`、`npm ci`、`npm run build`、`tests/channels.mjs`、`tests/check.sh`、`npm test --prefix bridge/ts3` 通过。本地 Windows 运行 `tests/media.mjs` 时 LiveKit Windows 版已启动，但在基线音频播放断言处超时，未完成诊断 UI 本地验证；容器 CI 的 `tests/media.mjs`（含新诊断断言）已通过。
- CI/发布：main 容器 run [52880933189](https://github.com/avsba001/QuietZone/actions/runs/52880933189) 与 TS3 run [52880933186](https://github.com/avsba001/QuietZone/actions/runs/52880933186) 成功；GHCR `sha-7668b06a523273d0a4322f2f80f472b23ee9b48b` 发布：`quietzone` digest `sha256:fed340be5c1a427116e88a2f64dd20207260353555c00092f65b6980af4abc7f`，`quietzone-ts3-bridge` digest `sha256:8628d641effcf8d6c875f0290d87e5731a39c830bde94cb9140cbdd48e6724ce`，`latest` 已同步。
- 正式测试实例：确认无在线成员后经 `ghcr.nju.edu.cn` 拉取并核对 digest；备份 `/opt/quietzone/backups/before-voice-diagnostics-release.AdYf77`（SQLite integrity ok、SHA256SUMS 通过）；`.env` 两个 tag 设为 `sha-7668b06…` 后 `up -d`；`lab`/`ts3-bridge` 重建，`sfu`/`stun` 容器 ID 未变；启动瞬间 bridge 出现 `ECONNREFUSED 127.0.0.1:19011` 后恢复。
- 正式 HTTPS 验证（Playwright，fake mic，2 个页面 P2P 直连）：管理员点击「语音连接」并点击 P2P 直连线后，两方向诊断卡均显示；实测 `Diag A 接收 Diag B` 与 `Diag B 接收 Diag A` 各显示 RTT `<1 ms`/`1 ms`、抖动 `3.0 ms`、丢包率 `0.0%`、接收码率 `30 kbps`、候选路径 `host ↔ host · UDP`。首轮采样时接收码率可能短暂为 `—`，下一次 2 秒刷新后出现。
- 测试后：5 服务 running，成员已清零，4 频道映射一致，`check.sh` 退出 0，备份 SHA256SUMS 通过。
- 限制/后续（该版本仅 P2P，SFU 转发诊断随后补齐，见上一节）：数据来自各端浏览器 WebRTC 统计且依赖浏览器实现；SFU/混合路径当时不显示这些指标。仅管理员可见，报告 8 秒无更新即不展示；不记录历史、不做抓包或主动测速。多标签接管和真实设备听感仍未单独验证。

## 2026-12-30 · 30 天记住登录（持久 Cookie）

- 用户需求：管理员权限主要用于修改音质等设置，希望登录状态长期保持，例如 30 天。
- 实现（commit `c2577e4`，分支 `feat/remember-login-30d`，已合并 main）：
  - 登录表单新增默认勾选的「在此浏览器保持登录 30 天」；`/api/join` 收到 `remember=true` 时另设 `qz_remember`：`HttpOnly`、`SameSite=Strict`、`Path=/`、HTTPS 下 `Secure`、`Max-Age` 30 天。未勾选不设置并清除旧持久登录。
  - SQLite 新增 `login_tokens(digest, member_id, name, admin, pref, credential, expires)`；只保存随机令牌的 SHA-256、成员 ID/昵称/权限/偏好和凭据指纹，不保存口令。`credential` 绑定当前 `QZ_ADMIN` 或 `QZ_PIN`，修改口令会使旧持久登录失效。
  - 无有效内存会话的 `/api/tree` 调用 `restoreRememberLogin`：有效 Cookie 会复用同 member ID 的在线会话，或新建同 ID/名称/角色/偏好会话并签发新的 `qz_session`；因此关闭浏览器、45 秒内存会话过期或 QuietZone 重启后，30 天内重新打开页面会自动恢复同一成员和权限。30 天从登录时固定计算，重新加入可续期。
  - 事件连接遇 4001 过期时刷新 `/api/tree`，若持久登录恢复出 `self` 则重新连接事件；`/api/leave` 即使没有内存会话也可调用，删除 `login_tokens` 对应记录并清除 `qz_session` 与 `qz_remember`。
- 本地验证：`go vet ./...`、`go test ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs`、`npm test --prefix bridge/ts3`（14 pass/5 skipped）全部通过。`session_remember_test.go` 覆盖 30 天 Cookie 属性、内存会话过期后恢复、SQLite 重启后恢复同成员/管理员/偏好、退出清除 DB 与两 Cookie、管理员口令轮换失效、取消勾选清除、过期拒绝；`tests/channels.mjs` 增加默认勾选、`qz_remember` 属性、仅删除 `qz_session` 后通过持久 Cookie 恢复同成员及退出清除两 Cookie。
- CI/发布：main 容器 run [52664605852](https://github.com/avsba001/QuietZone/actions/runs/52664605852) 与 TS3 run [52664605904](https://github.com/avsba001/QuietZone/actions/runs/52664605904) 成功；GHCR `sha-c2577e4ed3a2eec7ef4744a1b937991eb3c2bcdd` 发布：`quietzone` digest `sha256:72230dc84b102110fb3dbf5581ffc9b67d589e9e9add6bba65fdcc194742e45d`，`quietzone-ts3-bridge` digest `sha256:8dfe9e0e3abf441ad9a05155f3ca8c760b122bd43e35e73c48829c599f645bce`，`latest` 已同步。
- 正式测试实例：确认无在线成员后经 `ghcr.nju.edu.cn` 拉取并核对 digest；备份 `/opt/quietzone/backups/before-remember-login-release.Outd7L`（SQLite integrity ok、SHA256SUMS 通过）；`.env` 两个 tag 设为 `sha-c2577e4…` 后 `up -d`；`lab`/`ts3-bridge` 重建，`sfu`/`stun` 容器 ID 未变；启动瞬间 bridge 仍出现一次 `ECONNREFUSED 127.0.0.1:19011`。
- 正式 HTTPS 验证（Playwright，fake mic）：登录默认勾选；`qz_remember` 为 HttpOnly=true、Secure=true、SameSite=Strict、Path=/、30 天；关闭页面等待 47 秒使 45 秒内存会话过期后重新打开页面，自动恢复同一管理员成员（`admin:true`）与偏好、签发新 `qz_session`，刷新后聊天 WebSocket Cookie 鉴权正常；点击退出后 `qz_session` 与 `qz_remember` 均清除、登录表单出现；测试后 5 服务 running、4 频道映射一致、成员 0、`check.sh` 退出 0、备份 SHA256SUMS 通过。
- 限制/未验证：30 天固定从登录计算，不做每次请求滑动续期；同一浏览器多标签共享登录且只保留一个活动事件连接，后连接接管，多标签浏览器自动化未单独覆盖；共享浏览器上 30 天管理员凭据需谨慎，可取消勾选；真实设备听感/延迟仍未人工验收。

## 2026-12-30 · 登录 Cookie：刷新网页保持登录

- 需求：用户要求新增 cookies，刷新网页不再掉登录。
- 实现（commit `e26f758`，分支 `feat/persistent-login`，已合并 main）：
  - 新增 `cmd/quietzone/session_cookie.go`：`/api/join` 设置 `qz_session` HttpOnly、SameSite=Strict、Path=/；HTTPS 直连或可信 `X-Forwarded-Proto: https` 时带 Secure，不设 Max-Age（会话 Cookie）；`/api/leave` 清除；无效/过期 Cookie 在非 join API 请求中清除。
  - REST、`/api/events`、`/api/direct` 都支持 Cookie 兜底，`Authorization: Bearer` 仍优先；events 首帧空 token 时回退 Cookie；新事件连接替换旧连接时旧连接收到 4002。
  - `frontend/Tree.vue`：刷新后通过 Cookie 恢复 self、事件和自动语音；`pagehide` 不再调用 `/api/leave` 或清空状态；显式退出仍撤销会话并清除 Cookie；4002 停止自动重连并提示刷新接管；4001/过期仍清状态。
  - 限制：会话仍是内存态，45 秒无活动过期；关闭页面超过约 45 秒、关闭浏览器或 QuietZone 重启后仍需重新加入（浏览器会话 Cookie 不设 Max-Age）。Cookie 不保存口令。同一浏览器多标签共享登录，后连接标签接管，旧页停止重连并提示；多标签路径未单独浏览器自动化。
- 本地验证：`go vet ./...`、`go test ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs`、`npm test --prefix bridge/ts3`（14 pass/0 fail/5 skipped）全部通过。
  - `session_cookie_test.go` 覆盖恢复、退出/失效清除、45 秒过期、Bearer 优先、纯 HTTP 与代理 Secure；`direct_test.go` 增加 Cookie 直连鉴权；`tests/channels.mjs` 覆盖 Cookie 属性（HttpOnly/SameSite/Path）、刷新自动恢复同成员同频道、刷新后 Cookie 鉴权聊天、显式退出清除 Cookie、频道密码记忆。
- CI/发布：main 容器 run [52662384242](https://github.com/avsba001/QuietZone/actions/runs/52662384242) 与 TS3 run [52662384347](https://github.com/avsba001/QuietZone/actions/runs/52662384347) 成功；GHCR `sha-e26f7583e822f75e91099b576a243620b3bdad6d` 发布：`quietzone` digest `sha256:557d52ec874fc3e8b32740e20a9b72aafceee7579ac5dad811359ab28885fc21`，`quietzone-ts3-bridge` digest `sha256:7ec0fd0691d646ba59ebb270a2fc1d1267a37ba4414a97a816a46fc5b9987ecd`，`latest` 已同步。
- 正式测试实例：确认无在线成员后，经 `ghcr.nju.edu.cn` 拉取并核对 digest；备份到 `/opt/quietzone/backups/before-login-cookie-release.YTDsYV`（SQLite integrity ok、SHA256SUMS 通过）；`.env` 两个 tag 设为 `sha-e26f758…` 后 `up -d`；`lab`/`ts3-bridge` 重建，`sfu`/`stun` 容器 ID 未变；启动瞬间 bridge 仍出现一次 `ECONNREFUSED 127.0.0.1:19011`。
- 正式 HTTPS 页面验证（Playwright，fake mic）：`qz_session` 为 HttpOnly=true、Secure=true、SameSite=Strict、Path=/、无 Max-Age；加入后刷新页面保持同一成员 ID 与频道「挂机」，不出现登录表单；刷新后聊天 WebSocket 通过 Cookie 发出消息并显示；点击退出后 Cookie 清除、登录表单出现；测试后 5 服务 running、4 频道映射一致、成员 0、`check.sh` 退出 0、备份 SHA256SUMS 通过。
- 仍未验证/不支持：关闭浏览器后仍保持登录（当前会话 Cookie 和 45 秒内存会话不支持持久记住）、多标签页面接管浏览器自动化、真实设备听感/延迟/长时间在线。

## 2026-12-30 · TS3 故障矩阵自动化、重连修复与正式环境验证

- 用户真实环境反馈：2 个网页 + 1 个原版 TS3 客户端可互相通话；网页逐人静音/音量、TS3 原生客户端本地静音/逐人音量尚未测试。
- 代码修复（commit `9cdb3cc`、`666c154`；分支 `fix/ts3-fault-matrix`，已合并 main `666c154`）：
  - `TeamspeakGateway` 的 voice Client 启用上游自动重连（初始 4s、上限 60s、30% 抖动、永久重试）；`TeamspeakQuery` 启用 Query 自动重连（初始 1.5s、上限 20s、30% 抖动）。TS3 Server 重启后无需重启 bridge。
  - `AudioBridge` 监听 observer `RoomEvent.Disconnected`，清理旧轨道并按退避重建 observer；publisher 断线清理，连接失败按退避重试；连接成功后复位退避。
  - `pumpWebTrack` 在 TS3 client 重连期间保留 LiveKit 订阅并丢弃断线帧，恢复后继续发送 web→TS3 音频；此前一次 `not connected` 会让该 web 音轨永久丢失直到切换频道或刷新页面。
- 新增 `bridge/ts3/test/faults.integration.mjs` 和 CI job `ts3-faults`：2 个真实浏览器页面（fake mic）+ 1 个协议 TS3 客户端 + 独立 TS3 容器，覆盖正常 SIGTERM、TS3 容器重启、LiveKit 停止/恢复、bridge token 轮换。CI 用独立 TS3 容器并 `docker restart`；正常 SIGTERM 后等待约 15s 让 TS3 连接反洪泛衰减再重启（SIGKILL 场景仍等待 15s 租约）。
- CI：分支 run [52657672037](https://github.com/avsba001/QuietZone/actions/runs/52657672037)（commit `666c154`）10/10 job 成功；合并 main 后容器 run [52658307957](https://github.com/avsba001/QuietZone/actions/runs/52658307957) 与 TS3 工作流 run [52658307970](https://github.com/avsba001/QuietZone/actions/runs/52658307970) 成功。GHCR `sha-666c15458a17f98685827d6d9c619e97c7729909` 已发布：`quietzone` digest `sha256:26cf1cb5d96878106054b45c27e1d8cb20c40e4a5f867c0cda38c8aae963a5e5`（amd64+arm64），`quietzone-ts3-bridge` digest `sha256:678cd5caf71bffc5072e1c627ddf1d1d381e158102c0d246ce79f4458b7b13c1`（amd64）。
- 正式测试实例更新：确认无在线成员后，通过 `ghcr.nju.edu.cn` 镜像源拉取 `sha-666c154…`，核对 digest 与官方清单一致；停 `ts3`/`ts3-bridge` 备份到 `/opt/quietzone/backups/before-ts3-fault-deploy.X7LMX7`（SQLite integrity ok、SHA256SUMS 全通过）；把 `.env` 的 `QUIETZONE_TAG`/`QUIETZONE_TS3_TAG` 设为该 tag 并 `up -d`。`lab`/`ts3-bridge` 重建，`sfu`/`stun` 容器 ID 未变；启动瞬间 bridge 仍出现一次 `ECONNREFUSED 127.0.0.1:19011` 后恢复。
- 正式环境故障矩阵（headless Chromium fake mic + 协议 TS3 客户端，2 网页 + 1 TS3，均为官方发布镜像 `sha-666c154…`）：
  - **正常 SIGTERM 停桥**：`docker compose stop ts3-bridge` 退出码 0；网页保持“已连接语音”，P2P 音频包继续增长；虚拟成员与 TS3 中的桥接 web 身份消失；等待 12s 后启动 bridge，虚拟成员 ID 不变、每 web 一个 TS3 身份、双向音频恢复。
  - **TS3 容器重启**：`docker compose restart ts3`；网页 P2P 包继续增长；TS3 原生客户端同 identity 重连；bridge 的 Query 与 voice clients 自动重连，双向音频恢复，每 web 仅一个桥接身份。
  - **LiveKit 停止/恢复**：`docker compose stop sfu` 约 5s 再启动；网页保持已连接语音与 P2P；bridge observer/publisher 重建，网页音轨与 TS3↔网页双向音频恢复，不需要刷新页面。
  - **bridge token 轮换**：停 bridge，在服务器生成新 `QZ_TS3_TOKEN` 并写入 `.env`，`up -d lab ts3-bridge`；旧 token 对 `/api/bridge/members` 返回 401；页面重新加入后桥接与双向音频恢复。限制：QuietZone 会话保存在内存，重启 `lab` 会使原网页会话失效，需重新加入；不支持零中断轮换。
- 测试后检查：5 服务 running（`lab`/`ts3-bridge` 为 `sha-666c154…`），4 个频道映射一致、成员 0；`check.sh` 退出 0；部署备份 `SHA256SUMS` 全部通过。正式 `.env` 已轮换 `QZ_TS3_TOKEN`，新值只保存在服务器，旧值在备份中。
- 仍未完成：真实设备听感/延迟/CPU 与长时间通话；网页逐人静音/音量、TS3 原生客户端本地静音/逐人音量；查询密码轮换、多实例、槽位与 `maxUsers`/权限检查、跨重登稳定 identity、arm64 bridge、上游 beta 升级策略、商业授权确认。TS3 与 bridge 同时启动时仍可能出现一次 `ECONNREFUSED` 自动恢复。

## 2026-12-29 · 合并 main、正式镜像发布与正式测试实例切换

- 将 `feat/ts3-bridge` 快进合并到 `main` 并推送：`main` 由 `eba6121` 到 `e575d60`；`feat/ts3-bridge` 与 main 源码一致。
- `main` 上两个工作流全部成功：`QuietZone container` run [52484106676](https://github.com/avsba001/QuietZone/actions/runs/52484106676) 的 `test`、`channels`、`publish` 均成功；`TS3 bridge spike` run [52484106723](https://github.com/avsba001/QuietZone/actions/runs/52484106723) 9/9 job 成功（checks、spike、presence、3 个 audio、ui、compose、channels）。
- GHCR 发布已核对：`ghcr.io/avsba001/quietzone:latest` 与 `sha-e575d60374488fed29052eff1a45232ddb26522b` 指数 digest `sha256:6c77384069db0dcdb49810dfa8e5b082fd34fc50a8ac234c7d3b49d16c7975c8`（linux/amd64、linux/arm64）；`ghcr.io/avsba001/quietzone-ts3-bridge:latest` 与同 sha tag 指数 digest `sha256:0d8ac518022e88a7c8e9f1a6f7b6a4c9b73392c9464c2b0b6b644f545a13b66c`（linux/amd64）。
- 正式服务器直连 GHCR 拉取大镜像长时间卡住；改用 GHCR 镜像源 `ghcr.nju.edu.cn` 拉取后核对两个 digest 与官方清单完全一致，retag 为官方 `ghcr.io/...` 名称，未改动运行中服务。
- 正式测试实例切换：切换前备份到 `/opt/quietzone/backups/before-ts3-release.oSYkqj`（compose/.env/tls/private/data/runtime/ts3-data/ts3-bridge-data、SHA256SUMS 全通过、SQLite integrity ok 8 表）；将 `.env` 的 `QUIETZONE_TAG` 与 `QUIETZONE_TS3_TAG` 均设为 `sha-e575d60374488fed29052eff1a45232ddb26522b`，执行 `docker compose --profile ts3 up -d`。`lab`、`ts3-bridge` 切换为官方镜像；`ts3` 容器启动较慢导致 bridge 首个 tick 出现一次 `ECONNREFUSED 127.0.0.1:19011`，随后自动恢复且无持续错误；`sfu`、`stun` 容器 ID 未变。
- 切换后冒烟：五服务 running 且 `lab`/`ts3-bridge` 使用官方 tag；QuietZone 4 个公开频道与 TS3 4 个频道名称/父子关系一致、映射 4 项；ServerQuery 登录成功；未授权 `/api/bridge/members` 返回 401；`check.sh` 退出 0；备份校验和全部通过；当前成员 0。
- 尚未验证：真实 TS3 客户端本地音量 UI、真实设备听感/延迟/CPU、正常 SIGTERM/TS3 重启/LiveKit 断连/token 轮换/多实例、槽位与 `maxUsers`、跨重登稳定 identity。正式镜像发布后建议用官方 tag 进行一次人工验收。

## 2026-12-29 · 合并 main 准备：正式 Docker Compose 部署教程与 main CI（feat/ts3-bridge）

- 部署教程 [DEPLOY.md](docs/ts3-bridge/DEPLOY.md) 改为面向合并后正式发布的 Docker Compose 流程：只使用 `compose.yaml` + `.env`，`docker compose --profile ts3 pull` / `up -d`；移除正文中的本地构建镜像步骤，要求部署前确认 `ghcr.io/avsba001/quietzone` 与 `ghcr.io/avsba001/quietzone-ts3-bridge` 目标 tag 已由 main/dev/tag 容器工作流发布并可拉取。
- [AI-DEPLOY.md](docs/ts3-bridge/AI-DEPLOY.md) 同步改为免 Git、纯 Compose 发布镜像流程；镜像未发布时要求停止并报告，不得用源码构建或旧 main 镜像顶替。README、根 DEPLOY、根 AI-DEPLOY、组件 README 与设计文档补充入口。
- `.github/workflows/ts3-bridge-spike.yml` 触发条件从仅 `feat/ts3-bridge` 扩展为 `main` push 与相关路径的 pull_request（保留分支 push 和 workflow_dispatch），使合并后 main/PR 仍运行 TS3 全部测试。
- 合并检查：`feat/ts3-bridge` 相对 `origin/main`（`eba6121`）behind 0，分支基线是 main 当前 tip，可快进合并；`container.yml` 的 publish 已同时构建 `quietzone`（amd64/arm64）与 `quietzone-ts3-bridge`（amd64），tag 规则一致。
- 该准备阶段完成时尚未执行合并或推送 main；随后已按下一节合并、发布并切换正式测试实例。
- 合并前注意：`container.yml` 的 channels/test/publish 路径在本分支尚未通过实际 main 触发验证（此前仅验证分支工作流的 checks/ts3-compose 等）；TS3 工作流已覆盖 main 触发，但容器发布是另一条工作流。

## 2026-12-29 · TS3 多频道树、成员路由、逐频道音频与正式测试实例更新（feat/ts3-bridge，未并入 main）

- 新增 `src/ts3-query.mjs`（raw TCP ServerQuery：频道/成员列表、创建/编辑/移动/删除频道、移动成员）与 `src/channel-sync.mjs`（持久化 `TS3_CHANNEL_MAP_FILE`，QuietZone 频道 1 复用 TS3 默认频道；公开频道按名称/层级/顺序同步，改名/移动/创建/删除传播；锁定/密码频道不向 TS3 开放并删除镜像，解锁后重建；保留 TS3-only 频道）。
- `PresenceBridge` 多频道：每个公开频道内网页成员独立 TS3 client，切频道用 ServerQuery 移动同一 identity；TS3 原生成员按所在频道映射；自身/ghost UID 过滤，强杀 bridge 后旧 identity 仍在线时等待 TS3 超时再重连（避免 521 too many clones 与 3329 反洪泛）。`AudioBridge` 多频道：每个活跃频道独立 LiveKit observer/leader/TS3 发布者，只在本频道房间转发，锁定/删除/切频道清理旧流。
- 实测正式 TS3 ServerQuery 默认限流为 `10 条/3 秒`；query 适配层 400ms 命令间隔、短 524 重试；频道树仅在 QuietZone 树变化或每 10 秒刷新，其余 tick 只取一次客户端列表，避免 ServerQuery 被封禁。
- 新增/更新单元与集成测试：`channel-sync.test.mjs`、`channel-presence.test.mjs`、`channels.integration.test.mjs`（真实 TS3 查询+临时 QZ 的创建/移动/改名/删除、密码锁定/解锁、网页切频道、TS3 移动、TS3-only 频道）、`audio-channels.integration.test.mjs`（A+C 在频道 1、B+D 在频道 2，各端只收本频道音频）。现有 1+1/2+2/UI 测试与 Compose 断言同步扩展。CI run [52475965178](https://github.com/avsba001/QuietZone/actions/runs/52475965178)（commit `8a3ca49`）9 个 job 全部成功。
- 正式测试实例更新前备份到 `/opt/quietzone/backups/before-ts3-channels.4uRDV9`（先停 `ts3`/`ts3-bridge`；compose/.env/tls/private/data/runtime/ts3-data/ts3-bridge-data + SHA256SUMS 全量校验通过、SQLite integrity ok 8 表）；保留 `before-ts3-live.zsJ1bH` 与 `before-ts3-profile.lMQgJT`。在正式机构建 `ghcr.io/avsba001/quietzone-ts3-bridge:ts3-channels-8a3ca49`（linux/amd64，389MB）并冒烟导入成功；`compose.yaml` 更新为分支版本，`.env` 增加与现有 serveradmin 匹配的 `QZ_TS3_QUERY_PASSWORD` 并把 `QUIETZONE_TS3_TAG` 设为新 tag。`lab` 仍为 `ts3-live-6805987`，`lab/sfu/stun` 容器 ID 未变；仅重建 `ts3` 与 `ts3-bridge`。
- 部署后冒烟：五服务 running；bridge 启动日志正常、无错误；ServerQuery 登录成功；QuietZone 4 个公开频道与 TS3 4 个频道名称/父子关系完全一致、频道映射 4 项；未授权 `/api/bridge/members` 401；`check.sh` 退出 0（4 频道、页面/脚本/模型 200、证书、STUN 回环）。当前成员 0，保留给用户人工测试。
- 未验证/限制：TS3 原生客户端本地音量 UI、真实设备听感/延迟/CPU；正常 SIGTERM 停桥、TS3 Server 重启/不可用、LiveKit 断连、token 轮换、多实例；`maxUsers`/TS3 槽位预算；锁定频道不在 TS3 展示；`container.yml` 发布路径未实跑。ServerQuery 口令只存正式 `.env`，若改 TS3 serveradmin 密码须同步 `.env` 并重启 ts3/bridge。

## 2026-12-29 · TS3 正式服务器常驻测试部署（feat/ts3-bridge，未并入 main）

- 用户要求保留正式服务器供其测试：部署前再次完整备份到 `/opt/quietzone/backups/before-ts3-live.zsJ1bH`（含 compose/.env/tls/data/SQLite 一致备份/哈希，SQLite 校验 ok）；保留第一次回滚备份 `before-ts3-profile.lMQgJT`。
- 以当前分支 `6805987` 构建 `ts3-live-6805987` app（原镜像替换为分支 linux/amd64 二进制）与 bridge（分支源码 + 修复反洪泛退避）镜像，写入新 `QZ_TS3_TOKEN`、测试 tag、`QZ_TS3_VOICE_PORT=11268`、`QZ_TS3_QUERY_PORT=19011`、`QZ_TS3_FILETRANSFER_PORT=19033`，执行 `docker compose --profile ts3 up -d`。
- 部署后：五服务 running；`/api/tree` voice=true、4 频道、成员 0；桥接接口无令牌 401/带令牌 200；`11268/UDP` 监听、`19011/19033` 仅 127.0.0.1；bridge 日志 `TS3 bridge started for channel 1 (presence + audio)`。
- 部署后再次执行生产自动化验收（fake mic + 协议 TS3 客户端，真实正式环境）：P2P 直连、四成员双向可见、TS3 C/D 收到两路网页音频、两页播放 TS3 C/D 音轨、本地静音/50% 成员音量只影响 Web A 的 TS3 C，全部通过；测试会话清理后成员回到 0。
- 截至该段记录时正式环境为 `ts3-live-6805987` 测试部署等待人工验收；随后已按最新一节更新为多频道测试实例（新备份 `before-ts3-channels.4uRDV9`）。不要将测试实例当作已通过人工验收或已发布版本。`main` 仍未合并，`container.yml` 发布路径仍未实跑。

## 2026-12-29 · TS3 停桥故障隔离与反洪泛退避（feat/ts3-bridge，未并入 main）

- `bridge/ts3/test/ui.integration.mjs` 扩展：页面增加 5 秒会话心跳与 RTCPeerConnection 跟踪；SIGKILL bridge 后要求 Web A/B 保持“已连接语音”、P2P 音频包在停桥后及 15 秒租约到期后持续增长；虚拟成员到期后从 `/api/tree` 与两页成员列表消失；重启 bridge 后要求 stable virtual ID、TS3 视角每个网页身份唯一、浏览器音轨恢复和 TS3 C/D 重新收到两路网页音频。
- 首次运行发现重启后 TS3 返回 3329 反洪泛封禁，每秒重试会延长封禁。修复（commit `6e98e75`）：`PresenceBridge` 全局指数退避（8s 起、上限 60s、成功后复位），失败连接释放 Client socket；`bridge.test.mjs` 新增退避/到期重试/成功复位单测。
- GitHub Actions run [52467754615](https://github.com/avsba001/QuietZone/actions/runs/52467754615)（commit `6e98e75`）7 个 job 全部成功，`ts3-ui` 约 140 秒。
- 尚未覆盖：正常 SIGTERM 停桥、TS3 Server/LiveKit 故障、token 轮换、多实例、修复后的正式服务器复测；浏览器测试使用 fake mic 与协议客户端，非人工听感。

## 2026-12-29 · TS3 可选 profile 正式服务器验收与回滚（feat/ts3-bridge，未并入 main）

- 先备份正式部署到 `/opt/quietzone/backups/before-ts3-profile.lMQgJT`（目录 700；含 compose.yaml、.env、tls/、private/、data/、runtime/、check.sh、image-ids.txt、compose ps/images、证书指纹、SHA256SUMS 与在线 SQLite 一致性备份）。SQLite `integrity_check=ok`、8 张表；备份留在正式服务器，未进入仓库。
- 正式服务器上另有独立运行的 TeamSpeak 容器占用 10011 等端口；未停止/修改它。将可选 TS3 的 query/file transfer 端口改为可配置默认 `19011/19033` 并仅绑 127.0.0.1（commit `e9ef8c4`）；实际验收改用 `11268/UDP`（11289 被占用）。CI run [52461840600](https://github.com/avsba001/QuietZone/actions/runs/52461840600)（e9ef8c4）的 7 个 job 全部成功，含 `ts3-compose`。
- 测试镜像：用分支 linux/amd64 Go 二进制替换正式原 `sha-d289740…` app 镜像的 `/quietzone`（该查询范围无 frontend/lab 差异）；bridge 用分支源码在正式机构建 linux/amd64。临时切换为分支 compose 与测试 `.env`（新 token、测试 tag、11268/19011/19033、TLS CA）后 `docker compose --profile ts3 up -d`；第一次因 Windows docker cp 无执行位导致 lab 启动失败，改用 BuildKit `COPY --chmod=0755` 重建后成功。
- 正式服务器实测：两个真实 QuietZone 页面（fake mic、direct:true、model off）加入并显示“P2P 直连”；四成员（Web A/B、TS3 C/D）双向可见；TS3 C/D 都收到 Web A/B 两路桥接 TS3 身份音频，两页都播放 TS3 C/D 音轨；A 本地静音 C 只影响 A 的 C 音量且 C 仍持续收到网页音频；取消静音后 A 把 C 成员音量设为 50%，B 的 C 与 A 的 D 仍≈1。`/api/bridge/members` 无令牌 401、带令牌 200；测试后成员回到 0。
- 验收后已回滚：停止并移除 `ts3`/`ts3-bridge`，恢复备份 compose.yaml/.env（哈希与备份一致），lab 回 `sha-d289740…` 镜像，sfu/stun 未重启，独立 TS3 容器未改动；删除测试镜像、ts3-data/ts3-bridge-data 与 staging。生产 `check.sh` 退出 0（4 频道、页面/脚本/模型来源 200、证书 IP 匹配、STUN 回环通过）；当前正式部署仍为默认三服务。
- 未验证：`container.yml` 的推送发布路径（分支 push 不触发）、人工听感与真实设备、停桥后网页 SFU/P2P 持续、TS3 原生客户端本地音量 UI、重登稳定 identity 与槽位上限。fake mic + 协议客户端不等于人工/生产常驻验收。

## 2026-12-29 · TS3 Compose 可选 profile 与 linux/amd64 bridge 镜像（feat/ts3-bridge，未并入 main）

- `compose.yaml` 默认 profile 保持 lab/sfu/stun；新增 `profiles: [ts3]` 的 `ts3`（官方 TS3 3.13.9 固定 digest、host network、./ts3-data）和 `ts3-bridge`（ghcr bridge 镜像、host network、./ts3-bridge-data、只读 ./tls）。lab 通过 `QUIETZONE_BRIDGE_TOKEN: ${QZ_TS3_TOKEN:-}` 保持默认关闭；bridge 使用 `https://127.0.0.1:${WEB_PORT}`（可被 QZ_TS3_QUIETZONE_URL 覆盖），TLS CA 由入口脚本等待并信任 ./tls/cert.pem；TS3 raw query/文件传输绑定 127.0.0.1，语音 UDP 可配置 QZ_TS3_VOICE_PORT。
- 新增 `bridge/ts3/Dockerfile`（node:22-bookworm-slim、生产依赖、entrypoint）与 `.dockerignore`；新增/更新 README、DEPLOY、AI-DEPLOY 可选 profile 文档和 `.gitignore` 数据目录。`tests/compose-standalone.sh` 增加默认/ts3 profile 断言（镜像、网络、卷、变量、CA、令牌）。
- `.github/workflows/ts3-bridge-spike.yml` 新增 `ts3-compose` job；`.github/workflows/container.yml` publish job 追加 `quietzone-ts3-bridge` linux/amd64 构建与 GHCR 推送步骤（main/dev/tag 标签策略与 QuietZone 一致）。
- GitHub Actions run [52450935218](https://github.com/avsba001/QuietZone/actions/runs/52450935218)（commit `eef7277`）的 7 个 job 全部成功：`ts3-compose` 执行 Compose 配置断言、linux/amd64 镜像构建、容器内 LiveKit/TS3/Opus 原生依赖导入烟测。
- 尚未完成：完整 `docker compose --profile ts3 up -d` 三服务+bridge 的实际联合运行、`container.yml` publish 路径实跑（分支 push 不触发）、真实设备/TS3 原生 UI、停桥恢复与发布验收。

## 2026-12-29 · TS3 真实 QuietZone 浏览器/P2P 验收（feat/ts3-bridge，未并入 main）

- 新增 `bridge/ts3/test/ui.integration.mjs` 与分支 CI job `ts3-ui`：两个真实 QuietZone 页面（Web A 管理员、Web B 访客；fake media、direct:true、model off）经 LiveKit 连接，并由桥接接入真实 TS3 C/D；管理员页面显示“P2P 直连”，两页均显示四名成员及 TS3 C/D 播放音轨（playing/volume>0）；TS3 C/D 收到 Web A/B 两个桥接 TS3 身份的音频。
- 浏览器逐人控制验证：A 本地静音 TS3 C 后仅 A 的 C 播放音量变 0，B 的 C 与 A 的 D 仍>0，TS3 C 仍持续收到网页音频；取消静音并把 A 的 C 成员音量设为 50% 后仅 A 的 C 音轨 volume≈0.5，B 的 C 与 A 的 D 仍≈1。
- GitHub Actions run [52448577441](https://github.com/avsba001/QuietZone/actions/runs/52448577441)（commit `c2fef67`）的 6 个 job（包括新增 `ts3-ui`）全部成功。
- 仍待完成：真正 TS3 客户端上的本地静音/逐人音量 UI 验收、真实麦克风/设备听感与延迟 CPU、停桥与桥接失败恢复、Compose profile/arm64 容器、跨重登稳定 identity、虚拟成员计入 maxUsers/TS3 槽位。浏览器测试验证的是 DOM 音频元素状态与音量，不是人工听感。

## 2026-12-29 · TS3 2+2 双向音频与逐监听者隔离（feat/ts3-bridge，未并入 main）

- 新增 `audio-quad.integration.test.mjs`：2 网页 + 2 TS3 同时在线；TS3 C/D 分别收到 Web A/B 两个独立 TS3 身份的音频；C/D 的音频分别成为独立 LiveKit 参与者，A/B 各收到两个 TS3 音轨；另在 LiveKit 订阅层取消 Web A 对 TS3 C 的订阅，确认仅 A 停收 C、B 继续收且 A 仍收 D。
- 修复 `ensurePublisher` 复用 bug（提交 `5f69edd`）：已存在 publisher 时返回 `await existing.ready` 的 undefined，导致每路 TS3→LiveKit 只送第一帧后清空队列；调试由 CI 注解中的逐 peer 帧数/能量与桥接解码统计定位。
- CI 将 1+1 与 2+2 音频测试拆成各自独立 TS3 容器的 matrix job，避免 antiflood 3329；最终 GitHub Actions run [52447469487](https://github.com/avsba001/QuietZone/actions/runs/52447469487)（commit `97d622e`）全部成功。
- 仍不等于浏览器端验收：尚未通过真实 QuietZone UI 验证合成成员的逐人静音/音量、TS3 原生端独立音量、P2P 场景、真实设备/延迟/CPU、Compose/arm64 与稳定身份；虚拟成员仍不占 maxUsers。

## 2026-12-29 · TS3 方案 B 音频切片（1 网页 ↔ 1 TS3，feat/ts3-bridge，未并入 main）

- 新增 `bridge/ts3/src/audio-bridge.mjs`、`audio-codec.mjs`、`livekit-token.mjs`：LiveKit observer 订阅网页音轨→Opus→对应网页成员的 TS3 client；leader TS3 client 的 `voiceData` 按 clientID 映射到虚拟成员，为每个 TS3 用户建独立 LiveKit Room/`AudioSource`，identity 为 `<虚拟ID>-0`；过滤自己的 clientID 防回声。`main.mjs` 在 LiveKit 三项环境变量齐全时启用音频并在每次 presence tick 后 sync，否则保持 presence-only。
- 固定新依赖 `@livekit/rtc-node@1.2.4` 与 `opusscript@0.1.1`；新增 JWT 签名、48k/单声道/20ms Opus 编解码、pending web track 启动竞态修复、publisher 失败时丢该批队列等单测/修复。
- GitHub Actions run [52441786124](https://github.com/avsba001/QuietZone/actions/runs/52441786124)（commit `bbbc583`）的 `checks`、`ts3-spike`、`ts3-presence`、`ts3-audio` 四项全部成功。`ts3-audio` 在官方 TS3 3.13.9 容器 + LiveKit 1.9.9 + 临时 QuietZone 服务上验证 1 网页↔1 TS3 双向音轨：440Hz PCM 经桥接送到 TS3 C 并解码有能量；TS3 C 的 880Hz Opus 被发布为独立 LiveKit participant，网页 Room 收到有能量 PCM。
- 尚未验证：2 网页 + 2 TS3 同时音频、网页逐人静音/音量与 TS3 原生控制、P2P、真实设备/延迟/CPU、Compose profile 与 arm64 容器；虚拟成员仍不占 maxUsers，identity 仍按当前 session `member.id`，重登会换 TS3 身份。音频集成是 1+1 自动化烟测，不等于 HANDOFF 的四成员首轮验收通过。

## 2026-12-28 · TS3 方案 B presence 垂直切片（feat/ts3-bridge，未并入 main）

- 服务端新增 `cmd/quietzone/bridge.go`：`QUIETZONE_BRIDGE_TOKEN` 非空时启用 `POST /api/bridge/members`（Bearer），以完整名册替换受令牌管理的虚拟成员；校验 ID/昵称/频道/重复/session 冲突，15 秒租约，快照带 `bridge: true`，改动进入 revision/notify。实现提交 `fc516ea`（含 `bridge_test.go` 5 个测试）。
- Node 桥接控制面 `bridge/ts3/src`：轮询 `/api/tree`，为配置频道内每名网页成员建立独立 TS3 client（`TS3_IDENTITY_FILE` 0600 持久化 identity），将 TS3 原生成员按 UID/DBID 生成 `ts3<32hex>` 稳定 ID 回写 QuietZone，并逐 tick 心跳；成员离开或 stop 时清理。含 Node 单元测试与 `presence.integration.test.mjs` 2 网页 + 2 TS3 集成测试。
- GitHub Actions run [52317691152](https://github.com/avsba001/QuietZone/actions/runs/52317691152)（commit `c47aa94`）的 `checks`、`ts3-spike`、`ts3-presence` 三项全部成功。`ts3-presence` 在真实官方 TS3 3.13.9 与临时 QuietZone 服务上验证四个独立成员双向可见，并验证 TS3 C 断开、网页 B 离开、bridge stop 的清理。
- 仍未实现 LiveKit/音频/逐人静音与音量/Compose profile；虚拟成员不占 `maxUsers`；identity 以当前网页 session member.id 为键，重登换 TS3 身份；presence 轮询 1 秒。下一步接 LiveKit 音频（见 [docs/ts3-bridge/README.md](docs/ts3-bridge/README.md)）。

## 2026-12-28 · TeamSpeak 3 方案 B 可行性调研（分支 feat/ts3-bridge，未并入 main）

- 仅在 `feat/ts3-bridge` 分支推进，未改主线和生产部署。核查官方 TS3 Server 3.13.9：归档 SHA-256 与下载页一致；许可为非商业 Unlicensed 一个虚拟服务器最多 32 槽，官方 SDK 需单独付费授权，商业部署前需确认。
- 选中 `@honeybbq/teamspeak` 1.0.0-beta.34（MIT、纯 TS，支持逐用户语音/身份导出）做首轮研究；同作者 Go 版本要求 Go 1.26，暂不接入。`@livekit/rtc-node` 1.2.4 作为后续 LiveKit 媒体候选。
- 新增 `bridge/ts3/spike` 与分支专用 `.github/workflows/ts3-bridge-spike.yml`：GitHub Actions 启动官方 `teamspeak:3.13.9` 容器，连接四个独立身份（两个拟作网页用户、两个拟作 TS3 用户），断言四 clientID 互异、两个发送者的帧分别被两个监听者按发送者收到且无自回声。commit `10d1615` 的工作流通过。
- 结论：多身份并发和逐发言者转发在 TS3 侧可行；尚未接 LiveKit、未实现合成成员、静音/音量或 Compose 启用，不等于首轮验收通过。本机 Windows TS3 在 DSH 沙箱中因 accounting 管道拒绝访问而退出（0xc0000409），故用 GitHub Actions runner 验证。
- 首阶段架构、身份映射、故障隔离和后续门禁写入 [docs/ts3-bridge/README.md](docs/ts3-bridge/README.md)。重连/快速建连会触发 TS3 antiflood 3329，探针等待就绪并拉开间隔。

## 2026-12-28 · 确认 TeamSpeak 3 可选桥接方案 B

- 在 [开发交接](HANDOFF.md) 的阶段性开发顺序下记录独立可选扩展，默认关闭，主线仍优先网络诊断与弱网优化。
- 首轮以两名网页用户和两名 TS3 用户验证双端独立显示、本地单独静音和逐人音量调节。仅更新规划，未修改程序或部署配置，未做联调。下一步先核查授权和多身份连接兼容性。

## 2026-12-28 · 允许 QZ_PIN 为空

- `compose.yaml` 将访客口令映射改为 `PIN: "${QZ_PIN:-}"`，未设置或留空时容器 `PIN` 为空；`QZ_ADMIN`、`QZ_SECRET` 仍必填。`README.md`、`DEPLOY.md`、`AI-DEPLOY.md`、`HANDOFF.md` 同步说明留空时访客无需口令、管理员仍需管理员口令。
- `tests/compose-standalone.sh` 增加 `PIN` 渲染断言，并覆盖 `QZ_PIN=` 与未设置两种情况；`cmd/quietzone/deploy_test.go` 新增 `TestDeployEmptyGuestPIN`，验证空口令加入成功、错误口令 403、管理员口令仍可登录。
- 本地 `go test -count=1 ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs` 通过；正式服务器 Docker Compose v5.8.1 渲染验证未设置/空值/非空三种 `QZ_PIN` 均正确。提交 `0c742dec5c47027486898231e8b02068b0b60ba2` 已推送，GitHub Actions [52234279981](https://github.com/avsba001/QuietZone/actions/runs/52234279981) 的 `test`、`channels`、`publish` 全部成功。
- 正式服务器同步：备份到 `backups/before-pin-empty.YomEud`（旧 compose、`.env`、`check.sh`），更新 `compose.yaml` 并将 `.env` 的 `QZ_PIN` 置空；仅重建 `lab`，`sfu`/`stun` 未重启。`check.sh` 通过，空口令加入返回 200、错误口令返回 403；外网 Playwright 双端回归聊天成功，语音两端 `connected`，3.5 秒入站 RTP 从 160→254、221→316（+94/+95）。

## 2026-12-28 · 正式服务器完整切换为单文件 Compose（d289740）

- 正式服务器 `/opt/quietzone` 已由旧自定义 `compose.yaml` + `private/` 配置完整切换到 GitHub `main` 当前版本（`d289740`，PR #12）：根目录 `compose.yaml` + `.env` + `tls/` + `data/` + `runtime/`。保留 `PUBLIC_IP` 手动地址、原有网页/STUN 端口和媒体 TCP/UDP 端口、自签证书（指纹未变）、SQLite 频道数据、管理员口令和内部密钥；按 GitHub Compose 要求生成了非空访客 PIN，仅保存在服务器 `.env`。旧 `private/` 文件未删除但已不再被 Compose 引用。
- 正式服务器已配置 Docker Hub 镜像加速（沿用 `mirror.ccs.tencentyun.com`、`docker.1ms.run`）；`registry-mirrors` 不代理 GHCR，本次通过 `ghcr.nju.edu.cn/avsba001/quietzone:sha-d289740cbd7459eeed44db6cbe76b68a1e38e295` 拉取并核对摘要 `sha256:4a747682b074df03039ed94a108cf4668aff0be0e4388a9a89370e4f6e61981c`，再 `docker tag` 为 `ghcr.io/avsba001/quietzone:sha-d289740cbd7459eeed44db6cbe76b68a1e38e295`。
- 部署前备份到 `backups/before-d289740.kHwkBG`（旧 compose、`private/`、`check.sh`、镜像清单、证书指纹、SQLite 备份；备份库与在线库频道数据一致）。GitHub Actions [51372470414](https://github.com/avsba001/QuietZone/actions/runs/51372470414) 的 `test`、`channels`、`publish` 全部成功。
- 新部署 `check.sh` 通过：三个服务 `lab`/`sfu`/`stun` running，`/api/tree` 返回 4 个频道，HTTPS 页面/脚本/模型来源 200，证书 IP 匹配，回环 STUN Binding OK；LiveKit 1.14.1 使用固定公网节点地址、内部 HTTP 7880、ICE TCP/UDP 11267，外网 HTTPS 200、外部 STUN 响应正常。
- Playwright 双端真实回归通过：填写访客 PIN 后两个浏览器加入同一频道，聊天成功；两端语音均为 `connected`，3.5 秒入站 RTP 从 162→256、221→309（+94/+88），UDP 路径。

## 2026-12-23 · 清理部署残留

- 根目录 compose.yaml 是唯一部署入口，包含应用、LiveKit 和 STUN。删除重复交接入口及独立 SFU 脚本。Docker 构建只接收指定的实验室资源。
- Go 按数据库文件路径创建父目录。本地预览默认使用 data/preview.sqlite，容器继续使用 /data/channels.sqlite。
- 本地 npm ci、npm run build、go test -count=1 ./...、go vet ./...、bash tests/check.sh、node tests/channels.mjs 通过。Compose v2.39.4 验证配置，模拟中继验证手动地址及自动换址。
- 本机无 Docker 守护进程，待 CI 验证镜像构建和容器启动。未修改线上实例。
- 迁移前的部署与验证明细见 [历史记录](https://github.com/avsba001/QuietZone/blob/a2b0add37fb95f00c0a05228c72cd9fd7973ea5a/PROGRESS.md)。

## 2026-12-23 · 正式服务器部署最新代码与 LiveKit 1.14.1

- 正式服务器 `/opt/quietzone` 升级应用镜像到 `sha-f7600b4894dac149f6eb3aa6a7955b8f190a4d42`（PR #11 后端；合并后的文档提交 `169ec98` 不改变镜像），LiveKit 从 `v1.14.0` 升级到 `v1.14.1`。保持现有 Compose 结构、端口、证书、环境配置 与数据不变，未切换单文件部署，也未启用 `PUBLIC_IP=auto`。
- 部署前备份到 `backups/before-f7600b4.KrzUFv`（compose.yaml、image-ids.txt、images.txt、channels.sqlite）；加载镜像 ID：应用 `sha256:cc1a5da2575db5e1f53de81e975d74cf31162e59fe2e06e589c490213d3bc664`，LiveKit `sha256:ecf71e0aab7f679f5b249d24f6319f7312933556d93c15403ac9e0c38ad291ed`。仅重建 `lab` 和 `sfu`，`stun` 容器未重建。
- `check.sh` 通过（4 个频道、HTTPS 页面/脚本/模型来源 200、证书 IP 匹配、STUN 回环）；LiveKit 启动日志确认版本 `1.14.1`、nodeIP 为真实公网地址（此处省略）、TCP/UDP 媒体端口 `11267`。Playwright 外网回归聊天正常，3.5 秒双端入站 RTP 增量 92/88（149→241、198→286），本次候选对使用 TCP 11267 中继路径；UDP 外部路径未在本次回归中单独选中。

## 2026-12-23 · 自动识别公网 IPv4 与手动地址（PR #11 已合并）

- 已同步Compose、人工及 AI 文档。缓存有效地址，不更改 .env、口令或频道数据。仅地址变化时重启 LiveKit 进程；按域名自签时证书保持不变，无域名时热加载新 IP 证书。
- go test ./...、go vet ./...、go test -race ./...、bash tests/check.sh、node tests/channels.mjs 通过。前端依赖和构建沿用本分支前一轮 npm ci 与 npm run build。测试通过替身验证三源表决、冷启动、无效缓存、证书、地址不变和变化时的中继行为。未向真实公网地址服务发起探测。
- Compose v2.24.4 和 v2.39.4 验证了两份文档的初始化命令、凭据保护及 Compose 配置。通过模拟 Docker API 检查实际传递给中继的入口脚本，LiveKit v1.14.0 ports 命令确认媒体端口。没有 Docker daemon，真实 LiveKit 启动受 netlink 限制。待配套镜像发布后验证实际 NAT、DDNS 换址和语音恢复。
- PR #11 合并提交 `7c6297b`；GitHub Actions [51298292689](https://github.com/avsba001/QuietZone/actions/runs/51298292689) 的 `test`、`channels`、`publish` 全部成功。合并前本地复跑 `go test ./...`、`go vet ./...`、`npm ci`、`npm run build`、`bash tests/check.sh`、`node tests/channels.mjs` 通过；未部署正式服务器。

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

## Go 频道版迁移

`be2b458` 加入 Go 频道树预览，`44f560a` 接入持久化和 LiveKit，`34f39bf` 将默认镜像切换到 Go + Vue，`5077ecf` 清理单房间原型。[多架构发布验证](https://github.com/avsba001/QuietZone/actions/runs/49125990886)。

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



## Go 频道树首版

### 2026-12-13 Go + LiveKit 1.9.9 回环测试

- 同机两个 Python RTC 客户端，48 kHz 单声道合成音频，频道 1 双向 4 秒非静音接收帧 392/397；一端切至 3 并主动断开重连，稳定 1 秒后观察 3 秒增量 0/0；返回 1 重连 4 秒增量 786/392。此为解码帧而非 RTP 包，未测跨设备。需按轨道和帧时长复核重入计数、Opus 参数冲突告警、管理员移人及旧连接强制清理。

- 2026-12-13 最新：Windows Go 1.25.0 `go test ./...` 通过。频道树构建后 `node tests/channels.mjs` 通过两个独立 Chromium 会话的折叠展开、切换、管理员移动、退出后刷新。测试使用 18445 和内存 SQLite，不验证语音。新增 channels CI，远端结果待验证。
- 以下为此前记录：

- Vue 构建通过，本机 HTTP 返回 SQLite 初始频道及父子关系。成员会话仅驻内存。浏览器交互与跨频道语音仍待验证。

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
