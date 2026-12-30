# TeamSpeak 3 双向桥接（方案 B）· 分支调研与首阶段方案

> **状态（2026-12-30）**：已合并到 `main`（TS3 故障矩阵发布 tag `sha-666c15458a17f98685827d6d9c619e97c7729909`；后续 `e26f758` 增加登录 Cookie 持久化）；扩展默认关闭，现有网页通话行为不变。已完成授权/库核查、四身份语音探针、presence、1+1/2+2 与每频道音频隔离、真实浏览器逐人静音/音量与 P2P 验收、多频道树/成员路由，以及正常 SIGTERM、TS3 重启、LiveKit 断连、bridge token 轮换故障矩阵（自动化 + 正式测试实例）。Compose `ts3` 可选 profile、bridge Dockerfile 和 linux/amd64 镜像构建已随 main 发布；正式测试实例已切换到官方不可变镜像 tag `sha-666c154…`（切换前备份 `/opt/quietzone/backups/before-ts3-fault-deploy.X7LMX7`；故障矩阵期间已轮换 `QZ_TS3_TOKEN`）。真实设备听感/延迟/CPU、网页逐人静音/音量与 TS3 原生客户端本地控制、多实例/槽位/稳定 identity 与更完整发布验收尚未完成。

> 从零部署请按 [TS3 部署教程](DEPLOY.md) 或 [AI 部署任务书](AI-DEPLOY.md)；组件运行、环境变量与排障说明见 [bridge/ts3/README.md](../../bridge/ts3/README.md)。

## 故障矩阵与恢复（2026-12-30）

- 新增 `bridge/ts3/test/faults.integration.mjs` 与 CI job `ts3-faults`：用 2 个真实浏览器页面（fake mic）、1 个协议 TS3 客户端和独立 TS3 容器覆盖正常 SIGTERM 停桥、TS3 容器重启、LiveKit 停止/恢复、bridge token 轮换。
- 修复：TS3 voice client 与 ServerQuery 启用上游自动重连（带抖动退避）；LiveKit observer/publisher 断线后清理并在后续 tick/音频包重建（带退避）；TS3 重连期间 `pumpWebTrack` 保留 LiveKit 订阅、丢弃断线帧，恢复后继续发送 web→TS3 音频。
- 验证：main `666c154` 的容器工作流与 TS3 工作流成功；`sha-666c154…` 两个镜像已发布并核对 digest。正式测试实例切换到该 tag 后四场景全部通过；停桥、TS3 重启和 LiveKit 停止期间网页 P2P 通话保持，恢复后双向音频恢复。token 轮换需要重启 QuietZone（内存会话失效），网页用户须重新加入；桥接经新 token 恢复。详见 PROGRESS.md。

## 已确认的目标

沿用 [HANDOFF.md](../../HANDOFF.md) 的方案 B：Compose 按需启用官方 TS3 Server 和独立桥接服务；网页用户继续使用 QuietZone，TS3 用户继续使用原版客户端，不需要插件。每名网页用户在 TS3 侧有独立身份和连接，每名 TS3 用户在 QuietZone 侧映射为独立成员和 LiveKit 参与者；保留逐人音轨，禁止混成单个机器人，禁止回声/重复播放。首轮验收是同一频道的网页用户 A、B 和 TS3 用户 C、D，两端都看到四人且只有一份；各自本地静音/音量只影响本人；停掉桥接后 A、B 仍可沿原有 LiveKit SFU 或 P2P 通话。

## 已核实的事实

### 授权与服务端

- 官方 TeamSpeak 3 Server 稳定版 3.13.9：Windows 归档下载自 <https://www.teamspeak.com/en/downloads/>，SHA-256 `0886b75139a1c61278d1747555d5793bf49af37ff414228df605b0dea4c76a39` 与下载页校验值一致。
- 官方 3.13.9 `license.txt` 第 3.2.1 条：“Unlicensed”可免费用于 **非商业团体和消费者**，限制为 **一个虚拟服务器、最多 32 个槽位**；第 3.2.5 条说明官方 `TeamSpeak 3 SDK` 是单独付费授权。3.15 仓库 README 也说明无 license 文件时每个虚拟服务器 32 槽，授权逻辑与 3.13 相同。**商业部署需要单独确认/购买适当授权；以下不是法律意见。**
- 每个普通 TS3 语音客户端连接（包括为网页用户建立的桥接身份）都会占槽位。不能假设桥接是“免费额外成员”。首轮 4 人验证约需 4 个语音槽；ServerQuery 等管理连接是否占槽需实测确认，总规模必须为 TS3 原用户和管理连接留出预算（32 槽以下）。
- 官方 SDK 是付费的，不能当作无成本依赖。备选是纯协议实现的开源客户端库；这类库不与 TeamSpeak 官方绑定，上线前仍需确认许可和协议实现风险。

### 协议客户端候选

| 候选 | 用途 | 许可/成熟度 | 结论 |
| --- | --- | --- | --- |
| [`@honeybbq/teamspeak`](https://www.npmjs.com/package/@honeybbq/teamspeak/v/1.0.0-beta.34) | 纯 TypeScript 客户端：UDP 语音收发、ServerQuery、身份 import/export、事件 | MIT；1.0.0-beta.34（2026-12-19）；Node ≥22.12；小社区、beta；上游 CI 有 TS3/TS6 实机服务集成测试 | **首选做首轮 spike**，已在本分支 CI 通过四身份语音探针 |
| [`honeybbq/teamspeak-go`](https://github.com/HoneyBBQ/teamspeak-go) | 同作者 Go 移植，能力相同 | MIT；v1.0.0-beta.29；`go.mod` 要求 Go 1.26；当前 QuietZone 是 Go 1.25 | 如果最终桥接服务用 Go，先评估 Go 版本升级与维护成本 |
| [`ts3-nodejs-library`](https://github.com/Multivit4min/TS3-NodeJS-Library) | ServerQuery 管理/列举 | MIT；较成熟 | 只能做管理查询，不能承载逐用户语音；需要时作为辅助 |
| 官方 TeamSpeak SDK | 官方 C/C++ 客户端 SDK | 付费授权（3.2.5 条） | 首轮不采用；若开源库风险不可接受再评估 |

[`@livekit/rtc-node`](https://www.npmjs.com/package/@livekit/rtc-node/v/1.2.4) 为官方 Node 媒体 SDK（Apache-2.0），可用于桥接服务作为 WebRTC 参与者。TS3 库只收发已编码 Opus 帧，不提供编码器/解码器，下一阶段还需选 PCM/Opus 编解码模块并验证时延与 CPU。

## 已运行的可行性探针

代码在 [`bridge/ts3/spike`](../../bridge/ts3/spike)，工作流为 [`.github/workflows/ts3-bridge-spike.yml`](../../.github/workflows/ts3-bridge-spike.yml)（只由 `feat/ts3-bridge` 推送触发，不改主线 CI）。

- 用官方 `teamspeak:3.13.9` 容器作为一次性 TS3 服务端（digest 固定，与上游 teampeak-js 集成测试相同），`TS3SERVER_LICENSE=accept`。
- 一个 Node 进程依次建立四个互不相同的 TS3 身份：`qz-web-a`、`qz-web-b`、`qz-ts3-c`、`qz-ts3-d`；断言四个 clientID 互异、都进入频道。
- 从 `qz-web-a` 和 `qz-ts3-c` 各发送 8 个标记为 OpusVoice 的小帧（仅验证服务器按发送者转发，非可听音频）；断言 `qz-web-b` 和 `qz-ts3-d` 都按发送者的 clientID 分别收到至少 4 帧，且发送者听不到自己的帧。
- **结果：commit `10d1615` 的 “TS3 bridge spike” 工作流通过。** 这证明同一 Node 网关能并发持有多个独立 TS3 身份，逐发言者标注和逐人转发的底层能力可用；它**不等同**于已接通 LiveKit、已实现独立静音或已验收产品。
- 本机 Windows TS3 3.13.9 在 DSH 沙箱内启动后约 0.2 秒因本地 accounting 管道被拒绝访问（事件日志 `0xc0000409`）退出；因此探针在 GitHub Actions 的 Ubuntu runner 上运行。该现象是审查环境限制，不作为产品缺陷结论。
- 注意：连续重连或同时快速建连会触发 TS3 antiflood（错误 3329）；探针先等待服务端就绪并拉开建连间隔。

## 已落地：presence 垂直切片（无音频）

- **QuietZone 服务端**（`cmd/quietzone/bridge.go`）：`QUIETZONE_BRIDGE_TOKEN` 非空时启用 `POST /api/bridge/members`，用 `Authorization: Bearer <token>` 提交完整虚拟成员快照 `{members:[{id,name,channel}]}`；令牌未配置返回 404。输入校验 ID、昵称、频道、重复和与在线 session ID 冲突；租约 15 秒，无心跳自动过期；改动会进入 `revision`/`notify`。`/api/tree` 等快照包含这些成员并带 `bridge: true`，`id` 不得含连字符，便于前端按 `identity.split('-')[0]` 找成员。
- **Node 桥接控制面**（`bridge/ts3`）：轮询 `/api/tree`，给配置的 QuietZone 频道内每名非 bridge 成员建立一个独立 TS3 client（identity 用 `TS3_IDENTITY_FILE` 持久化，0600）；从第一个 client 的 `view.clientsIn(channelID)` 读取原生 TS3 成员，排除自己的 clientID，再以 UID/DBID 的 SHA-256 前缀生成稳定 `ts3<32hex>` ID 并登记回 QuietZone。每次 tick 重登记完整快照作为心跳；web 成员离开/停桥会断开对应 TS3 client 并清掉虚拟成员。
- 环境变量：`QUIETZONE_BRIDGE_TOKEN`（服务端与 bridge 共用，必须）、`QUIETZONE_BRIDGE_CHANNEL`（bridge 的 QuietZone 频道，正整数）、`QUIETZONE_URL`、`TS3_ADDR`、`TS3_SERVER_PASSWORD`、`TS3_DEFAULT_CHANNEL`、`TS3_IDENTITY_FILE`、`QUIETZONE_BRIDGE_INTERVAL_MS`。仅服务端环境变量需要配在 Go 进程，其余在 bridge 进程。
- **验证**：Go `bridge_test.go` 5 个测试覆盖令牌、404 禁用、快照替换、校验、租约、与 session ID 冲突；Node 单元测试覆盖 ID/昵称、QuietZone HTTP 接口、同频道/忽略 bridge 成员/逐 tick 幂等与 stop 清理。GitHub Actions run 52317691152（commit `c47aa94`，`ts3-bridge-spike.yml`）的 `checks`、`ts3-spike`、`ts3-presence` 全部通过；`ts3-presence` 在真实官方 TS3 3.13.9 与临时 QuietZone 服务上加入 Web A/Web B、TS3 C/D，断言两端四个独立成员，C 断开、B 离开、bridge stop 后双方都清理，无重复。
- **presence 切片留下的限制**：虚拟成员不占 `maxUsers` 名额；identity 以当前网页会话 `member.id` 为键，网页重登会得到新的 TS3 身份（尚未按稳定偏好 ID 持久化）；虚拟成员仅通过快照进入成员列表，尚未添加 UI 标识或设置入口；尚未配置 TS3 槽位预算与权限检查；presence 同步为 1 秒轮询。Compose profile、多频道同步与逐频道音频已在后续补齐。

## 已落地：音频切片（1+1 与 2+2）

- **网页→TS3**（`bridge/ts3/src/audio-bridge.mjs`）：桥接用只订阅的 LiveKit observer 进入 `quietzone-<频道>`，对每个 `TrackSubscribed` 的网页音频按 `participant.identity.split('-')[0]` 找网页成员，`AudioStream` 取 48k/单声道/20ms PCM，`opusscript` 以 32kbps 编成 Opus（≤484 字节），由该网页成员自己的 TS3 client `sendVoice`。忽略非网页参与者（包括桥接自己发布的 TS3 音轨），避免回声。
- **TS3→网页**：只选一个 leader TS3 client 监听 `voiceData`（忽略 whisper、空结束帧和非 Opus 编解码），用 `presence.nativeByClientID` 把 `clientID` 映到稳定虚拟成员 ID，再按每个虚拟成员建立自己的 LiveKit Room + `AudioSource`，以 `<虚拟ID>-0` 为 participant identity 发布独立音轨。逐人队列最多 50 帧，连接失败丢弃该批并等下一帧重试。
- **身份与令牌**：`livekit-token.mjs` 用 HMAC-SHA256 自签 LiveKit JWT；observer 仅 `canSubscribe`，每个 TS3 虚拟成员仅 `canPublish` + `microphone`。网页与 TS3 的映射沿用 presence 的 UID/DBID 哈希；每个网页成员的 TS3 identity 仍是持久化文件中的独立 identity。`main.mjs` 在三项 LiveKit 环境变量齐全时启动音频，否则仍可 presence-only；`PresenceBridge.afterTick` 每 tick 后调用 `AudioBridge.sync()`。
- **新依赖（已固定）**：`@livekit/rtc-node@1.2.4`（`@livekit/rtc-ffi-bindings` 原生绑定）与 `opusscript@0.1.1`（纯 JS/WASM libopus）；编码/解码和 JWT 另有本地单元测试。
- **验证**：GitHub Actions run [52441786124](https://github.com/avsba001/QuietZone/actions/runs/52441786124)（commit `bbbc583`）的 `checks`、`ts3-spike`、`ts3-presence`、`ts3-audio` 四项全部成功。`ts3-audio` 在 Ubuntu runner 上用官方 TS3 3.13.9 容器 + LiveKit 1.9.9 + 临时 QuietZone 服务，让一个网页用户在 LiveKit 发布 440Hz 正弦 PCM，经桥接由该网页成员的 TS3 身份送给 TS3 C（断言收到有效 Opus 帧并解码有能量）；再由 TS3 C 发送 880Hz Opus 帧，断言它被发布为独立 LiveKit 参与者且网页房间收到有能量 PCM。
- **后续补齐**：2+2 音频与逐监听者隔离见下节，真实浏览器/P2P 与逐人静音/音量见再下节；TS3 原生本地音量、真实设备听感/延迟/CPU、Compose/arm64、停桥恢复、重连/密钥轮换/多实例仍未完成。自动化测试不等于人工听感或生产验收。

### 2+2 音频与逐监听者隔离（2026-12-29）

- 新增 `bridge/ts3/test/audio-quad.integration.test.mjs`：Web A/B 各用独立 LiveKit Room 发布不同频率 PCM，同时在线的 TS3 C/D 均按发送方 clientID 收到两条独立 web 身份音轨；C/D 的音频分别发布为 `ts3<virtualId>-0` 独立 LiveKit 参与者，A/B 都收到两条有能量的独立音轨，并断言 A/B 的 TS3 clientID 不同、C/D 不收到自己的声音。
- 测试还模拟逐监听者静音：在 Web A 的 room 中对 TS3 C 的 `RemoteTrackPublication.setSubscribed(false)` 后，A 不再增加 TS3 C 的收帧而 B 继续收，且 A 仍能收 TS3 D。**这是 LiveKit SDK 订阅层的隔离烟测，不是浏览器按钮/音量 UI 验收。**
- 调试发现并修复了真实 bug（`5f69edd`）：`ensurePublisher` 对已创建的 publisher 返回 `existing.ready` 的 `undefined` 解析值，导致每个 TS3→LiveKit 音轨只送第一帧后队列被清空。修复为等待 ready 后返回 publisher 本身。
- CI 中 1+1 与 2+2 两个测试文件改为独立 matrix job、各自启动独立 TS3 容器，避免并行或紧接建连触发 antiflood 3329。最终 run [52447469487](https://github.com/avsba001/QuietZone/actions/runs/52447469487)（commit `97d622e`）全部成功。


### 真实浏览器与 P2P 验收（2026-12-29）

- 新增 `bridge/ts3/test/ui.integration.mjs` 与 CI job `ts3-ui`：Playwright Chromium 打开两个真实 QuietZone 页面（Web A 管理员、Web B 访客，fake media 设备、`direct:true`、`model:'off'`），并启动官方 TS3 3.13.9 + LiveKit 1.9.9 + 独立 bridge 进程；真实 TS3 C/D 由协议客户端接入。
- 断言：A 页面成员详情显示与 Web B 的“P2P 直连”；QuietZone 快照与两页均显示 Web A/B、TS3 C/D 四名成员；两个页面都出现 TS3 C/D 的播放音轨（`audio[data-qz-voice]` playing，volume>0）；TS3 C/D 都收到来自 Web A/B 两个桥接 TS3 身份的音频；P2P 开启时桥接仍收到网页音轨。
- 断言逐人控制：A 点击 TS3 C 的“本地静音”后仅 A 页面中 C 的音量变 0，B 的 C 音量>0，A 的 TS3 D 音量>0，且 TS3 C 继续收到网页音频（本地静音不切断远端发送）；取消静音后 A 把 C 的成员音量设为 50%，仅 A 的 C 音轨 volume ≈0.5，B 的 C 与 A 的 D 仍≈1。
- GitHub Actions run [52448577441](https://github.com/avsba001/QuietZone/actions/runs/52448577441)（commit `c2fef67`）的 6 个 job（含 `ts3-ui`）全部成功。该测试验证浏览器播放元素与音量状态，不是人工耳机听感；TS3 原生客户端本地音量 UI、停桥恢复、真实设备延迟/CPU 仍未验收。



### 停桥故障隔离与反洪泛恢复（2026-12-29）

- `bridge/ts3/test/ui.integration.mjs` 扩展了故障场景：页面保持 5 秒会话心跳并统计 P2P `inbound-rtp` 音频包；对 bridge 发送 `SIGKILL`，要求 Web A/B 的页脚仍为“已连接语音”、P2P 音频包在停桥后和租约过期后继续增长；不依赖 bridge 清理消息，要求虚拟成员在 15 秒租约后消失并从两页成员列表移除；随后重启 bridge，要求虚拟成员 ID 与停桥前相同、TS3 C 视角每个网页身份只有一个、页面音轨重新播放、TS3 C/D 再次收到两路网页音频。
- 首次运行暴露真实可靠性问题：重启 bridge 后在 TS3 反洪泛窗口内收到 `3329 banned (flood prevention)`，而每秒重试会持续延长封禁。修复（commit `6e98e75`）：`PresenceBridge` 在连接失败后按全局指数退避（8s→16s→32s→…，上限 60s，成功后复位），连接失败时断开并释放 Client socket；新增单元测试覆盖退避、到期重试、成功后复位。
- GitHub Actions run [52467754615](https://github.com/avsba001/QuietZone/actions/runs/52467754615)（commit `6e98e75`）的 7 个 job 全部成功，`ts3-ui` 用时约 140 秒并输出 `bridge crash isolation and recovery passed`。
- 当时尚未覆盖（2026-12-30 已补正常 SIGTERM、TS3 重启、LiveKit 断连、token 轮换，见顶部故障矩阵）：正常 `SIGTERM` 停桥、TS3 Server 重启/不可用、LiveKit 断连、token 轮换、多实例并发，以及这次修复后的正式服务器复测；多实例仍未验证；该场景的浏览器验证仍使用 fake mic 与协议 TS3 客户端。

### Compose 可选 profile 与 linux/amd64 镜像（2026-12-29）

- `compose.yaml` 默认 profile 仍是 `lab`、`sfu`、`stun` 三服务。新增 `profiles: [ts3]` 的 `ts3`（官方 `teamspeak:3.13.9` 固定 digest、主机网络、数据卷 `./ts3-data:/var/ts3server`）与 `ts3-bridge`（`ghcr.io/avsba001/quietzone-ts3-bridge:${QUIETZONE_TS3_TAG:-latest}`、`network_mode: host`、数据卷 `/data`、只读挂载 `./tls:/suite/tls`）。**只有 `docker compose --profile ts3 up -d` 才启动这两个服务。**
- `lab` 新增 `QUIETZONE_BRIDGE_TOKEN: ${QZ_TS3_TOKEN:-}`；未设置时默认部署的 `/api/bridge/members` 仍关闭。bridge 环境变量：`QZ_TS3_TOKEN`、`QZ_TS3_QUIETZONE_URL`（未设则由 `WEB_PORT` 组成回环 HTTPS URL）、`QZ_TS3_VOICE_PORT`、`QZ_TS3_QUERY_PORT`（默认 19011）、`QZ_TS3_QUERY_PASSWORD`（默认回退 `QZ_SECRET`；复用已有 TS3 数据时须与现有 serveradmin 密码一致）、`QZ_TS3_FILETRANSFER_PORT`（默认 19033）、`QZ_TS3_INTERVAL_MS`、`QUIETZONE_TS3_TAG`；`QZ_TS3_CHANNEL` 仅为旧单频道路径保留，多频道镜像不再用它限制同步范围。TS3 语音 UDP 端口可放行；raw ServerQuery 与文件传输监听地址绑 `127.0.0.1`，使用非标准本地端口以避免与宿主已有 TS3/ServerQuery 冲突（共享宿主发现的真实冲突，见下）；商业/非商业许可限制仍适用。
- `bridge/ts3/Dockerfile` 基于 `node:22-bookworm-slim`，只拷贝生产依赖与 `src`；`docker-entrypoint.sh` 在 HTTPS 模式下等待并信任 `QUIETZONE_TLS_CA_FILE`（由 compose 指向 `./tls/cert.pem`），不关闭 TLS 验证。bridge 以容器 root 运行、无公开新端口（host network 的 TS3 语音/桥接内部访问除外），/data 持久化 identity。
- `tests/compose-standalone.sh` 默认/可选 profile 配置断言覆盖镜像、主机网络、卷、环境变量、TLS CA 路径和令牌；`tests/check.sh` 原本就会调用它。分支 CI 的 `ts3-compose` job 执行该脚本，并通过 `docker buildx build --platform linux/amd64` 构建 bridge 镜像，在容器内确认 OS/架构为 linux/amd64 且 `@livekit/rtc-node`、`@honeybbq/teamspeak/client`、`opusscript` 可导入。
- `.github/workflows/container.yml` 的 publish job 已追加 `quietzone-ts3-bridge` 的 linux/amd64 构建与 GHCR 推送步骤（main→latest、dev→dev、tag→同名及 sha）。该 workflow 不会由分支 push 触发，因此**发布步骤尚未实跑**；需合并后验证。
- GitHub Actions run [52450935218](https://github.com/avsba001/QuietZone/actions/runs/52450935218)（commit `eef7277`）与 run [52461840600](https://github.com/avsba001/QuietZone/actions/runs/52461840600)（commit `e9ef8c4`，query/file 端口可配置后）的 `ts3-compose` 等全部 job 均成功。

### 正式服务器联合验收与回滚（2026-12-29）

- 验收前备份正式部署到 `/opt/quietzone/backups/before-ts3-profile.lMQgJT`（目录 700；包含 `compose.yaml`、`.env`、`tls/`、`private/`、`data/`、`runtime/`、`check.sh`、镜像列表、证书指纹、`SHA256SUMS` 与在线 SQLite 一致性备份）。SQLite `integrity_check=ok`、8 张表；备份位于正式服务器，不进入仓库。
- 正式服务器上另有独立运行的 TeamSpeak 容器占用 `10011/TCP` 等端口；未停止/修改它。为此把 TS3 query/file transfer 端口做成可配置项，默认 `19011/19033` 且仅绑定 `127.0.0.1`（commit `e9ef8c4`）。本次测试按用户确认改用 `11268/UDP`（`11289` 被占用）。
- 测试镜像：将分支 Go linux/amd64 二进制替换进正式原有 `sha-d289740…` app 镜像的 `/quietzone`（该查询范围内无 frontend/lab 差异，保持原前端资产）；bridge 用分支源码在正式机构建 linux/amd64 镜像。临时切换为分支 `compose.yaml` 与含测试 tag、新 `QZ_TS3_TOKEN`、TLS CA 和上述端口的临时 `.env`，执行 `docker compose --profile ts3 up -d`。
- 正式服务器实测结果：两个真实 QuietZone 页面（fake mic、`direct:true`、`model:'off'`）加入并显示“P2P 直连”；四名成员（Web A/B + TS3 C/D）双向可见；TS3 C/D 都收到来自 Web A/B 两路桥接 TS3 身份的音频，两页都播放 TS3 C/D 音轨；Web A 本地静音 TS3 C 只让其本页 C 音量为 0，B 的 C 与 A 的 D 仍>0，且 TS3 C 继续收到网页音频；取消静音后 Web A 把 C 成员音量设为 50%，仅 A 的 C 音轨≈0.5，B 的 C 与 A 的 D 仍≈1。`/api/bridge/members` 无令牌 401、带令牌 200；测试会话清理后成员为 0。
- 第一次验收后曾按安全流程回滚并验证 `check.sh`；随后用户要求保留测试部署供其亲自测试：正式服务器再次完整备份到 `/opt/quietzone/backups/before-ts3-live.zsJ1bH`（内容与校验同上），并以 commit `6805987` 重新构建 `ts3-live-6805987` app/bridge 镜像、写入新 token 后启动 `docker compose --profile ts3 up -d`。
- **正式服务器历史状态（2026-12-29 早先）**：`lab`、`sfu`、`stun`、`ts3`、`ts3-bridge` 五服务运行，使用 `ts3-live-6805987` 测试镜像；该版本随后在“多频道树、成员路由与每频道音频”一节中更新为 `ts3-channels-8a3ca49` 的 bridge，`lab` 仍保持 `ts3-live-6805987`。
- 回滚方式：若用户要求停止测试，使用 `/opt/quietzone/backups/before-ts3-live.zsJ1bH` 恢复 `compose.yaml`/`.env`，停止移除 `ts3`/`ts3-bridge` 并 `docker compose up -d` 回到默认三服务，同时清理 `ts3-data/`、`ts3-bridge-data/` 与测试镜像。`container.yml` 的发布推送路径仍未实跑（分支 push 不触发）。
- 边界：自动化验证使用 fake microphone 与协议 TS3 客户端，未做人工听感/真实设备延迟，未验证 TS3 原生客户端本地音量 UI、跨重登稳定 identity 与槽位上限；停桥（SIGKILL）后的网页通话持续与重启恢复已在后续 CI 验证；正常 SIGTERM、TS3 重启、LiveKit 断连与 token 轮换已由 2026-12-30 故障矩阵补测；多实例仍未验证；不能据此宣称生产常驻该扩展。

### 多频道树、成员路由与每频道音频（2026-12-29）

- **ServerQuery 适配层**（`bridge/ts3/src/ts3-query.mjs`）：以 `serveradmin` raw TCP 登录（环境变量 `TS3_QUERY_HOST/PORT/USER/PASSWORD`），暴露频道/客户端列表及频道创建、编辑、移动、删除和成员移动。实测正式 TS3 默认 ServerQuery 限流为 `10 条 / 3 秒`；适配层加 400ms 命令间隔、短 524 重试，`PresenceBridge` 的频道树只在 QuietZone 树变化或每 10 秒刷新，其余 tick 只取一次客户端列表。
- **频道树同步**（`bridge/ts3/src/channel-sync.mjs`）：持久化 `TS3_CHANNEL_MAP_FILE`（0600）；QuietZone 频道 1 复用 TS3 默认频道，其余公开频道按名称/父子层级/顺序创建或复用同名 TS3 频道，并同步改名、移动、创建、删除；不删除 TS3-only 频道。**锁定/密码频道不向 TS3 开放**：锁定时删除其 TS3 镜像，解锁后再重建；不向 TS3 客户端暴露密码。每次同步最多 10 秒缓存，QuietZone 树变化立即触发。
- **成员路由**：`PresenceBridge` 为所有公开频道中的网页成员各建独立 TS3 客户端，网页切换 QuietZone 频道时用 ServerQuery 移动其现有 TS3 identity；TS3 原生成员按所在 TS3 频道映射回对应 QuietZone 频道，未映射 TS3 频道中的用户忽略。通过 UID/已知自身 UID 过滤桥接自己的 ghost 身份；桥进程被强杀后，若旧 identity 仍在线（521 too many clones），等它超时消失后再连接，避免触发 3329 反洪泛封禁。
- **每频道音频**：`AudioBridge` 为每个活跃 QuietZone 频道建立独立 LiveKit observer（房间 `quietzone-<频道>`），每频道一个 leader TS3 客户端监听原生语音；TS3 用户发布到其当前频道房间，网页用户只订阅本频道房间。频道被删除/锁定或成员换频道时关闭旧流/旧 publisher；非本频道音频不转发。
- **测试**：`channel-sync.test.mjs`（映射持久化/改名/移动/删除/锁定/保留 TS3-only），`channel-presence.test.mjs`（多频道成员切换、锁定清理、ghost 等待），`channels.integration.test.mjs`（真实 TS3 query/临时 QuietZone 服务的创建、移动、改名、删除、密码锁定/解锁、网页切换频道、TS3 移动、未映射 TS3 频道、TS3-only 保留），`audio-channels.integration.test.mjs`（Web A/TS3 C 在频道 1、Web B/TS3 D 在频道 2；各 TS3 用户只听到本频道网页成员，各网页房间只收到本频道 TS3 音轨）。
- **CI**：GitHub Actions run [52475965178](https://github.com/avsba001/QuietZone/actions/runs/52475965178)（commit `8a3ca49`）的 9 个 job 全部成功（`checks`、`ts3-spike`、`ts3-presence`、3 个 `ts3-audio` 矩阵、`ts3-ui`、`ts3-compose`、`ts3-channels`）。`ts3-ui` 同时验证强杀 bridge 后 Web A/B 的 P2P 音频继续、虚拟成员按 15 秒租约消失、重启后 ghost 过期并恢复。
- **正式测试部署更新（2026-12-29）**：在正式服务器先备份到 `/opt/quietzone/backups/before-ts3-channels.4uRDV9`（停 `ts3`/`ts3-bridge` 后复制 compose/.env/tls/private/data/runtime/ts3-data/ts3-bridge-data、`SHA256SUMS` 全部校验通过、SQLite `integrity_check=ok`、8 表），然后仅重建 `ts3` 与 `ts3-bridge`（`lab`/`sfu`/`stun` 容器 ID 未变），bridge 使用 `ts3-channels-8a3ca49` linux/amd64 镜像，`.env` 增加与现有 serveradmin 一致的 `QZ_TS3_QUERY_PASSWORD`。冒烟结果：QuietZone 的 4 个公开频道与 TS3 的 4 个频道名称/父子关系完全一致、频道映射 4 项、默认频道正确；ServerQuery 登录成功；未授权 `/api/bridge/members` 返回 401；bridge 日志无错误；生产 `check.sh` 通过（4 频道、页面/脚本/模型 200、证书、STUN 回环）。
- **边界/未完成**：ServerQuery 口令保存在正式服务器 `.env`（不进入仓库）；若在 TS3 侧修改 serveradmin 密码，必须同步更新 `QZ_TS3_QUERY_PASSWORD`。锁定频道不会出现在 TS3；已有同名 TS3 频道会被复用并随 QuietZone 改名/移动；密码频道解锁后才会创建。正常 SIGTERM、TS3 重启、LiveKit 断连、bridge token 轮换与 `container.yml` 发布路径已在 2026-12-30 验证；尚未验证查询密码轮换、多实例、virtual 成员计入 `maxUsers`/槽位预算，以及 TS3 原生客户端本地音量 UI、真实设备听感/延迟/CPU。

## 首阶段架构（后续待做：TS3/设备验收/发布）

```
网页 A/B ──LiveKit 房间── QuietZone Go 服务（成员/静音/权限/状态）
                              ▲
                        独立 bridge（Node/TS，默认不启用）
                              │  订阅网页用户已发布的音频轨
                              │  每个 TS3 用户发布为独立 LiveKit 参与者
                              ▼
              每个网页用户一个 TS3 客户端身份（持久化 identity）
                              │
                   官方 TS3 Server（可选 Compose profile）
                              ▲
                      TS3 原版客户端 C/D
```

- **独立旁路服务**：桥接放在单独的 Node/TS 服务容器里，通过内网控制接口同步频道/成员/静音状态并与 QuietZone 共享 LiveKit；不把 TS3 协议代码塞进主 Go 二进制。扩展默认关闭，停掉 bridge 后网页 A/B 的 LiveKit SFU/P2P 通话必须保持可用（故障隔离边界）。
- **身份映射**：网页用户 → 一个导出的 TS3 identity（私钥保存在服务端持久存储，不进入仓库或日志）；TS3 用户 → 以 TS3 UID/server group 稳定标识映射到 QuietZone 合成成员 ID，不使用会变化的 clientID 或仅昵称。网页成员到 TS3 client 的连接、TS3 用户到 LiveKit participant 的连接都必须一对一并分别发布/订阅，**不能混音**。
- **音频方向**：网页→TS3：bridge 从 LiveKit 订阅每名网页用户的音频，经对应 TS3 身份发送；不发送回该用户。TS3→网页：bridge 的 leader TS3 client 监听 `voiceData` 按 clientID 区分各 TS3 用户，为每人建立独立 LiveKit participant 并发布；网页现有本地静音/成员音量按稳定成员 ID 生效。发送者本人和自己的音频永不被桥接回来，防止回声。
- **网页 P2P**：网页客户端即使两个网页成员之间走 P2P，仍会把处理后的麦克风轨发布到 LiveKit；P2P 只暂停相应 peer 的 SFU 订阅。已通过 `ts3-ui` 验证：页面显示“P2P 直连”时，桥接仍收到网页音轨并送到 TS3，TS3 音轨也仍在两个网页中播放。
- **权限/频道**：当前已按公开 QuietZone 频道同步名称/层级/顺序并路由成员；锁定/密码频道不向 TS3 开放，解锁后才镜像重建。管理员移动和文字消息尚未跨系统同步；初始原型不改变现有语音采样率或上游模型策略。
- **首轮测试矩阵**：A/B 网页 + C/D TS3，同一频道；各自独立音轨、双方能区分四人、A 静音 C 不影响 B/D、C 在 TS3 静音 B 不影响 A/D、双向无回声/不重复、停 bridge 后 A/B 仍可 SFU/P2P 通话。然后测断线重连不重复、TS3 槽位上限、AFK/forced mute、桥接与管理命令失败不影响主服务。

## 下一步（按依赖顺序）

1. **用户人工验收（当前阶段）**：用户已用 2 个网页 + 1 个原版 TS3 客户端完成真实双向通话；仍需用真实设备/耳机验收网页逐人本地静音/音量、TS3 原生客户端本地静音/逐人音量、听感、延迟/CPU 与长时间稳定性。当前正式测试实例为官方 tag `sha-666c154…`，切换前备份 `/opt/quietzone/backups/before-ts3-fault-deploy.X7LMX7`；发现问题按该备份回滚。
2. **稳定身份与状态**：当前 identity 是当前网页会话 `member.id`，重登会换 TS3 身份；需要可信 bridge 专用状态或稳定客户标识，再持久化 identity、偏好、断线重连和清理策略。
3. **生命周期与权限**：正常 SIGTERM、TS3 重启、LiveKit 停止/恢复、bridge token 轮换已由故障矩阵验证；仍需补强会话过期、心跳/租约竞争、publisher 重连压力、队列上限、管理员强制闭麦联动、TS3 槽位/`maxUsers` 与权限检查。token 轮换需要重启 QuietZone，网页内存会话会失效并要求重新加入，尚无零中断轮换。
4. **扩展门禁与运维**：商业授权确认、上游 beta 升级策略、多实例/长时间运行、arm64 bridge（如需）及槽位上限仍待决定；合并与首次发布路径已按用户指令完成，生产常驻仍以人工验收与授权/槽位确认为前提。
