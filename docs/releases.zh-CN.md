# 更新与发布

[English](releases.md) · [简体中文](releases.zh-CN.md)

官方仓库：[dBevil-z/FileManager](https://github.com/dBevil-z/FileManager)。安装包与版本说明见 [GitHub Releases](https://github.com/dBevil-z/FileManager/releases/latest)。

## 在应用中更新

默认在主窗口启动后后台检查一次官方稳定版本，不阻塞浏览。离线或检查失败时不弹窗。发现新版本后，可选择“下载并安装”“稍后提醒”或“跳过此版本”。选择“稍后提醒”或关闭弹窗后，可点击左下角“设置”上方的“有新版本”再次打开弹窗，下次启动时也会提醒。跳过或安装该版本后，侧栏提示消失。Drop Shelf 独立窗口不会检查更新。

从 **设置 → 关于与更新 → 软件更新** 或 **关于 FileManager → 软件更新** 可关闭“启动时检查更新”，也可点击“检查更新”手动检查，包括曾跳过的版本。不会自动下载安装或重启。下载过程中可关闭提示，稍后到软件更新面板查看进度或重启。

**更新线路** 同时用于获取更新清单和下载安装包。

- **自动（优先直连）**（`auto`，默认）先连接 GitHub，连接失败后通过 `gh-proxy.org` 重试。
- **仅 GitHub 直连**（`github`）始终直连 GitHub。
- **优先加速**（`accelerated`）先通过 `gh-proxy.org` 下载。连接失败或加速服务未发现更新时，直连 GitHub 重试。

第三方加速服务可以看到你的 IP 地址和公开下载请求。经加速服务获取清单时，应用会隐藏未经签名验证的更新说明和发布日期，可在 [GitHub Releases](https://github.com/dBevil-z/FileManager/releases) 查看。

所有线路均使用 HTTPS，安装前都由内置公钥验证安装包签名及签名内的版本号。签名不匹配、下载失败或仍有后台任务时不会继续安装。安装完成后由你点击“立即重启”。重启前应用会保存浏览会话，再次检查后台任务。

加速线路只在 FileManager 官方发布地址前添加固定前缀 `https://gh-proxy.org/`。修改设置中的 GitHub 展示地址不会改变公钥和以下更新源。

```text
https://github.com/dBevil-z/FileManager/releases/latest/download/latest.json
```

| 安装方式             | 更新行为                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 用户安装脚本         | 下载签名 `.bin`，验证后在本人拥有的安装目录内写入临时文件并原子替换；保留 `filemanager.previous` 供手动回退。无需 sudo。                |
| AppImage             | Tauri 验证并替换当前 AppImage；原文件所在目录须可写。                                                                                   |
| deb                  | 下载签名 deb，由 `pkexec /usr/bin/dpkg -i` 请求系统授权；不在应用内收集密码。取消授权或缺少 pkexec 时显示错误，可从 Releases 手动安装。 |
| 源码构建、未识别位置 | 可以检查版本，从 Releases 手动安装或重新构建。                                                                                          |

RPM 尚未发布；对应更新适配为将来打包预留，当前不宣称 RPM 兼容。

0.2.3 及以前的“检查更新”只打开网页。请先安装 0.2.4 或更新版本，以启用真正的更新功能。选择一种安装方式，避免多个桌面入口或旧进程继续驻留。升级前保存正在编辑的文件，完成文件传输。应用保留工作空间、设置、会话和操作历史。

**先恢复 GNOME 或 KDE 设置。** 如果启用了桌面集成，卸载、移动程序或降级前，先在 **设置 → 默认文件管理器** 点击 **恢复原设置**。GNOME 集成需要 0.3.2 或更高版本，KDE 集成需要 0.3.1 或更高版本。切换会重启 Portal，请先结束屏幕共享并关闭选择窗口。

如果程序无法启动，先完全退出 FileManager，在启用集成的 GNOME 或 KDE 用户会话中进入与启用时版本对应的可信源码目录，运行以下命令。最后一个参数可换成原可执行文件的绝对路径。请保留恢复记录，勿使用 sudo。

```bash
/usr/bin/python3 -I scripts/desktop-integration.py disable "$HOME/.local/bin/filemanager"
```

如需更新已启用的选择器后端，请在升级后先恢复原设置，再点击 **一键替换**。

用户安装默认目录为 `$XDG_DATA_HOME/filemanager-desktop/bin`，未设置 XDG 时为 `~/.local/share/filemanager-desktop/bin`。回退时先完整退出程序，将 `filemanager.previous` 复制为 `filemanager`，再启动。deb/AppImage 需要从对应旧版 Release 安装。当前只有一个已发布版本时，不会凭空出现更新；页面应显示“已是最新版本”。

## 维护者发布步骤

1. 更新 `package.json`、`src-tauri/tauri.conf.json`、两个 crate 的版本、锁文件和桌面元数据，同步更新应用内日志、两种语言的 README、原生截图和更新日志，并添加 `docs/releases/v版本.md` 中英文版本说明。
2. 运行前端、Rust/native、发布脚本测试和格式检查；执行 `python3 scripts/release.py check-version --tag v版本` 确认版本一致。
3. 推送源码，创建并推送稳定版本标签，例如 `git tag -a v0.3.3 -m 'FileManager 0.3.3'`、`git push origin v0.3.3`。
4. [发布工作流](../.github/workflows/release.yml) 先执行检查，再构建 deb/AppImage/用户安装包，生成版本绑定签名、`latest.json` 与 `SHA256SUMS`。安装包齐备后才公开 Release。
5. 下载 Release 产物，核对签名、校验和与原生启动。运行 [Linux 工作流](../.github/workflows/linux.yml) 并启用 `verify_public_update`，或将 `FILEMANAGER_UPDATE_BASELINE` 指向旧版可执行文件后运行 `cargo test -p filemanager published_release_can_upgrade_an_isolated_user_install --locked -- --ignored --nocapture`。测试覆盖公开更新源、签名下载、隔离安装和同版本检查。

工作流也支持手动输入已存在的稳定标签。已公开版本禁止覆盖安装包；有修复时发布新版本。普通源码推送和 PR 只运行检查，不会发布 Release。构建路径与依赖使用官方源，仓库不配置个人镜像。

## 签名密钥

GitHub Actions 使用两个仓库加密密钥：`TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。公钥保存在 Tauri 配置内，可以公开；私钥及其密码不得进入 Git、截图、日志或 Release 产物。

首次发布的本机密钥存放在仓库外 `~/.local/share/filemanager-signing/`，目录权限 0700，私钥与密码文件权限 0600。请维护者自行离线备份此目录；GitHub 不提供读取已配置 Actions 密钥的能力。**丢失私钥后，已安装客户端无法信任新密钥签名的更新**，需要安排手动迁移，不能只更换配置中的公钥。

本地签名构建从受保护的环境变量或私钥路径读取凭据；不要把密码写进命令历史。运行 `python3 scripts/release.py prepare --tag v版本` 会从现有构建生成发布目录；`verify` 校验资产、摘要、清单版本与目标匹配，它不是独立的签名验证器，运行时签名验证由 Tauri 完成。
