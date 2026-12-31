import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bookmark,
  Clock3,
  Folder,
  Layers,
  Search,
  X,
} from "lucide-react";
import { desktop, errorText, request } from "../api";
import { useApp } from "../context";
import { useSearch } from "../hooks/useSearch";
import { t } from "../i18n";
import { basename, displayPath, normalizePath } from "../lib/files";
import { pageKey } from "../lib/view-memory";
import { webAddress } from "../lib/web-address";
import type { Entry, Page } from "../types";
import { FileIcon } from "./FileIcon";
import { sidebarLinks } from "./Sidebar";
import { IconButton, Modal } from "./ui";
import "../styles/switcher.css";

export function QuickSwitcher({
  close,
  folder,
}: {
  close: () => void;
  folder?: string;
}) {
  const {
    navigate,
    switchMenu,
    catalog,
    boot,
    page,
    open,
    recentFolders,
    recentVisits,
    settings,
    notify,
  } = useApp();
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("all");
  const { run, reset, busy, error, result } = useSearch();
  const [taggedEntries, setTaggedEntries] = useState<Entry[]>([]);
  const groups = {
    all: t("全部"),
    folders: t("目录"),
    links: t("功能"),
    bookmarks: t("书签"),
    files: t("文件"),
  };
  const show = (group: keyof typeof groups) =>
    scope === "all" || scope === group;
  const term = query.trim();
  const workspace =
    page.type === "workspace" && page.id !== "all" ? page.id : undefined;
  const roots = workspace
    ? catalog.workspaces.find((w) => w.id === workspace)?.paths
    : undefined;
  const searchFiles =
    show("files") && term.length >= 2 && (!workspace || !!roots?.length);
  useEffect(() => {
    reset();
    if (!searchFiles) return;
    const timer = setTimeout(() => {
      void run({
        query: term,
        roots: roots ?? [folder || boot.home],
        limit: 40,
        ephemeral: true,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [term, searchFiles, roots, folder, boot.home, run, reset]);
  useEffect(() => {
    let active = true;
    setTaggedEntries([]);
    if (!show("files") || !term || (workspace && !roots?.length))
      return () => {};
    const needle = term.toLowerCase();
    const allowedRoots = (roots ?? [folder || boot.home]).map((root) =>
      normalizePath(root, boot.home),
    );
    const paths = Object.entries(catalog.fileTags)
      .filter(([path, tags]) => {
        const full = normalizePath(path, boot.home);
        return (
          allowedRoots.some(
            (root) => full === root || full.startsWith(`${root}/`),
          ) && tags.some((tag) => tag.toLowerCase().includes(needle))
        );
      })
      .map(([path]) => path)
      .slice(0, 40);
    if (!paths.length) return () => {};
    void Promise.all(
      paths.map((path) =>
        request<Entry>("file_info", { path }).catch(() => null),
      ),
    ).then((entries) => {
      if (active)
        setTaggedEntries(entries.filter((entry): entry is Entry => !!entry));
    });
    return () => {
      active = false;
    };
  }, [term, catalog.fileTags, workspace, roots, folder, boot.home]);
  const status =
    error ||
    (searchFiles && (busy || !result)
      ? t("正在查找文件…")
      : result?.truncated || result?.skipped
        ? t("只完成了部分搜索")
        : "");
  const q = term.toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(q);
  const folders = new Map<string, string>();
  if (show("folders"))
    for (const { path, name } of [
      ...catalog.favourites,
      ...recentFolders.map((path) => ({
        path,
        name: basename(displayPath(path, "")),
      })),
      ...boot.places.map((p) => ({ ...p, name: t(p.name) })),
    ]) {
      const full = normalizePath(path, boot.home);
      if (
        !folders.has(full) &&
        (matches(name) ||
          matches(displayPath(full, "")) ||
          matches(displayPath(full, boot.home)))
      )
        folders.set(full, name);
      if (folders.size >= (scope === "all" ? (q ? 15 : 5) : 50)) break;
    }
  const { primary, remote, search, tools, pinned } = sidebarLinks();
  const links = [...primary, search, remote, ...tools, ...pinned].filter(
    ([p, label]) =>
      matches(label) || matches(p.type === "workspace" ? "workspaces" : p.type),
  );
  const named = (items: { id: string; name: string }[]) =>
    items.filter((item) => matches(item.name)).slice(0, 12);
  for (const w of named(catalog.workspaces))
    links.push([{ type: "workspace", id: w.id }, w.name, Layers]);
  for (const c of named(catalog.collections))
    links.push([{ type: "bookmarks", id: c.id }, c.name, Bookmark]);
  for (const s of named(catalog.searches))
    links.push([{ type: "search", id: s.id }, s.name, Search]);
  const go = (target: Page) => {
    close();
    switchMenu(target);
  };
  const advanced = () => {
    close();
    navigate({ type: "search", query: term || undefined, folder, workspace });
  };
  const bookmarks: typeof catalog.bookmarks = [];
  if (show("bookmarks"))
    for (const b of catalog.bookmarks) {
      if (
        (!q || matches([b.title, b.url, ...b.tags].join(" "))) &&
        webAddress(b.url)
      )
        bookmarks.push(b);
      if (bookmarks.length >= (scope === "all" ? 15 : 50)) break;
    }
  const recent = settings.rememberRecentFiles
    ? recentVisits
        .filter(
          (e) =>
            e.kind !== "folder" &&
            matches(e.name + " " + displayPath(e.path, "")),
        )
        .slice(0, scope === "all" ? 4 : 20)
    : [];
  const files = [...taggedEntries, ...(result?.entries ?? [])]
    .filter(
      (entry, index, all) =>
        all.findIndex((item) => item.path === entry.path) === index,
    )
    .filter(
      (e) =>
        !folders.has(e.path) && !recent.some((item) => item.path === e.path),
    );
  return (
    <Modal
      title={t("快速切换")}
      className="quick-switcher"
      icon={<Search size={16} />}
      onClose={close}
      footer={
        <>
          <span className="muted flex-1">
            {t("↑ ↓ 选择 · Enter 打开 · Esc 关闭")}
          </span>
          <button className="switcher-advanced" onClick={advanced}>
            {t("高级搜索")} <kbd>Ctrl ↵</kbd>
            <ArrowUpRight size={14} />
          </button>
        </>
      }
    >
      <div
        className="switcher"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.altKey || e.metaKey) return;
          if (e.ctrlKey) {
            if (e.key === "Enter") {
              e.preventDefault();
              advanced();
            }
            return;
          }
          const el = e.target as HTMLElement;
          const options = [
            ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
              ".switcher-results button",
            ),
          ];
          if (el === field.current && e.key === "Enter" && q) {
            e.preventDefault();
            if (options.length) options[0].click();
            else if (scope === "all" && !status) advanced();
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const i = options.indexOf(el as HTMLButtonElement);
            if (i < 0 && e.key === "ArrowUp") options.at(-1)?.focus();
            else
              (
                options[i + (e.key === "ArrowDown" ? 1 : -1)] ?? field.current
              )?.focus();
          }
        }}
      >
        <div className="switcher-search">
          <Search size={17} />
          <input
            ref={field}
            autoFocus
            placeholder={t("搜索功能、收藏、书签或文件…")}
            aria-label={t("快速切换")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <IconButton
              label={t("清空搜索")}
              onClick={() => {
                setQuery("");
                field.current?.focus();
              }}
            >
              <X size={14} />
            </IconButton>
          )}
        </div>
        <div className="switcher-scopes">
          {Object.entries(groups).map(([value, label]) => (
            <button
              key={value}
              aria-pressed={scope === value}
              onClick={() => {
                setScope(value);
                field.current?.focus();
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="switcher-results" key={scope + ":" + q}>
          {folders.size > 0 && <h3>{groups.folders}</h3>}
          {[...folders].map(([path, name]) => (
            <button
              key={path}
              title={path}
              onClick={() => go({ type: "folder", path })}
            >
              <Folder size={16} />
              <span>{name}</span>
              <small>{displayPath(path, boot.home)}</small>
            </button>
          ))}
          {show("links") && links.length > 0 && (
            <>
              <h3>{groups.links}</h3>
              {links.map(([target, label, Icon]) => (
                <button key={pageKey(target)} onClick={() => go(target)}>
                  <Icon size={16} />
                  <span>{label}</span>
                  <small>
                    {target.type === "workspace" && target.id !== "all"
                      ? t("工作空间")
                      : target.type === "bookmarks" && target.id
                        ? t("书签集合")
                        : target.type === "search" && target.id
                          ? t("已保存的搜索")
                          : ""}
                  </small>
                </button>
              ))}
            </>
          )}
          {show("bookmarks") && bookmarks.length > 0 && (
            <>
              <h3>{groups.bookmarks}</h3>
              {bookmarks.map((b) => (
                <button
                  key={b.id}
                  onClick={() => {
                    close();
                    void desktop("open_url", { url: b.url }).catch((e) =>
                      notify(errorText(e), true),
                    );
                  }}
                >
                  <Bookmark size={16} />
                  <span>{b.title}</span>
                  <small>{b.site || webAddress(b.url)?.hostname}</small>
                </button>
              ))}
            </>
          )}
          {show("files") && (
            <>
              {recent.length > 0 && <h3>{t("最近打开的文件")}</h3>}
              {recent.map((item) => (
                <button
                  key={item.path}
                  title={item.path}
                  onClick={() => {
                    close();
                    void request<Entry>("file_info", { path: item.path })
                      .then(open)
                      .catch((e) => notify(errorText(e), true));
                  }}
                >
                  <Clock3 size={16} />
                  <span>{item.name}</span>
                  <small>{displayPath(item.path, boot.home)}</small>
                </button>
              ))}
              {files.length > 0 && <h3>{t("文件搜索结果")}</h3>}
              {files.map((e) => (
                <button
                  key={e.path}
                  title={e.path}
                  onClick={() => {
                    close();
                    open(e);
                  }}
                >
                  <FileIcon entry={e} />
                  <span>{e.name}</span>
                  <small>
                    {displayPath(e.path, boot.home)}
                    {catalog.fileTags[e.path]?.length
                      ? ` · ${catalog.fileTags[e.path].join(", ")}`
                      : ""}
                  </small>
                </button>
              ))}
              {status && <p role="status">{status}</p>}
              {scope === "files" && term.length < 2 && (
                <p>{t("输入至少两个字符查找文件")}</p>
              )}
            </>
          )}
          <p className="switcher-empty">{t("没有匹配的项目")}</p>
        </div>
      </div>
    </Modal>
  );
}
