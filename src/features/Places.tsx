import { Fragment, useCallback, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  FolderOpen,
  FolderSearch,
  HardDrive,
  ListChecks,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  TriangleAlert,
  Unlink,
  X,
  type LucideIcon,
} from "lucide-react";
import { useApp } from "../context";
import { request, native, errorText } from "../api";
import { useAsync } from "../hooks/useAsync";
import { useVolumes, volumeGroups } from "../hooks/useVolumes";
import { useViewState } from "../hooks/useViewState";
import { t, getLocale } from "../i18n";
import {
  basename,
  displayPath,
  formatBytes,
  isFolder,
  normalizePath,
} from "../lib/files";
import { usagePercent } from "../lib/system-info";
import {
  addFavourites,
  removeFavourites,
  renameFavourite,
  moveFavourite,
} from "../lib/favourites";
import { leaveDropTarget, webDropPaths } from "../lib/drag";
import type { Entry, Place } from "../types";
import { GlassFolder } from "../components/FileIcon";
import { Button, Empty, IconButton, Menu, Select } from "../components/ui";
import { DevSearch, matchTerms } from "./DevTools";
import "../styles/places.css";

function PlacesHeader({
  stats,
  favourites,
}: {
  stats: [string, string | number][];
  favourites: boolean;
}) {
  return (
    <header className="dev-header">
      {stats.map(([title, value]) => (
        <div key={title}>
          <strong>{value}</strong>
          {title}
        </div>
      ))}
      <svg
        className="dev-art"
        viewBox="0 0 400 150"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M0 123 110 74 176 99 271 50 367 66 400 49V150H0Z"
          fill="#81ebe0"
          opacity=".17"
        />
        <path
          d="m40 150 120-41 84 15 127-57 29 25v58"
          fill="#9dffe4"
          opacity=".24"
        />
        <g transform="translate(112 26) rotate(-6 106 56)">
          <path
            d="M8 28 82 10l63 23 65-21 15 83-78 24-68-23L-9 119Z"
            fill="#113041"
            opacity=".34"
          />
          <path d="M8 21 82 3 79 89-9 112Z" fill="#c8f4ed" />
          <path d="M82 3 145 26 147 112 79 89Z" fill="#7fcbb6" />
          <path d="m145 26 65-21 15 83-78 24Z" fill="#e7f9dd" />
          <path
            d="m7 64 39-11-7-39m9 89 14-35-11-57m30 23 66 25 67-23m-65 48 68-20m-45-45 9 82"
            stroke="#fff"
            strokeWidth="5"
            opacity=".8"
          />
          <path
            d="M5 38q30 8 25 27t13 14q29-10 31-28t37-21q47-5 68 44"
            stroke="#5db9dc"
            strokeWidth="7"
          />
          <path
            d="M32 38c47 57 106-27 126 31q10 27 39-20"
            stroke="#20586c"
            strokeDasharray="5 5"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle
            cx="32"
            cy="38"
            r="6"
            fill="#f9a257"
            stroke="#fff"
            strokeWidth="3"
          />
          <circle
            cx="197"
            cy="49"
            r="6"
            fill="#f9a257"
            stroke="#fff"
            strokeWidth="3"
          />
        </g>
        <ellipse
          cx="249"
          cy="104"
          rx="23"
          ry="6"
          fill="#135468"
          opacity=".35"
        />
        {favourites ? (
          <Star
            x="213"
            y="23"
            width="73"
            height="73"
            color="#fff1ab"
            strokeWidth="1.25"
            fill="#ffb64d"
          />
        ) : (
          <>
            <path
              d="M249 101q-34-39-34-57a34 34 0 1 1 68 0q0 18-34 57"
              fill="#ff9871"
              stroke="#ffdbc6"
              strokeWidth="3"
            />
            <circle cx="249" cy="44" r="14" fill="#fff4dc" />
          </>
        )}
        <path
          d="M98 22v16M90 30h16M347 73v18M338 82h18M313 14v10M308 19h10"
          stroke="#fff9c9"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
    </header>
  );
}

const colors: Record<string, string> = {
  home: "#679dec",
  desktop: "#9f8aea",
  documents: "#63baab",
  downloads: "#479fdc",
  pictures: "#e493b1",
  music: "#f1a864",
  videos: "#7b8bdc",
};

const pinKey = (p: Place) => JSON.stringify([p.id, p.path, p.name]);

export function PlacesPage({ favourites }: { favourites: boolean }) {
  const app = useApp();
  const { boot, catalog } = app;
  const pins = catalog.favourites;
  const scope = favourites ? "favourites" : "places";
  const [query, setQuery] = useViewState(scope + ":query", "");
  const [sort, setSort] = useViewState(
    "favourites:order",
    "manual",
    (value): value is string =>
      value === "manual" || value === "name" || value === "path",
  );
  const [chosen, setChosen] = useState(new Set<string>());
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    place: Place;
  } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [checking, setChecking] = useState<string[]>([]);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const mounts = useVolumes(!favourites);
  // Check only an explicitly requested snapshot. Never crawl directories or probe pins on startup.
  const checks = useAsync(
    async (signal) => {
      const results = new Map<string, string>();
      for (let i = 0; i < checking.length && !signal.aborted; i += 4) {
        await Promise.all(
          checking.slice(i, i + 4).map(async (path) => {
            try {
              const info = await request<Entry>("file_info", { path });
              results.set(path, isFolder(info) ? "" : t("此位置不是目录"));
            } catch (error) {
              results.set(path, errorText(error) || t("不可用"));
            }
          }),
        );
      }
      return results;
    },
    [checking],
  );
  const home = boot.home;
  const recent = app.settings.rememberRecentFolders ? app.recentFolders : [];
  const folders = boot.places
    .filter((p) => p.id !== "root")
    .map((p) => ({ ...p, name: t(p.name) }));
  const volumes = mounts.rows.filter((p) => p.path);
  const root = volumes.find((v) => v.path === "/")?.volume;
  const known = new Set([...folders, ...volumes].map((p) => p.path));
  const visited = recent
    .filter((path) => !known.has(path))
    .map((path) => ({ id: path, path, name: basename(displayPath(path, "")) }));
  const matches = ({ name, path }: Place) =>
    matchTerms(
      query,
      [name, displayPath(path, ""), displayPath(path, home)].join(" "),
    );
  const shown = folders.filter(matches);
  const devices = mounts.rows.filter((p) =>
    matchTerms(query, p.name + " " + p.path + " " + p.volume.filesystem),
  );
  const recentShown = visited.filter(matches);
  const issues = pins.filter((p) => checks.data?.get(p.path));
  const filtered = (issuesOnly ? issues : pins).filter(matches);
  if (sort === "name")
    filtered.sort((a, b) =>
      a.name.localeCompare(b.name, getLocale(), { numeric: true }),
    );
  if (sort === "path")
    filtered.sort((a, b) =>
      displayPath(a.path, "").localeCompare(
        displayPath(b.path, ""),
        getLocale(),
        { numeric: true },
      ),
    );
  const checked = filtered.filter((p) => chosen.has(pinKey(p)));
  const manual = sort === "manual" && !query.trim() && !issuesOnly;
  const hasRows = favourites
    ? !!filtered.length
    : shown.length + devices.length + recentShown.length > 0;
  const byPath = new Map(pins.map((p) => [normalizePath(p.path, home), p]));
  const busy = checking.length > 0 && checks.loading;

  async function relink(place: Place) {
    const [path] = await app.pickFiles({ directories: true, multiple: false });
    if (!path || path === place.path) return;
    try {
      const info = await request<Entry>("file_info", { path });
      if (!isFolder(info)) throw new Error(t("此位置不是目录"));
    } catch (error) {
      app.notify(errorText(error), true);
      return;
    }
    await app
      .updateCatalog((current) => {
        const item = current.favourites.find((p) => p.id === place.id);
        if (!item || pinKey(item) !== pinKey(place))
          throw new Error(t("收藏已变化，请重试"));
        if (
          current.favourites.some(
            (p) =>
              p.id !== item.id &&
              normalizePath(p.path, home) === normalizePath(path, home),
          )
        )
          throw new Error(t("此目录已收藏"));
        return {
          ...current,
          favourites: current.favourites.map((p) =>
            p.id === place.id ? { ...p, path } : p,
          ),
        };
      })
      .catch(() => {});
  }
  function destination(path: string, disabled = false) {
    if (disabled) return {};
    return {
      "data-path": path,
      "data-drop-path": path,
      onDragOver: (e: React.DragEvent<HTMLElement>) => {
        e.preventDefault();
        if (!native) e.currentTarget.classList.add("drop-target");
      },
      onDragLeave: leaveDropTarget,
      onDrop: (e: React.DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.classList.remove("drop-target");
        if (native) return;
        const files = webDropPaths(e);
        if (files.length) void app.operate("copy", files, path);
      },
    };
  }
  function star(p: Place) {
    const pinned = byPath.get(normalizePath(p.path, home));
    return (
      <IconButton
        className={pinned ? "place-star" : ""}
        label={t(pinned ? "取消收藏 {0}" : "收藏 {0}", p.name)}
        onClick={() =>
          void (pinned
            ? removeFavourites(app, [pinned.id])
            : addFavourites(app, [p.path]))
        }
      >
        <Star size={15} fill={pinned ? "currentColor" : "none"} />
      </IconButton>
    );
  }
  function options(p: Place) {
    return (
      <IconButton
        label={t("目录选项 {0}", p.name)}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ place: p, x: rect.left, y: rect.bottom });
        }}
      >
        <MoreHorizontal size={16} />
      </IconButton>
    );
  }
  function showMenu(p: Place) {
    return (e: React.MouseEvent) => {
      e.preventDefault();
      setMenu({ place: p, x: e.clientX, y: e.clientY });
    };
  }
  function opener(
    p: Place,
    kind: "card" | "row" | "disk",
    Icon: LucideIcon = HardDrive,
  ) {
    const style = catalog.folderStyles[p.path];
    return (
      <button
        className="place-link"
        aria-label={p.name}
        title={displayPath(p.path, "")}
        onClick={() => app.switchMenu({ type: "folder", path: p.path })}
      >
        {kind === "disk" ? (
          <Icon size={24} />
        ) : (
          <span className="place-icon">
            <GlassFolder
              name={p.name}
              style={app.settings.folderStyle}
              color={
                style?.color ||
                (kind === "card" && colors[p.id]) ||
                app.settings.folderColor
              }
              symbol={
                style?.symbol ||
                (kind === "card" && p.id === "home" ? "home" : "")
              }
            />
          </span>
        )}
        <span>
          <strong>{p.name}</strong>
          <small>{displayPath(p.path, home)}</small>
        </span>
      </button>
    );
  }
  const current = menu?.place;
  const currentVolume =
    !favourites &&
    volumes.find((p) => p.id === current?.id && p.path === current.path);
  return (
    <>
      <section
        className={"dev-page places-page" + (favourites ? " places-saved" : "")}
      >
        <PlacesHeader
          favourites={favourites}
          stats={
            favourites
              ? [
                  [t("收藏目录"), pins.length],
                  [
                    t("最近访问"),
                    pins.filter((p) => recent.includes(p.path)).length,
                  ],
                  [
                    t("待检查"),
                    pins.filter((p) => !checks.data?.has(p.path)).length,
                  ],
                ]
              : [
                  [t("常用位置"), folders.length],
                  [t("挂载卷"), mounts.data ? volumes.length : "—"],
                  [t("系统磁盘可用"), formatBytes(root?.disk?.free)],
                ]
          }
        />
        <div className="dev-bar">
          <nav>
            <button
              aria-pressed={!favourites}
              onClick={() => favourites && app.switchMenu({ type: "places" })}
            >
              <MapPin size={15} />
              {t("位置")}
            </button>
            <button
              aria-pressed={favourites}
              onClick={() =>
                !favourites && app.switchMenu({ type: "favourites" })
              }
            >
              <Star size={15} />
              {t("收藏目录")}
            </button>
          </nav>
          {favourites ? (
            <Button tone="primary" onClick={() => void addFavourites(app)}>
              <Plus size={14} />
              {t("添加收藏")}
            </Button>
          ) : (
            <>
              <Button onClick={() => app.switchMenu({ type: "system" })}>
                <HardDrive size={14} />
                {t("关于本机")}
              </Button>
              <IconButton
                label={t("刷新存储卷")}
                disabled={mounts.loading}
                onClick={() => void mounts.refresh()}
              >
                <RefreshCw size={15} />
              </IconButton>
            </>
          )}
        </div>
        <div
          className="dev-body table-scroll"
          key={scope}
          data-scroll-key={scope}
        >
          <div className="page-toolbar">
            <DevSearch
              label={t("搜索目录名称或路径")}
              value={query}
              change={(value) => {
                setQuery(value);
                setChosen(new Set());
              }}
            />
            {favourites && (
              <>
                <Select
                  value={sort}
                  aria-label={t("收藏排序")}
                  onChange={(e) => setSort(e.target.value)}
                >
                  <option value="manual">{t("侧栏顺序")}</option>
                  <option value="name">{t("按名称")}</option>
                  <option value="path">{t("按路径")}</option>
                </Select>
                <Button
                  disabled={!pins.length && !busy}
                  onClick={() => {
                    setIssuesOnly(false);
                    setChecking(busy ? [] : pins.map((p) => p.path));
                    setChosen(new Set());
                  }}
                >
                  <ListChecks size={14} />
                  {busy ? t("取消检查") : t("检查路径")}
                </Button>
                {(issues.length > 0 || issuesOnly) && (
                  <Button
                    aria-pressed={issuesOnly}
                    className="places-issues"
                    onClick={() => {
                      setChosen(new Set());
                      setIssuesOnly(!issuesOnly);
                    }}
                  >
                    {t("异常 {0}", issues.length)}
                  </Button>
                )}
              </>
            )}
            {favourites && checked.length > 0 && (
              <div className="places-bulk">
                <span>{t("已选择 {0} 项", checked.length)}</span>
                <Button
                  onClick={() =>
                    void app.saveText(checked.map((p) => p.path).join("\n"))
                  }
                >
                  <Copy size={13} />
                  {t("复制路径")}
                </Button>
                <Button
                  tone="danger"
                  onClick={() =>
                    void removeFavourites(
                      app,
                      checked.map((p) => p.id),
                    )
                  }
                >
                  <Unlink size={13} />
                  {t("移除收藏")}
                </Button>
                <IconButton
                  label={t("取消选择")}
                  onClick={() => setChosen(new Set())}
                >
                  <X size={14} />
                </IconButton>
              </div>
            )}
          </div>
          {!favourites && mounts.error && (
            <p role="alert" className="danger-text">
              {t("存储卷读取失败")} · {t(mounts.error)}
            </p>
          )}
          {!hasRows && !(mounts.loading && !favourites) && (
            <Empty
              title={
                favourites && !pins.length
                  ? t("尚无收藏目录")
                  : t("没有匹配的目录")
              }
              icon={<FolderOpen size={26} />}
            >
              {favourites && !pins.length ? (
                <Button onClick={() => void addFavourites(app)}>
                  {t("添加收藏")}
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setQuery("");
                    setIssuesOnly(false);
                  }}
                >
                  {t("重置筛选")}
                </Button>
              )}
            </Empty>
          )}
          {!favourites && (
            <>
              {!!shown.length && (
                <>
                  <h3>{t("常用位置")}</h3>
                  <div className="places-grid">
                    {shown.map((p) => (
                      <article
                        key={p.id}
                        {...destination(p.path)}
                        onContextMenu={showMenu(p)}
                      >
                        {opener(p, "card")}
                        <div>
                          {star(p)}
                          {options(p)}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              )}
              {volumeGroups.map(({ id, title, icon: Icon }) => {
                const rows = devices.filter(
                  (p) => (p.volume.device?.kind ?? "devices") === id,
                );
                if (!rows.length) return null;
                return (
                  <Fragment key={id}>
                    <h3>{t(title)}</h3>
                    {rows.map((p) => {
                      const { disk, read_only, filesystem } = p.volume;
                      const percent = usagePercent(disk?.used, disk?.total);
                      return (
                        <article
                          key={p.id}
                          className="place-row place-volume"
                          {...destination(p.path, !p.path || read_only)}
                          onContextMenu={p.path ? showMenu(p) : undefined}
                        >
                          {p.path ? (
                            opener(p, "disk", Icon)
                          ) : (
                            <button
                              className="place-link"
                              disabled={!!mounts.busy}
                              title={t("挂载 {0}", p.name)}
                              onClick={mounts.actions(p)[0]?.action}
                            >
                              <Icon size={24} />
                              <span>
                                <strong>{p.name}</strong>
                                <small>{t("未挂载 · 点击挂载")}</small>
                              </span>
                            </button>
                          )}
                          <small>
                            {filesystem}
                            {read_only ? " · " + t("只读") : ""}
                          </small>
                          <div className="place-storage">
                            {!p.path ? (
                              <span>
                                {p.volume.device?.kind === "phone"
                                  ? t("请解锁手机并启用 USB 文件传输")
                                  : formatBytes(p.volume.device?.size)}
                              </span>
                            ) : percent === null ? (
                              <span>{t("磁盘容量不可用")}</span>
                            ) : (
                              <>
                                <span>
                                  {t("可用 {0}", formatBytes(disk?.free))} /{" "}
                                  {formatBytes(disk?.total)}
                                </span>
                                <progress
                                  value={percent}
                                  max="100"
                                  aria-label={t("磁盘使用率")}
                                  title={percent + "%"}
                                />
                              </>
                            )}
                          </div>
                          {mounts.controls(p)}
                          {p.path && star(p)}
                          {p.path && options(p)}
                        </article>
                      );
                    })}
                  </Fragment>
                );
              })}
              {!!recentShown.length && (
                <>
                  <h3>{t("最近访问目录")}</h3>
                  {recentShown.map((p) => (
                    <article
                      key={p.path}
                      className="place-row"
                      {...destination(p.path)}
                      onContextMenu={showMenu(p)}
                    >
                      {opener(p, "row")}
                      {star(p)}
                      {options(p)}
                    </article>
                  ))}
                </>
              )}
            </>
          )}
          {favourites && filtered.length > 0 && (
            <>
              <div className="places-selection">
                <input
                  type="checkbox"
                  aria-label={t("全选筛选结果")}
                  checked={checked.length === filtered.length}
                  ref={(e) => {
                    if (e)
                      e.indeterminate =
                        checked.length > 0 && checked.length < filtered.length;
                  }}
                  onChange={(e) =>
                    setChosen(
                      new Set(e.target.checked ? filtered.map(pinKey) : []),
                    )
                  }
                />
                {t("共 {0} 项", filtered.length)}
              </div>
              {filtered.map((p, index) => {
                const issue = checks.data?.get(p.path);
                return (
                  <article
                    key={p.id}
                    className="place-row"
                    {...destination(p.path, !!issue)}
                    onContextMenu={showMenu(p)}
                  >
                    <input
                      type="checkbox"
                      aria-label={t("选择 {0}", p.name)}
                      checked={chosen.has(pinKey(p))}
                      onChange={(e) => {
                        const next = new Set(chosen);
                        if (e.target.checked) next.add(pinKey(p));
                        else next.delete(pinKey(p));
                        setChosen(next);
                      }}
                    />
                    {opener(p, "row")}
                    {issue ? (
                      <Button
                        title={issue}
                        className="places-issues"
                        onClick={() => void relink(p)}
                      >
                        <TriangleAlert size={13} />
                        {t("更换位置")}
                      </Button>
                    ) : issue === "" ? (
                      <span className="place-good">
                        <CheckCircle2 size={13} />
                        {t("目录存在")}
                      </span>
                    ) : null}
                    {manual && (
                      <>
                        <IconButton
                          disabled={!index}
                          label={t("上移") + " " + p.name}
                          onClick={() =>
                            void moveFavourite(
                              app,
                              p.id,
                              filtered[index - 1].id,
                            )
                          }
                        >
                          <ArrowUp size={14} />
                        </IconButton>
                        <IconButton
                          disabled={index === filtered.length - 1}
                          label={t("下移") + " " + p.name}
                          onClick={() =>
                            void moveFavourite(
                              app,
                              p.id,
                              filtered[index + 1].id,
                            )
                          }
                        >
                          <ArrowDown size={14} />
                        </IconButton>
                      </>
                    )}
                    <IconButton
                      label={t("重新命名收藏…") + " " + p.name}
                      onClick={() => void renameFavourite(app, p)}
                    >
                      <Pencil size={14} />
                    </IconButton>
                    {options(p)}
                  </article>
                );
              })}
            </>
          )}
        </div>
      </section>
      {menu && current && (
        <Menu
          x={menu.x}
          y={menu.y}
          autoFocus
          close={closeMenu}
          items={[
            ...(currentVolume ? mounts.actions(currentVolume) : []),
            {
              label: t("打开文件夹"),
              icon: <FolderOpen size={14} />,
              action: () =>
                app.switchMenu({ type: "folder", path: current.path }),
            },
            {
              label: t("在此目录搜索"),
              icon: <FolderSearch size={14} />,
              action: () =>
                app.navigate({ type: "search", folder: current.path }),
            },
            {
              label: t("复制路径"),
              icon: <Copy size={14} />,
              action: () => void app.saveText(current.path),
            },
            ...(favourites
              ? [
                  {
                    label: t("更换位置"),
                    icon: <MapPin size={14} />,
                    action: () => void relink(current),
                  },
                  {
                    label: t("移除收藏"),
                    danger: true,
                    icon: <Unlink size={14} />,
                    action: () => void removeFavourites(app, [current.id]),
                  },
                ]
              : []),
          ]}
        />
      )}
    </>
  );
}
