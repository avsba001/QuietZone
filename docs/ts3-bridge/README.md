# TeamSpeak 3 双向桥接（方案 B）· 分支调研与首阶段方案

> **状态（2026-12-29）**：仅在 `feat/ts3-bridge` 分支推进，未并入 `main`；扩展默认关闭，现有网页通话行为不变。已完成授权/库核查、四身份语音探针、presence、1+1/2+2 与每频道音频隔离、真实浏览器逐人静音/音量与 P2P 验收，以及多频道树/成员路由（名称、层级、移动、删除、密码频道保守屏蔽）。Compose `ts3` 可选 profile、bridge Dockerfile 和 linux/amd64 镜像构建已加入，并按用户要求保留为正式服务器常驻测试部署（当前 bridge 镜像 `ts3-channels-8a3ca49`，本轮备份 `/opt/quietzone/backups/before-ts3-channels.4uRDV9`）。正常 SIGTERM 停桥、TS3/LiveKit 故障矩阵、TS3 原生客户端本地音量 UI、真实设备听感/延迟与发布路径尚未完成。

> 组件运行、环境变量与排障说明见 [bridge/ts3/README.md](../../bridge/ts3/README.md)。

## 已确认的目标

沿用 [HANDOFF.md](../../HANDOFF.md) 的方案 B：Compose 按需启用官方 TS3 Server 和独立桥接服务；网页用户继续使用 QuietZone，TS3 用户继续使用原版客户端，不需要插件。每名网页用户在 TS3 侧有独立身份和连接，每名 TS3 用户在 QuietZone 侧映射为独立成员和 LiveKit 参与者；保留逐人音轨，禁止混成单个机器人，禁止回声/重复播放。首轮验收是同一频道的网页用户 A、B 和 TS3 用户 C、D，两端都看到四人且只有一份；各自本地静音/音量只影响本人；停掉桥接后 A、B 仍可沿原有 LiveKit SFU 或 P2P 通话。

## 已核实的事实
