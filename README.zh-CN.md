<p align="center">
  <img src="packaging/icon.svg" width="80" height="80" alt="FileManager 图标" />
</p>
<h1 align="center">FileManager</h1>
<p align="center">使用 Tauri 与 Rust 构建的 Linux 桌面文件管理器。</p>
<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md"><strong>简体中文</strong></a>
</p>
<p align="center">
  <a href="https://github.com/dBevil-z/FileManager/actions/workflows/linux.yml"><img src="https://github.com/dBevil-z/FileManager/actions/workflows/linux.yml/badge.svg" alt="Linux 检查" /></a>
  <img src="https://img.shields.io/badge/platform-Linux-8b73ef" alt="平台：Linux" />
  <a href="https://github.com/dBevil-z/FileManager/releases/latest"><img src="https://img.shields.io/github/v/release/dBevil-z/FileManager?color=6b8fcc" alt="最新发行版" /></a>
</p>

在一个窗口里找回上次打开的文档，对照两个目录整理素材，再把标签页和双栏布局存进工作空间。下次打开项目，就能从上次的位置继续。

[**下载 0.3.4**](https://github.com/dBevil-z/FileManager/releases/tag/v0.3.4) · [本版变化](docs/releases/v0.3.4.md) · [更新日志](CHANGELOG.zh-CN.md) · [升级指南](docs/releases.zh-CN.md)

![文件浏览器中的目录标签、地址栏、插画缩略图与右侧预览](docs/screenshots/filemanager-main.zh-CN.png)

<p align="center"><em>FileManager 0.3.4 · 主窗口使用示例文件与路径。</em></p>

[文件浏览](#文件浏览) · [系统选择器](#在其他应用中选择文件) · [局域网分享](#在局域网收发文件) · [高级搜索](#高级搜索) · [功能](#功能) · [开始使用](#开始使用) · [插件](#插件) · [技术栈](#技术栈) · [路线图](ROADMAP.zh-CN.md) · [参与开发](CONTRIBUTING.zh-CN.md) · [许可证](LICENSE)

## 文件浏览

- **切换目录**　按 `Ctrl+L` 输入路径，用 Tab 补全目录。输入文件路径后按 Enter，直接定位到文件。标签可拖动排序，误关后按 `Ctrl+Shift+T` 恢复。
- **挑选文件**　按 `Ctrl+F` 筛选当前目录，`Ctrl+I` 反选。多选时右侧会汇总类型和已知大小，可逐项预览。按 `Shift+F10` 打开右键菜单。
- **跨目录整理**　双栏中用 F5 复制、F6 移动。拖到高亮的目录标签、上级路径或侧栏目录可移动文件，开始拖动时按住 Ctrl 可复制。
- **切换项目**　按 `Ctrl+K` 查找工作空间、收藏、书签或文件。按 `Ctrl+Enter` 带着关键词进入高级搜索。

工作空间把分散的目录和链接放在一起，原文件留在原处。保存当前布局后可一次恢复多个标签和右栏。项目目录搬家时，用「重新定位」更新已保存的布局。

![设计工坊工作空间中的项目目录和已保存的双栏布局入口](docs/screenshots/filemanager-workspace.zh-CN.png)

右键列表表头可选择扩展名、创建时间、最近访问、权限、硬链接数、Inode 和占用空间等字段。窗口最大化后，可从路径栏与工具按钮之间的空白处拖动。侧栏和「位置」将本机磁盘、外接盘、MTP 手机分组显示。外接盘管理依赖 udisks2，手机需解锁并开启 USB 文件传输，挂载依赖 go-mtpfs 和 FUSE。

## 在其他应用中选择文件

在 GNOME 或 KDE 下打开 **设置 → 默认文件管理器 → 一键替换**。从浏览器上传附件或在编辑器中另存为时，使用系统 Portal 的应用会打开 FileManager。点击路径中的任一级目录即可跳转，按 `Alt+←` 或 `Alt+→` 回访目录。可以拖动边缘调整大小，重启后仍会保留尺寸和视图。

![选择文件窗口中的路径层级、导航按钮与图标视图](docs/screenshots/filemanager-picker.zh-CN.png)

点 **使用系统选择器** 可只切回这一次。要撤销接管，在设置中点 **恢复原设置**。切换会重启 Portal，请先结束屏幕共享。应用自带的选择窗口仍由应用提供。查看 [GNOME](docs/file-tools.zh-CN.md#gnome-默认文件管理器) 或 [KDE](docs/file-tools.zh-CN.md#kde-默认文件管理器) 的接管范围与恢复方法。

## 在局域网收发文件

右键选择 **创建局域网分享链接…**，首次使用时审核插件权限。用手机扫码或复制链接，默认只允许下载，30 分钟后失效。可设临时密码、修改有效期，或指定收件目录并允许上传。文件夹按 ZIP 下载。浏览器页面支持预览图片、PDF、文本、媒体，以及 Word、Excel、PPT 文档首页。桌面端会在任务中心持续显示传输任务，可查看进度和详情、打开传输页或结束会话。收起面板可继续分享，关闭主窗口即停止。HTTP 未加密，请仅在可信局域网使用。[分享与收件指南](docs/lan-transfer.md)

![局域网浏览器页面，左侧下载文件和文件夹，右侧拖放上传](docs/screenshots/lan-browser.png)

## 高级搜索

在侧栏打开 **高级搜索**，直接输入文件名或路径。只记得上次看过什么？从最近搜索重新执行查询，或点最近访问打开文件。两类记录可以分别清空。

![深色主题的高级搜索首页，显示最近搜索和最近访问](docs/screenshots/filemanager-search.zh-CN.png)

**从本机缩小到一个项目。** 例如输入 `Atlas`，选择“设计工坊”工作空间，文档、图片和项目目录里的同名资料就会列在一起。用方向键选择，按 Enter 打开，也可以定位原文件夹。把常用条件保存为智能文件夹，下次从高级搜索首页直接打开。

![浅色主题的 Atlas 智能文件夹，跨目录列出文档、插画和表格](docs/screenshots/filemanager-results.zh-CN.png)

用「近 24 小时」或「大文件」快速缩小范围。按类型筛选或重新排序只处理已有结果，无需重新扫描。可将选中的文件添加到 Drop Shelf 的 Holding 暂存，原文件留在原处。

本机名称搜索可使用已有的 `plocate` 索引，没有索引时按 Enter 查目录。应用不另建常驻索引服务。查正文需先选范围。达到上限时会显示提示，按 Esc 可停止搜索。[使用说明](docs/file-tools.zh-CN.md#高级搜索) · [搜索设计与实测](docs/advanced-search.zh-CN.md)

## 功能

| 分类       | 可以做什么                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 文件浏览   | 支持图标、列表、分栏视图，多标签恢复、双栏、面包屑、路径补全、过滤和虚拟列表。图标和列表视图可逐级展开文件夹。底栏显示磁盘用量和已载入文件大小，可按需统计子目录。 |
| 高级搜索 | 搜本机名称与路径，限定范围查正文，按类型、时间和大小筛选，管理历史和智能文件夹。 |
| 文件操作   | 复制、移动、副本、批量重命名、链接、同名复核、任务取消，以及持久化撤销和回收站恢复。                                                 |
| 预览与写作 | 查看图像、PDF 页面、媒体、文本和受支持的 Office 文档；Markdown 支持分屏、本地图片和未保存保护。                                      |
| 项目组织   | 工作空间保存文件、文件夹与链接的引用；管理书签、集合、标签和收藏。                                                                   |
| 存储工具 | 侧栏和位置页分别列出本机、外接盘和 MTP 手机。智能清理自动列出大文件、旧下载、安装包、录屏和常用缓存，复核后才执行清理。 |
| 远程存储   | 阿里云盘默认通过本机安装的 CloudDrive2 连接。已有获批开发者应用的用户可扫码直连阿里云盘或百度网盘，只读浏览、预览和下载。通过 WebDAV 连接坚果云、Nextcloud 或 OpenList。另支持 NAS（SMB）、MinIO、S3 兼容存储、阿里云 OSS、SFTP、FTP 和显式 FTPS，可浏览目录、预览文件并在后台上传、下载。可管理本机 Docker NAS 的存储卷、校验和账号。见[接入指南](docs/remote-storage.zh-CN.md)。 |
| 开发工具   | 只读 Git 状态、终端和编辑器、本地 AI 项目/MCP 配置、受支持日志的用量统计与本机服务。                                                 |
| 外观定制   | 十套明暗皮肤、四套低饱和内置背景和本机图片，可按当前主题或全部主题应用、预览并调节模糊；另有六种文件夹样式、自定义强调色、文件夹颜色与符号、跟随系统、快捷键和减少动态效果。 |
| 桌面集成   | 可选 GNOME 或 KDE 默认文件管理器和系统选择器、托盘、登录启动、CLI、KRunner 和 D-Bus。新配置默认关闭拖动和顶边悬停唤起 Drop Shelf。                                                               |
| 扩展能力   | 插件安装审核、启停、更新、卸载；从插件中心或文件右键菜单运行工具。                                                                   |

右键支持 ZIP、7z、TAR、TAR.GZ 压缩，以及 ZIP、7z、TAR、TAR.GZ/TGZ 解压；可查看压缩包内容、解压所选项，并为 ZIP/7z 设置密码。支持选择保存位置、取消后台任务和撤销结果，同名输出自动编号。

右键还可批量转换图片、合并或拆分 PDF。下载整理支持保存规则。详见[功能对照](docs/features.zh-CN.md)和[文件工具指南](docs/file-tools.zh-CN.md)。

### 清理前先选好保留项

打开「智能清理」会自动快速检查常用目录和缓存。每类展示最大的三个文件，点文件名定位，点分类进一步核对。

![智能清理的快速检查与各类文件占用](docs/screenshots/filemanager-overview.zh-CN.png)

查找重复文件时，先指定目录，再按内容比对。点「改为保留」选择要留下的副本。确认后应用再次核对文件，只把勾选项移入回收站。

![智能清理按内容分组显示保留项和重复副本](docs/screenshots/filemanager-clean.zh-CN.png)

移入回收站不会立即释放空间。可在任务中心查看结果和操作历史，也可以在回收站按原路径搜索，批量恢复到指定目录。永久删除前请核对清单，清空后无法撤销。

### 远程文件和软件包

本地目录、文件选择器、云盘和 MinIO 等远程存储使用相同的图标、列表和分栏切换按钮。远程文件按类型显示图标，无需下载缩略图。已在 CloudDrive2 授权百度网盘或阿里云盘的用户，可直接使用它提供的 WebDAV 地址和凭据。

![远程存储中的网盘、对象存储、NAS 和文件服务器入口](docs/screenshots/filemanager-remote.zh-CN.png)

- **远程存储**　置顶常用连接，收藏远程目录，按相对路径跳转。上传可跨目录选文件，比较目录时会提示当前页之外的勾选项。任务中心可查看逐项报告并重试失败文件。[接入指南](docs/remote-storage.zh-CN.md)
- **软件包**　按来源、版本和大小筛选，查看本机 APT 索引中的候选版本、依赖和安装路径。可导出 CSV 或安装脚本，脚本需自行审核和执行。[导出规则](docs/file-tools.zh-CN.md#软件包)

### 边写边看 Markdown

从搜索结果打开笔记，用目录跳到章节，按 `Ctrl+F` 查找原文。左侧编辑，右侧同步显示排版和本地图片。返回后可继续上次搜索。

![Markdown 分屏编辑与本地插画预览](docs/screenshots/filemanager-markdown.zh-CN.png)

### 继续上次浏览

打开已有目录会复用对应标签。侧栏中的新目录会在新标签打开，保留原来的筛选、选择和滚动位置。需要同时查看同一目录时，用 `Ctrl+T` 主动新建标签。

启用记忆后，重启可恢复各页的位置和筛选。远程存储还会记住连接、Bucket、目录与页码。清理结果只在本次运行中、后端仍保留报告时可恢复。

在 **设置 → 浏览与恢复** 中可关闭记忆或重置各菜单位置。离开页面仍释放预览；持久化状态最多 256 KiB / 256 项，远程列表元数据最多缓存四分钟、四个位置和 2 MiB。凭据与服务端游标不会写入界面状态快照。

### 选择你的外观

在 **设置 → 外观 → 界面语言** 中可选择简体中文、英语、日语、德语、法语、西班牙语、俄语和韩语。切换后立即生效，重启后保留选择。

十套协调的皮肤：**鸢尾紫、石墨、深海蓝、林间、暖砂、暮樱、晨雾、纸页、苔原、夜海**。其中四套提供低饱和背景，也可以选择本机 PNG、JPEG 或 WebP 图片。背景可以只应用于当前主题或全部主题，可查看已选图片并调节模糊。每套均支持明暗主题，并可调整强调色与六种文件夹样式。

![外观设置](docs/screenshots/filemanager-settings.zh-CN.png)

### 需要时才运行的插件

插件中心自带本地目录。脚本工具每次调用创建新的 QuickJS 运行时，结果使用应用统一界面呈现。局域网传输插件打开宿主管理的传输面板。

![插件中心、权限说明与安装入口](docs/screenshots/filemanager-plugins.zh-CN.png)

| 自带插件     | 用途                                                       |
| ------------ | ---------------------------------------------------------- |
| 文件校验     | 流式计算 SHA-256/SHA-512、比对期望校验值、导出校验清单。   |
| 文件清单导出 | 将所选项目或目录清单导出为 CSV、Markdown、JSON。           |
| 文本健康检查 | 检查 UTF-8 文本、换行、BOM、行尾空格和超长行。             |
| 目录空间分析 | 统计逻辑文件大小并列出最大文件，不跟随链接、不跨文件系统。 |
| 局域网传输   | 扫码下载共享文件、多选打包 ZIP，或向电脑接收目录上传。 |

支持[最近访问目录、新建文件模板、工作资料备份、主题包导入导出、校验清单核对和大目录分页](docs/file-tools.zh-CN.md)。签名联网市场仍在[后续计划](ROADMAP.zh-CN.md)中。当前本地目录与 `.fmp` 插件安装不依赖联网市场。

## 开始使用

**当前验证环境：** Linux x86_64、Ubuntu 24.04、KDE/X11。其他发行版、Wayland、ARM64 和较旧系统库基线正在规划验证。Windows、macOS 不属于当前实现范围。

### 下载发行版

[**下载 Linux 版 FileManager**](https://github.com/dBevil-z/FileManager/releases/latest) · [版本说明](https://github.com/dBevil-z/FileManager/releases) · [更新指南](docs/releases.zh-CN.md)

- **Ubuntu/Debian** 下载 `.deb` 后执行 `sudo apt install ./FileManager_0.3.4_amd64.deb`。
- **AppImage** 下载后赋予执行权限并运行。FUSE 不可用时，执行 `./FileManager_0.3.4_amd64.AppImage --appimage-extract-and-run`。
- 启动时后台检查稳定版本，发现更新后可选择安装、稍后提醒或跳过此版本。可在 **设置 / 关于 → 软件更新** 关闭启动检查或手动检查，验证签名后由你选择安装、重启。0.2.4 以前的版本需要先手动升级一次。
- 检查更新和下载安装包默认先直连 GitHub，连接失败后通过第三方 `gh-proxy.org` 重试。可在 [**更新线路**](docs/releases.zh-CN.md#在应用中更新) 选择 **仅 GitHub 直连** 或 **优先加速**。

安装包在 Ubuntu 24.04 构建；AppImage 仍依赖宿主 glibc 基线，不代表已兼容所有 Linux 发行版。每个 Release 包含 `SHA256SUMS` 和绑定版本号的更新签名。

### 从源码运行

准备 Rust 1.93 或更新的稳定工具链、Node.js 24.15 或更新的 24.x 与 pnpm 10.34.9。`.nvmrc` 和 `packageManager` 声明对应版本；使用 nvm 时先运行 `nvm install && nvm use`。Ubuntu/Debian 开发依赖：

```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf

git clone https://github.com/dBevil-z/FileManager.git
cd FileManager
pnpm install --frozen-lockfile
pnpm desktop
```

可选集成使用 **Poppler** 生成 PDF 预览、**FFmpeg** 读取媒体信息和缩略图、**LibreOffice** 转换 Office 预览、**KDE Connect** 发送文件。缺少工具时会在对应功能中提示。

### 打包与安装

```bash
pnpm tauri build --no-sign

# 当前用户安装，不改变系统默认文件管理器。
./scripts/install-user.sh

# 也可安装生成的 Debian 软件包：
sudo apt install ./target/release/bundle/deb/FileManager_0.3.4_amd64.deb

# 或运行生成的 AppImage：
chmod +x target/release/bundle/appimage/FileManager_0.3.4_amd64.AppImage
./target/release/bundle/appimage/FileManager_0.3.4_amd64.AppImage
```

[GNOME](docs/file-tools.zh-CN.md#gnome-默认文件管理器) 或 [KDE](docs/file-tools.zh-CN.md#kde-默认文件管理器) 用户安装后，可在 **设置 → 默认文件管理器** 点击 **一键替换**，为当前用户设置打开文件夹、在文件夹中显示、`Win+E` 和系统文件选择器。卸载前请先点击 **恢复原设置**。

构建结束后，可用 `pnpm clean:build` 预览占用，再用 `pnpm clean:build --apply` 清理中间文件。发布程序和安装包会保留。[清理范围](CONTRIBUTING.zh-CN.md#清理本地编译产物)

本地源码构建使用 `--no-sign`，无需维护者私钥；正式发行版由发布工作流签名。

选择一种安装方式，避免重复菜单入口。安装后在应用菜单搜索 **FileManager**。稳定版本标签会在检查通过后触发签名 Release 发布，普通源码推送只运行检查。见[维护者指南](docs/releases.zh-CN.md)。

### 常用快捷键

| 快捷键              | 操作                | 快捷键           | 操作       |
| ------------------- | ------------------- | ---------------- | ---------- |
| `Ctrl+T` / `Ctrl+W` | 新建 / 关闭目录标签 | `Ctrl+Tab`       | 下一标签   |
| `Ctrl+Shift+T` | 恢复最近关闭的目录标签 | `Ctrl+Alt+E` | 全局打开窗口 |
| `Ctrl+K`            | 快速切换            | `Ctrl+L`         | 输入路径   |
| `Ctrl+F` / `Ctrl+I` | 筛选目录 / 反选 | `Shift+F10` | 右键菜单 |
| `Space`             | 快速预览            | `F2`             | 重命名     |
| `F5` / `F6`         | 跨栏复制 / 移动     | `Ctrl+Alt+Space` | Drop Shelf |

可在设置中修改部分快捷键。快捷键冲突时会显示未启用，可在那里更换组合键。`Ctrl+Alt+E` 需要应用在后台运行，可配合登录启动使用。Wayland 可在系统快捷键中将所需组合键绑定到 `filemanager`，也可在应用未运行时启动它。全局快捷键与跨应用拖放依赖桌面会话。

启用桌面集成后，GNOME 会在 `Win+E` 空闲时将其加入打开主目录的快捷键列表。KDE 只会从 Dolphin 转移该快捷键。其他绑定保持原样。

## 插件

插件是包含 `manifest.json` 与 `main.js` 的 ZIP 格式 `.fmp` 文件。可以从模板开始：

```bash
cp -r plugins/template /tmp/my-filemanager-plugin
# 编辑清单和脚本。
python3 scripts/pack-plugin.py /tmp/my-filemanager-plugin /tmp/hello-1.0.0.fmp
```

在 **插件中心 → 导入插件包** 中审核权限并安装，不用重新编译主程序。

```js
function main(context, api) {
  return {
    title: "所选文件",
    columns: ["名称", "字节"],
    rows: context.selection.map((file) => [file.name, file.size]),
  };
}
```

API v1 提供受限元数据、所选文件读取/校验、目录统计和报告。宿主处理界面、导出位置、同名保护和撤销。每次调用限制 **32 MiB JavaScript 堆** 与 **30 秒任务时限**。详细能力与限制见[插件 SDK](docs/plugins.zh-CN.md)。

## 技术栈

| 层次     | 技术                        | 职责                                             |
| -------- | --------------------------- | ------------------------------------------------ |
| 桌面外壳 | Tauri 2、GTK、WebKitGTK 4.1 | 原生窗口、剪贴板、托盘、快捷键和桌面集成。       |
| 核心     | Rust                        | 文件操作、元数据、预览、后台任务、取消与恢复。   |
| 界面     | React 19、TypeScript、Vite  | 浏览器、工具、虚拟列表、主题令牌与插件结果视图。 |
| 持久化   | SQLite                      | 目录集合、设置、会话、文件观察记录与撤销日志。   |
| 插件     | QuickJS / `rquickjs`        | 每次调用独立、按能力授权的 JavaScript 运行时。   |
| 视觉     | CSS 变量、Lucide、Inter     | 统一的色彩组件令牌、图标、字体与十套皮肤及图片背景。 |

```text
src/                       React 界面、主题与功能页面
src-tauri/                 Linux 桌面集成与 Tauri 命令
crates/filemanager-core/    文件系统、任务、存储、预览与插件宿主
plugins/official/          自带插件源码
plugins/template/          最小插件示例
scripts/                   用户安装与插件打包
```

## 性能与本地数据

0.2.11 的本机测试中，普通目录的进程树 PSS 为 203 MiB，单次本机查询峰值为 219 MiB。连续 60 轮后返回目录，静置一分钟仍为 249 MiB。长期内存回收仍需优化。详见[测试条件与数据](docs/advanced-search.zh-CN.md#本机负载测试)和[历史验证记录](docs/verification.zh-CN.md)。

在「设置 → 外观 → 渲染显卡」中选择自动、指定显卡或软件渲染，重启 FileManager 后生效。自动模式优先选择可用的 NVIDIA 独显，再尝试其他可用显卡。单核显设备默认使用核显。检测到 Intel `8086:A788` 搭配 i915 时，自动模式使用软件渲染。该核显禁用加速，手动选择独显仍有滚动卡死的风险。主窗口可见、连续 6 次轮询检查失败且 WebKit 报告无响应时，FileManager 会将下次启动的渲染方式改为软件渲染。如果用户已经选了其他显卡，则保留新选择。不会强制重启。显卡按 PCI 插槽保存，拔除后自动回退。独显可能增加耗电。

仅为 FileManager 的 WebKit 指定渲染设备，不切换桌面显卡。「查看最近日志」会记录启动时选择的目标，实际加速还取决于驱动。启动环境中已有的 `WEBKIT_WEB_RENDER_DEVICE_FILE`、`WEBKIT_DISABLE_COMPOSITING_MODE`、`WEBKIT_FORCE_COMPOSITING_MODE` 优先于应用设置。若启动时显示异常，完全退出后用 `WEBKIT_DISABLE_COMPOSITING_MODE=1 filemanager` 临时使用软件渲染。默认使用一个 GPU 绘制线程，保留已有的 `WEBKIT_SKIA_GPU_PAINTING_THREADS`。离开视口的缩略图会释放，滚回时从有上限的预览缓存恢复。

如果选中的 VirtIO 显卡未启用 VirGL 3D 加速，FileManager 会自动关闭 WebKit 的 DMA-BUF 渲染，避免窗口空白。启动环境中显式设置的 `WEBKIT_DISABLE_DMABUF_RENDERER` 优先。

新安装的数据位于 `${XDG_DATA_HOME:-~/.local/share}/filemanager`。检测到旧版 `fileos/fileos.sqlite` 时原位复用，以保持目录集合与绝对撤销备份路径有效。`FILEMANAGER_DATA_DIR` 覆盖状态目录；`FILEMANAGER_TEST_HOME` 用于隔离测试 Home/Trash。

没有账号系统与遥测。书签元数据、远程图片和主动打开的外部链接可能访问对应网站。通过 `gh-proxy.org` 更新时，该服务可以看到你的 IP 地址和公开下载请求。选择 **仅 GitHub 直连** 可停用加速。跨文件系统移动会在源文件系统回收站中保留原件，直到不再需要撤销时再清空。

## 项目状态与参与开发

**0.3 系列仍处于早期预览阶段**。媒体格式和桌面集成依赖系统能力。更广的 Linux 覆盖、跨应用拖放完整验证、签名联网市场仍在[路线图](ROADMAP.zh-CN.md)中；0.2.4 已提供应用签名更新。

欢迎阅读[贡献指南](CONTRIBUTING.zh-CN.md)、提交 [Issue](https://github.com/dBevil-z/FileManager/issues) 或开发插件。视觉参考来自 [FileOS for Mac](https://fileosmac.com/)，Linux 实现与扩展架构保存在本仓库。

FileManager 源码采用 [MIT 许可证](LICENSE)。第三方依赖保留各自许可证。
