# QuietZone

Go 频道版：管理员右键频道 → 频道音质。Opus 10 档为 8/12/16/24/32/48/64/96/128/192 kbps，支持自定义 6–320 kbps。新子频道默认动态继承，已有频道默认第 6 档。切档会短暂重连语音；音乐模式请求关闭回声消除、降噪及自动增益，建议戴耳机。码率为发送上限，双声道和 DTX 以设备与协商为准。

Go 频道版：右上角设置可选择音频设备、音量、主题和直连。双方主动开启 P2P 后可能互见公网 IP；仍向 SFU 发布语音。服务端 `QUIETZONE_DISABLE_P2P=1` 可全局禁用，`QUIETZONE_STUN` 可选单个 STUN 地址，未设时只收集本地候选。反代 `/api/direct` 须支持 WebSocket 并透传 Host（含端口），与 `/rtc` 一样转给 Go。

Go 频道树更新：支持管理员管理和拖拽排序、可选 LiveKit 语音。构建频道树后可运行 `go test ./...`、`npx playwright install chromium --only-shell`、`node tests/channels.mjs`。另将 `LIVEKIT_BIN` 指向 LiveKit 1.9.9 可执行文件并运行 `node tests/media.mjs` 做本机合成音频回归。前述 Go 功能未替换 Docker 版 05a。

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

将最后一项替换为客户端可达的 IPv4。脚本首次生成 private/ 下的配置与口令，拉取应用镜像和 LiveKit，默认允许访客留空进入，只打印配置项（含管理员口令，请勿分享）。已有部署要开放访客，在 `private/lab.env` 设 `PIN=` 并重建 lab 容器；非空仍要求成员口令。后续启动沿用配置。不要分享 ADMIN、SECRET 或 tls/key.pem。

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

## 自定义降噪模型 CDN

部署管理员可在 `private/lab.env` 中独立配置三个完整的 HTTPS 下载地址。只需填写要外置的模型；未配置或留空的模型仍从容器下载。

```dotenv
RNNOISE_MODEL_URL=https://cdn.example.com/quietzone/rn.wasm
GTCRN_MODEL_URL=https://cdn.example.com/quietzone/gtcrn_simple.onnx
DPDFNET_MODEL_URL=https://cdn.example.com/quietzone/dpdfnet_baseline.onnx
```

用已包含此功能的镜像部署后，修改配置并执行 `docker compose up -d --no-deps --force-recreate lab`。

- 上传与所用 QuietZone 镜像中 `lab/` 下完全相同的文件。浏览器校验 SHA-256，校验或下载失败会报错，不会静默改从容器下载。升级镜像时若模型变更，先上传新文件并使用新的版本化 URL。
- CDN 须直接返回文件（不重定向），使用浏览器信任的 HTTPS 证书，并发送 `Access-Control-Allow-Origin: *` 或允许 QuietZone 页面来源。建议为版本化文件开启 CDN 缓存。RNNoise 的 `rn.wasm` 包含模型及其推理代码；ONNX Runtime、Worker 和通话资源仍由容器提供。
- 下载地址会公开给访问降噪实验室的浏览器，不要在 URL 中放访问令牌或其他密钥。客户端直接连接 CDN，CDN 可见客户端地址，但不会收到麦克风音频。

## Go 频道树预览

需要 Go 1.25。PowerShell 先设置 `$env:QUIETZONE_BUILD_TREE='1'`，再执行 `npm ci`、`npm run build`、`go run ./cmd/quietzone`，打开 http://127.0.0.1:8445/。可通过环境变量 `QUIETZONE_ADMIN` 启用预览管理员；访客留空口令。当前不提供媒体，也不替换 05a。

## 本地开发

Node 22、OpenSSL、Python 3、Bash、curl、unzip、tar、sha256sum。先执行 `npm ci`、`npm run build`，再执行 `bash tests/check.sh`。完整构建使用下面的命令。大文件来自固定版本的依赖，运行时由容器本地提供。

```bash
python3 -m venv /tmp/quietzone-build
source /tmp/quietzone-build/bin/activate
pip install ziglang==0.13.0
bash prepare.sh
node tests/wasm.cjs
docker build -t quietzone:local .
```

Vue 首页构建到 `lab/room-ui.mjs` 和 `lab/room-ui.css`，由现有 Node HTTPS 服务和镜像提供。仅在本机预览时可设 `LISTEN_HOST=127.0.0.1`。实际通话还需要同机 LiveKit 和环境变量。首次使用请优先使用 Compose。当前验证范围见 [PROGRESS.md](PROGRESS.md)。
