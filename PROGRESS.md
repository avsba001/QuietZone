# 验证进度 · 2026-12-13

当前基线为 QuietZone 05a。接手先看 [HANDOFF.md](HANDOFF.md) 和 [README.md](README.md)。以下区分功能实现、实验观察和线上联调。

## 已验证

- [首个成功发布的工作流](https://github.com/avsba001/QuietZone/actions/runs/49071040255) 对应 e04639508006cf0d3af477756f0f788867386123。test、publish 均成功。可回滚至 ghcr.io/avsba001/quietzone:sha-e04639508006cf0d3af477756f0f788867386123。匿名读取 latest 索引确认 linux/amd64、linux/arm64。首次 CI 失败原因是 curl 在证书生成前启动，随后修复。
- 已核对 latest 与 sha 标签均可匿名读取。首发索引 sha256:ac5912eaa17e975409fa154a148cb9b07f1189102c09907b6577b66f80778457。下载 amd64 的网页层，层摘要及 SHA256SUMS 全部匹配，rn.wasm 和页面脚本存在。尚未验证 ARM64 实机。
- 重新拉取并校验 ONNX、ORT Web、LiveKit JS 和 RNNoise 源文件，编译 WASM，合成帧输出非零。CI 测 HTTPS、WSS 控制、错误 PIN、10 人各分配 8 个对端、第 11 人拒绝、管理员禁止直连。这里的配对数量不代表实际打通的媒体连接数。
- 用户实测 Chrome 158 在自签 HTTPS 页面能用麦克风及 WSS。无 STUN 时两端候选均为零，加入 STUN 后同页回环发收各 956 包。未推断其他浏览器或跨设备结果。

### 04 版用户 PC 单线程短测

| 模型 | 音频时长 | 平均 RTF | P95 每 10 ms 输入块 | 缓冲异常 |
| --- | ---: | ---: | ---: | ---: |
| RNNoise | 9.89 s | 0.062 | 0.90 ms | 0 |
| GTCRN | 13.80 s | 0.131 | 2.90 ms | 2 |
| DPDFNet | 24.60 s | 0.172 | 2.30 ms | 0 |

RTF 不等于总 CPU 占用。DPDFNet 初始化约 17.14 秒，包含加载时间。未确认长时稳定性或主观音质。正式默认模型未定。

### 05a 原型

- Chromium 模拟输入下 GTCRN 和 DPDFNet 的 WASM 2、4 线程均有输出，受限环境出现过积压。软件 GPU 路径 GTCRN 有非零输出。DPDFNet 曾超出 storage buffer 限制，强制 Split 和 Concat 使用 CPU 后仅跑通短帧，尚未证明有效语音输出。无可用 GPU 的初始化回退已观察到。
- 测试沙箱启动 LiveKit 时报 netlinkrib: operation not permitted。仅模拟 SDK 连接验证了管理员关闭直连动作，未打通实际双端媒体。不能把控制测试写作 SFU 或 P2P 通话通过。

## 接手后的第一轮验收

1. 在 Linux 真机按 README 拉取，记录镜像 digest、docker compose ps、日志中是否监听成功，确认 7880 不对公网开放。测试数据删除密钥、IP、JWT 后再分享。
2. 两台电脑戴耳机，管理员和普通成员分别进入，双方关闭直连，确认双向 SFU 音频和实际收发包递增。先解决自签 WSS、LiveKit 授权及 ICE 路由异常。
3. 开启直连，验证 P2P 有声、对应 SFU 订阅停止。管理员禁用及用户自停后检查切回耗时、丢音和双播。手机加入后始终 SFU。验证 WebRTC Protect、无 UDP、断线重连。
4. 在相同输入下比较单线程、2/4 线程和真实 GPU，留存脱敏指标；连续运行至少 30 分钟，关注 RTF、P95、待处理量与缓冲异常。
5. 通过后将本地降噪输出接入通话，补齐质量统计、TURN/TLS、TCP 控制。后续再推进身份、频道及不保留记录的图文聊天。

更新记录请写明版本、设备、复现方式、结论和下一步。每轮只把有证据的条目移入已验证区。
