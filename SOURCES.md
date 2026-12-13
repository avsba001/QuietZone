## 来源与差异
LocalAudio-Plugin 652153bd2337919c7cce9254fc954a04f20c1f7c，audio/src/denoise_engine.cpp 和 tools/fetch_dependencies.py。
https://github.com/NingQ197/LocalAudio-Plugin
RNNoise v0.2 904a876d，rnnoise_data-0b50c45.tar.gz SHA256 4ac81c5c0884ec4bd5907026aaae16209b7b76cd9d7f71af582094a2f98f4b43。以 Zig 0.13 wasm32-wasi 编译，补标量路径 OPUS_CLEAR 兼容头。构建时解压 https://media.xiph.org/rnnoise/models/rnnoise_data-0b50c45.tar.gz 中 src/rnnoise_data.c 和 .h 到 https://github.com/xiph/rnnoise 的 v0.2 源码，放入 wrap.c 及 src/os_support.h，使用 bash build.sh。
GTCRN 和 DPDFNet 的原始 ONNX 文件来自 https://github.com/k2-fsa/sherpa-onnx/releases/tag/speech-enhancement-models ，校验值见 SHA256SUMS。
参照 Sherpa-ONNX v2.0.1 的在线 STFT 和重采样在 JS 中实现。48→16 kHz 使用 7920 Hz 截止，16→48 kHz 使用 7200 Hz 截止，宽度均为 6。RNNoise 保持 48 kHz。浏览器底层硬件采样转换由系统管理。单声道，ONNX Runtime Web 1.31.1 WASM 单线程、多线程或 WebGPU 混合执行。页面缓冲、调度及数值精度与原生插件存在差异，未做逐样本一致性验证。降噪实验室与通话各自独立。
