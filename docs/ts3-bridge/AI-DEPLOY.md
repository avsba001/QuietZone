
# QuietZone + TeamSpeak 3 免 Git 部署任务书

将本文件、同版本的 `compose.yaml`、[部署教程](DEPLOY.md) 及必要镜像 tag 交给具有目标机器终端权限的 AI。只在指定主机上执行授权操作。不要在聊天中输出私钥、口令、令牌、完整 `.env` 或完整渲染配置。部署前必须备份现有部署。

## 用户可复制的指令

> 在我指定的 Linux 主机 `/opt/quietzone` 部署带可选 TS3 桥接的 QuietZone，启用 `ts3` profile。先备份现有配置和 TS3 数据，不要覆盖已有数据或密钥。使用已发布且可拉取的正式镜像 tag；若镜像尚未发布，停止并告知我，不要用源码构建或旧 main 镜像顶替。确认 TeamSpeak 许可和 32 槽限制，选好公网语音 UDP 端口；生成新的 TS3 共享令牌与查询口令，保留已有 `QZ_SECRET`/`QZ_ADMIN`/`QZ_PIN`。启动后验证五个服务、频道树与成员同步、双向音频和未授权 401；只报告访问方式、镜像 tag、备份位置、验收结果与未验证项。

按实际环境修改示例；已有实例只更新明确要求的字段，不重建无关服务，不清空数据。

## 一、检查现状

1. 确认主机、部署目录、维护窗口、Linux、Docker Engine、Compose v2.24.4+、OpenSSL、curl、空闲端口与安全组/NAT。不要清空防火墙或影响 SSH。
2. 检查现有 `compose.yaml`、`.env`、`data/`、`tls/`、`runtime/`、`ts3-data/`、`ts3-bridge-data/` 与运行中的容器。已有实例先备份：停 `ts3-bridge` 与 `ts3`，保存配置、证书、数据与哈希，SQLite 用一致性备份；细节见 [部署教程第 4 节](DEPLOY.md#4-修改升级备份与回滚)。
3. 核对 TeamSpeak 许可：Unlicensed 仅限非商业、一个虚拟服务器、最多 32 槽；每个网页用户对应的 TS3 身份也占槽。商业部署须另行确认授权。不要将测试实例当作已获商业授权。
4. 确认 QuietZone 镜像包含桥接后端；只配 TS3 profile 搭配旧 `main` 镜像时 `/api/bridge/members` 不存在。确认 `ghcr.io/avsba001/quietzone:<tag>` 与 `ghcr.io/avsba001/quietzone-ts3-bridge:<tag>` 都已由 main/dev/tag 的容器工作流发布且可拉取；未发布时停止并报告，不得用源码本地构建或未验证 `latest` 顶替。部署只走 Docker Compose 的 pull/up 流程。
5. 端口：除网页、媒体、STUN 外，TS3 语音 UDP `QZ_TS3_VOICE_PORT` 必须对外可达且不与 `MEDIA_UDP_PORT`/`STUN_PORT`/宿主已有服务冲突；查询 `QZ_TS3_QUERY_PORT`、文件 `QZ_TS3_FILETRANSFER_PORT`（默认 19011/19033）只绑定 `127.0.0.1`，不对外放行；不要公开 7880。若宿主机已有独立 TS3/ServerQuery 占 10011 等端口，保留它不动，给本扩展选不同端口。

## 二、参数与凭据

- `PUBLIC_IP`、`DOMAIN`、`SELF_SIGNED`、`PUBLIC_IP=auto` 的规则与 [main AI 部署任务书](../../AI-DEPLOY.md) 相同；至少检查公网 HTTPS、媒体 TCP/UDP、STUN UDP 与 TS3 语音 UDP 的入站映射。共享 NAT/多出口时使用已核实的入口 IPv4，不用域名替代 `PUBLIC_IP`。
- 新装可生成新的 `QZ_SECRET`、`QZ_ADMIN`、`QZ_PIN`（可空）、`QZ_TS3_TOKEN`、`QZ_TS3_QUERY_PASSWORD`。已有实例保留原有密钥，只追加 TS3 所需变量和镜像 tag；不要把密钥输出到聊天或部署记录。
- `QZ_TS3_QUERY_PASSWORD` 同时用于 TS3 `serveradmin` 与 bridge 的 ServerQuery；新装可用生成的随机值，复用已有 `ts3-data/` 时必须填当前 `serveradmin` 密码（以原部署记录/首次启动日志为准，不在聊天中展示）。不一致会导致 bridge 查询登录失败，不能换成不匹配的新随机值。
- `SELF_SIGNED=true` 时无需 `QZ_TS3_QUIETZONE_URL`；bridge 等待并信任 `tls/cert.pem`。`SELF_SIGNED=false` 时必须设置 `QZ_TS3_QUIETZONE_URL=http://127.0.0.1:${WEB_PORT}`（替换端口）。
- 只有未锁定公开频道会同步到 TS3；锁定/密码频道不向 TS3 开放，解锁后才重新镜像。频道 1 复用 TS3 默认频道；已有同名公开 TS3 频道会被复用并随 QuietZone 改名/移动；TS3-only 频道保留。`QZ_TS3_CHANNEL` 仅为旧单频道模式保留，不再限定多频道同步范围。

## 三、新装与启动

在选定目录放置同版本 `compose.yaml`。默认镜像 tag 为 `latest`；正式部署建议在 `.env` 追加 `QUIETZONE_TAG=<发布 tag>` 与 `QUIETZONE_TS3_TAG=<同一发布 tag>`（同一次发布，不能只固定一个）。已有 `.env` 不执行覆盖初始化。不要启用 shell 跟踪，也不要把完整 `.env` 写入报告。

~~~bash
docker compose version
(
set -eu
umask 077
test -f compose.yaml
set -C
secret=$(openssl rand -hex 32)
admin=$(openssl rand -hex 16)
pin=$(openssl rand -hex 8)
ts3token=$(openssl rand -hex 32)
ts3query=$(openssl rand -hex 24)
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
QZ_TS3_TOKEN=$ts3token
QZ_TS3_QUERY_PASSWORD=$ts3query
QZ_TS3_VOICE_PORT=11269
QZ_TS3_QUERY_PORT=19011
QZ_TS3_FILETRANSFER_PORT=19033
EOF_ENV
)
~~~

新装首次启用（正式镜像）：

~~~bash
docker compose config --quiet && docker compose --profile ts3 pull && docker compose --profile ts3 up -d
~~~

若只更新参数而未改变镜像 tag，可跳过 `pull`，直接：

~~~bash
docker compose config --quiet && docker compose --profile ts3 up -d
~~~

已有实例升级：先按第一节备份；保留 `data/`、`tls/`、`ts3-data/`、`ts3-bridge-data/` 和旧密钥；只修改明确要求的字段/tag，用本版本 `compose.yaml` 后执行 `docker compose --profile ts3 pull && docker compose --profile ts3 up -d`（只改参数时可不 pull）。不要执行会改变未授权服务的全局清理命令。

## 四、验收

1. `docker compose --profile ts3 ps` 应有 `lab`、`sfu`、`stun`、`ts3`、`ts3-bridge` 五个 running；检查 `docker compose --profile ts3 logs --tail 100 ts3-bridge` 出现 `TS3 bridge started (multi-channel mirror)` 且无反复 `401`/`521`/`524`/`3329`/`TS3 bridge tick failed`。
2. 验证未授权桥接口 401（自签模式可用 `--cacert tls/cert.pem`；反代模式用回环 HTTP）：

~~~bash
curl --cacert tls/cert.pem -s -o /dev/null -w '%{http_code}' -X POST \
  -H 'Content-Type: application/json' --data '{"members":[]}' \
  https://127.0.0.1:11266/api/bridge/members
echo
~~~

3. 浏览器登录页面，确认 QuietZone 原有公开频道正常。用原版 TS3 客户端连接服务器公网地址/域名与 `QZ_TS3_VOICE_PORT`，核对 TS3 频道名称/父子层级与 QuietZone 公开频道一致；频道 1 对应 TS3 默认频道；锁定/密码频道不在 TS3 中。若没有真实 TS3 客户端或无法从外部网络连接，明确标为未验证。
4. 移动测试：网页用户切换 QuietZone 频道后，其 TS3 身份进入对应 TS3 频道；TS3 用户切换频道后在 QuietZone 对应频道出现。两端确认同频道可以双向通话、跨频道互不串音；网页本地静音/成员音量只影响本页对应成员。停 `ts3-bridge` 后网页 A/B 的原有通话应保持；自动化故障矩阵已覆盖 SIGKILL、正常 SIGTERM、TS3 容器重启、LiveKit 停止/恢复和 bridge token 轮换。token 轮换需重启 QuietZone，网页内存会话失效，用户需重新加入。
5. 自签/证书、STUN、公网入口与基础网页连通性验收沿用 [main AI 部署任务书](../../AI-DEPLOY.md) 第四节；另外确认 `19011`/`19033` 只在回环监听、TS3 语音 UDP 对外可达、TS3 许可与槽位不超限。
6. 报告部署目录、镜像 tag（`QUIETZONE_TAG`/`QUIETZONE_TS3_TAG`）、TS3 语音端口、备份路径、频道/成员/音频/401 验收结果与未验证项。凭据只告知管理员在私密终端查看 `.env`，不在聊天中展示。

## 五、备份、回滚与异常

- 升级或改配置前备份：先 `docker compose --profile ts3 stop ts3-bridge ts3`，复制 `compose.yaml`、`.env`、`tls/`、`private/`、`data/`、`runtime/`、`ts3-data/`、`ts3-bridge-data/`，对 `data/channels.sqlite` 使用 SQLite 一致性备份并做 `integrity_check`，写入 `SHA256SUMS`；详见 [部署教程第 4 节](DEPLOY.md#4-修改升级备份与回滚)。
- 回滚到上一版本：停 `ts3-bridge`/`ts3`，恢复旧 `compose.yaml`/`.env` 与旧 tag；必要时恢复 `ts3-data/`、`ts3-bridge-data/`，再 `docker compose --profile ts3 up -d`。不要用较新数据库覆盖旧数据，不得擅自删除数据目录或替换私钥。
- 取消扩展：`docker compose --profile ts3 stop ts3-bridge ts3`，`docker compose --profile ts3 rm -sf ts3-bridge ts3`，恢复启用前 `compose.yaml`/`.env` 后 `docker compose up -d`；保留 `ts3-data/`、`ts3-bridge-data/` 除非用户明确要求删除。移除 `QZ_TS3_TOKEN` 后接口关闭，虚拟成员 15 秒内过期。
- 缺少 `QUIETZONE_BRIDGE_TOKEN`/`TS3_QUERY_PASSWORD`：补齐 `QZ_TS3_TOKEN`/`QZ_TS3_QUERY_PASSWORD`；查询密码必须与现有 TS3 `serveradmin` 一致。
- `docker compose pull` 找不到 bridge tag：说明 tag 未发布或写错；不要用未验证 `latest` 顶替，也不要改为源码本地构建。停止部署，确认 main/dev/tag 容器工作流发布成功后重试，或改用已发布 tag。
- `524`/`3329`/`ClientIsFlooding`：只运行一个 bridge 实例，避免手动高频查询或连续重启，等待封禁过去；不要缩短查询节奏。`521`：强杀后旧 TS3 identity 尚在，桥接会等待超时后重连，不要连续重启或多个实例共用 identity 文件。
- TS3 看不到某频道：锁定/密码频道按设计不同步；解锁后等待一个同步周期。现有同名公开 TS3 频道会被复用并随 QuietZone 改名/移动。TS3 槽位满时减少并发或解决授权，不要绕过许可。
- 当前尚未验证或未完成：真实 TS3 客户端本地音量 UI、真实设备听感/延迟/CPU、多实例、查询密码轮换、槽位与 `maxUsers` 预算、跨重登稳定 identity。正常 SIGTERM、TS3 重启、LiveKit 断连和 bridge token 轮换已由自动化与正式测试实例故障矩阵验证；如实报告，不用代码存在替代联调通过。
