# TeamSpeak 3 双向桥接（方案 B）· 分支调研与首阶段方案

> **状态（2026-12-28）**：仅在 `feat/ts3-bridge` 分支推进，未并入 `main`；扩展默认关闭，现有网页通话行为不变。本阶段只完成授权/库核查、可复现语音探针和设计草案，未实现桥接服务。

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

## 首阶段架构草案（待实现）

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
- **音频方向**：网页→TS3：bridge 从 LiveKit 订阅每名网页用户的音频，经对应 TS3 身份发送；不发送回该用户。TS3→网页：bridge 通过 VoiceReceiver 按 clientID/session 区分各 TS3 用户，为每人建立独立 LiveKit participant 并发布；网页现有本地静音/成员音量按稳定成员 ID 生效。发送者本人和自己的音频永不被桥接回来，防止回声。
- **网页 P2P**：网页客户端即使两个网页成员之间走 P2P，仍会把处理后的麦克风轨发布到 LiveKit；已在本地查看 `frontend/direct.ts` 与 `Tree.vue`，P2P 只暂停相应 peer 的 SFU 订阅。桥接作为额外的 LiveKit 订阅者理论上仍可收到音轨，但必须在真实 LiveKit 上验证，不能只靠静态判断。
- **权限/频道**：首轮只映射一个 QuietZone 频道 ↔ 一个 TS3 频道；未确认双方入房权限前不转发。之后才扩到频道树、频道密码、管理员移动和文字消息。初始原型不改变现有语音采样率或上游模型策略。
- **首轮测试矩阵**：A/B 网页 + C/D TS3，同一频道；各自独立音轨、双方能区分四人、A 静音 C 不影响 B/D、C 在 TS3 静音 B 不影响 A/D、双向无回声/不重复、停 bridge 后 A/B 仍可 SFU/P2P 通话。然后测断线重连不重复、TS3 槽位上限、AFK/forced mute、桥接与管理命令失败不影响主服务。

## 下一步（按依赖顺序）

1. **单频道垂直切片**：在分支建立最小 `bridge` 控制接口与可选 compose profile，先跑通“一个网页用户 ↔ 一个 TS3 用户”的双向单音轨，再接 2+2。验收前仍保持默认关闭。
2. **LiveKit Node 接入**：验证 `@livekit/rtc-node` 在容器（amd64/arm64）里的构建/运行、订阅轨、发布独立参与者、释放；选定 Opus 编解码并测量端到端时延/CPU。
3. **身份与状态**：确定 identity 持久存储位置（建议服务端 SQLite/挂牌目录，权限 0600、不进日志）、TS3 UID→合成成员的稳定 ID、频道快照与 bridge 断线重连协议。
4. **静音/音量验收**：把现有网页逐人本地静音、成员音量扩展到合成成员；TS3 原生单独聆听控制在 C/D 本地验证。
5. **扩展门禁**：商业授权确认、上游 beta 版本固定与升级策略、桥接失败隔离测试、槽位配置上限；满足后才讨论合并主线。
