import { t, getLocale } from "../i18n";
import { MarkdownImage } from "./MarkdownImage";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSearch,
  Files,
  Info,
  Maximize2,
  PanelRight,
  Pencil,
  RefreshCw,
  Star,
  Terminal,
  Tag,
  X,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useApp } from "../context";
import { desktop, errorText, mediaUrl, request } from "../api";
import { previewKey } from "../lib/previews";
import { useTask } from "../hooks/useTask";
import { useAsync } from "../hooks/useAsync";
import { useViewState } from "../hooks/useViewState";
import type { Entry } from "../types";
import {
  basename,
  displayPath,
  formatBytes,
  isFolder,
  kindColors,
  kindLabel,
  normalizePath,
} from "../lib/files";
import { addFavourites, removeFavourites } from "../lib/favourites";
import {
  FileIcon,
  GlassFolder,
  loadPreview,
  type PreviewData,
} from "./FileIcon";
import { FileTagsDialog } from "./FileTagsDialog";
import { Button, Empty, ErrorState, IconButton, Loading, Modal } from "./ui";
import "../styles/preview-pane.css";

export function PreviewPane({
  entry,
  selection = [],
  folder,
  close,
}: {
  entry?: Entry;
  selection?: Entry[];
  folder?: string;
  close: () => void;
}) {
  const app = useApp();
  const pane = useRef<HTMLElement>(null);
  const [width, setWidth] = useViewState(
    "preview:width",
    0,
    (v): v is number =>
      typeof v === "number" && (v === 0 || (v >= 230 && v <= 460)),
  );
  const multiple = selection.length > 1;
  const resize = (value: number) =>
    setWidth(Math.max(230, Math.min(460, Math.round(value))));
  return (
    <aside
      ref={pane}
      aria-label={t("预览")}
      className="preview-pane inspector"
      style={width ? { width } : undefined}
    >
      <div
        role="separator"
        aria-label={t("调整预览宽度")}
        aria-orientation="vertical"
        aria-valuemin={230}
        aria-valuemax={460}
        aria-valuenow={width || pane.current?.offsetWidth || 280}
        title={t("拖动调整预览宽度，双击恢复")}
        tabIndex={0}
        className="inspector-handle"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId) && pane.current)
            resize(pane.current.getBoundingClientRect().right - e.clientX);
        }}
        onDoubleClick={() => setWidth(0)}
        onKeyDown={(e) => {
          if (e.key === "Home") setWidth(0);
          else if (e.key === "ArrowLeft" || e.key === "ArrowRight")
            resize(
              (pane.current?.offsetWidth || width || 280) +
                (e.key === "ArrowLeft" ? 10 : -10),
            );
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <header>
        {multiple ? <Files size={15} /> : <PanelRight size={15} />}
        <strong>
          {multiple ? t("已选择 {0} 项", selection.length) : t("预览")}
        </strong>
        {entry && !multiple && (
          <IconButton
            label={t("复制名称")}
            onClick={() => void app.saveText(entry.name)}
          >
            <Copy size={14} />
          </IconButton>
        )}
        <IconButton label={t("隐藏预览")} onClick={close}>
          <X size={15} />
        </IconButton>
      </header>
      {multiple ? (
        <SelectionInfo entries={selection} />
      ) : entry ? (
        <EntryInfo key={previewKey(entry)} entry={entry} />
      ) : folder ? (
        <CurrentFolder key={folder} path={folder} />
      ) : (
        <Empty icon={<FileSearch size={28} />} title={t("查看文件详情")}>
          {t("选择文件，快速查看内容与信息。")}
        </Empty>
      )}
    </aside>
  );
}

function CurrentFolder({ path }: { path: string }) {
  const app = useApp();
  const name = basename(displayPath(path, ""));
  const style = app.catalog.folderStyles[path];
  const normalized = normalizePath(path, app.boot.home);
  const same = (other: string) =>
    normalizePath(other, app.boot.home) === normalized;
  const favourite = app.catalog.favourites.find((f) => same(f.path));
  const workspaces = app.catalog.workspaces.filter(
    (w) => !w.archived && w.paths.some(same),
  );
  return (
    <div className="preview-scroll">
      <div className="preview-cover inspector-folder">
        <GlassFolder
          name={name}
          color={style?.color || app.settings.folderColor}
          symbol={style?.symbol}
          style={app.settings.folderStyle}
        />
      </div>
      <div className="preview-title">
        <h3>{name}</h3>
        <span>{t("当前目录")}</span>
      </div>
      <div className="preview-actions">
        <Button onClick={() => void app.saveText(path)}>
          <Copy size={13} />
          {t("复制路径")}
        </Button>
        <IconButton
          label={t("在终端打开")}
          onClick={() =>
            void desktop("terminal", {
              path,
              app: app.settings.terminal,
            }).catch((e) => app.notify(errorText(e), true))
          }
        >
          <Terminal size={15} />
        </IconButton>
        <IconButton
          label={favourite ? t("移除收藏") : t("加入收藏")}
          active={!!favourite}
          onClick={() =>
            void (favourite
              ? removeFavourites(app, [favourite.id])
              : addFavourites(app, [path]))
          }
        >
          <Star size={15} fill={favourite ? "currentColor" : "none"} />
        </IconButton>
      </div>
      <div className="properties">
        <PathRow path={path} />
        <FolderSize path={path} />
      </div>
      {workspaces.length > 0 && (
        <div className="preview-section">
          <h4>{t("关联工作空间")}</h4>
          {workspaces.map((w) => (
            <button
              key={w.id}
              className="inspector-link"
              onClick={() => app.switchMenu({ type: "workspace", id: w.id })}
            >
              <i style={{ background: w.color }} />
              <span>{w.name}</span>
              <ChevronRight size={13} />
            </button>
          ))}
        </div>
      )}
      <div className="inspector-hint">
        <FileSearch size={15} />
        {t("选择文件，快速查看内容与信息。")}
      </div>
    </div>
  );
}

function SelectionInfo({ entries }: { entries: Entry[] }) {
  const app = useApp();
  const { groups, total, known } = useMemo(() => {
    const kinds = new Map<string, { count: number; sample: Entry }>();
    let total = 0,
      known = 0;
    for (const entry of entries) {
      if (!isFolder(entry) && entry.size != null) {
        total += entry.size;
        known++;
      }
      const kind = entry.is_symlink
        ? entry.target_is_dir
          ? "link-folder"
          : "link"
        : entry.kind;
      const stat = kinds.get(kind);
      if (stat) stat.count++;
      else kinds.set(kind, { count: 1, sample: entry });
    }
    const groups = [...kinds.values()]
      .sort((a, b) => b.count - a.count)
      .map(({ sample, count }) => ({
        sample,
        count,
        color: kindColors[sample.kind] || "var(--accent)",
      }));
    return { groups, total, known };
  }, [entries]);
  return (
    <div className="preview-scroll">
      <div className="inspector-total">
        <strong>{known ? formatBytes(total) : "—"}</strong>
        {t("已知大小的文件共 {0} 个", known)}
        <div>
          {groups.map(({ sample, count, color }) => (
            <i key={sample.path} style={{ flex: count, background: color }} />
          ))}
        </div>
        {groups.map(({ sample, count, color }) => (
          <span key={sample.path}>
            <i style={{ background: color }} />
            {kindLabel(sample)}
            <b>{count}</b>
          </span>
        ))}
      </div>
      <div className="preview-actions">
        <Button
          onClick={() =>
            void app.saveText(entries.map((e) => e.name).join("\n"))
          }
        >
          {t("复制名称")}
        </Button>
        <Button
          onClick={() =>
            void app.saveText(entries.map((e) => e.path).join("\n"))
          }
        >
          {t("复制路径")}
        </Button>
      </div>
      <div className="preview-section">
        <h4>{t("快速预览")}</h4>
        {entries.slice(0, 8).map((entry) => (
          <button
            className="inspector-link"
            key={entry.path}
            title={displayPath(entry.path, "")}
            onClick={() => app.peek(entry, entries, "selection")}
          >
            <FileIcon entry={entry} />
            <span>{entry.name}</span>
            <small>{formatBytes(entry.size)}</small>
          </button>
        ))}
        {entries.length > 8 && (
          <button
            className="inspector-more"
            onClick={() => app.peek(entries[8], entries, "selection")}
          >
            {t("再查看 {0} 项", entries.length - 8)} <ChevronRight size={12} />
          </button>
        )}
      </div>
    </div>
  );
}

function EntryInfo({ entry }: { entry: Entry }) {
  const app = useApp();
  const data = useAsync(
    (signal) => loadPreview(entry, false, signal),
    [app.refresh],
  );
  const folder = isFolder(entry);
  return (
    <div className="preview-scroll">
      <div
        className={`preview-cover ${folder ? "inspector-folder" : ""}`}
        onDoubleClick={() => app.peek(entry)}
      >
        <PreviewContent
          entry={entry}
          data={data.data}
          compact
          loading={!folder && data.loading}
        />
      </div>
      <div className="preview-title">
        <h3>{entry.name}</h3>
        <span>
          {kindLabel(entry)}
          {!folder && entry.size !== null && " · " + formatBytes(entry.size)}
        </span>
      </div>
      <div className="preview-actions">
        <Button onClick={() => app.open(entry)}>
          <ArrowUpRight size={13} />
          {t("打开")}
        </Button>
        <Button onClick={() => app.peek(entry)}>
          <Maximize2 size={12} />
          {t("快速预览")}
        </Button>
      </div>
      {data.error && <p className="inline-warning">{t(data.error)}</p>}
      <Properties entry={entry} data={data.data} autoMeasure />
      {folder && !!data.data?.children?.length && (
        <div className="preview-section">
          <h4>{t("文件夹内容")}</h4>
          <FolderTree rows={data.data.children as any} />
        </div>
      )}
      {data.data?.warning && (
        <p className="inline-warning">{data.data.warning}</p>
      )}
    </div>
  );
}

function PathRow({ path }: { path: string }) {
  const app = useApp();
  return (
    <div className="property-path">
      <span>{t("位置")}</span>
      <button
        title={t("复制完整路径")}
        aria-label={t("复制完整路径")}
        onClick={() => void app.saveText(path)}
      >
        <span>{displayPath(path, "")}</span>
        <Copy size={13} />
      </button>
    </div>
  );
}

function FolderSize({
  path,
  automatic = false,
}: {
  path: string;
  automatic?: boolean;
}) {
  const app = useApp();
  const [enabled, setEnabled] = useState(false);
  const {
    run,
    busy,
    result: stats,
    error,
    cancel,
  } = useTask<{
    size: number;
    files: number;
    folders: number;
    truncated: boolean;
    errors: number;
  }>();
  useEffect(() => {
    if (!automatic || enabled) return;
    const timer = window.setTimeout(() => setEnabled(true), 350);
    return () => window.clearTimeout(timer);
  }, [automatic, enabled]);
  useEffect(() => {
    if (enabled) void run("folder_size", { path, ephemeral: true });
  }, [enabled, path, run, app.refresh]);
  const label = busy
    ? t("取消统计")
    : enabled
      ? t("重新统计")
      : t("统计目录大小");
  return (
    <>
      <div className="inspector-size">
        <span>{t("大小")}</span>
        {busy ? (
          <b>{t("正在统计…")}</b>
        ) : stats && !error ? (
          <b>{formatBytes(stats.size)}</b>
        ) : null}
        <button
          onClick={() =>
            busy
              ? cancel()
              : enabled
                ? void run("folder_size", { path, ephemeral: true })
                : setEnabled(true)
          }
          aria-label={label}
          title={label}
        >
          {busy ? (
            <X size={13} />
          ) : enabled ? (
            <RefreshCw size={13} />
          ) : (
            t("统计大小")
          )}
        </button>
      </div>
      {stats && !busy && !error && (
        <p className="muted">
          {t("{0} 个文件夹 · {1} 个文件", stats.folders, stats.files)}
          {(stats.truncated || stats.errors > 0) && " · " + t("仅统计部分文件")}
        </p>
      )}
      {error && <p className="inline-warning">{t(error)}</p>}
    </>
  );
}
export function PreviewContent({
  entry,
  data,
  compact = false,
  loading,
}: {
  entry: Entry;
  data: PreviewData | null;
  compact?: boolean;
  loading?: boolean;
}) {
  const app = useApp();
  if (loading && !data) return <Loading label={t("生成预览…")} />;
  if (isFolder(entry)) return <FileIcon entry={entry} thumbnail />;
  if (data?.media && entry.kind === "video" && !compact)
    return (
      <video
        controls
        autoPlay={false}
        src={mediaUrl(data.media)}
        poster={data.thumbnail ? mediaUrl(data.thumbnail) : undefined}
      />
    );
  if (data?.media && entry.kind === "audio")
    return (
      <div className="audio-preview">
        <FileIcon entry={entry} thumbnail />
        <audio controls src={mediaUrl(data.media)} />
      </div>
    );
  if (data?.media && entry.kind === "pdf" && !compact)
    return (
      <PdfPages
        key={`${entry.path}:${entry.modified}`}
        entry={entry}
        first={data}
      />
    );
  if (data?.thumbnail)
    return (
      <img
        className="preview-image"
        src={mediaUrl(data.thumbnail)}
        alt={entry.name}
      />
    );
  if (data?.text)
    return entry.kind === "markdown" ? (
      <div className={`markdown-content ${compact ? "compact" : ""}`}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href, children }) => (
              <a
                href={href}
                onClick={(e) => {
                  e.preventDefault();
                  if (href && /^https?:/.test(href))
                    void desktop("open_url", { url: href }).catch((e) =>
                      app.notify(errorText(e), true),
                    );
                }}
              >
                {children}
              </a>
            ),
            img: ({ src, alt }) =>
              compact && src && /^https?:/i.test(src) ? (
                <span className="muted">{alt || t("图片")}</span>
              ) : (
                <MarkdownImage document={entry.path} src={src} alt={alt} />
              ),
          }}
        >
          {compact ? data.text.text.slice(0, 2000) : data.text.text}
        </ReactMarkdown>
      </div>
    ) : (
      <pre className="code-preview">
        {compact ? data.text.text.slice(0, 2400) : data.text.text}
      </pre>
    );
  return (
    <div className="unsupported-preview">
      <FileIcon entry={entry} thumbnail />
      {!compact && <p>{data?.warning || t("此格式可用系统应用打开。")}</p>}
    </div>
  );
}
// FileManager1 properties should not open files or trigger preview converters.
export function FileProperties({
  paths,
  close,
}: {
  paths: string[];
  close: () => void;
}) {
  const [editingTags, setEditingTags] = useState(false);
  const info = useAsync(
    () =>
      Promise.all(paths.map((path) => request<Entry>("file_info", { path }))),
    [paths],
  );
  return (
    <Modal title={t("文件信息")} onClose={close} icon={<Info size={16} />}>
      {info.loading && <Loading />}
      {info.error && <ErrorState error={info.error} />}
      {info.data?.map((entry) => (
        <section key={entry.path}>
          <strong>{entry.name}</strong>
          <Properties entry={entry} data={null} />
        </section>
      ))}
      {info.data && (
        <Button onClick={() => setEditingTags(true)}>
          <Tag size={14} />
          {t("编辑标签…")}
        </Button>
      )}
      {editingTags && info.data && (
        <FileTagsDialog
          entries={info.data}
          close={() => setEditingTags(false)}
        />
      )}
    </Modal>
  );
}

function Properties({
  entry,
  data,
  autoMeasure = false,
}: {
  entry: Entry;
  data: PreviewData | null;
  autoMeasure?: boolean;
}) {
  const app = useApp();
  const date = (stamp: number | null) =>
    stamp == null
      ? t("文件系统未提供")
      : new Date(stamp * 1000).toLocaleString(getLocale(), {
          dateStyle: "medium",
          timeStyle: "short",
        });
  const meta = data?.metadata || {};
  const access = entry.writable ? t("可读写") : t("只读");
  const mode =
    entry.mode == null ? "" : ` · ${entry.mode.toString(8).padStart(4, "0")}`;
  const rows: [string, string][] = [
    [t("种类"), kindLabel(entry)],
    [t("修改时间"), date(entry.modified)],
    [t("创建时间"), date(entry.created)],
    [t("访问权限"), access + mode],
  ];
  if (!isFolder(entry)) rows.splice(1, 0, [t("大小"), formatBytes(entry.size)]);
  if (entry.allocated != null)
    rows.push([t("占用空间"), formatBytes(entry.allocated)]);
  if (entry.links != null)
    rows.push([t("硬链接数"), entry.links.toLocaleString(getLocale())]);
  const tags = app.catalog.fileTags[entry.path] || [];
  if (tags.length) rows.push([t("文件标签"), tags.join("、")]);
  if (entry.inode != null)
    rows.push([t("Inode"), entry.inode_text || String(entry.inode)]);
  if (meta.width) rows.push([t("尺寸"), `${meta.width} × ${meta.height}`]);
  if (meta.Pages) rows.push([t("页数"), String(meta.Pages)]);
  if (meta.Author) rows.push([t("作者"), String(meta.Author)]);
  for (const [key, label] of Object.entries({
    Make: t("厂商"),
    Model: t("相机"),
    DateTimeOriginal: t("拍摄时间"),
    ExposureTime: t("快门"),
    FNumber: t("光圈"),
    PhotographicSensitivity: "ISO",
    FocalLength: t("焦距"),
    LensModel: t("镜头"),
    GPSLatitude: t("纬度"),
    GPSLongitude: t("经度"),
  }))
    if (meta[key]) rows.push([label, String(meta[key])]);
  const stream = (
    meta.streams as
      { codec_type?: string; width?: number; height?: number }[] | undefined
  )?.find((s) => s.codec_type === "video");
  if (stream?.width)
    rows.push([t("分辨率"), `${stream.width} × ${stream.height}`]);
  const format = meta.format as { duration?: string } | undefined;
  const seconds = Math.round(Number(format?.duration));
  if (Number.isFinite(seconds) && seconds >= 0)
    rows.push([
      t("时长"),
      t("{0} 分 {1} 秒", Math.floor(seconds / 60), seconds % 60),
    ]);
  return (
    <div className="properties">
      <h4>{t("信息")}</h4>
      {rows.map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      ))}
      {isFolder(entry) && (
        <FolderSize
          key={previewKey(entry)}
          path={entry.path}
          automatic={autoMeasure}
        />
      )}
      <PathRow path={entry.path} />
    </div>
  );
}
function FolderTree({
  rows,
}: {
  rows: { entry: Entry; children: { entry: Entry; children: any[] }[] }[];
}) {
  const app = useApp();
  const [expanded, setExpanded] = useState<string[]>([]);
  return (
    <div className="folder-tree">
      {rows.map(({ entry, children }) => (
        <div key={entry.path}>
          <button
            onClick={() =>
              isFolder(entry)
                ? setExpanded((v) =>
                    v.includes(entry.path)
                      ? v.filter((x) => x !== entry.path)
                      : [...v, entry.path],
                  )
                : app.open(entry)
            }
            onDoubleClick={isFolder(entry) ? () => app.open(entry) : undefined}
          >
            {isFolder(entry) ? (
              expanded.includes(entry.path) ? (
                <ChevronDown size={11} />
              ) : (
                <ChevronRight size={11} />
              )
            ) : (
              <span className="tree-spacer" />
            )}
            <FileIcon entry={entry} />
            <span>{entry.name}</span>
          </button>
          {expanded.includes(entry.path) && children?.length > 0 && (
            <FolderTree rows={children} />
          )}
        </div>
      ))}
    </div>
  );
}
export function Peek({
  entry,
  entries,
  close,
  change,
}: {
  entry: Entry;
  entries: Entry[];
  close: () => void;
  change: (entry: Entry) => void;
}) {
  const app = useApp();
  const [info, setInfo] = useState(false);
  const index = entries.findIndex((e) => e.path === entry.path);
  const data = useAsync(
    (signal) => loadPreview(entry, false, signal),
    [previewKey(entry), app.refresh],
  );
  const step = (n: number) => {
    const item = entries[index + n];
    if (item) change(item);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea")) return;
      if (e.key === "Escape" || e.key === " ") {
        e.preventDefault();
        close();
      }
      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        step(1);
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        step(-1);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [entry, entries]);
  return (
    <div
      className="peek-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("快速预览 {0}", entry.name)}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="peek-window">
        <header>
          <IconButton label={t("关闭 (Space)")} onClick={close}>
            <X size={18} />
          </IconButton>
          <span className="peek-name">{entry.name}</span>
          <span className="muted">
            {Math.max(0, index) + 1} / {entries.length}
          </span>
          <div className="flex-1" />
          {entry.kind === "markdown" && (
            <Button
              onClick={() => {
                close();
                app.navigate({
                  type: "markdown",
                  path: entry.path,
                  from: app.page,
                });
              }}
            >
              <Pencil size={13} />
              {t("编辑")}
            </Button>
          )}
          <Button onClick={() => app.open(entry)}>{t("打开")}</Button>
          <IconButton
            label={t("文件信息")}
            active={info}
            onClick={() => setInfo((v) => !v)}
          >
            <Info size={17} />
          </IconButton>
        </header>
        <div className="peek-body">
          <div className="peek-content">
            {data.error ? (
              <ErrorState error={data.error} />
            ) : (
              <PreviewContent
                entry={entry}
                data={data.data}
                loading={data.loading}
              />
            )}
            {isFolder(entry) && data.data?.children && (
              <FolderTree rows={data.data.children as any} />
            )}
          </div>
          {info && (
            <div className="peek-info">
              <Properties entry={entry} data={data.data} />
              {data.data?.warning && (
                <p className="inline-warning">{data.data.warning}</p>
              )}
            </div>
          )}
        </div>
        <footer>
          <Button tone="primary" onClick={close}>
            {t("关闭")}
          </Button>
        </footer>
        <IconButton
          className="peek-prev"
          label={t("上一项")}
          disabled={index <= 0}
          onClick={() => step(-1)}
        >
          <ChevronLeft size={24} />
        </IconButton>
        <IconButton
          className="peek-next"
          label={t("下一项")}
          disabled={index >= entries.length - 1}
          onClick={() => step(1)}
        >
          <ChevronRight size={24} />
        </IconButton>
      </div>
    </div>
  );
}

function PdfPages({ entry, first }: { entry: Entry; first: PreviewData }) {
  const app = useApp();
  const [page, setPage] = useState(1);
  const pages = Number(first.metadata?.Pages || 1);
  const load = useAsync(
    () =>
      page === 1
        ? Promise.resolve(first)
        : request<PreviewData>("preview", { path: entry.path, page }),
    [entry.path, page, first],
  );
  const src =
    load.data?.inline ||
    (load.data?.thumbnail && mediaUrl(load.data.thumbnail));
  return (
    <div className="pdf-pages">
      <div key={page} className="pdf-page-content">
        {load.loading ? (
          <Loading />
        ) : src ? (
          <img className="preview-image" src={src} alt={t("第 {0} 页", page)} />
        ) : (
          <ErrorState
            error={t(load.error || first.warning || "无法读取 PDF 页面")}
          />
        )}
      </div>
      <div className="pdf-page-controls">
        <IconButton
          label={t("上一页")}
          disabled={page <= 1}
          onClick={() => setPage((p) => p - 1)}
        >
          <ChevronLeft size={16} />
        </IconButton>
        <span>
          {page} / {pages}
        </span>
        <IconButton
          label={t("下一页")}
          disabled={page >= pages}
          onClick={() => setPage((p) => p + 1)}
        >
          <ChevronRight size={16} />
        </IconButton>
        <Button onClick={() => app.open(entry)}>{t("在系统应用中打开")}</Button>
      </div>
    </div>
  );
}
