# QuietZone 开发交接

## 当前版本 · 2026-12-13

- 独立测试服运行应用提交 `e6b4b94`；未替换正式环境。部署只重建 Go 应用，LiveKit 未重启，原有频道数据和证书保留。旧应用和前端文件已留回滚副本；使用环境现有配置，勿提交私有部署文件。
- 频道聊天在 `cmd/quietzone/chat.go` 和 `frontend/Tree.vue`。仅当前频道可读写，随频道状态约每 1.5 秒刷新；每频道内存保留最近 50 条，进程重启清空。管理员拖拽移人复用现有移人接口。
- 静音停止麦克风采集并取消发布、撤下 P2P 发送；播放受限不再阻止静音。回声消除和自动增益可与 AI 同开；AI 与浏览器降噪不叠加。音乐模式绕过这些处理；手机和双声道仍不运行 AI。
- 下一步：用两个真实设备和不同网络验证双向收音、静音与恢复、各模型听感和长时稳定性，以及公网 ICE 路径。HTTPS 与本地合成麦克风测试不代表这些项目已验收。


通话 AI 首版：`frontend/denoise.ts` 复用 48 kHz AudioWorklet 与单线程 WASM Worker，输出一条音轨供 SFU 和 P2P 共用。设置默认关闭，手机、音乐模式和双声道绕过。失败停止发布并提示静音，不回落到原始麦克风。Go 部署要随前端打包 `prepare.sh` 产出的模型和运行库，以及 `lab/audio.js`、`lab/engine.js`。下一步验证测试服资源与真实麦克风、长时负载和听感。

频道音质：Go 端 cmd/quietzone/audio.go、SQLite channel_audio、管理员 POST /api/audio，前端 AudioProfile.vue、profile.ts、Tree.vue 和 direct.ts。修改生效时保留静音重连。音乐模式后续应默认绕过 AI 降噪；FEC 与带宽自适应仍由 WebRTC 协商，未实现独立开关。

最新：Go 版已接入可选 P2P 与 SFU 回退。反代需转发 /api/direct 的 WebSocket Upgrade 并保留原始 Host。手机、禁用策略和未主动选择直连的客户端仅使用 SFU。管理员限制按会话生效。桌面每人最多 8 条；首次使用需在设置中明确开启，静音时关闭直连。下一步跨网络验证、故障恢复冷却及通话降噪。

最新：Go 对切换、移人、退出和过期发起 LiveKit RemoveParticipant，并按频道及身份版本校验信令。入口 /rtc 和 /rtc/ 必须转给 Go 并支持 WebSocket 升级；LiveKit API 仅允许后端访问，禁止客户端直连绕过校验。清退失败有限重试，非强一致。下一步测公网媒体路径及异常恢复。

## 最新状态（覆盖下方早期预览说明）

Go 频道树已接可选 LiveKit SFU；`-max-users` 默认 10。配置 QUIETZONE_LIVEKIT_URL、LIVEKIT_API_KEY 和 LIVEKIT_API_SECRET 后启用。客户端轮询发现换房后停止旧音轨、保留静音并按需重连。尚未实现服务端强制撤销旧连接及 Go P2P 信令，勿视为安全隔离。后续优先测试客户端不配合断开时的服务端清退。测试服务器与 05a 独立，不要提交真实配置。

## Go 频道树

正式技术栈已起步：cmd/quietzone 提供 Go + SQLite 频道树，frontend/Tree.vue 是独立本机界面。它不替换 05a，也不提供语音。下一步按频道隔离 LiveKit 与 P2P，并验证切换和管理员移动后的旧音轨清理。

## 项目边界

当前是 Voice Lab 05a 的验证原型。Linux Docker Compose 部署，Node HTTPS 服务与 LiveKit SFU 分开运行。正式项目计划 Go + Vue 3 + TypeScript + SQLite，未迁移。不要误以为当前已有正式身份、聊天、独立频道或通话内 AI。不上 Cloudflare Workers，不捆绑 Caddy，无服务器 AI 推理。

## 用户已确认

- 全服同时在线最多 10 人。PC 优先 WebRTC P2P，每人最多 8 条。手机只用 LiveKit 普通语音，不加载 AI。任一方关闭直连或被管理员禁止就走 SFU。全局、管理员、用户限制优先于自动选择。提醒 P2P 暴露地址。WebSocket 用于信令和聊天，没有 WebSocket 语音。
- 关闭 P2P 不等于禁用 UDP。后续需单独验证仅 TCP、TURN/TLS、劣化检测、切换和恢复冷却。WebRTC 完全不可用时提示检查 WebRTC Protect 和权限，不能认定安装了某个扩展。SFU 正常时尽量静默回退。
- Opus 默认 48 kbps，支持自由发言、VAD，取消 PTT。进入和退出提示音可开关，AFK 可配置。预留接收端指定用户降噪、屏幕和音乐共享。额外 E2EE 可选，默认关闭。当前 SFU 可访问媒体。
- 参考 TeamSpeak，昵称即可登录，本地身份密钥，支持导出导入。服务器和频道密码可选。管理员可移动成员。频道树及子频道，普通用户禁止创建临时频道。头像可持久化。频道文字和图片只实时转发，不落盘、不写日志、不保留历史，无私聊。中英双语及明暗主题为正式版方向。
- 保留自签 HTTPS/WSS，后续自建 CA、外置证书、代理及 HTTP/WS 模式。浏览器端没有脚本跳过 TLS 验证的功能。非本机 HTTP 通常无法采集麦克风。当前仅 HTTPS/WSS。项目许可证未最终确定，第三方许可在 lab/licenses、ws/LICENSE。

## 代码导览

| 路径 | 责任 |
| --- | --- |
| start.sh、compose.yaml | 初始化密钥、拉取双容器、复用本地状态 |
| lab-server.cjs | 自签证书、静态文件、/control、/probe、LiveKit /rtc 代理、临时 JWT、连接配对 |
| index.html、frontend/、lab/room.js | Vue 3 + TypeScript 房间界面；复用原有语音与信令逻辑。`npm run build` 将产物写入 lab/ |
| voice-lab-03.html | 独立麦克风、WSS、WebRTC 回环诊断 |
| lab/page.html、ui.js | 模型选择、试听、指标导出 |
| lab/audio.js、engine.js | AudioWorklet、Worker、分帧、处理与重采样 |
| prepare.sh、build-rn、SHA256SUMS | 下载锁定的资源并校验，编译 RNNoise。详见 SOURCES.md |
| tests、.github/workflows/container.yml | 本地检查、资源构建、双架构镜像发布 |

保持 LocalAudio-Plugin 652153bd 的采样路径。RNNoise 0.2 在 48 kHz 处理 480 样本帧。GTCRN 和 DPDFNet 按上游转为 16 kHz，再回 48 kHz，滤波参数见源码。JS 实现尚无逐样本一致性证明。GTCRN 和 DPDFNet 支持单线程、2/4 线程和 WebGPU + WASM。DPDFNet 的 Split/Concat 指定 CPU，防止超出着色器存储缓冲区上限。多线程依赖 COOP/COEP。不要在反代中丢弃响应头。GPU 初始化异常会新建 Worker 回退，运行期积压会停止。

## 降噪资源缓存

切换模型或 WebGPU 初始化回退仍会重建 Worker 和推理会话，不保留模型状态。`/lab/` 的 ONNX 与 WASM 使用浏览器私有 HTTP 缓存及基于内容的 SHA-256 ETag；内容不变时返回无响应体的 304，内容变化时返回新文件。HTML、脚本、信令与音频数据的缓存策略不变。若反代改写 Cache-Control 或移除 ETag，需按进度文档检查浏览器网络记录。

部署管理员可在 `private/lab.env` 分别设置 `RNNOISE_MODEL_URL`、`GTCRN_MODEL_URL`、`DPDFNET_MODEL_URL`。服务端提供无缓存的来源清单，CDN 源仅加入降噪 Worker 的 `connect-src`。浏览器直连 HTTPS CDN，拒绝重定向，以镜像内对应文件的 SHA-256 为准；留空走同源，不做失败回退。不要把运行库或通话音频迁到此下载路径。配置与 CORS 要求见 README。

## 真实边界与风险

- 当前为单个测试房间，管理员口令替代正式身份；成员 PIN 可留空开放访客。仅绑定 127.0.0.1 的 `LOCAL_PREVIEW=1` 支持验证入房和管理员身份，不启动媒体。禁止直连仅持续到会话结束。网站的安全边界限可信小范围联调。需评估重连、JWT 失效、口令限速、权限、信令生命周期及日志脱敏再对外运营。
- PC 目前始终向 SFU 发一份麦克风，即便全员直连。直连轨道解除静音并连接后，取消对应 SFU 订阅。每个对端共用一个播放器。切回时重新订阅可能短暂无声。待测短线恢复、重连和双播。10 人全允许时跳过 5 对连接。当前 ICE 失败兜底与 12 秒超时不能代替持续质量检测。
- 下一阶段先双端联调，后接入通话内降噪。计划用 MediaStreamAudioDestinationNode 输出同一处理后音轨，供 SFU 和各 P2P 链路共享。切换模型时保持静音与权限，关闭后停止 Worker 和媒体设备。手机维持独立轻量路径。不要将实验室的监听直接接扬声器用于通话。
