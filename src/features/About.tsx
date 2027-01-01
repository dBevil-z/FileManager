import { useState } from "react";
import {
  Activity,
  Github,
  ExternalLink,
  Bug,
  BookOpen,
  Puzzle,
  ShieldCheck,
  Sparkles,
  Copy,
  Search,
  RefreshCw,
} from "lucide-react";
import { t } from "../i18n";
import { useApp } from "../context";
import { desktop, errorText, native, request } from "../api";
import { useAsync } from "../hooks/useAsync";
import appIcon from "../../src-tauri/icons/128x128.png";
import { formatBytes } from "../lib/files";
import { Badge, Button, IconButton, Modal } from "../components/ui";
import { shortcutDefaults, shortcutLabels } from "../lib/shortcuts";
export { repository } from "../lib/project";
import { project, repository, migrateRepositoryUrl } from "../lib/project";
import { UpdatePanel } from "./Updates";
import "../styles/device.css";

function ShortcutGuide() {
  const app = useApp();
  const [query, setQuery] = useState("");
  const labels: Record<string, string> = {
    ...shortcutLabels,
    newTab: "新标签页",
    closeTab: "关闭标签页",
    nextTab: "下一标签页",
  };
  const shortcuts = Object.entries({
    ...shortcutDefaults,
    newTab: "Control+T",
    closeTab: "Control+W",
    nextTab: "Control+Tab",
  }).map(([key, value]) => [
    t(labels[key]),
    app.settings.shortcuts[key] || value,
  ]);
  const matches = shortcuts.filter(([label, keys]) =>
    (label + " " + keys)
      .toLowerCase()
      .includes(query.trim().toLowerCase().replaceAll("ctrl", "control")),
  );
  return (
    <>
      <div className="search-input">
        <Search size={14} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t("搜索操作或快捷键")}
          placeholder={t("搜索操作或快捷键")}
        />
      </div>
      <div className="help-shortcuts">
        {matches.map(([label, keys]) => (
          <div key={label}>
            <span>{label}</span>
            <kbd>{keys}</kbd>
          </div>
        ))}
        {!matches.length && <p className="muted">{t("没有匹配的结果")}</p>}
      </div>
    </>
  );
}

export function AboutPage() {
  const app = useApp();
  const [notes, setNotes] = useState<"help" | "release" | "privacy" | null>(
    null,
  );
  const repo = repository(migrateRepositoryUrl(app.settings.repositoryUrl))!;
  const resources = useAsync(
    () =>
      request<{ pss: number | null; rss: number; processes: number }>(
        "resource_usage",
      ),
    [],
  );
  const usage = resources.error ? null : resources.data;
  const open = (url: string) =>
    void desktop("open_url", { url }).catch((e) =>
      app.notify(errorText(e), true),
    );
  return (
    <>
      <div className="feature-page about-page">
        <section className="about-masthead">
          <svg
            viewBox="0 0 600 200"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {Array.from({ length: 21 }, (_, i) => (
              <path
                key={i}
                d={`M0 ${170 + i * 2} C240 ${245 - i * 6} 274 ${54 - i * 7} 420 ${93 + i * 4} S550 ${90 + i * 4} 630 ${i * 8 - 54}`}
                fill="none"
                stroke="currentColor"
                strokeOpacity={0.14 + i * 0.019}
              />
            ))}
          </svg>
          <img src={appIcon} alt="" />
          <div>
            <div className="about-build">
              <h2>FileManager</h2>
              <button
                title={t("复制版本号")}
                aria-label={t("复制版本号")}
                onClick={() => void app.saveText(app.boot.version)}
              >
                v{app.boot.version}
                <Copy size={12} />
              </button>
            </div>
            <p>{t("文件、项目和灵感，各得其所。")}</p>
            <div className="about-links">
              <Button onClick={() => setNotes("release")}>
                <Sparkles size={14} />
                {t("更新日志")}
              </Button>
              <Button onClick={() => setNotes("help")}>
                <BookOpen size={14} />
                {t("使用指南")}
              </Button>
              <Button onClick={() => open(repo.url)}>
                <Github size={15} />
                GitHub
              </Button>
            </div>
          </div>
        </section>
        <div className="about-main">
          <UpdatePanel />
          <section className="about-runtime">
            <div className="update-panel-heading">
              <div className="update-emblem">
                <Activity size={23} />
              </div>
              <div className="flex-1">
                <h3>{t(native ? "应用资源" : "开发后端资源")}</h3>
                <p>
                  {native ? "Linux · Tauri + WebKit" : "Development preview"}
                </p>
              </div>
              <IconButton
                label={t("刷新资源占用")}
                disabled={resources.loading}
                onClick={() => void resources.refresh()}
              >
                <RefreshCw
                  size={15}
                  className={resources.loading ? "spin" : ""}
                />
              </IconButton>
            </div>
            {resources.error ? (
              <p role="alert" className="error-text">
                {t(resources.error)}
              </p>
            ) : (
              <dl>
                <div>
                  <dt>{t("实际分摊内存 · PSS")}</dt>
                  <dd>{formatBytes(usage?.pss)}</dd>
                </div>
                <div>
                  <dt>{t("驻留页合计 · RSS")}</dt>
                  <dd>{formatBytes(usage?.rss)}</dd>
                </div>
                <div>
                  <dt>{t("进程数")}</dt>
                  <dd>{usage?.processes ?? "—"}</dd>
                </div>
              </dl>
            )}
            <div className="about-links">
              <Button
                disabled={resources.loading}
                onClick={() =>
                  void app.saveText(
                    JSON.stringify(
                      {
                        app: "FileManager",
                        version: app.boot.version,
                        platform: app.boot.platform,
                        runtime: native
                          ? "Tauri + WebKit"
                          : "Development preview",
                        native,
                        theme: app.settings.theme,
                        skin: app.settings.skin,
                        pss_bytes: usage?.pss,
                        rss_bytes: usage?.rss,
                        processes: usage?.processes,
                      },
                      null,
                      2,
                    ),
                  )
                }
              >
                <Copy size={13} />
                {t("复制诊断信息")}
              </Button>
              <Button onClick={() => app.navigate({ type: "system" })}>
                {t("关于本机")}
              </Button>
            </div>
          </section>
        </div>
        <nav className="about-links about-support" aria-label={t("帮助与支持")}>
          <Button onClick={() => setNotes("privacy")}>
            <ShieldCheck size={15} />
            {t("隐私与数据")}
          </Button>
          <Button onClick={() => app.navigate({ type: "plugins" })}>
            <Puzzle size={15} />
            {t("探索插件")}
          </Button>
          <Button onClick={() => open(project.guide)}>
            <ExternalLink size={14} />
            {t("项目文档")}
          </Button>
          <Button
            disabled={!repo.isRepo}
            title={
              !repo.isRepo
                ? t(
                    "当前配置指向作者主页。可在设置中填写仓库地址，启用问题反馈与发行版入口。",
                  )
                : undefined
            }
            onClick={() => open(repo.url + "/issues/new/choose")}
          >
            <Bug size={14} />
            {t("问题反馈")}
          </Button>
          <Button onClick={() => open(project.author)}>
            <Github size={14} />
            dBevil-z
          </Button>
        </nav>
        <footer className="about-footer">
          <div className="about-tech">
            {[
              "Rust",
              "Tauri 2",
              "React 19",
              "TypeScript",
              "SQLite",
              "QuickJS",
            ].map((v) => (
              <Badge key={v}>{v}</Badge>
            ))}
          </div>
          <p>{t("Linux 优先 · 支持 KDE 和 GNOME 桌面集成。")}</p>
          <p>{t("项目源码采用 MIT 许可证；依赖保留各自许可证。")}</p>
        </footer>
      </div>
      {notes && (
        <Modal
          icon={<BookOpen size={16} />}
          title={
            notes === "help"
              ? t("使用指南")
              : notes === "release"
                ? t("FileManager 更新日志")
                : t("隐私与本地数据")
          }
          wide
          onClose={() => setNotes(null)}
        >
          {notes === "help" ? (
            <>
              <p className="plugin-review-description">
                {t(
                  "位置与收藏用于实际目录；工作空间只保存引用，不移动原文件。右键菜单包含文件操作与已启用插件。",
                )}
              </p>
              <ShortcutGuide />
              <p className="muted">
                {t(
                  "Space 打开快速预览；双栏中 F5 复制、F6 移动。文件变更可从操作历史撤销。跨盘原件保留在源盘回收站，撤销前请保留它。",
                )}
              </p>
            </>
          ) : notes === "release" ? (
            <div className="release-notes">
              <h3>0.3.4 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "背景图片可只应用于当前主题或全部主题，可查看已选图片并调节 0 到 32 px 的模糊。",
                  )}
                </li>
                <li>{t("增加纸页和卡片两种文件夹样式，并适配明暗主题。")}</li>
                <li>
                  {t(
                    "旧版背景设置会自动迁移到当前主题，主题图片使用 FileManager 内部文件选择器。",
                  )}
                </li>
                <li>
                  {t(
                    "局域网传输现在会在任务中心持续显示，可查看进度、打开传输页或停止会话。",
                  )}
                </li>
                <li>
                  {t(
                    "局域网网页支持图片、PDF、文本、媒体和 Word、Excel、PPT 文档首页预览。",
                  )}
                </li>
                <li>
                  {t(
                    "修复局域网预览请求路径和令牌校验，避免显示找不到传输项目或二维码无效。",
                  )}
                </li>
                <li>
                  {t(
                    "检查和下载更新时可选择自动切换线路、仅直连 GitHub 或优先加速。",
                  )}
                </li>
                <li>
                  {t(
                    "GNOME 支持一键接管文件夹、文件定位、Win+E 和系统文件选择器，可随时恢复原设置。",
                  )}
                </li>
                <li>
                  {t(
                    "修复使用 VirtIO 显卡且未启用 VirGL 的虚拟机启动 FileManager 时窗口空白的问题。",
                  )}
                </li>
              </ul>
              <h3>0.3.1 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "在 KDE 中将 FileManager 设为默认文件管理器和系统文件选择器，随时恢复原设置。",
                  )}
                </li>
                <li>
                  {t(
                    "用带有效期的局域网链接分享文件和文件夹，可设置密码并允许浏览器上传。",
                  )}
                </li>
                <li>
                  {t(
                    "通过 WebDAV 连接云盘，在远程目录和文件选择器中切换图标、列表或分栏视图。",
                  )}
                </li>
              </ul>
              <h3>0.3.0 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "按 Ctrl+K 切换页面或查找文件，按 Ctrl+Enter 继续高级搜索。",
                  )}
                </li>
                <li>
                  {t(
                    "在文件列表中筛选、反选和预览多项，按 Shift+F10 打开右键菜单。",
                  )}
                </li>
                <li>
                  {t(
                    "清理重复文件时选择保留项，在任务中心查看结果或从回收站恢复。",
                  )}
                </li>
                <li>
                  {t(
                    "工作空间、书签、远程存储、软件包与设置采用统一的筛选和操作布局。",
                  )}
                </li>
              </ul>
              <h3>0.2.12 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "远程存储支持 NAS（SMB），可管理本机 Docker NAS 的账号和校验数据。",
                  )}
                </li>
                <li>
                  {t("按协议填写连接信息，展开远程目录、统计用量并预览文件。")}
                </li>
                <li>
                  {t(
                    "分栏全选和粘贴跟随当前列，按住 Ctrl 开始拖动可复制文件。",
                  )}
                </li>
              </ul>
              <h3>0.2.11 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "高级搜索首页集中展示最近搜索和最近访问，支持单独清空和暂停记录。",
                  )}
                </li>
                <li>
                  {t("按名称或路径搜索本机，也可选择磁盘、目录或工作空间。")}
                </li>
                <li>
                  {t(
                    "利用已有索引显示候选，按 Enter 查目录，按 Esc 停止搜索。",
                  )}
                </li>
              </ul>
              <h3>0.2.10 · FileManager</h3>
              <ul>
                <li>{t("优化大目录滚动和预览刷新，可单独选择渲染显卡。")}</li>
                <li>{t("在设置中查看最近运行日志，日志在本机自动轮换。")}</li>
                <li>
                  {t("新建模板显示类型图标，文件名默认只选中扩展名前的部分。")}
                </li>
              </ul>
              <h3>0.2.9 · FileManager</h3>
              <ul>
                <li>
                  {t("目录标签支持复用、批量关闭和恢复，完整路径可点击跳转。")}
                </li>
                <li>
                  {t("新增 Office 空白文档，可在设置中选择新建文件模板。")}
                </li>
                <li>
                  {t(
                    "新增全局打开窗口快捷键，优化右键子菜单、应用图标和缩略图资源占用。",
                  )}
                </li>
              </ul>
              <h3>0.2.8 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "启动时提醒更新，可稍后提醒或跳过版本；支持最近目录与恢复关闭的标签页。",
                  )}
                </li>
                <li>
                  {t("新建文本模板文件，工作资料支持 JSON 备份与合并导入。")}
                </li>
                <li>
                  {t(
                    "校验清单核对、自定义主题包、大目录分页，以及可关闭设备图片的本机概览。",
                  )}
                </li>
              </ul>
              <h3>0.2.7 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "高级搜索可保存为智能文件夹，工作空间可保存标签页和双栏布局。",
                  )}
                </li>
                <li>
                  {t(
                    "Shelf 支持多选，压缩包支持查看内容、按项解压和密码保护。",
                  )}
                </li>
                <li>
                  {t(
                    "任务中心、目录对比与同步、整理规则、图片和 PDF 批量工具。",
                  )}
                </li>
              </ul>
              <h3>0.2.6 · FileManager</h3>
              <ul>
                <li>
                  {t("右键压缩或解压 ZIP、TAR、TAR.GZ，支持后台取消与撤销。")}
                </li>
                <li>
                  {t("局域网传输插件支持扫码双向传文件，共享清单可随时增删。")}
                </li>
              </ul>
              <h3>0.2.5 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "拖放架可调整窗口大小，暂存文件自动换行，文件名最多显示两行。",
                  )}
                </li>
                <li>
                  {t(
                    "文件选择器适应较矮的窗口，目录、文件和已选项可分别滚动。",
                  )}
                </li>
              </ul>
              <h3>0.2.4 · FileManager</h3>
              <ul>
                <li>
                  {t("按需检查官方版本，下载验证签名后安装，由你选择重启。")}
                </li>
                <li>
                  {t(
                    "统一 GitHub 仓库、文档、反馈与发行版入口，提供中英发布说明。",
                  )}
                </li>
              </ul>
              <h3>0.2.3 · FileManager</h3>
              <ul>
                <li>
                  {t(
                    "切换菜单后恢复目录、筛选、分页和滚动位置，支持关闭和重置。",
                  )}
                </li>
                <li>
                  {t(
                    "按连接与 Bucket 记住远程目录，短时缓存有上限并自动释放。",
                  )}
                </li>
              </ul>
              <h3>0.2.2 · FileManager</h3>
              <ul>
                <li>
                  {t("MinIO 支持账号密码登录，Bucket 和 Region 可留空。")}
                </li>
                <li>
                  {t(
                    "支持列出有权限的所有桶、分页、直接进入桶和自动识别 Region。",
                  )}
                </li>
              </ul>
              <h3>0.2.1 · FileManager</h3>
              <ul>
                <li>
                  {t("新增 S3/OSS、SFTP、FTP/FTPS 远程存储与系统钥匙串凭据。")}
                </li>
                <li>
                  {t(
                    "支持游标分页、跨页选择、批量文件与目录传输、逐项结果和取消。",
                  )}
                </li>
                <li>
                  {t(
                    "新增按方向比较目录的同步预览，区分缺失项、大小差异和类型冲突。",
                  )}
                </li>
              </ul>
              <h3>0.2.0 · FileManager</h3>
              <ul>
                <li>
                  {t("统一项目、应用、命令和桌面集成名称，兼容已有本地数据。")}
                </li>
                <li>
                  {t(
                    "缩略图与详情分离、按字节限制缓存、收紧解码并发与后台进程生命周期。",
                  )}
                </li>
                <li>
                  {t("新增可恢复的目录标签页、六款明暗皮肤和减少动态效果。")}
                </li>
                <li>{t("新增插件中心、安装权限审核与四款独立插件。")}</li>
                <li>{t("加入 GitHub 入口、介绍、快捷键指南和诊断信息。")}</li>
              </ul>
              <h3>{t("接下来")}</h3>
              <p>
                {t(
                  "Wayland 实测、更多发行版打包与 CI、签名插件目录、主题包、压缩文件工作流和目录比较。详见项目 ROADMAP.md。",
                )}
              </p>
            </div>
          ) : (
            <div className="release-notes">
              <p>
                {t(
                  "工作空间、书签、设置、会话、插件和撤销记录保存在本机数据目录。升级沿用已有数据，不迁移真实文件。",
                )}
              </p>
              <code>{app.boot.data_dir}</code>
              <p>
                {t(
                  "网页书签、远程图片与设备产品图可能访问对应网站。启动检查、手动检查和下载更新可能通过第三方 gh-proxy.org 访问 GitHub Releases。选择“仅 GitHub 直连”可停用加速。安装前验证官方签名。GitHub 和外部帮助使用系统浏览器打开。无后台遥测、自动上传或云端文件索引。",
                )}
              </p>
              <p>
                {t(
                  "插件默认没有网络与系统命令。权限仅针对本次选择或当前目录；运行后引擎释放。删除插件不会删除原文件与已导出的报告。",
                )}
              </p>
              <Button
                onClick={() => {
                  setNotes(null);
                  app.navigate({ type: "settings" });
                }}
              >
                {t("查看本地数据设置")}
              </Button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
