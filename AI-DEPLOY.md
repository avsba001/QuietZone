# QuietZone 免 Git 部署任务书

将本文件及同版本的 [compose.yaml](compose.yaml) 交给具有目标机器终端权限的 AI。只在指定主机上执行授权操作。不要在聊天中索要或输出私钥、口令、令牌、完整 .env 或完整渲染配置。

如用户明确要求启用 TS3 可选 profile，请改用 [TS3 AI 部署任务书](docs/ts3-bridge/AI-DEPLOY.md) 与 [TS3 部署教程](docs/ts3-bridge/DEPLOY.md)；不要直接按本文件开启 `ts3` profile。

## 用户可复制的指令

> 在我指定的 Linux 主机 /opt/quietzone 部署 QuietZone，采用免 Git 的 Compose 方案。我的公网出入口一致，使用 PUBLIC_IP=auto，已有 DDNS 域名 voice.example.com，Web TCP 11266，媒体 TCP 11267、UDP 11268，自动自签。请自动生成管理员、访客口令和共享密钥，保留已有数据，验证后只报告访问地址、证书指纹、验收结果和凭据所在位置。

根据实际情况修改示例。共享 NAT 可改为“入口 IPv4 为指定地址，手动模式。公网 Web TCP 11266 映射内侧 8444，媒体 TCP 和 UDP 分别同号映射”。使用已有宿主机 Nginx 时指定 SELF_SIGNED=false 和域名。

## 一、检查现状

1. 确认主机、工作目录、部署权限、维护窗口。检查 Linux、Docker Engine、Compose v2.24.4+、OpenSSL、curl、端口占用、安全组及 NAT 表。缺少入站映射时说明缺项，不能用出口推定共享 NAT 的入口。禁止清空防火墙或影响 SSH。
2. 先检查已有服务、.env、data、tls、runtime。已有实例先备份配置和原镜像摘要，停写后备份 SQLite。不要在旧数据库上同时启动新实例。
3. 优先使用用户提供的同版本文件。确认目标版本已发布后也可下载仓库的 `compose.yaml`。自动模式需要带 QZ_PUBLIC_IP 探测能力的新版应用镜像。核对发布版本，旧镜像不支持时明确说明，不能把未验证的 latest 当作支持版本。
4. 审查配置后仅启用默认 profile 的 lab、sfu 和 stun；除非用户明确要求，不要启用 `ts3` 可选 profile。不需要 Docker socket 或特权容器。主机网络下只开放实际的网页 TCP、两个媒体端口和 STUN UDP 端口（默认 3478）。7880/TCP 仅限本机。

## 二、选择地址模式

- 仅在确认有公网入口、出入口相同并允许外部 HTTPS 地址查询时使用 auto。启动时及此后每 5 分钟访问 api.ipify.org、checkip.amazonaws.com、ipv4.icanhazip.com，至少两家返回相同的有效 IPv4 才接受。失败保留上次地址，首次无缓存时每 30 秒重试。切换会短暂中断语音。
- 对共享 NAT、代理出口、多 WAN 或禁止外查的环境，PUBLIC_IP 填实际入口 IPv4。若无法确认，询问用户入口 IP 和映射表。不得把域名、URL 或端口填入该变量。
- DOMAIN 仅填已有 DNS 主机名或留空。自动模式优先用域名自签，换地址不重签；无域名则新 IP 对应新证书，需重新核对指纹。不自动管理 DNS，需另配 DDNS。
- WEB_PORT 对应本机监听端口，媒体 TCP/UDP 分别按相同号码映射。SELF_SIGNED=false 仅供同机 Nginx 代理至 http://127.0.0.1:WEB_PORT。对外仍使用 HTTPS。参考[反代配置](DEPLOY.md#3-可选-nginx-反代)，保留原 Host、WebSocket 和 COOP/COEP，覆盖 X-Forwarded-For，禁止将 /rtc 直连 7880。
- `STUN_PORT` 默认 3478，内置 coturn 只需放行该 UDP 端口；`STUN=local`（默认）按 PUBLIC_IP 或自动探测到的地址生成 STUN URL，可改外部 `stun:host:port` 或留空关闭。

## 三、新装与启动

在选定的新目录放置 compose.yaml。运行前按已确认信息替换示例端口、地址模式和域名。已有 .env 不执行初始化。不要启用 shell 跟踪，也不要将凭据内容保存到部署记录。

```bash
docker compose version
(
set -eu
umask 077
test -f compose.yaml
set -C
secret=$(openssl rand -hex 32)
admin=$(openssl rand -hex 16)
pin=$(openssl rand -hex 8)
cat > .env <<EOF_ENV
PUBLIC_IP=auto
DOMAIN=
WEB_PORT=11266
MEDIA_TCP_PORT=11267
MEDIA_UDP_PORT=11268
SELF_SIGNED=true
QZ_ADMIN=$admin
QZ_PIN=$pin
QZ_SECRET=$secret
EOF_ENV
)
```

`QZ_PIN` 可以留空（也可删除该行）；留空时访客无需口令即可加入，`QZ_ADMIN` 与 `QZ_SECRET` 仍必填。

已有实例只更新明确要求的字段，保留其他变量以及所有密钥。首次部署执行以下命令；已有实例单纯修改参数时跳过 pull，避免无关升级。

```bash
docker compose config --quiet && docker compose pull && docker compose up -d
docker compose ps -a
```

## 四、验收和异常处理

1. 检查 lab、sfu、stun 三个容器状态及脱敏日志。自动模式从 runtime/public-ip 获取当前地址，核对独立的公网入口信息，必要时检查 DDNS A 记录。不要将服务端出口查询成功直接视为用户可达。若没有有效缓存且探测失败，排查 HTTPS 出站、DNS、系统时间及证书；必要时使用用户确认的手动 IP。
2. 自签模式用可信 SSH 核对 `openssl x509 -in tls/cert.pem -noout -dates -fingerprint -sha256`。本机运行 `curl --cacert tls/cert.pem -fsS -o /dev/null -w '%{http_code}' https://127.0.0.1:11266/`，替换实际本机端口。反代模式分别检查本机回环 HTTP 和公网域名 HTTPS。不要关闭证书验证作为验收。
3. 外网使用公网端口检查网页、WebSocket 登录、麦克风授权和切换频道。两端在不同网络禁用 P2P，验证 LiveKit 双向收发，再按策略恢复直连。没有外部设备时分别标为未验证。未经许可不得主动改变生产网络、模拟公网换址或重启通话。
4. 自动模式可观察至少一个 5 分钟周期。同一地址不应重启中继。真实公网变化后检查文件、LiveKit 进程重启日志、证书和双向通话。若发现出口与入口不符，将 .env 中 PUBLIC_IP 改为已核实的真实入口，再执行 `docker compose up -d`；无需重置口令。
5. 出现故障时按原配置、原镜像与反代设置恢复。不得删除数据卷或覆盖较新的数据库。报告部署路径、外部入口、模式、映射、镜像版本、验收与未验证项、备份位置。告知管理员在私密终端查看 .env 中的 QZ_ADMIN；如设置了访客口令再查看 QZ_PIN（QZ_PIN 可留空），不向他人展示 QZ_SECRET。