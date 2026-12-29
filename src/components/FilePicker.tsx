import { t } from "../i18n";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Home,
  FolderOpen,
  Check,
  Search,
  Folder,
  FolderPlus,
  Star,
  Eye,
  EyeOff,
  RefreshCw,
  X,
  ArrowRight,
  ListChecks,
} from "lucide-react";
import { useApp } from "../context";
import { request, errorText } from "../api";
import { useDirectoryListing } from "../hooks/useDirectoryListing";
import type { Entry } from "../types";
import {
  isFolder,
  basename,
  displayPath,
  formatBytes,
  normalizePath,
  shortDate,
} from "../lib/files";
import { Modal, Button, IconButton, Loading, ErrorState } from "./ui";
import { FileIcon } from "./FileIcon";
import { directoryOffset } from "../lib/directory-pages";
import "../styles/file-dialogs.css";

export function FilePicker({
  initial,
  directories,
  filesOnly,
  multiple = !directories,
  limit,
  done,
}: {
  initial?: string;
  directories?: boolean;
  filesOnly?: boolean;
  multiple?: boolean;
  limit?: number;
  done: (paths: string[]) => void;
}) {
  const { boot, catalog, notify, refreshAll } = useApp();
  const [path, setPath] = useState(
    normalizePath(initial || boot.home, boot.home),
  );
  const [address, setAddress] = useState(path);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const addressRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const pending = useRef(0);
  useEffect(
    () => () => {
      pending.current++;
    },
    [],
  );
  const { data, loading, error, refresh, more, loadingMore, loadMore } =
    useDirectoryListing(path, hidden);
  const ready = data?.path === path && !loading && !error;
  const query = search.toLowerCase();
  const rows = ready
    ? data.entries.filter(
        (e) =>
          (!directories || isFolder(e)) && e.name.toLowerCase().includes(query),
      )
    : [];
  const selectable = filesOnly ? rows.filter((e) => !isFolder(e)) : rows;
  const chosen = new Set(selected);
  const editing = address !== path;
  function select(next: string[]) {
    if (limit !== undefined && next.length > limit) {
      notify(t("最多选择 {0} 项，请减少勾选或缩小筛选范围。", limit), true);
      return;
    }
    resetAddress();
    setSelected(next);
  }
  function acceptFile(p: string) {
    if (!multiple) return done([p]);
    select(chosen.has(p) ? selected : [...selected, p]);
  }
  function resetAddress() {
    pending.current++;
    setAddress(path);
  }
  function toggle(p: string) {
    select(
      chosen.has(p)
        ? selected.filter((v) => v !== p)
        : multiple
          ? [...selected, p]
          : [p],
    );
  }
  function selectVisible() {
    select([...new Set([...selected, ...selectable.map((e) => e.path)])]);
  }
  function openFolder(p: string) {
    pending.current++;
    if (!multiple) setSelected([]);
    setSearch("");
    setNewName(null);
    addressRef.current?.focus();
    const next = normalizePath(p, boot.home);
    setAddress(next);
    setPath(next);
  }
  async function navigate() {
    if (!address || creating) return;
    const id = ++pending.current;
    try {
      const entry = await request<Entry>("file_info", { path: address });
      if (id !== pending.current) return;
      if (isFolder(entry)) openFolder(entry.path);
      else if (!directories) acceptFile(entry.path);
      else notify(t("请选择文件夹"), true);
    } catch (e) {
      if (id === pending.current) notify(t(errorText(e)), true);
    }
  }
  async function createFolder() {
    if (!newName?.trim() || creating || !ready || !data.writable) return;
    const id = ++pending.current;
    setCreating(true);
    try {
      const { entry } = await request<{ entry: Entry }>("create_folder", {
        parent: path,
        name: newName,
      });
      refreshAll();
      if (id === pending.current) openFolder(entry.path);
    } catch (e) {
      notify(t(errorText(e)), true);
    } finally {
      setCreating(false);
    }
  }
  return (
    <Modal
      title={
        directories
          ? t("选择文件夹")
          : filesOnly
            ? t("选择文件")
            : t("添加文件与文件夹")
      }
      wide
      icon={<FolderOpen size={16} />}
      className="file-picker"
      onClose={() => {
        if (!creating) done([]);
      }}
      footer={
        <>
          <span className="muted flex-1" role="status">
            {t("已选择 {0} 项", selected.length)}
          </span>
          {selected.length > 0 && (
            <IconButton label={t("清除选择")} onClick={() => select([])}>
              <X size={15} />
            </IconButton>
          )}
          <Button disabled={creating} onClick={() => done([])}>
            {t("取消")}
          </Button>
          <Button
            tone="primary"
            onClick={() =>
              editing
                ? void navigate()
                : done(selected.length ? selected : [path])
            }
            disabled={
              newName !== null ||
              creating ||
              (editing ? !address : !selected.length && !(directories && ready))
            }
          >
            {editing
              ? t("前往")
              : selected.length
                ? t("选择 {0} 项", selected.length)
                : t(directories ? "选择此文件夹" : "选择文件")}
          </Button>
        </>
      }
    >
      <div
        className="picker-view"
        inert={creating}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.shiftKey) return;
          const key = e.key.toLowerCase();
          if (e.ctrlKey && (key === "l" || key === "f")) {
            const field = key === "l" ? addressRef.current : searchRef.current;
            field?.focus();
            field?.select();
          } else if (e.ctrlKey && key === "h") setHidden(!hidden);
          else if (e.altKey && key === "arrowup" && data?.parent)
            openFolder(data.parent);
          else if (key === "f5") void refresh();
          else if (
            e.ctrlKey &&
            key === "a" &&
            multiple &&
            !(e.target instanceof HTMLInputElement)
          )
            selectVisible();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div className="picker-toolbar">
          <IconButton
            label={t("上级目录")}
            disabled={!data?.parent}
            onClick={() => data?.parent && openFolder(data.parent)}
          >
            <ArrowUp size={16} />
          </IconButton>
          <IconButton label={t("主目录")} onClick={() => openFolder(boot.home)}>
            <Home size={16} />
          </IconButton>
          <form
            className="search-input picker-address"
            onSubmit={(e) => {
              e.preventDefault();
              void navigate();
            }}
          >
            <input
              ref={addressRef}
              name="path"
              value={address}
              onChange={(e) => {
                pending.current++;
                setNewName(null);
                setAddress(e.target.value);
              }}
              aria-label={t("目录路径")}
              aria-keyshortcuts="Control+L"
            />
            {editing && (
              <IconButton label={t("前往")} disabled={!address} type="submit">
                <ArrowRight size={14} />
              </IconButton>
            )}
          </form>
          <IconButton
            label={hidden ? t("隐藏点文件") : t("显示隐藏文件")}
            active={hidden}
            aria-pressed={hidden}
            aria-keyshortcuts="Control+H"
            onClick={() => setHidden(!hidden)}
          >
            {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
          </IconButton>
          <IconButton
            label={t("刷新列表")}
            disabled={loading || loadingMore}
            aria-keyshortcuts="F5"
            onClick={() => void refresh()}
          >
            <RefreshCw size={15} />
          </IconButton>
          {directories && (
            <IconButton
              label={t("新建文件夹")}
              active={newName !== null}
              disabled={!ready || !data.writable || creating || editing}
              onClick={() => setNewName(newName === null ? "" : null)}
            >
              <FolderPlus size={16} />
            </IconButton>
          )}
        </div>
        <div className="picker-body">
          <nav aria-label={t("常用位置")}>
            {[boot.places, catalog.favourites].map(
              (places, index) =>
                places.length > 0 && (
                  <div key={index} className="picker-places">
                    <strong>{index ? t("收藏目录") : t("常用位置")}</strong>
                    {places.map((p) => (
                      <button
                        key={p.id}
                        title={displayPath(p.path, boot.home)}
                        onClick={() => openFolder(p.path)}
                        className={
                          path === normalizePath(p.path, boot.home)
                            ? "selected"
                            : ""
                        }
                      >
                        {index ? <Star size={14} /> : <Folder size={15} />}
                        <span>{index ? p.name : t(p.name)}</span>
                      </button>
                    ))}
                  </div>
                ),
            )}
          </nav>
          <div className="picker-list">
            {newName !== null ? (
              <form
                className="picker-list-head"
                onSubmit={(e) => {
                  e.preventDefault();
                  void createFolder();
                }}
              >
                <input
                  autoFocus
                  aria-label={t("新建文件夹")}
                  placeholder={t("未命名文件夹")}
                  disabled={creating}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <Button
                  type="submit"
                  disabled={
                    creating || !newName.trim() || !ready || !data.writable
                  }
                >
                  {t("创建并打开")}
                </Button>
                <IconButton
                  disabled={creating}
                  label={t("取消新建")}
                  onClick={() => setNewName(null)}
                >
                  <X size={14} />
                </IconButton>
              </form>
            ) : (
              <div className="picker-list-head">
                <div className="search-input">
                  <Search size={14} />
                  <input
                    ref={searchRef}
                    aria-label={t("筛选当前目录")}
                    aria-keyshortcuts="Control+F"
                    placeholder={t("筛选…")}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {search && (
                    <IconButton
                      label={t("清除筛选")}
                      onClick={() => setSearch("")}
                    >
                      <X size={13} />
                    </IconButton>
                  )}
                </div>
                {ready && (
                  <span className="muted">
                    {more
                      ? `${directoryOffset(data)}/${data.total}`
                      : t("{0} 项", rows.length)}
                  </span>
                )}
                {more && (
                  <Button
                    disabled={loadingMore}
                    onClick={() => void loadMore()}
                  >
                    {t("载入更多")}
                  </Button>
                )}
                {multiple && (
                  <IconButton
                    label={t("全选可见项")}
                    aria-keyshortcuts="Control+A"
                    disabled={!selectable.length}
                    onClick={selectVisible}
                  >
                    <ListChecks size={16} />
                  </IconButton>
                )}
              </div>
            )}
            <div
              className="picker-files"
              key={path}
              role="listbox"
              aria-label={t("当前目录")}
              aria-multiselectable={multiple}
            >
              {loading ? (
                <Loading />
              ) : error ? (
                <ErrorState error={error} retry={() => void refresh()} />
              ) : !rows.length ? (
                <div className="picker-empty muted">
                  <FolderOpen size={22} />
                  {t(
                    more
                      ? "本页没有匹配项目"
                      : !data?.total
                        ? "此目录为空"
                        : "没有匹配的项目",
                  )}
                </div>
              ) : (
                rows.map((e, i) => (
                  <div
                    role="option"
                    tabIndex={i === 0 ? 0 : -1}
                    key={e.path}
                    title={e.name}
                    className={`picker-file ${chosen.has(e.path) ? "selected" : ""}`}
                    aria-selected={chosen.has(e.path)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget || creating)
                        return;
                      if (
                        event.key === "ArrowDown" ||
                        event.key === "ArrowUp"
                      ) {
                        event.preventDefault();
                        const target =
                          event.key === "ArrowDown"
                            ? event.currentTarget.nextElementSibling
                            : event.currentTarget.previousElementSibling;
                        if (target instanceof HTMLElement) target.focus();
                        return;
                      }
                      if (!["Enter", " "].includes(event.key)) return;
                      event.preventDefault();
                      if (isFolder(e) && (event.key === "Enter" || filesOnly))
                        openFolder(e.path);
                      else toggle(e.path);
                    }}
                    onClick={() => {
                      if (!filesOnly || !isFolder(e)) toggle(e.path);
                    }}
                    onDoubleClick={() =>
                      isFolder(e) ? openFolder(e.path) : acceptFile(e.path)
                    }
                  >
                    <FileIcon entry={e} />
                    <span>{e.name}</span>
                    <small className="picker-date">
                      {shortDate(e.modified)}
                    </small>
                    <small>
                      {isFolder(e) ? t("文件夹") : formatBytes(e.size)}
                    </small>
                    {isFolder(e) ? (
                      <IconButton
                        label={t("打开 {0}", e.name)}
                        tabIndex={-1}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          openFolder(e.path);
                        }}
                      >
                        <FolderOpen size={15} />
                      </IconButton>
                    ) : (
                      <i aria-hidden="true" />
                    )}
                    {chosen.has(e.path) && <Check size={15} />}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
        {selected.length > 0 && (
          <div className="selection-strip">
            {selected.map((p) => (
              <button
                key={p}
                title={displayPath(p, boot.home)}
                onClick={() => toggle(p)}
              >
                {basename(displayPath(p, ""))} ×
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
