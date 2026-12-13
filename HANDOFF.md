# QuietZone 开发交接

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
| index.html、lab/room.js | 单房间 UI，选择性订阅、P2P 协商、管理控制 |
| voice-lab-03.html | 独立麦克风、WSS、WebRTC 回环诊断 |
| lab/page.html、ui.js | 模型选择、试听、指标导出 |
| lab/audio.js、engine.js | AudioWorklet、Worker、分帧、处理与重采样 |
| prepare.sh、build-rn、SHA256SUMS | 下载锁定的资源并校验，编译 RNNoise。详见 SOURCES.md |
| tests、.github/workflows/container.yml | 本地检查、资源构建、双架构镜像发布 |

保持 LocalAudio-Plugin 652153bd 的采样路径。RNNoise 0.2 在 48 kHz 处理 480 样本帧。GTCRN 和 DPDFNet 按上游转为 16 kHz，再回 48 kHz，滤波参数见源码。JS 实现尚无逐样本一致性证明。GTCRN 和 DPDFNet 支持单线程、2/4 线程和 WebGPU + WASM。DPDFNet 的 Split/Concat 指定 CPU，防止超出着色器存储缓冲区上限。多线程依赖 COOP/COEP。不要在反代中丢弃响应头。GPU 初始化异常会新建 Worker 回退，运行期积压会停止。

## 真实边界与风险

- 当前为单个测试房间，口令替代正式身份。禁止直连仅持续到会话结束。网站的安全边界限可信小范围联调。需评估重连、JWT 失效、口令限速、权限、信令生命周期及日志脱敏再对外运营。
- PC 目前始终向 SFU 发一份麦克风，即便全员直连。直连轨道解除静音并连接后，取消对应 SFU 订阅。每个对端共用一个播放器。切回时重新订阅可能短暂无声。待测短线恢复、重连和双播。10 人全允许时跳过 5 对连接。当前 ICE 失败兜底与 12 秒超时不能代替持续质量检测。
- 下一阶段先双端联调，后接入通话内降噪。计划用 MediaStreamAudioDestinationNode 输出同一处理后音轨，供 SFU 和各 P2P 链路共享。切换模型时保持静音与权限，关闭后停止 Worker 和媒体设备。手机维持独立轻量路径。不要将实验室的监听直接接扬声器用于通话。
