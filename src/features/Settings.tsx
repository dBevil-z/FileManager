import { getLocale, languageOptions as languages, t } from "../i18n";
import { useState } from "react";
import {
  Check,
  ArrowDown,
  ArrowUp,
  Copy,
  Gauge,
  History,
  Plus,
  RotateCcw,
  Search,
  X,
  Download,
  FilePlus2,
  FolderOpen,
  Info,
  Keyboard,
  Layers,
  Monitor,
  Moon,
  Palette,
  ShieldCheck,
  Sun,
  Terminal,
  Trash2,
} from "lucide-react";
import { useApp } from "../context";
import { desktop, native, request, errorText } from "../api";
import { useAsync } from "../hooks/useAsync";
import { DevSearch, matchTerms } from "./DevTools";
import { SettingsLayout } from "./SettingsLayout";
import { addShelfFolders } from "../lib/shelf";
import { defaultSettings, type Settings } from "../types";
import { GlassFolder, clearPreviewCache } from "../components/FileIcon";
import {
  Badge,
  Button,
  ErrorState,
  Field,
  Loading,
  IconButton,
  Modal,
  Select,
  Toggle,
} from "../components/ui";
import {
  builtinBackgrounds,
  resolveThemeBackground,
  skins,
  type ThemeBackground,
} from "../lib/themes";
import { customSkins, isSettingsWithinLimit } from "../lib/theme-packages";
import { validateThemeBackground } from "../lib/theme-background";
import { ThemePackages } from "./ThemePackages";
import { CatalogBackup } from "./CatalogBackup";
import { project, repository } from "../lib/project";
import { UpdatePanel } from "./Updates";
import { ResourcePanel } from "./Resources";
import { DesktopIntegration } from "./DesktopIntegration";
import { shortcutDefaults, shortcutLabels, keyString } from "../lib/shortcuts";
import { templates } from "../components/NewFileDialog";

const languageKeywords = languages
  .flatMap(({ locale, name, label }) => {
    const names = new Intl.DisplayNames(locale, { type: "language" });
    return [name, label, ...languages.map((item) => names.of(item.locale))];
  })
  .join(" ");

const terminalApps = [
  "konsole",
  "gnome-terminal",
  "kgx",
  "gnome-console",
  "ptyxis",
  "kitty",
  "alacritty",
  "xfce4-terminal",
  "mate-terminal",
  "terminator",
  "tilix",
  "qterminal",
  "foot",
  "xterm",
  "x-terminal-emulator",
];
const editorApps = [
  "code",
  "cursor",
  "zed",
  "idea",
  "webstorm",
  "pycharm",
  "subl",
  "kate",
  "gnome-text-editor",
  "gedit",
  "mousepad",
  "xed",
  "pluma",
];

export function SettingsPage() {
  const app = useApp();
  const s = app.settings;
  const openShortcut = useAsync(
    () =>
      native
        ? desktop<boolean>("open_shortcut_registered")
        : Promise.resolve(null),
    [s.openShortcut],
  );
  const shelfAutoSupported = useAsync(
    () =>
      native ? desktop<boolean>("shelf_auto_supported") : Promise.resolve(true),
    [],
  );
  const portalShortcut = useAsync(
    () =>
      native
        ? desktop<{ wayland: boolean; open: boolean; error?: string | null }>(
            "portal_shortcut_status",
          )
        : Promise.resolve(null),
    [s.openShortcut, s.shelfShortcut],
  );
  const portalWayland = portalShortcut.data?.wayland === true;
  const openRegistered =
    openShortcut.data === true ||
    (portalWayland && portalShortcut.data?.open === true);
  const apps = useAsync(
    () => desktop<{ id: string; path: string }[]>("apps"),
    [],
  );
  const terminal =
    apps.data && !apps.data.some((a) => a.id === s.terminal)
      ? apps.data.find((a) => terminalApps.includes(a.id))?.id || s.terminal
      : s.terminal;
  const editor =
    apps.data && !apps.data.some((a) => a.id === s.editor)
      ? apps.data.find((a) => editorApps.includes(a.id))?.id || s.editor
      : s.editor;
  const [logsOpen, setLogsOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const update = (
    v: Partial<Settings> | ((value: Settings) => Partial<Settings>),
  ) => void app.updateSettings(v).catch(() => {});
  const themes = [...skins, ...customSkins(s.customSkins)];
  const current = themes.find((theme) => theme.id === s.skin) || skins[1];
  const activeBackground = resolveThemeBackground(
    current,
    s.themeBackgrounds,
    s.themeBackground,
    s.themeBackgroundScope,
  );
  const [clearing, setClearing] = useState(false);
  const [backgroundBusy, setBackgroundBusy] = useState(false);
  const [backgroundPreviewOpen, setBackgroundPreviewOpen] = useState(false);
  const shortcuts = Object.entries(shortcutLabels).map(([id, label]) => ({
    id,
    label: t(label),
    value: s.shortcuts[id] || shortcutDefaults[id],
  }));
  async function chooseBackground() {
    setBackgroundBusy(true);
    try {
      const [path] = await app.pickFiles({ filesOnly: true, multiple: false });
      if (!path) return;
      const { data_url } = await request<{ data_url: string }>(
        "read_theme_image",
        { path },
      );
      const background = { kind: "image" as const, dataUrl: data_url };
      await validateThemeBackground(background);
      await app.updateSettings((value) => {
        const change =
          value.themeBackgroundScope === "global"
            ? { themeBackground: background }
            : {
                themeBackground: null,
                themeBackgrounds: {
                  ...value.themeBackgrounds,
                  [value.skin]: background,
                },
              };
        if (!isSettingsWithinLimit({ ...value, ...change }))
          throw new Error("本地设置过大");
        return change;
      });
    } catch (error) {
      app.notify(errorText(error), true);
    } finally {
      setBackgroundBusy(false);
    }
  }
  function movePin(path: string, delta: number) {
    void app
      .updateCatalog((catalog) => {
        const shelf = [...catalog.shelf];
        const index = shelf.indexOf(path);
        if (index < 0 || index + delta < 0 || index + delta >= shelf.length)
          return catalog;
        shelf.splice(index, 1);
        if (delta) shelf.splice(index + delta, 0, path);
        return { ...catalog, shelf };
      })
      .catch(() => {});
  }
  return (
    <>
      <SettingsLayout
        groups={[
          {
            id: "appearance",
            title: t("外观"),
            icon: Palette,
            action: (
              <Button
                title={t("恢复默认外观")}
                onClick={async () => {
                  if (
                    await app.confirm(
                      t("恢复默认外观"),
                      t(
                        "仅重置主题、明暗、强调色和文件夹外观，保留已导入的主题。",
                      ),
                    )
                  ) {
                    const { skin, theme, accent, folderColor, folderStyle } =
                      defaultSettings;
                    update({
                      skin,
                      theme,
                      accent,
                      folderColor,
                      folderStyle,
                      themeBackground: null,
                      themeBackgrounds: {},
                      themeBackgroundScope: "theme",
                    });
                  }
                }}
              >
                <RotateCcw size={12} />
                {t("恢复默认外观")}
              </Button>
            ),
            content: (
              <>
                <Row title={t("界面语言")} keywords={languageKeywords}>
                  <Select
                    aria-label={t("界面语言")}
                    value={getLocale()}
                    onChange={(e) => update({ language: e.target.value })}
                  >
                    {languages.map(({ locale, name }) => (
                      <option key={locale} value={locale} lang={locale}>
                        {name}
                      </option>
                    ))}
                  </Select>
                </Row>
                <div
                  className="settings-look"
                  data-keywords={[
                    t("主题"),
                    t("系统"),
                    t("浅色"),
                    t("深色"),
                    "theme",
                  ].join(" ")}
                >
                  <div>
                    <small>{t("当前主题")}</small>
                    <strong>
                      {current.id.startsWith("custom-")
                        ? current.name
                        : t(current.name)}
                    </strong>
                    <div className="theme-options">
                      {(
                        [
                          ["system", Monitor, t("系统")],
                          ["light", Sun, t("浅色")],
                          ["dark", Moon, t("深色")],
                        ] as const
                      ).map(([value, Icon, label]) => (
                        <button
                          className={s.theme === value ? "active" : ""}
                          key={value}
                          aria-pressed={s.theme === value}
                          onClick={() => update({ theme: value })}
                        >
                          <Icon size={13} />
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div aria-hidden="true" className="settings-window">
                    <i />
                    <div>
                      <span />
                      <span />
                      <span />
                    </div>
                    <div>
                      {["Documents", "Downloads", "Pictures"].map((name) => (
                        <GlassFolder
                          key={name}
                          name={name}
                          color={s.folderColor}
                          style={s.folderStyle}
                          small
                        />
                      ))}
                    </div>
                  </div>
                </div>
                <div
                  className="skin-grid"
                  data-keywords={[
                    t("主题"),
                    ...themes.map((theme) => t(theme.name)),
                  ].join(" ")}
                >
                  {themes.map((skin) => (
                    <button
                      key={skin.id}
                      className={`skin-card ${s.skin === skin.id ? "selected" : ""}`}
                      aria-pressed={s.skin === skin.id}
                      onClick={() =>
                        update((value) => {
                          const previous =
                            [...skins, ...customSkins(value.customSkins)].find(
                              (item) => item.id === value.skin,
                            ) || skins[1];
                          const themeBackgrounds = {
                            ...value.themeBackgrounds,
                          };
                          if (!Object.hasOwn(themeBackgrounds, value.skin))
                            themeBackgrounds[value.skin] =
                              resolveThemeBackground(
                                previous,
                                value.themeBackgrounds,
                                value.themeBackground,
                                value.themeBackgroundScope,
                              );
                          if (!Object.hasOwn(themeBackgrounds, skin.id))
                            themeBackgrounds[skin.id] = skin.background ?? null;
                          return {
                            skin: skin.id,
                            accent: skin.accent,
                            folderColor: skin.folder,
                            themeBackground:
                              value.themeBackgroundScope === "global"
                                ? value.themeBackground
                                : null,
                            themeBackgrounds,
                            themeBackgroundScope:
                              value.themeBackgroundScope || "theme",
                          };
                        })
                      }
                    >
                      <span
                        className="skin-sample"
                        style={{
                          background: skin.dark[0],
                          backgroundImage: (() => {
                            const background = resolveThemeBackground(
                              skin,
                              s.themeBackgrounds,
                              s.themeBackgroundScope === "global" ||
                                skin.id === s.skin
                                ? s.themeBackground
                                : undefined,
                              s.themeBackgroundScope,
                            );
                            return background?.kind === "image"
                              ? `linear-gradient(#0002, #0002), url("${background.dataUrl}")`
                              : background?.kind === "builtin"
                                ? `linear-gradient(#0002, #0002), url("${builtinBackgrounds[background.id]?.dark}")`
                                : undefined;
                          })(),
                          backgroundSize: "cover",
                          color: skin.accent,
                        }}
                      >
                        <i style={{ background: skin.dark[1] }} />
                        <span style={{ background: skin.dark[2] }} />
                        <b style={{ background: skin.accent }} />
                        <em style={{ background: skin.light[1] }} />
                      </span>
                      <span>
                        <strong>
                          {skin.id.startsWith("custom-")
                            ? skin.name
                            : t(skin.name)}
                        </strong>
                        <small>{t(skin.subtitle)}</small>
                      </span>
                      {s.skin === skin.id && <Check size={13} />}
                    </button>
                  ))}
                </div>
                <div className="theme-background-actions">
                  <Button
                    disabled={backgroundBusy}
                    onClick={() => void chooseBackground()}
                  >
                    {t("选择背景图片")}
                  </Button>
                  <Button
                    disabled={backgroundBusy || activeBackground === null}
                    onClick={() =>
                      update((value) =>
                        value.themeBackgroundScope === "global"
                          ? { themeBackground: null }
                          : {
                              themeBackground: null,
                              themeBackgrounds: {
                                ...value.themeBackgrounds,
                                [value.skin]: null,
                              },
                            },
                      )
                    }
                  >
                    {t("清除背景图片")}
                  </Button>
                  {activeBackground?.kind === "image" && (
                    <button
                      type="button"
                      className="theme-background-preview"
                      onClick={() => setBackgroundPreviewOpen(true)}
                    >
                      <img
                        src={activeBackground.dataUrl}
                        alt={t("已选背景图片")}
                      />
                      <span>{t("查看已选图片")}</span>
                    </button>
                  )}
                  <small className="muted">
                    {activeBackground?.kind === "image"
                      ? t("正在使用自定义背景图片")
                      : activeBackground?.kind === "builtin"
                        ? t("正在使用内置背景图片")
                        : t("可选低饱和背景图片，图片只显示在应用底层")}
                  </small>
                </div>
                <ThemePackages
                  data-keywords={[
                    t("主题包"),
                    t("导入主题包"),
                    t("导出当前主题"),
                    "JSON",
                  ].join(" ")}
                />
                <Row
                  title={t("背景应用范围")}
                  description={t("可只应用当前主题，也可应用到所有主题。")}
                >
                  <Select
                    value={s.themeBackgroundScope || "theme"}
                    onChange={(event) => {
                      const scope = event.target.value as "theme" | "global";
                      update((value) => {
                        const selected =
                          [...skins, ...customSkins(value.customSkins)].find(
                            (item) => item.id === value.skin,
                          ) || skins[1];
                        const active = resolveThemeBackground(
                          selected,
                          value.themeBackgrounds,
                          value.themeBackground,
                          value.themeBackgroundScope,
                        );
                        if (scope === "global")
                          return {
                            themeBackground: active,
                            themeBackgroundScope: scope,
                          };
                        return {
                          themeBackground: null,
                          themeBackgroundScope: scope,
                          themeBackgrounds: {
                            ...value.themeBackgrounds,
                            [value.skin]: active,
                          },
                        };
                      });
                    }}
                  >
                    <option value="theme">{t("仅当前主题")}</option>
                    <option value="global">{t("所有主题")}</option>
                  </Select>
                </Row>
                {activeBackground?.kind === "image" && (
                  <Row
                    title={t("背景模糊")}
                    description={t("调整背景图片的模糊程度。")}
                  >
                    <label className="range-setting">
                      <input
                        type="range"
                        min="0"
                        max="32"
                        step="1"
                        aria-label={t("背景模糊")}
                        value={activeBackground.blur ?? 0}
                        onChange={(event) => {
                          const background: ThemeBackground = {
                            ...activeBackground,
                            blur: Number(event.target.value),
                          };
                          update((value) =>
                            value.themeBackgroundScope === "global"
                              ? { themeBackground: background }
                              : {
                                  themeBackground: null,
                                  themeBackgrounds: {
                                    ...value.themeBackgrounds,
                                    [value.skin]: background,
                                  },
                                },
                          );
                        }}
                      />
                      <span>{activeBackground.blur ?? 0}px</span>
                    </label>
                  </Row>
                )}
                {backgroundPreviewOpen &&
                  activeBackground?.kind === "image" && (
                    <Modal
                      title={t("背景图片预览")}
                      onClose={() => setBackgroundPreviewOpen(false)}
                      wide
                    >
                      <img
                        className="theme-background-preview-large"
                        src={activeBackground.dataUrl}
                        alt={t("已选背景图片")}
                        style={{
                          filter: `blur(${activeBackground.blur ?? 0}px)`,
                          transform: "scale(1.03)",
                        }}
                      />
                    </Modal>
                  )}
                {native && (
                  <GraphicsSetting
                    data-keywords={[t("渲染显卡"), "GPU", t("软件渲染")].join(
                      " ",
                    )}
                  />
                )}
                <Row
                  title={t("减少动态效果")}
                  description={t(
                    "保留状态反馈，关闭装饰动画。系统的减少动态偏好始终优先。",
                  )}
                >
                  <Toggle
                    label={t("减少动态效果")}
                    checked={s.reduceMotion}
                    onChange={(v) => update({ reduceMotion: v })}
                  />
                </Row>
                <Row title={t("强调色")}>
                  <div className="color-options">
                    {[
                      "#8b73ef",
                      "#6c9ee8",
                      "#61b29a",
                      "#cc9760",
                      "#d381a5",
                      "#9196a5",
                    ].map((color) => (
                      <button
                        key={color}
                        aria-label={color}
                        style={{ backgroundColor: color }}
                        className={s.accent === color ? "selected" : ""}
                        onClick={() => update({ accent: color })}
                      />
                    ))}
                    <input
                      aria-label={t("自定义强调色")}
                      type="color"
                      value={s.accent}
                      onChange={(e) => update({ accent: e.target.value })}
                    />
                  </div>
                </Row>
                <Row title={t("文件夹样式")}>
                  <GlassFolder
                    color={s.folderColor}
                    style={s.folderStyle}
                    small
                  />
                  <Select
                    value={s.folderStyle}
                    onChange={(e) =>
                      update({
                        folderStyle: e.target.value as Settings["folderStyle"],
                      })
                    }
                  >
                    <option value="glass">{t("玻璃")}</option>
                    <option value="plain">{t("纯色")}</option>
                    <option value="flat">{t("扁平")}</option>
                    <option value="paper">{t("纸页")}</option>
                    <option value="card">{t("卡片")}</option>
                    <option value="system">{t("系统")}</option>
                  </Select>
                </Row>
                <Row title={t("默认文件夹颜色")}>
                  <input
                    type="color"
                    aria-label={t("默认文件夹颜色")}
                    value={s.folderColor}
                    onChange={(e) => update({ folderColor: e.target.value })}
                  />
                </Row>
              </>
            ),
          },
          {
            id: "open",
            title: t("打开方式"),
            icon: Terminal,
            content: (
              <>
                <Row
                  title={t("默认终端")}
                  description={t("打开当前目录，或在项目中启动 Agent。")}
                >
                  <Select
                    value={terminal}
                    onChange={(e) => update({ terminal: e.target.value })}
                  >
                    {terminalApps.map((id) => (
                      <option
                        key={id}
                        value={id}
                        disabled={
                          apps.data
                            ? !apps.data.some((a) => a.id === id)
                            : false
                        }
                      >
                        {id}
                        {apps.data && !apps.data.some((a) => a.id === id)
                          ? t(" · 未安装")
                          : ""}
                      </option>
                    ))}
                  </Select>
                </Row>
                <Row title={t("默认编辑器")}>
                  <Select
                    value={editor}
                    onChange={(e) => update({ editor: e.target.value })}
                  >
                    {editorApps.map((id) => (
                      <option
                        key={id}
                        value={id}
                        disabled={
                          apps.data
                            ? !apps.data.some((a) => a.id === id)
                            : false
                        }
                      >
                        {id}
                        {apps.data && !apps.data.some((a) => a.id === id)
                          ? t(" · 未安装")
                          : ""}
                      </option>
                    ))}
                  </Select>
                </Row>
                <Row
                  title={t("路径栏别名")}
                  description={t(
                    "输入 term: /目录 或 code: /目录，直接在终端或编辑器打开。",
                  )}
                >
                  <kbd>Ctrl L</kbd>
                </Row>
              </>
            ),
          },
          {
            id: "navigation",
            title: t("浏览与恢复"),
            icon: History,
            content: (
              <>
                <Row
                  title={t("记录最近访问目录")}
                  description={t(
                    "保留最近 20 个成功打开的目录；关闭后清除访问记录。",
                  )}
                >
                  <Toggle
                    label={t("记录最近访问目录")}
                    checked={s.rememberRecentFolders}
                    onChange={(value) =>
                      update({ rememberRecentFolders: value })
                    }
                  />
                </Row>
                <Row
                  title={t("记录最近打开的文件")}
                  description={t("暂停后保留已有记录。可在高级搜索中清除。")}
                >
                  <Toggle
                    label={t("记录最近打开的文件")}
                    checked={s.rememberRecentFiles}
                    onChange={(value) => update({ rememberRecentFiles: value })}
                  />
                </Row>
                <Row
                  title={t("记录搜索历史")}
                  description={t(
                    "保留最近 30 次符合条件的搜索。可在高级搜索中清除。",
                  )}
                >
                  <Toggle
                    label={t("记录搜索历史")}
                    checked={s.rememberSearchHistory}
                    onChange={(value) =>
                      update({ rememberSearchHistory: value })
                    }
                  />
                </Row>
                <Row
                  title={t("访问与搜索记录")}
                  description={t("仅清除本机记录，保留文件和已保存的搜索。")}
                >
                  <Button
                    disabled={
                      !app.recentVisits.length && !app.recentFolders.length
                    }
                    onClick={async () => {
                      if (
                        await app.confirm(
                          t("清空访问记录"),
                          t("清除最近访问的文件和目录记录？"),
                          true,
                        )
                      )
                        app.clearVisits();
                    }}
                  >
                    {t("清空访问记录")}
                  </Button>
                  <Button
                    disabled={!app.searchHistory.length}
                    onClick={async () => {
                      if (
                        await app.confirm(
                          t("清空搜索历史"),
                          t("清除本机的全部搜索历史？"),
                          true,
                        )
                      )
                        app.clearSearchHistory();
                    }}
                  >
                    {t("清空搜索历史")} · {app.searchHistory.length}
                  </Button>
                </Row>
                <Row
                  title={t("记住浏览位置")}
                  description={t(
                    "保留目录标签、筛选和滚动位置，重启后也可恢复；打开目录优先复用同路径标签，侧栏目录没有匹配标签则新建。",
                  )}
                >
                  <Toggle
                    label={t("记住浏览位置")}
                    checked={s.rememberNavigation}
                    onChange={(v) => update({ rememberNavigation: v })}
                  />
                </Row>
                <Row
                  title={t("重置各菜单位置")}
                  description={t(
                    "清除浏览位置、筛选与远程置顶记录，保留文件和已保存的连接。",
                  )}
                >
                  <Button onClick={app.resetViewMemory}>{t("重置位置")}</Button>
                </Row>
              </>
            ),
          },
          {
            id: "backup",
            title: t("工作资料备份"),
            icon: Download,
            keywords:
              t("导入") +
              " " +
              t("导出") +
              " JSON " +
              t("书签") +
              " " +
              t("工作空间"),
            content: (
              <>
                <CatalogBackup />
              </>
            ),
          },
          ...(native
            ? [
                {
                  id: "default-file-manager",
                  title: t("默认文件管理器"),
                  icon: FolderOpen,
                  keywords: [
                    "Dolphin KDE GNOME Nautilus Ubuntu Portal Win+E Meta+E Super+E",
                    t("一键替换"),
                    t("恢复原设置"),
                    t("打开文件夹"),
                    t("在文件夹中显示"),
                    t("系统文件选择器"),
                  ].join(" "),
                  content: (
                    <>
                      <DesktopIntegration />
                    </>
                  ),
                },
              ]
            : []),
          {
            id: "desktop",
            title: t("桌面与 Drop Shelf"),
            icon: Layers,
            content: (
              <>
                <Row
                  title={t("显示系统托盘")}
                  description={t("关窗后继续运行，提供常用目录和工作空间。")}
                >
                  <Toggle
                    label={t("系统托盘")}
                    checked={s.showTray}
                    onChange={(v) => update({ showTray: v })}
                  />
                </Row>
                <Row title={t("登录时启动")}>
                  <Toggle
                    label={t("登录启动")}
                    checked={s.startAtLogin}
                    onChange={(v) => update({ startAtLogin: v })}
                  />
                </Row>
                <Row
                  title={t("Drop Shelf 全局快捷键")}
                  keywords={s.shelfShortcut}
                  description={t(
                    "默认避开 KDE 的 Alt Space。Wayland 下在 FileManager 获得焦点时可用。",
                  )}
                >
                  <button
                    className="shortcut-key"
                    onClick={() => setEditing("shelf")}
                  >
                    {s.shelfShortcut}
                  </button>
                </Row>
                <Row
                  title={t("拖动文件时显示 Shelf")}
                  description={
                    shelfAutoSupported.data === false
                      ? t("Wayland 下在 FileManager 获得焦点时可用。")
                      : t("X11 拖动检测；Wayland 采用快捷键与顶边触发。")
                  }
                >
                  <Toggle
                    label={t("拖动显示 Shelf")}
                    checked={s.shelfOnDrag}
                    disabled={shelfAutoSupported.data === false}
                    onChange={(v) => update({ shelfOnDrag: v })}
                  />
                </Row>
                <Row
                  title={t("顶边悬停触发")}
                  description={
                    shelfAutoSupported.data === false
                      ? t("Wayland 下在 FileManager 获得焦点时可用。")
                      : undefined
                  }
                >
                  <Toggle
                    label={t("顶边触发")}
                    checked={s.shelfOnHover}
                    disabled={shelfAutoSupported.data === false}
                    onChange={(v) => update({ shelfOnHover: v })}
                  />
                </Row>
                <Row
                  title={t("固定 Shelf 目录")}
                  description={t("按 1–9 快速投递。未固定目录时使用常用位置。")}
                >
                  <span className="muted">{app.catalog.shelf.length} / 9</span>
                  <Button
                    disabled={app.catalog.shelf.length >= 9}
                    onClick={() => void addShelfFolders(app)}
                  >
                    <Plus size={13} />
                    {t("添加目录")}
                  </Button>
                </Row>
                {app.catalog.shelf.map((path, index) => (
                  <Row key={path} title={path} keywords={t("固定 Shelf 目录")}>
                    <kbd>{index + 1}</kbd>
                    <IconButton
                      label={t("上移") + " " + path}
                      disabled={!index}
                      onClick={() => movePin(path, -1)}
                    >
                      <ArrowUp size={14} />
                    </IconButton>
                    <IconButton
                      label={t("下移") + " " + path}
                      disabled={index + 1 === app.catalog.shelf.length}
                      onClick={() => movePin(path, 1)}
                    >
                      <ArrowDown size={14} />
                    </IconButton>
                    <IconButton
                      label={t("取消固定") + " " + path}
                      onClick={() => movePin(path, 0)}
                    >
                      <X size={14} />
                    </IconButton>
                  </Row>
                ))}
              </>
            ),
          },
          {
            id: "new-files",
            title: t("新建文件类型"),
            icon: FilePlus2,
            keywords: [
              t("模板"),
              ...templates.map((item) => t(item.label) + " " + item.id),
            ].join(" "),
            action: (
              <Button
                title={t("恢复默认类型")}
                onClick={() =>
                  update({ newFileTemplates: defaultSettings.newFileTemplates })
                }
              >
                <RotateCcw size={12} />
                {t("恢复默认类型")}
              </Button>
            ),
            content: (
              <>
                <p className="muted new-file-hint">
                  {t("勾选后显示在右键新建菜单和新建文件窗口中。")}
                </p>
                <div className="new-file-options">
                  {templates.map((template) => (
                    <label className="check-label" key={template.id}>
                      <input
                        type="checkbox"
                        checked={s.newFileTemplates.includes(template.id)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          void app
                            .updateSettings((current) => ({
                              newFileTemplates: checked
                                ? [
                                    ...new Set([
                                      ...current.newFileTemplates,
                                      template.id,
                                    ]),
                                  ]
                                : current.newFileTemplates.filter(
                                    (id) => id !== template.id,
                                  ),
                            }))
                            .catch(() => {});
                        }}
                      />
                      {template.icon}
                      {t(template.label)}
                    </label>
                  ))}
                </div>
              </>
            ),
          },
          {
            id: "shortcuts",
            title: t("快捷键"),
            icon: Keyboard,
            action: (
              <Button
                title={t("复制快捷键清单")}
                onClick={() =>
                  void app.saveText(
                    [
                      [t("全局打开文件管理器"), s.openShortcut],
                      [t("Drop Shelf 全局快捷键"), s.shelfShortcut],
                      ...shortcuts.map((k) => [k.label, k.value]),
                    ]
                      .map((pair) => pair.join("\t"))
                      .join("\n"),
                  )
                }
              >
                <Copy size={12} />
                {t("复制快捷键清单")}
              </Button>
            ),
            content: (
              <>
                <Row
                  title={t("全局打开文件管理器")}
                  keywords={s.openShortcut + " Wayland Win+E"}
                  description={
                    <>
                      {portalWayland
                        ? t("Wayland 下由系统门户管理全局快捷键。")
                        : t(
                            "应用需在后台运行；若系统已占用 Win+E，请改用其他组合键。Wayland 请在系统快捷键中绑定 filemanager。",
                          )}
                      {openShortcut.data === false && !portalWayland && (
                        <>
                          <br />
                          <span role="status" className="danger-text">
                            {t(
                              "全局打开快捷键未启用，请更换组合键；Wayland 请在系统快捷键中绑定 filemanager。",
                            )}
                          </span>
                        </>
                      )}
                    </>
                  }
                >
                  <>
                    <button
                      className="shortcut-key"
                      onClick={() => setEditing("open")}
                    >
                      {s.openShortcut}
                    </button>
                    {native &&
                      shelfAutoSupported.data === false &&
                      !portalWayland &&
                      !openRegistered && (
                        <Button
                          onClick={async () => {
                            try {
                              await desktop("open_system_shortcuts");
                            } catch (error) {
                              app.notify(errorText(error), true);
                            }
                          }}
                        >
                          {t("设置快捷键")}
                        </Button>
                      )}
                  </>
                </Row>
                {shortcuts.map(({ id, label, value }) => (
                  <Row key={id} title={label} keywords={value}>
                    <button
                      className="shortcut-key"
                      onClick={() => setEditing(id)}
                    >
                      {value}
                    </button>
                  </Row>
                ))}
                <Row title={t("恢复快捷键")}>
                  <Button
                    onClick={async () => {
                      if (
                        await app.confirm(
                          t("恢复快捷键"),
                          t("将应用快捷键及两个全局快捷键恢复为默认值？"),
                        )
                      )
                        update({
                          shortcuts: {},
                          openShortcut: defaultSettings.openShortcut,
                          shelfShortcut: defaultSettings.shelfShortcut,
                        });
                    }}
                  >
                    {t("恢复默认")}
                  </Button>
                </Row>
              </>
            ),
          },
          {
            id: "index",
            title: t("系统搜索"),
            icon: Search,
            content: (
              <>
                <Row title={t("索引工作空间")}>
                  <Toggle
                    label={t("索引工作空间")}
                    checked={s.indexWorkspaces}
                    onChange={(v) => update({ indexWorkspaces: v })}
                  />
                </Row>
                <Row title={t("索引书签集合")}>
                  <Toggle
                    label={t("索引集合")}
                    checked={s.indexCollections}
                    onChange={(v) => update({ indexCollections: v })}
                  />
                </Row>
                <Row
                  title={t("索引书签")}
                  description={t(
                    "供 FileManager CLI 和 KRunner 查询本地名称。",
                  )}
                >
                  <Toggle
                    label={t("索引书签")}
                    checked={s.indexBookmarks}
                    onChange={(v) => update({ indexBookmarks: v })}
                  />
                </Row>
              </>
            ),
          },
          {
            id: "resources",
            title: t("性能与资源"),
            icon: Gauge,
            keywords: t("内存") + " " + t("进程") + " PSS RSS " + t("缓存"),
            content: (
              <>
                <ResourcePanel />
                {native && (
                  <Row
                    title={t("运行日志")}
                    description={t(
                      "仅保存在本机，最多 2 个文件，每个 512 KiB。",
                    )}
                  >
                    <Button onClick={() => setLogsOpen(true)}>
                      {t("查看最近日志")}
                    </Button>
                  </Row>
                )}
                <Row
                  title={t("缩略图模式")}
                  description={t(
                    "轻量模式使用文件类型图标；选中文件仍可查看完整预览。",
                  )}
                >
                  <Select
                    value={s.thumbnailMode}
                    onChange={(e) => {
                      clearPreviewCache();
                      update({
                        thumbnailMode: e.target
                          .value as Settings["thumbnailMode"],
                      });
                    }}
                  >
                    <option value="auto">{t("按需生成缩略图")}</option>
                    <option value="icons">{t("轻量模式：仅图标")}</option>
                  </Select>
                </Row>
              </>
            ),
          },
          {
            id: "cache",
            title: t("访问与缓存"),
            icon: ShieldCheck,
            content: (
              <>
                <Row title={t("主目录访问")} description={app.boot.home}>
                  <Badge color="#72b99c">{t("可访问")}</Badge>
                </Row>
                <Row title={t("本地数据")} description={app.boot.data_dir}>
                  <Button
                    onClick={() =>
                      app.navigate({ type: "folder", path: app.boot.data_dir })
                    }
                  >
                    {t("打开")}
                  </Button>
                </Row>
                <Row
                  title={t("缩略图缓存")}
                  description={t("删除生成的预览，下次查看时会重新生成。")}
                >
                  <Select
                    value={s.cacheLimitMB}
                    onChange={(e) =>
                      update({ cacheLimitMB: Number(e.target.value) })
                    }
                  >
                    <option value={256}>256 MB</option>
                    <option value={512}>512 MB</option>
                    <option value={1024}>1 GB</option>
                    <option value={2048}>2 GB</option>
                  </Select>
                  <Button
                    disabled={clearing}
                    onClick={async () => {
                      if (
                        !(await app.confirm(
                          t("清空缩略图缓存"),
                          t("删除生成的预览，下次查看时会重新生成。"),
                        ))
                      )
                        return;
                      setClearing(true);
                      try {
                        await request("clear_cache");
                        clearPreviewCache();
                        app.refreshAll();
                        app.notify(t("预览缓存已清空"));
                      } catch (e) {
                        app.notify(errorText(e), true);
                      } finally {
                        setClearing(false);
                      }
                    }}
                  >
                    <Trash2 size={12} />
                    {t("清空")}
                  </Button>
                </Row>
              </>
            ),
          },
          {
            id: "about",
            title: t("关于与更新"),
            icon: Info,
            keywords: [
              t("检查更新"),
              t("版本"),
              t("更新线路"),
              t("优先加速"),
              t("仅 GitHub 直连"),
              "gh-proxy.org",
            ].join(" "),
            content: (
              <>
                <Row
                  title={`FileManager Linux ${app.boot.version}`}
                  description={t("Tauri + Rust · 本机数据 · 系统 WebKit")}
                >
                  <Badge>Linux</Badge>
                </Row>
                <Row title="GitHub" description={s.repositoryUrl}>
                  <Button
                    onClick={() =>
                      void desktop("open_url", { url: s.repositoryUrl }).catch(
                        (e) => app.notify(errorText(e), true),
                      )
                    }
                  >
                    {t("访问")}
                  </Button>
                  <Button
                    onClick={async () => {
                      const value = await app.prompt(
                        t("GitHub 地址"),
                        s.repositoryUrl,
                        t(
                          "官方项目仓库已配置。此地址仅影响展示链接，不改变签名更新来源。",
                        ),
                      );
                      if (value === null) return;
                      const valid = repository(value);
                      if (!valid) {
                        app.notify(
                          t("请输入 https://github.com/用户名 或仓库地址"),
                          true,
                        );
                        return;
                      }
                      update({ repositoryUrl: valid.url });
                    }}
                  >
                    {t("修改地址")}
                  </Button>
                </Row>
                <Row title={t("软件介绍与使用指南")}>
                  <Button onClick={() => app.navigate({ type: "about" })}>
                    {t("关于 FileManager")}
                  </Button>
                </Row>
                <UpdatePanel />
                <Row title={t("项目文档与反馈")}>
                  <Button
                    onClick={() =>
                      void desktop("open_url", { url: project.guide }).catch(
                        (e) => app.notify(String(e), true),
                      )
                    }
                  >
                    {t("项目使用指南")}
                  </Button>
                  <Button
                    onClick={() =>
                      void desktop("open_url", { url: project.issues }).catch(
                        (e) => app.notify(String(e), true),
                      )
                    }
                  >
                    {t("问题反馈")}
                  </Button>
                  <Button
                    onClick={() =>
                      void desktop("open_url", { url: project.roadmap }).catch(
                        (e) => app.notify(String(e), true),
                      )
                    }
                  >
                    {t("项目路线图")}
                  </Button>
                </Row>
              </>
            ),
          },
        ]}
      />
      {logsOpen && <RecentLogs close={() => setLogsOpen(false)} />}
      {editing && (
        <ShortcutEditor id={editing} close={() => setEditing(null)} />
      )}
    </>
  );
}
function RecentLogs({ close }: { close: () => void }) {
  const app = useApp();
  const logs = useAsync(() => desktop<string[]>("recent_logs"), []);
  const [query, setQuery] = useState("");
  const filtered = logs.data?.filter((line) => matchTerms(query, line)) ?? [];
  const text = filtered.join("\n");
  return (
    <Modal
      icon={<Terminal size={16} />}
      wide
      className="log-dialog"
      title={t("最近日志")}
      onClose={close}
      footer={
        <>
          <span className="muted flex-1">
            {t("最多显示 200 条，最新记录在前。")}
          </span>
          <Button onClick={() => void logs.refresh()} disabled={logs.loading}>
            {t("刷新")}
          </Button>
          <Button
            disabled={!text || !!logs.error}
            onClick={() => text && void app.saveText(text)}
          >
            {t("复制日志")}
          </Button>
        </>
      }
    >
      <div className="workflow-inline">
        <DevSearch value={query} change={setQuery} label={t("筛选日志")} />
        <span className="muted">
          {filtered.length} / {logs.data?.length ?? 0}
        </span>
      </div>
      {logs.error ? (
        <ErrorState error={logs.error} />
      ) : logs.loading && !logs.data ? (
        <Loading />
      ) : (
        <pre className="confirmation-text" tabIndex={0}>
          {text || t(query ? "没有匹配的项目" : "暂无日志")}
        </pre>
      )}
    </Modal>
  );
}
type GraphicsStatus = {
  auto_software: boolean;
  preference: string;
  target: string;
  devices: {
    id: string;
    name: string;
    protected: boolean;
    integrated: boolean;
  }[];
};

function GraphicsSetting() {
  const app = useApp();
  const { data, error } = useAsync(
    () => desktop<GraphicsStatus>("graphics_status"),
    [],
  );
  if (error) return <ErrorState error={error} />;
  if (!data?.devices) return null;
  const value = app.settings.graphicsDevice;
  const external = data.target === "external";
  const missing =
    !["auto", "software"].includes(value) &&
    !data.devices.some((d) => d.id === value);
  const pending = !external && value !== data.preference;
  const risky =
    data.auto_software &&
    data.devices.some((d) => d.id === value && !d.protected);
  const current =
    data.devices.find((d) => d.id === data.target)?.name ??
    (data.target === "software" ? t("软件渲染") : t("系统默认显卡"));
  return (
    <Row
      title={t("渲染显卡")}
      description={
        external ? (
          t("启动环境已指定 WebKit 渲染方式。")
        ) : (
          <>
            {t("本次启动")} · {current}
            <br />
            {risky
              ? t("此设备上独显加速可能导致卡死，建议使用软件渲染。")
              : pending
                ? t("重启 FileManager 后生效。")
                : missing
                  ? t("所选显卡不可用，已自动回退。")
                  : data.auto_software
                    ? t("为避免滚动卡死，自动模式在此设备上使用软件渲染。")
                    : t("仅影响 FileManager。使用独显会增加耗电。")}
          </>
        )
      }
    >
      <Select
        aria-label={t("渲染显卡")}
        value={value}
        disabled={external}
        onChange={(e) =>
          void app
            .updateSettings({ graphicsDevice: e.target.value })
            .catch(() => {})
        }
      >
        <option value="auto">
          {data.auto_software ? t("自动（软件渲染）") : t("自动（优先独显）")}
        </option>
        {data.devices.map((d) => (
          <option key={d.id} value={d.id} disabled={d.protected}>
            {d.integrated && t("核显")} {d.name}
            {d.protected && t("（防卡死保护）")}
          </option>
        ))}
        {missing && (
          <option value={value} disabled>
            {t("显卡不可用")}
          </option>
        )}
        <option value="software">{t("软件渲染")}</option>
      </Select>
      {pending && (
        <Button
          onClick={() =>
            void app
              .restartApp("graphics")
              .catch((e) => app.notify(String(e), true))
          }
        >
          {t("立即重启")}
        </Button>
      )}
    </Row>
  );
}

function Row({
  title,
  description,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  keywords?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="setting-row">
      <div className="setting-copy">
        <strong>{title}</strong>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}
function ShortcutEditor({ id, close }: { id: string; close: () => void }) {
  const app = useApp();
  const [value, setValue] = useState(
    id === "open"
      ? app.settings.openShortcut
      : id === "shelf"
        ? app.settings.shelfShortcut
        : app.settings.shortcuts[id] || shortcutDefaults[id],
  );
  const all = {
    ...shortcutDefaults,
    ...app.settings.shortcuts,
    open: app.settings.openShortcut,
    shelf: app.settings.shelfShortcut,
  };
  const conflict = Object.entries(all).find(
    ([key, v]) => key !== id && v.toLowerCase() === value.toLowerCase(),
  );
  return (
    <Modal
      icon={<Keyboard size={16} />}
      title={t("设置快捷键")}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("取消")}</Button>
          <Button
            tone="primary"
            disabled={!value || !!conflict}
            onClick={async () => {
              try {
                if (id === "open")
                  await app.updateSettings({ openShortcut: value });
                else if (id === "shelf")
                  await app.updateSettings({ shelfShortcut: value });
                else
                  await app.updateSettings({
                    shortcuts: { ...app.settings.shortcuts, [id]: value },
                  });
                close();
              } catch {
                /* updateSettings displays the error. */
              }
            }}
          >
            {t("保存")}
          </Button>
        </>
      }
    >
      <Field
        label={
          id === "open"
            ? t("全局打开文件管理器")
            : id === "shelf"
              ? "Drop Shelf"
              : t(shortcutLabels[id])
        }
        hint={t("点击输入框，然后按下组合键。")}
      >
        <input
          value={value}
          readOnly
          onKeyDown={(e) => {
            if (e.key === "Tab") return;
            e.preventDefault();
            e.stopPropagation();
            const key = keyString(e.nativeEvent);
            if (key) setValue(key);
          }}
        />
      </Field>
      {conflict && (
        <p className="inline-warning">
          {t(
            "这个组合键已分配给 {0}。",
            conflict[0] === "open"
              ? t("全局打开文件管理器")
              : conflict[0] === "shelf"
                ? "Drop Shelf"
                : t(shortcutLabels[conflict[0]]),
          )}
        </p>
      )}
    </Modal>
  );
}
