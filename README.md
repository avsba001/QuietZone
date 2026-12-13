# QuietZone

[![Container](https://github.com/avsba001/QuietZone/actions/workflows/container.yml/badge.svg)](https://github.com/avsba001/QuietZone/actions/workflows/container.yml)

自托管网页语音实验项目。当前版本提供一个最多 10 人的测试频道、独立的 PC 降噪实验室和 WebRTC 回环诊断。**通话尚未接入 AI 降噪。** 请仅向可信测试人员开放。

[开发交接](HANDOFF.md) · [验证进度](PROGRESS.md) · [模型来源](SOURCES.md) · [协作入口](AGENTS.md)

## Linux 快速部署

需要 Git、OpenSSL、Docker Engine 和 Compose v2。使用 host 网络，宿主机端口须空闲。与 8443 的旧版可并行，和 05a 共用端口，不能同时启动两个 05 系列实例。

```bash
git clone https://github.com/avsba001/QuietZone.git
cd QuietZone
bash start.sh 服务器IPv4
```

将最后一项替换为客户端可达的 IPv4。脚本首次生成 private/ 下的配置与口令，拉取应用镜像和 LiveKit，打印成员 PIN 与管理员 ADMIN。后续启动沿用配置。不要分享 ADMIN、SECRET 或 tls/key.pem。

| 地址 | 用途 |
| --- | --- |
| https://服务器IPv4:8444/ | 混合语音频道 |
| https://服务器IPv4:8444/lab/ | 降噪、试听、导出 JSON |
| https://服务器IPv4:8444/probe-page | ICE、麦克风、WSS 回环检测 |

- 放行 TCP 8444、TCP 7881、UDP 7882 给测试用户。7880 保留给服务器内部信令。若在 NAT 后，映射媒体端口并检查 private/livekit.yaml 中 node_ip。
- 用 `docker compose logs --tail 30 lab` 核对证书 SHA256 指纹。建议安装可信证书。部分浏览器会拒绝自签 WSS。启动脚本不会更改系统信任。
- 初始使用 Google STUN 测试，第三方可见公网 IP。可在 private/lab.env 修改 STUN 或置空后重建 lab。P2P 可能向对端公开地址，关闭后仍可能通过 UDP 访问 SFU。
- 老用户可在停用旧版 05a 后将原 private/ 和 tls/ 安全复制到新目录，再执行 bash start.sh。不要覆盖现有密钥。首次部署后换 IP 需同时更新 private/lab.env 的 HOSTS 和 private/livekit.yaml 的 node_ip，随后执行 docker compose up -d --force-recreate。

## 更新及回滚

```bash
cd QuietZone
git pull --ff-only
bash start.sh
docker compose ps
```

镜像地址为 `ghcr.io/avsba001/quietzone:latest`。若 GHCR 返回 denied，仓库所有者可将容器包可见性设为 Public，或者用有 read:packages 权限的账号执行 `docker login ghcr.io`。仓库公开和容器包权限独立。

main 推送后运行测试、编译 RNNoise、校验模型与运行库、构建 Linux amd64/arm64 镜像。发布 latest 和 sha-完整提交号。v 开头的标签另发布同名镜像。PR 只运行检查。可在 Actions 手动运行。回滚时在项目 .env 设置 `QUIETZONE_TAG=sha-已成功发布的完整提交号` 再运行 bash start.sh。恢复追踪最新版时移除该设置。停止服务执行 `docker compose down`，保留 private/ 和 tls/。

## 本地开发

Node 22、OpenSSL、Python 3、Bash、curl、unzip、tar、sha256sum。先执行 bash tests/check.sh。完整构建使用下面的命令。大文件来自固定版本的依赖，运行时由容器本地提供。

```bash
python3 -m venv /tmp/quietzone-build
source /tmp/quietzone-build/bin/activate
pip install ziglang==0.13.0
bash prepare.sh
node tests/wasm.cjs
docker build -t quietzone:local .
```

源码运行时应用还需要同机 LiveKit 和环境变量。首次使用请优先使用 Compose。当前验证范围见 [PROGRESS.md](PROGRESS.md)。
