# QuietZone TS3 Bridge

QuietZone ↔ TeamSpeak 3 双向桥接服务（方案 B，可选扩展）。从零部署见 [TS3 部署教程](../../docs/ts3-bridge/DEPLOY.md) 与 [AI 部署任务书](../../docs/ts3-bridge/AI-DEPLOY.md)；完整的方案背景、验证记录、生产操作和剩余限制见 [docs/ts3-bridge/README.md](../../docs/ts3-bridge/README.md) 与 [PROGRESS.md](../../PROGRESS.md)。

> 可选扩展，已随 `main` 发布；默认不随 `lab`/`sfu`/`stun` 启动，只在 `docker compose --profile ts3` 时启用。正常 SIGTERM、TS3 重启、LiveKit 断连和 bridge token 轮换已通过自动化与正式测试实例故障矩阵；真实 TS3 客户端本地音量 UI、真实设备听感/延迟仍需人工验收。

## 职责

- 把 QuietZone 公开频道树（名称、父子层级、顺序）同步到 TS3；QuietZone 频道 1 复用 TS3 默认频道。
- 为 QuietZone 中的每名网页成员维护独立 TS3 identity/client；网页成员切换 QuietZone 频道时移动对应 TS3 client。
- 把 TS3 原生成员按所在 TS3 频道映射回 QuietZone 虚拟成员；虚拟成员通过 `POST /api/bridge/members` 登记，带 15 秒租约与 `bridge: true` 标记。
- 按 QuietZone 频道隔离音频：
  - 网页房间 `quietzone-<频道>` 的音频经 Opus 编码由该网页成员的 TS3 client 发出；
  - 每个 TS3 原生成员发布为当前频道房间里的独立 LiveKit 参与者（identity `<虚拟成员ID>-0`）；
  - 网页音轨、TS3 音轨和桥接自己的发布者互相过滤，防止回声/重复。
- 密码或锁定的 QuietZone 频道不向 TS3 开放：锁定后删除其 TS3 镜像，解锁后再创建/复用；不向 TS3 客户端暴露密码。

## 环境要求

- Node.js ≥ 22.12（开发与 CI 使用 Node 22）；生产镜像基于 `node:22-bookworm-slim`。
- 可访问 QuietZone Go 服务、LiveKit 和 TS3 Server；TS3 ServerQuery（raw TCP）需可用 `serveradmin` 账号登录。
- QuietZone Go 服务端需设置相同的 `QUIETZONE_BRIDGE_TOKEN`；对应的 Go 实现位于 [cmd/quietzone/bridge.go](../../cmd/quietzone/bridge.go)。

## 快速启动

```bash
cd bridge/ts3
npm ci
QUIETZONE_URL=http://127.0.0.1:8445 \
QUIETZONE_BRIDGE_TOKEN=<与 QuietZone 一致> \
QUIETZONE_BRIDGE_CHANNEL=1 \
TS3_ADDR=127.0.0.1:9987 \
TS3_QUERY_HOST=127.0.0.1 \
TS3_QUERY_PORT=10011 \
TS3_QUERY_USER=serveradmin \
TS3_QUERY_PASSWORD=<TS3 serveradmin 密码> \
TS3_IDENTITY_FILE=./data/ts3-identities.json \
TS3_CHANNEL_MAP_FILE=./data/ts3-channels.json \
QUIETZONE_LIVEKIT_URL=ws://127.0.0.1:7880 \
LIVEKIT_API_KEY=<与 QuietZone 一致> \
LIVEKIT_API_SECRET=<与 QuietZone 一致> \
npm start
```

不设置三个 LiveKit 环境变量时只运行 presence 与频道同步（不处理音频）。`QUIETZONE_BRIDGE_CHANNEL` 当前为兼容旧单频道测试保留；多频道同步不再用它限定频道范围。

```bash
# 本地单元测试；涉及真实服务的集成测试在缺少环境变量时自动跳过
npm test

# 强制真实集成
TS3_ADDR=127.0.0.1:9987 QZ_URL=http://127.0.0.1:18445 \
QZ_BRIDGE_TOKEN=... LIVEKIT_URL=ws://127.0.0.1:19880 \
LIVEKIT_API_KEY=... LIVEKIT_API_SECRET=... \
node --test test/audio.integration.test.mjs
```

## 环境变量

| 变量 | 默认/必填 | 说明 |
| --- | --- | --- |
| `QUIETZONE_URL` | 默认 `http://127.0.0.1:8445` | QuietZone Go 服务地址；Compose 默认使用回环 HTTPS 与 WEB_PORT 组成 |
| `QUIETZONE_BRIDGE_TOKEN` | 必填 | 共享令牌；QuietZone 端变量同名，须与 Go 服务一致 |
| `QUIETZONE_BRIDGE_CHANNEL` | 必填正整数 | 旧单频道兼容参数；多频道镜像模式下不再作为频道过滤条件 |
| `QUIETZONE_BRIDGE_INTERVAL_MS` | 默认 1000 | presence/频道同步 tick 间隔，最小 100ms |
| `TS3_ADDR` | 默认 `127.0.0.1:9987` | TS3 语音地址 |
| `TS3_SERVER_PASSWORD` | 可选 | TS3 服务器密码（如有） |
| `TS3_DEFAULT_CHANNEL` | 可选 | 传给 TS3 client 的默认频道参数 |
| `TS3_IDENTITY_FILE` | 默认 `data/ts3-identities.json` | 每名网页成员的 TS3 identity；包含私钥，权限 0600，不进入日志/备份外传 |
| `TS3_CHANNEL_MAP_FILE` | 默认 `data/ts3-channels.json` | QuietZone 频道 ID → TS3 频道 ID 映射；权限 0600 |
| `TS3_QUERY_HOST` | 默认 `127.0.0.1` | ServerQuery 地址 |
| `TS3_QUERY_PORT` | 默认 10011（Compose 19011） | ServerQuery raw TCP 端口；Compose 默认仅绑定 127.0.0.1 |
| `TS3_QUERY_USER` | 默认 `serveradmin` | ServerQuery 用户 |
| `TS3_QUERY_PASSWORD` | 必填 | ServerQuery 密码；Compose 变量为 `QZ_TS3_QUERY_PASSWORD`（未设时回退 `QZ_SECRET`；复用已有 TS3 数据时须与当前 serveradmin 密码一致） |
| `QUIETZONE_LIVEKIT_URL`、`LIVEKIT_API_KEY`、`LIVEKIT_API_SECRET` | 三个同时设置才启用音频 | LiveKit 地址与签名密钥 |
| `QUIETZONE_TLS_CA_FILE` | 可选，容器入口使用 | HTTPS QuietZone 的 CA 文件路径；入口脚本等待并设置 `NODE_EXTRA_CA_CERTS`，不关闭 TLS 校验 |

Compose 可选 profile 还暴露 `QZ_TS3_TOKEN`、`QZ_TS3_VOICE_PORT`、`QZ_TS3_QUERY_PORT`、`QZ_TS3_FILETRANSFER_PORT`、`QZ_TS3_QUIETZONE_URL`、`QZ_TS3_INTERVAL_MS`、`QUIETZONE_TS3_TAG` 等变量，详见仓库 README/DEPLOY 的 `ts3` profile 说明。

## 目录

- `src/main.mjs`：配置读取与进程生命周期。
- `src/bridge.mjs`：多频道 presence/成员路由、租约心跳、TS3 ghost 等待与退避。
- `src/channel-sync.mjs`：静默频道树同步与映射持久化。
- `src/ts3-query.mjs`：ServerQuery 适配（400ms 命令间隔、短 524 重试、频道/成员操作）。
- `src/ts3-gateway.mjs`、`src/audio-bridge.mjs`、`src/audio-codec.mjs`、`src/livekit-token.mjs`：TS3 客户端、逐频道 LiveKit 音频、Opus 编解码与 JWT。
- `src/identity-store.mjs`、`src/names.mjs`、`src/quietzone.mjs`：identity 持久化、ID/昵称映射、QuietZone HTTP 客户端。
- `test/`：单元测试与真实 TS3/LiveKit/浏览器集成测试。
- `Dockerfile`、`docker-entrypoint.sh`：linux/amd64 运行镜像。

## 行为与限制

- 频道树只在 QuietZone 树变化或每 10 秒刷新；其余 tick 只查询一次 TS3 客户端列表。ServerQuery 实测限流为 10 条/3 秒，适配层按 400ms 间隔节流并保留短 524 重试，不要随意删除。
- 强杀 bridge 后 TS3 可能保留同 UID 的 ghost client；桥接等待它从 TS3 消失后再用持久 identity 重连，避免 521（too many clones）和 3329（反洪泛）。
- 虚拟成员不占 QuietZone `maxUsers`；网页重登会生成新的 session member ID，因此当前会得到新的 TS3 identity；TS3 槽位/权限预算尚未配置。
- 锁定/密码频道不在 TS3 中显示；已有同名公开 TS3 频道会被复用并随 QuietZone 改名/移动；TS3-only 频道不会被删除。
- 断线恢复：TS3 voice client/ServerQuery 使用上游自动重连并退避；LiveKit observer/publisher 断线后重建；TS3 client 重连期间 web→TS3 音频泵保留 LiveKit 订阅、丢弃断线帧后继续。正常 SIGTERM、TS3 容器重启、LiveKit 停止/恢复、bridge token 轮换已由 `test/faults.integration.mjs` 和正式测试实例验证；token 轮换需重启 QuietZone，网页需重新加入。
- 尚未验证：查询密码轮换、TS3/LiveKit 长时间故障与反复重启、多实例、TS3 原生客户端本地音量 UI、真实设备听感/延迟/CPU、槽位与 `maxUsers` 预算、跨重登稳定 identity。
- 改动与验收证据见 [PROGRESS.md](../../PROGRESS.md)；部署与回滚步骤见 [DEPLOY.md](../../DEPLOY.md) 和 [docs/ts3-bridge/README.md](../../docs/ts3-bridge/README.md)。
