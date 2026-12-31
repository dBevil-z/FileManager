import {
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent,
} from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bookmark,
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Cloud,
  Code2,
  Copy,
  Download,
  Folder,
  FolderOpen,
  HardDrive,
  Home,
  Image,
  Info,
  Layers,
  ListChecks,
  MapPin,
  Monitor,
  Music2,
  Package,
  PanelLeft,
  Pencil,
  Plus,
  Puzzle,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  Video,
  Clock3,
  type LucideIcon,
} from "lucide-react";
import { t } from "../i18n";
import { useApp } from "../context";
import { desktop, request, native, errorText } from "../api";
import { useViewState } from "../hooks/useViewState";
import { useViewScroll } from "../hooks/useViewScroll";
import { useVolumes, volumeGroups, type VolumeRow } from "../hooks/useVolumes";
import { pageKey } from "../lib/view-memory";
import { usagePercent } from "../lib/system-info";
import type { Entry, Page, Place } from "../types";
import {
  addFavourites,
  moveFavourite,
  removeFavourites,
  renameFavourite,
} from "../lib/favourites";
import {
  basename,
  displayPath,
  formatBytes,
  isFolder,
  normalizePath,
} from "../lib/files";
import { webDropPaths, leaveDropTarget } from "../lib/drag";
import { IconButton, Menu, type MenuItem } from "./ui";
import { RecentFolders } from "../features/RecentFolders";
import { UpdatePanel } from "../features/Updates";
import { BookmarkEditor, CollectionEditor } from "../features/Bookmarks";
import logo from "../../src-tauri/icons/128x128.png";
import "../styles/sidebar.css";

const placeIcons: Record<string, LucideIcon> = {
  home: Home,
  desktop: Monitor,
  downloads: Download,
  documents: Folder,
  pictures: Image,
  music: Music2,
  videos: Video,
  root: HardDrive,
};
type Link = [Page, string, LucideIcon];
export function sidebarLinks() {
  const primary: Link[] = [
    [{ type: "places" }, t("位置"), MapPin],
    [{ type: "favourites" }, t("收藏"), Star],
    [{ type: "workspace", id: "all" }, t("所有工作空间"), BriefcaseBusiness],
    [{ type: "bookmarks" }, t("所有书签"), Bookmark],
  ];
  const tools: Link[] = [
    [{ type: "clean" }, t("智能清理"), Sparkles],
    [{ type: "checksums" }, t("校验清单核对"), ListChecks],
    [{ type: "packages" }, t("软件包"), Package],
    [{ type: "agents" }, "AI Agents", Code2],
    [{ type: "plugins" }, t("插件中心"), Puzzle],
    [{ type: "about" }, t("关于 FileManager"), Info],
    [{ type: "system" }, t("关于本机"), Monitor],
  ];
  const pinned: Link[] = [
    [{ type: "tasks" }, t("任务中心"), Activity],
    [{ type: "trash" }, t("回收站"), Trash2],
    [{ type: "settings" }, t("设置"), Settings2],
  ];
  const remote: Link = [{ type: "remote" }, t("远程存储"), Cloud];
  const search: Link = [{ type: "search" }, t("高级搜索"), Search];
  return { primary, tools, pinned, remote, search };
}
const sections = [
  "search",
  "places",
  "favourites",
  "quickAccess",
  "workspaces",
  "bookmarks",
  "tools",
  ...volumeGroups.map((g) => g.id),
];
type Popup = { x: number; y: number; items: MenuItem[] };
export function Sidebar({
  quickSearch,
  createWorkspace,
}: {
  quickSearch: () => void;
  createWorkspace: () => void;
}) {
  const app = useApp();
  const { catalog, activeMenu, updateVersion } = app;
  const { primary, tools, pinned, remote, search } = sidebarLinks();
  const ref = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useViewScroll(scroll, "sidebar");
  const [menu, setMenu] = useState<Popup | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const closeMenu = useCallback(() => {
    setMenu(null);
    trigger.current?.focus({ preventScroll: true });
  }, []);
  const [compact, setCompact] = useViewState("sidebar:compact", false);
  const [groups, setGroups] = useViewState<Record<string, boolean>>(
    "sidebar:groups",
    {},
    (v): v is Record<string, boolean> =>
      !!v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      Object.values(v).every((value) => typeof value === "boolean"),
  );
  const [width, setWidth] = useViewState(
    "sidebar:width",
    0,
    (v): v is number =>
      typeof v === "number" && (v === 0 || (v >= 180 && v <= 320)),
  );
  const drag = useRef<string | null>(null);
  const mounts = useVolumes();
  const running = app.jobs.filter(
    (j) => j.status === "queued" || j.status === "running",
  ).length;
  const workspaces = catalog.workspaces.filter((w) => !w.archived);
  const key = pageKey(activeMenu);
  const close = () => app.showModal(null);
  const scope = app.page.type === "bookmarks" ? app.page : undefined;
  const addBookmark = () =>
    app.showModal(
      <BookmarkEditor
        close={close}
        collection={catalog.collections.find((c) => c.id === scope?.id)?.id}
        favourite={scope?.favourites}
      />,
    );
  const addCollection = () => app.showModal(<CollectionEditor close={close} />);
  const addFolders = () => void addFavourites(app);
  const activeRequest = useRef(0);
  useEffect(
    () => () => {
      activeRequest.current++;
    },
    [app.page],
  );
  async function quickOpen(path: string) {
    const requestId = ++activeRequest.current;
    try {
      const entry = await request<Entry>("file_info", { path });
      if (requestId !== activeRequest.current) return;
      if (isFolder(entry)) app.switchMenu({ type: "folder", path });
      else app.open(entry);
    } catch (e) {
      if (requestId === activeRequest.current) app.notify(errorText(e), true);
    }
  }
  function popup(e: MouseEvent, items: MenuItem[]) {
    e.preventDefault();
    trigger.current = e.currentTarget as HTMLElement;
    const anchor = e.currentTarget.getBoundingClientRect();
    setMenu({
      x: e.type === "click" || !e.clientX ? anchor.left : e.clientX,
      y: e.type === "click" || !e.clientY ? anchor.bottom : e.clientY,
      items,
    });
  }
  function configure(e: MouseEvent) {
    popup(e, [
      {
        label: compact ? t("标准间距") : t("紧凑间距"),
        icon: <SlidersHorizontal size={15} />,
        action: () => setCompact(!compact),
      },
      {
        label: t("折叠所有分组"),
        icon: <ChevronRight size={15} />,
        action: () =>
          setGroups(Object.fromEntries(sections.map((k) => [k, true]))),
      },
      {
        label: t("展开所有分组"),
        icon: <ChevronDown size={15} />,
        action: () => setGroups({}),
      },
      {
        label: t("恢复默认宽度"),
        icon: <PanelLeft size={15} />,
        action: () => setWidth(0),
      },
    ]);
  }
  function link([page, label, Icon]: Link, extra?: ReactNode) {
    const selected = key === pageKey(page);
    return (
      <button
        key={pageKey(page)}
        className={`sidebar-item ${selected ? "selected" : ""}`}
        aria-current={selected ? "page" : undefined}
        title={label}
        onClick={() => app.switchMenu(page)}
      >
        <Icon size={16} />
        <span>{label}</span>
        {extra}
      </button>
    );
  }
  function group(
    id: string,
    label: string,
    children: ReactNode,
    action?: () => void,
  ) {
    const closed = !!groups[id];
    return (
      <section className="sidebar-group" data-section={id} key={id}>
        <div className="sidebar-heading">
          <button
            aria-expanded={!closed}
            onClick={() => setGroups((v) => ({ ...v, [id]: !v[id] }))}
          >
            {closed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            {label}
          </button>
          {action && (
            <IconButton label={t("添加{0}", label)} onClick={action}>
              <Plus size={14} />
            </IconButton>
          )}
        </div>
        {!closed && children}
      </section>
    );
  }
  const savedByPath = useMemo(
    () =>
      new Map(
        catalog.favourites.map((f) => [
          normalizePath(f.path, app.boot.home),
          f,
        ]),
      ),
    [catalog.favourites, app.boot.home],
  );
  function directory(
    path: string,
    name: string,
    Icon: LucideIcon,
    favourite?: Place,
    row?: VolumeRow,
  ) {
    const disk = row?.volume.disk;
    const percent = usagePercent(disk?.used, disk?.total);
    const readOnly = row?.volume.read_only;
    path = normalizePath(path, app.boot.home);
    const selected =
      activeMenu.type === "folder" &&
      normalizePath(activeMenu.path, app.boot.home) === path;
    const saved = favourite ?? savedByPath.get(path);
    function actions(e: MouseEvent) {
      const items: MenuItem[] = [
        {
          label: t("打开"),
          icon: <FolderOpen size={15} />,
          action: () => app.switchMenu({ type: "folder", path }),
        },
        {
          label: t("复制路径"),
          icon: <Copy size={15} />,
          action: () => void app.saveText(path),
        },
        {
          label: t("在终端打开"),
          icon: <Terminal size={15} />,
          action: () =>
            void desktop("terminal", {
              path,
              app: app.settings.terminal,
            }).catch((e) => app.notify(errorText(e), true)),
        },
        { label: "", separator: true },
      ];
      if (saved) {
        items.push({
          label: t("重新命名收藏…"),
          icon: <Pencil size={15} />,
          action: () => void renameFavourite(app, saved),
        });
        if (favourite) {
          const index = catalog.favourites.findIndex(
            (p) => p.id === favourite.id,
          );
          for (const delta of [-1, 1]) {
            const target = catalog.favourites[index + delta];
            items.push({
              label: delta < 0 ? t("上移") : t("下移"),
              icon: delta < 0 ? <ArrowUp size={15} /> : <ArrowDown size={15} />,
              disabled: !target,
              action: () => void moveFavourite(app, saved.id, target.id),
            });
          }
        }
        items.push({
          label: t("移除收藏"),
          icon: <Star size={15} />,
          action: () => void removeFavourites(app, [saved.id]),
        });
      } else
        items.push({
          label: t("加入收藏"),
          icon: <Star size={15} />,
          action: () => void addFavourites(app, [path]),
        });
      if (row?.volume.device)
        items.push({ label: "", separator: true }, ...mounts.actions(row));
      popup(e, items);
    }
    return (
      <button
        key={favourite?.id ?? path}
        className={`sidebar-item ${favourite ? "sidebar-favourite" : ""} ${selected ? "selected" : ""}`}
        title={
          displayPath(path, "") +
          (disk ? " · " + t("可用 {0}", formatBytes(disk.free)) : "")
        }
        aria-current={selected ? "page" : undefined}
        data-drop-path={readOnly ? undefined : path}
        draggable={!!favourite}
        onDragStart={(e) => {
          if (favourite) {
            drag.current = favourite.id;
            e.dataTransfer.setData(
              "application/x-filemanager-favourite",
              favourite.id,
            );
            e.dataTransfer.effectAllowed = "move";
          }
        }}
        onDragEnd={() => {
          drag.current = null;
          ref.current
            ?.querySelector(".drop-target")
            ?.classList.remove("drop-target");
        }}
        onDragOver={(e) => {
          if (
            drag.current
              ? !favourite
              : native ||
                readOnly ||
                !e.dataTransfer.types.includes(
                  "application/x-filemanager-paths",
                )
          )
            return;
          e.preventDefault();
          e.dataTransfer.dropEffect =
            drag.current || !e.ctrlKey ? "move" : "copy";
          e.currentTarget.classList.add("drop-target");
        }}
        onDragLeave={leaveDropTarget}
        onDrop={(e) => {
          e.preventDefault();
          e.currentTarget.classList.remove("drop-target");
          const source = drag.current;
          drag.current = null;
          if (source && favourite) {
            void moveFavourite(app, source, favourite.id);
            return;
          }
          if (native || readOnly) return;
          const paths = webDropPaths(e);
          if (paths.length)
            void app.operate(e.ctrlKey ? "copy" : "move", paths, path);
        }}
        onContextMenu={actions}
        onClick={() => app.switchMenu({ type: "folder", path })}
      >
        <Icon size={16} />
        <span>{name}</span>
        {percent !== null && (
          <span
            className={percent >= 90 ? "system-meter high" : "system-meter"}
            role="meter"
            aria-label={t("已用空间")}
            aria-valuenow={percent}
            aria-valuetext={`${percent}%`}
          >
            <span style={{ width: `${percent}%` }} />
          </span>
        )}
      </button>
    );
  }
  function resize(value: number) {
    setWidth(
      Math.max(180, Math.min(320, window.innerWidth - 660, Math.round(value))),
    );
  }
  return (
    <aside
      className={`sidebar ${compact ? "compact" : ""}`}
      ref={ref}
      style={width ? { width } : undefined}
      aria-label={t("侧栏")}
      onKeyDown={(e) => {
        if (
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          !["ArrowDown", "ArrowUp"].includes(e.key) ||
          (e.target as HTMLElement).closest('[role="menu"]')
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        const buttons = [
          ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ),
        ];
        const index = buttons.indexOf(e.target as HTMLButtonElement);
        buttons[index + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
      }}
    >
      <div className="sidebar-brand" data-tauri-drag-region>
        <img alt="" src={logo} draggable={false} />
        <strong>FileManager</strong>
        <IconButton
          label={t("快速添加")}
          onClick={(e) =>
            popup(e, [
              {
                label: t("添加收藏"),
                icon: <Star size={15} />,
                action: addFolders,
              },
              {
                label: t("新建工作空间"),
                icon: <BriefcaseBusiness size={15} />,
                action: createWorkspace,
              },
              {
                label: t("添加书签"),
                icon: <Bookmark size={15} />,
                action: addBookmark,
              },
              {
                label: t("新建集合"),
                icon: <Layers size={15} />,
                action: addCollection,
              },
            ])
          }
        >
          <Plus size={17} />
        </IconButton>
      </div>
      <div className="sidebar-controls">
        <button className="sidebar-search" onClick={quickSearch}>
          <Search size={14} />
          <span>{t("快速切换")}</span>
          <kbd>
            {(app.settings.shortcuts.search || "Control+K").replace(
              "Control",
              "Ctrl",
            )}
          </kbd>
        </button>
        <IconButton label={t("自定义侧栏")} onClick={configure}>
          <SlidersHorizontal size={15} />
        </IconButton>
      </div>
      <nav className="sidebar-primary">{primary.map((item) => link(item))}</nav>
      <div className="sidebar-scroll" ref={scroll}>
        {link(search)}
        {link(remote)}
        {app.settings.rememberRecentFolders && (
          <button
            className="sidebar-item"
            onClick={() => app.showModal(<RecentFolders close={close} />)}
          >
            <Clock3 size={16} />
            <span>{t("最近访问目录")}</span>
            <small>{app.recentFolders.length}</small>
          </button>
        )}
        {group(
          "places",
          t("常用位置"),
          app.boot.places
            .filter((p) => p.id !== "root")
            .map((p) =>
              directory(p.path, t(p.name), placeIcons[p.id] || Folder),
            ),
        )}
        {group(
          "favourites",
          t("收藏目录"),
          catalog.favourites.length ? (
            catalog.favourites.map((p) => directory(p.path, p.name, Star, p))
          ) : (
            <button className="sidebar-hint" onClick={addFolders}>
              {t("添加常用文件夹")}
            </button>
          ),
          addFolders,
        )}
        {catalog.quickAccess.length > 0 &&
          group(
            "quickAccess",
            t("快速访问"),
            catalog.quickAccess.map((path) => (
              <button
                key={path}
                className="sidebar-item"
                title={displayPath(path, "")}
                onClick={() => void quickOpen(path)}
                onContextMenu={(e) =>
                  popup(e, [
                    {
                      label: t("复制路径"),
                      action: () => void app.saveText(path),
                    },
                    {
                      label: t("从快速访问移除"),
                      action: () =>
                        void app
                          .updateCatalog((v) => ({
                            ...v,
                            quickAccess: v.quickAccess.filter(
                              (p) => p !== path,
                            ),
                          }))
                          .catch(() => {}),
                    },
                  ])
                }
              >
                <MapPin size={15} />
                <span>{basename(displayPath(path, ""))}</span>
              </button>
            )),
          )}
        {workspaces.length > 0 &&
          group(
            "workspaces",
            t("工作空间"),
            workspaces.map((w) => (
              <button
                key={w.id}
                className={`sidebar-item workspace-link ${activeMenu.type === "workspace" && activeMenu.id === w.id ? "selected" : ""}`}
                title={w.name}
                onClick={() => app.switchMenu({ type: "workspace", id: w.id })}
              >
                <i className="workspace-dot" style={{ background: w.color }} />
                <span>{w.name}</span>
                <small>{w.paths.length}</small>
              </button>
            )),
            createWorkspace,
          )}
        {group(
          "bookmarks",
          t("书签集合"),
          <>
            {link(
              [{ type: "bookmarks", favourites: true }, t("收藏书签"), Star],
              <small>
                {catalog.bookmarks.filter((b) => b.favourite).length}
              </small>,
            )}
            {catalog.collections.map((c) => (
              <button
                key={c.id}
                className={`sidebar-item ${activeMenu.type === "bookmarks" && activeMenu.id === c.id ? "selected" : ""}`}
                title={c.name}
                onClick={() => app.switchMenu({ type: "bookmarks", id: c.id })}
              >
                <Layers size={15} style={{ color: c.color }} />
                <span>{c.name}</span>
              </button>
            ))}
          </>,
          addCollection,
        )}
        {catalog.searches.length > 0 &&
          group(
            "search",
            t("已保存的搜索"),
            catalog.searches.map((s) =>
              link([{ type: "search", id: s.id }, s.name, Search]),
            ),
            () => app.switchMenu({ type: "search" }, true),
          )}
        {group(
          "tools",
          t("工具"),
          tools.map((item) => link(item)),
        )}
        {volumeGroups.map(({ id, title, icon: Icon }) => {
          const rows = mounts.rows.filter(
            (p) => (p.volume.device?.kind ?? "devices") === id,
          );
          if (id !== "devices" && !rows.length) return null;
          return group(
            id,
            t(title),
            mounts.error ? (
              <button
                className="sidebar-hint"
                title={t(mounts.error)}
                onClick={() => void mounts.refresh()}
              >
                {t("重新尝试")}
              </button>
            ) : (
              rows.map((p) => (
                <div className="sidebar-volume" key={p.id}>
                  {p.path ? (
                    directory(p.path, p.name, Icon, undefined, p)
                  ) : (
                    <button
                      className="sidebar-item"
                      title={t("挂载 {0}", p.name)}
                      disabled={!!mounts.busy}
                      onContextMenu={(e) => popup(e, mounts.actions(p))}
                      onClick={mounts.actions(p)[0]?.action}
                    >
                      <Icon size={16} />
                      <span>{p.name}</span>
                    </button>
                  )}
                  {mounts.controls(p, true)}
                </div>
              ))
            ),
          );
        })}
      </div>
      <footer className="sidebar-footer">
        {link(
          pinned[0],
          running > 0 ? (
            <small className="sidebar-running">{running}</small>
          ) : null,
        )}
        {link(pinned[1])}
        {updateVersion &&
          updateVersion !== app.settings.skippedUpdateVersion && (
            <button
              className="sidebar-item sidebar-update"
              title={t("发现新版本 {0}", updateVersion)}
              aria-haspopup="dialog"
              onClick={() => app.showModal(<UpdatePanel onDismiss={close} />)}
            >
              <Download size={16} />
              <span>{t("有新版本")}</span>
              <small>v{updateVersion}</small>
            </button>
          )}
        <div>
          {link(pinned[2])}
          <IconButton
            label={t("使用说明")}
            onClick={() => app.switchMenu({ type: "about" })}
          >
            <CircleHelp size={15} />
          </IconButton>
        </div>
      </footer>
      <div
        role="separator"
        aria-label={t("调整侧栏宽度")}
        aria-orientation="vertical"
        tabIndex={0}
        aria-valuenow={width || 214}
        aria-valuemin={180}
        aria-valuemax={320}
        className="sidebar-resizer"
        title={t("拖动调整侧栏宽度，双击恢复")}
        onPointerDown={(e) => {
          if (e.button === 0) {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX);
        }}
        onDoubleClick={() => setWidth(0)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            e.stopPropagation();
            resize(
              (ref.current?.offsetWidth || width || 214) +
                (e.key === "ArrowLeft" ? -10 : 10),
            );
          } else if (e.key === "Home") setWidth(0);
        }}
      />
      {menu && <Menu {...menu} close={closeMenu} autoFocus />}
    </aside>
  );
}
