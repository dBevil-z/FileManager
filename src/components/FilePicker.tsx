import { t } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Home,
  FolderOpen,
  Pencil,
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
import { useViewMemory } from "../hooks/useViewState";
import type { Entry } from "../types";
import { isFolder, basename, displayPath, normalizePath } from "../lib/files";
import { Modal, Button, IconButton, Loading, ErrorState } from "./ui";
import { Breadcrumbs } from "./Breadcrumbs";
import { FileViewSwitch, isFileView, type FileView } from "./FileViewSwitch";
import { PickerResize } from "./PickerResize";
import { readPickerLayout, savePickerLayout } from "./picker-layout";
import { PickerEntries, PickerColumns } from "./PickerEntries";
import { directoryOffset } from "../lib/directory-pages";
import type { PortalControls } from "./PortalPicker";
import "../styles/file-dialogs.css";

export function FilePicker({
  initial,
  directories,
  filesOnly,
  multiple = !directories,
  limit,
  done,
  portal,
}: {
  initial?: string;
  directories?: boolean;
  filesOnly?: boolean;
  multiple?: boolean;
  limit?: number;
  done: (paths: string[]) => void;
  portal?: PortalControls;
}) {
  const { boot, catalog, notify, refreshAll } = useApp();
  const [{ paths, index }, setHistory] = useState(() => ({
    paths: [normalizePath(initial || boot.home, boot.home)],
    index: 0,
  }));
  const path = paths[index];
  const shelf = document.documentElement.dataset.shelf === "true";
  const resizable = !shelf && !portal;
  const saving = portal?.name !== undefined;
  const memory = useViewMemory();
  const [layout] = useState(readPickerLayout);
  const [view, setView] = useState<FileView>(() => {
    const saved = layout.view ?? memory.get("picker:view");
    return isFileView(saved) ? saved : "list";
  });
  useEffect(() => savePickerLayout({ view }), [view]);
  const [address, setAddress] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const busy = creating || portal?.busy === true;
  const picker = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const pending = useRef(0);
  useEffect(
    () => () => {
      pending.current++;
    },
    [],
  );
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);
  const { data, loading, error, more, loadingMore, loadMore } =
    useDirectoryListing(path, hidden, revision);
  const ready =
    data?.path === path && data.show_hidden === hidden && !loading && !error;
  useLayoutEffect(() => {
    if (ready && document.activeElement === picker.current) focusFiles();
  }, [path, ready]);
  function focusFiles() {
    const first = picker.current?.querySelector<HTMLElement>(
      '[role="option"][tabindex="0"]',
    );
    (first ?? searchRef.current)?.focus({ preventScroll: true });
  }
  const query = search.toLowerCase();
  useEffect(() => {
    if (portal) {
      pending.current++;
      setSelected([]);
    }
  }, [portal?.filter]);
  const rows = ready
    ? data.entries.filter(
        (e) =>
          (!directories || isFolder(e)) &&
          e.name.toLowerCase().includes(query) &&
          (!portal || portal.matches(e)),
      )
    : [];
  const selectable = filesOnly ? rows.filter((e) => !isFolder(e)) : rows;
  const chosen = new Set(
    saving
      ? rows
          .filter((e) => !isFolder(e) && e.name === portal.name)
          .map((e) => e.path)
      : selected,
  );
  const editing = address !== null && address !== path;
  function editAddress() {
    setNewName(null);
    if (address === null) setAddress(path);
    else {
      addressRef.current?.focus();
      addressRef.current?.select();
    }
  }
  function select(next: string[]) {
    if (limit !== undefined && next.length > limit) {
      notify(t("最多选择 {0} 项，请减少勾选或缩小筛选范围。", limit), true);
      return;
    }
    if (address !== null) searchRef.current?.focus();
    resetAddress();
    setSelected(next);
  }
  function acceptFile(p: string) {
    if (saving) {
      if (!p.startsWith("/")) {
        notify(t("请选择普通文件，或使用 KDE 选择器"), true);
        return;
      }
      const folder = p.slice(0, p.lastIndexOf("/")) || "/";
      if (folder !== path) openFolder(folder);
      resetAddress();
      portal.setName(basename(p));
      return;
    }
    if (portal && !multiple) return select([p]);
    if (!multiple) return done([p]);
    select(chosen.has(p) ? selected : [...selected, p]);
  }
  function resetAddress() {
    pending.current++;
    setAddress(null);
  }
  function cancelAddress() {
    resetAddress();
    searchRef.current?.focus();
  }
  function toggle(p: string) {
    if (saving) return acceptFile(p);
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
  function openFolder(p: string, position?: number) {
    const next = normalizePath(p, boot.home);
    if (next !== path) picker.current?.focus({ preventScroll: true });
    else if (address !== null) searchRef.current?.focus();
    resetAddress();
    if (!multiple) setSelected([]);
    setSearch("");
    setNewName(null);
    if (next === path) return;
    if (position !== undefined) setHistory({ paths, index: position });
    else {
      // Match the main window's 40 back entries. Keep paths only while this picker is open.
      const visited = [...paths.slice(0, index + 1), next].slice(-41);
      setHistory({ paths: visited, index: visited.length - 1 });
    }
  }
  function step(direction: -1 | 1) {
    const position = index + direction;
    if (paths[position]) openFolder(paths[position], position);
  }
  async function navigate() {
    if (!address || creating) return;
    const id = ++pending.current;
    try {
      const entry = await request<Entry>("file_info", { path: address });
      if (id !== pending.current) return;
      if (isFolder(entry)) openFolder(entry.path);
      else if (portal && !portal.matches(entry))
        notify(t("没有匹配的项目"), true);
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
  const files = (
    <PickerEntries
      key={path + ":" + view}
      rows={rows}
      view={view}
      chosen={chosen}
      filesOnly={filesOnly}
      multiple={multiple}
      openFolder={openFolder}
      toggle={toggle}
      acceptFile={acceptFile}
      parent={data?.parent}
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
      ) : null}
    </PickerEntries>
  );
  return (
    <Modal
      title={
        portal?.title ??
        (directories
          ? t("选择文件夹")
          : filesOnly
            ? t("选择文件")
            : t("添加文件与文件夹"))
      }
      wide={resizable}
      defaultExpanded={resizable && layout.expanded}
      onExpandedChange={(expanded) => savePickerLayout({ expanded })}
      icon={<FolderOpen size={16} />}
      className="file-picker"
      onEscape={address !== null ? cancelAddress : undefined}
      onClose={() => {
        if (!busy) done([]);
      }}
      footer={
        <>
          {portal && (
            <Button disabled={busy} onClick={portal.fallback}>
              {t("使用 KDE 选择器")}
            </Button>
          )}
          <span className="muted flex-1" role="status">
            {saving
              ? portal.invalid && t("请输入有效的文件名")
              : t("已选择 {0} 项", selected.length)}
          </span>
          {selected.length > 0 && (
            <IconButton label={t("清除选择")} onClick={() => select([])}>
              <X size={15} />
            </IconButton>
          )}
          <Button disabled={busy} onClick={() => done([])}>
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
              busy ||
              (editing
                ? !address
                : saving
                  ? portal.invalid || !ready || !data.writable
                  : !selected.length && !(directories && ready))
            }
          >
            {editing
              ? t("前往")
              : portal
                ? portal.accept
                : selected.length
                  ? t("选择 {0} 项", selected.length)
                  : t(directories ? "选择此文件夹" : "选择文件")}
          </Button>
        </>
      }
    >
      {resizable && <PickerResize />}
      <div
        className="picker-view"
        ref={picker}
        tabIndex={-1}
        inert={busy}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.shiftKey) return;
          const key = e.key.toLowerCase();
          if (e.ctrlKey && key === "l") editAddress();
          else if (e.ctrlKey && key === "f") {
            searchRef.current?.focus();
            searchRef.current?.select();
          } else if (key === "f5" || (e.ctrlKey && key === "h")) {
            if (
              e.target instanceof Element &&
              e.target.closest(".picker-files,.column-list")
            )
              e.currentTarget.focus({ preventScroll: true });
            if (key === "f5") refresh();
            else setHidden(!hidden);
          } else if (e.altKey && key === "arrowleft") step(-1);
          else if (e.altKey && key === "arrowright") step(1);
          else if (e.altKey && key === "arrowup" && data?.parent)
            openFolder(data.parent);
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
          <div className="history-buttons">
            <IconButton
              label={t("后退")}
              aria-keyshortcuts="Alt+ArrowLeft"
              disabled={index === 0}
              onClick={() => step(-1)}
            >
              <ChevronLeft size={18} />
            </IconButton>
            <IconButton
              label={t("前进")}
              aria-keyshortcuts="Alt+ArrowRight"
              disabled={index === paths.length - 1}
              onClick={() => step(1)}
            >
              <ChevronRight size={18} />
            </IconButton>
          </div>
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
          <div
            className="path-bar"
            onDoubleClick={() => address === null && editAddress()}
            onWheel={(e) => {
              const bar = e.currentTarget.querySelector(".breadcrumbs");
              if (bar && !e.deltaX) bar.scrollLeft += e.deltaY;
            }}
          >
            {address === null ? (
              <>
                <Breadcrumbs
                  path={path}
                  displayPath={displayPath(path, "")}
                  onNavigate={openFolder}
                />
                <IconButton
                  className="path-edit"
                  label={t("输入路径") + " (Ctrl+L)"}
                  aria-keyshortcuts="Control+L"
                  onClick={editAddress}
                >
                  <Pencil size={13} />
                </IconButton>
              </>
            ) : (
              <form
                className="picker-address"
                onSubmit={(e) => {
                  e.preventDefault();
                  void navigate();
                }}
              >
                <input
                  ref={addressRef}
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  name="path"
                  value={address}
                  onChange={(e) => {
                    pending.current++;
                    setAddress(e.target.value);
                  }}
                  aria-label={t("目录路径")}
                />
                {editing && (
                  <IconButton
                    label={t("前往")}
                    disabled={!address}
                    type="submit"
                  >
                    <ArrowRight size={14} />
                  </IconButton>
                )}
                <IconButton
                  label={t("取消") + " (Esc)"}
                  onClick={cancelAddress}
                >
                  <X size={14} />
                </IconButton>
              </form>
            )}
          </div>
          <FileViewSwitch view={view} onChange={setView} />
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
          {(directories || saving) && (
            <IconButton
              label={t("新建文件夹")}
              active={newName !== null}
              disabled={!ready || !data.writable || creating || editing}
              onClick={() => {
                resetAddress();
                setNewName(newName === null ? "" : null);
              }}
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
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        focusFiles();
                      }
                    }}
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
            {view === "columns" ? (
              <PickerColumns
                path={path}
                parent={data?.parent}
                hidden={hidden}
                revision={revision}
                openFolder={openFolder}
              >
                {files}
              </PickerColumns>
            ) : (
              files
            )}
          </div>
        </div>
        {portal?.fields}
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
