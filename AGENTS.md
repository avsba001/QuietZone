# QuietZone 协作入口

开始前依次阅读 [交接](HANDOFF.md)、[进度](PROGRESS.md) 和 [部署说明](README.md)，再检查当前分支和工作区。以代码和实际测试为准。不要将实验记录当作产品承诺。

- 延续用户已确认的限制。改动上游模型、采样率或传输策略前先说明理由。
- 任何提交都不要包含 private、tls、用户录音、测试口令、令牌或真实服务器地址。检查 git diff --cached。
- 修改后运行 go test ./...、npm ci、npm run build、bash tests/check.sh 及 node tests/channels.mjs（需要 Chromium）。涉及模型时另跑 bash prepare.sh 和 node tests/wasm.cjs。涉及通话时记录实际设备、路径、收发包和限制。没有环境就标为待验证。
- 每次交接更新 PROGRESS.md 的日期、完成项、可重现证据、失败项和下一步。架构或用户决定有变时同步 HANDOFF.md。不要用“代码已有”代替“联调通过”。
- 发布检查 GitHub Actions 的 channels、test、publish 三项、GHCR 镜像标签及实际可拉取性。不要清理用户的部署目录或替换已经生成的私钥。
