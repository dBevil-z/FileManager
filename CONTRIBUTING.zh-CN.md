# 参与开发

[English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md)

欢迎帮助完善 FileManager。建议先阅读 [README](README.zh-CN.md)、[路线图](ROADMAP.zh-CN.md) 和[插件 SDK](docs/plugins.zh-CN.md)。可通过 [Issues](https://github.com/dBevil-z/FileManager/issues) 提交可复现问题或具体工作流建议。

## 开发

按照 README 安装 Linux 依赖，准备 Rust 1.93 或更新的工具链、Node.js 24.15+（24.x）与 pnpm 10.34.9：

```bash
pnpm install --frozen-lockfile
pnpm desktop
```

## 清理本地编译产物

构建和测试完成后，先确认运行的是安装副本，退出从 `target/debug` 启动的程序。项目内运行以下命令，第一条只列出范围和占用量，第二条才执行清理。

```bash
pnpm clean:build
pnpm clean:build --apply
```

也可以直接运行 `python3 scripts/clean_build.py`，执行时追加 `--apply`。只清理当前仓库的 Cargo 调试程序、调试和发布中间文件，以及 Vite 生成的 `dist/index.html` 和 `dist/assets`。保留 `target/release/filemanager`、安装包、用户安装目录、数据库、备份、依赖下载缓存和其他项目。遇到构建锁、输出目录重定向或嵌套挂载会停止。请勿与构建、打包或测试并行执行。

清理后，下次构建会重新编译依赖。若只做临时排查，可以用 `CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=1 pnpm desktop` 减少增量缓存和调试符号占用。

## 检查

```bash
pnpm check
pnpm check:translations
pnpm test
pnpm build
cargo fmt --all --check
cargo test -p filemanager-core
# 使用独立显示环境，避免受当前桌面剪贴板服务影响：
GTK_USE_PORTAL=0 NO_AT_BRIDGE=1 xvfb-run -a dbus-run-session -- cargo test -p filemanager
pnpm tauri build --no-sign
```

原生剪贴板测试使用独立 selection，不覆盖用户剪贴板；文件测试使用临时数据和回收站。`FILEMANAGER_TEST_HOME`、`FILEMANAGER_DATA_DIR` 用于隔离开发场景，不要把真实文档当作破坏性测试夹具。

Linux workflow 在 Ubuntu 24.04 执行检查；稳定标签在验证后触发独立的签名 Release 工作流，已公开产物禁止覆盖。见[发布指南](docs/releases.zh-CN.md)，单个 CI 环境不等于所有桌面均兼容。

## 架构

- `crates/filemanager-core`：文件操作、任务、SQLite、撤销、预览和插件执行。
- `src-tauri`：GTK/WebKitGTK、剪贴板、托盘、全局快捷键与 KDE/D-Bus。
- `src`：React/TypeScript 界面和共享主题令牌。
- `plugins`：独立 JavaScript 工具与最小模板。

新增小工具先考虑插件。SDK 改动应同时更新 API 版本/兼容规则、模板、文档与能力边界测试。

## Pull request

说明触发条件、原先行为、修改结果和相关验证。桌面改动请注明发行版、桌面与 X11/Wayland 会话；界面改动附真实明暗截图和键盘/焦点检查。

文件操作保留冲突检测、取消和恢复；预览或插件改动检查缓存字节、后台进程生命周期及闲置释放。不要提交构建产物、日志、本地数据库、凭据和私人文档。

中文、英文贡献均可。行为或安装流程变化时，请同步两种语言的公开文档。

## 许可证状态

FileManager 源码采用 [MIT 许可证](LICENSE)。第三方依赖继续遵循各自许可证，新增分发声明时请同步记录。
