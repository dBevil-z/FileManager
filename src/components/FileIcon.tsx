import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Folder,
  File,
  FileText,
  FileCode2,
  FileArchive,
  FileSpreadsheet,
  FileImage,
  Music2,
  Film,
  Image,
  Download,
  Code2,
  BriefcaseBusiness,
  Heart,
  Camera,
  Globe2,
  Monitor,
  Home,
  Link2,
  Presentation,
  Package,
  ArrowUpRight,
  BookOpen,
  FileType2,
} from "lucide-react";
import type { Entry } from "../types";
import { useApp } from "../context";
import { t } from "../i18n";
import { desktop, native, mediaUrl } from "../api";
import { isFolder, kindColors } from "../lib/files";
const icons: Record<string, typeof File> = {
  pdf: FileText,
  text: FileText,
  markdown: FileType2,
  code: FileCode2,
  image: FileImage,
  video: Film,
  audio: Music2,
  spreadsheet: FileSpreadsheet,
  presentation: Presentation,
  archive: FileArchive,
  installer: Package,
  document: FileText,
};
const symbols: Record<string, typeof Folder> = {
  folder: Folder,
  download: Download,
  music: Music2,
  image: Image,
  code: Code2,
  work: BriefcaseBusiness,
  heart: Heart,
  camera: Camera,
  globe: Globe2,
  monitor: Monitor,
  home: Home,
  book: BookOpen,
};
export function autoSymbol(name: string) {
  if (/下载|downloads/i.test(name)) return "download";
  if (/图片|pictures|photos|images/i.test(name)) return "image";
  if (/音乐|music/i.test(name)) return "music";
  if (/桌面|desktop/i.test(name)) return "monitor";
  if (/文档|documents/i.test(name)) return "book";
  if (/项目|project|code|src|开发/i.test(name)) return "code";
  if (/视频|video/i.test(name)) return "camera";
  return "";
}
export function GlassFolder({
  name = "",
  color,
  symbol,
  count,
  small = false,
  style = "glass",
}: {
  name?: string;
  color?: string;
  symbol?: string;
  count?: number;
  small?: boolean;
  style?: string;
}) {
  const Symbol = symbols[symbol || autoSymbol(name)];
  return (
    <div
      className={`glass-folder ${small ? "small" : ""} style-${style}`}
      style={{ "--folder-color": color || "#8870ed" } as CSSProperties}
    >
      <div className="folder-back" />
      <div className="folder-paper paper-one" />
      <div className="folder-paper paper-two" />
      <div className="folder-front">
        <span>{Symbol && <Symbol strokeWidth={1.7} />}</span>
        {count != null && !small && <b>{count}</b>}
      </div>
      <div className="folder-shine" />
    </div>
  );
}
export { clearPreviewCache, loadPreview } from "../lib/previews";
export type { PreviewData } from "../lib/previews";
import { loadPreview, type PreviewData } from "../lib/previews";

function fileColor(kind: string) {
  return { "--file-color": kindColors[kind] || "#9c9ca6" } as CSSProperties;
}

function DocumentIcon({
  kind,
  extension,
  large,
}: {
  kind: string;
  extension: string;
  large: boolean;
}) {
  const Icon = icons[kind] || File;
  return (
    <div className={`document-icon ${large ? "large" : ""}`}>
      <Icon size={large ? 36 : 19} strokeWidth={1.4} />
      {large && <span>{extension.toUpperCase() || "FILE"}</span>}
    </div>
  );
}

// Remote names must never trigger local launcher or thumbnail lookups.
export function RemoteFileIcon({
  entry,
  large = false,
}: {
  entry: { name: string; is_dir: boolean; kind?: string };
  large?: boolean;
}) {
  const { settings } = useApp();
  const kind = entry.is_dir ? "folder" : (entry.kind ?? "file");
  const dot = entry.name.lastIndexOf(".");
  return (
    <div
      aria-hidden="true"
      className={`file-visual ${entry.is_dir ? "is-folder" : ""}`}
      style={fileColor(kind)}
    >
      {entry.is_dir ? (
        <GlassFolder
          name={entry.name}
          color={settings.folderColor}
          style={settings.folderStyle}
          small={!large}
        />
      ) : (
        <DocumentIcon
          kind={kind}
          extension={dot > 0 ? entry.name.slice(dot + 1) : ""}
          large={large}
        />
      )}
    </div>
  );
}

export function FileIcon({
  entry,
  thumbnail = false,
  className = "",
}: {
  entry: Entry;
  thumbnail?: boolean;
  className?: string;
}) {
  const { settings, catalog } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [desktopIcon, setDesktopIcon] = useState<string | null>(null);
  useEffect(() => {
    setDesktopIcon(null);
    if (
      !entry.name.toLowerCase().endsWith(".desktop") ||
      entry.is_dir ||
      !native
    )
      return;
    let alive = true;
    void desktop<string | null>("file_icon", { path: entry.path })
      .then((icon) => {
        if (alive) setDesktopIcon(icon);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [entry.path, entry.inode, entry.device, entry.modified, entry.size]);
  const folder = isFolder(entry);
  useEffect(() => {
    setPreview(null);
    if (
      entry.name.toLowerCase().endsWith(".desktop") ||
      !thumbnail ||
      settings.thumbnailMode === "icons" ||
      folder ||
      // Only iWork embeds a thumbnail. Other office formats need full preview.
      (!["image", "video", "pdf", "markdown", "text", "code"].includes(
        entry.kind,
      ) &&
        !["pages", "numbers", "key"].includes(entry.extension))
    )
      return;
    let alive = true;
    let abort: AbortController | null = null;
    let timer: number;
    const ob = new IntersectionObserver(
      (rows) => {
        if (rows[0]?.isIntersecting) {
          if (abort) return;
          const pending = new AbortController();
          abort = pending;
          timer = window.setTimeout(() => {
            void loadPreview(entry, true, pending.signal)
              .then((p) => {
                if (alive && !pending.signal.aborted) setPreview(p);
              })
              .catch(() => {});
          }, 120);
        } else {
          window.clearTimeout(timer);
          abort?.abort();
          abort = null;
          setPreview(null);
        }
      },
      { rootMargin: "120px" },
    );
    if (ref.current) ob.observe(ref.current);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      abort?.abort();
      ob.disconnect();
    };
  }, [
    entry.path,
    entry.inode,
    entry.device,
    entry.modified,
    entry.size,
    thumbnail,
    settings.thumbnailMode,
  ]);
  const custom = catalog.folderStyles[entry.path];
  return (
    <div
      ref={ref}
      className={`file-visual ${folder ? "is-folder" : ""} ${className}`}
      style={fileColor(entry.kind)}
    >
      {folder ? (
        <GlassFolder
          name={entry.name}
          color={custom?.color || settings.folderColor}
          symbol={custom?.symbol}
          style={settings.folderStyle}
          small={!thumbnail}
        />
      ) : desktopIcon ? (
        <img
          className={`desktop-file-icon ${thumbnail ? "large" : ""}`}
          src={desktopIcon}
          alt=""
          draggable={false}
          onError={() => setDesktopIcon(null)}
        />
      ) : preview?.thumbnail ? (
        <img
          className={`file-thumbnail ${entry.kind}`}
          src={mediaUrl(preview.thumbnail)}
          alt=""
          draggable={false}
          loading="lazy"
        />
      ) : thumbnail && preview?.text ? (
        <div className="text-thumbnail">
          <span>
            {entry.kind === "markdown"
              ? "MARKDOWN"
              : entry.extension.toUpperCase()}
          </span>
          <pre>{preview.text.text.slice(0, 1400)}</pre>
        </div>
      ) : (
        <DocumentIcon
          kind={entry.kind}
          extension={entry.extension}
          large={thumbnail}
        />
      )}
      {entry.is_symlink && (
        <span className="link-mark">
          <ArrowUpRight size={10} />
        </span>
      )}
    </div>
  );
}
export function SymbolGrid({
  value,
  onChange,
}: {
  value: string;
  onChange: (name: string) => void;
}) {
  const labels: Record<string, string> = {
    folder: t("文件夹"),
    download: t("下载"),
    music: t("音乐"),
    image: t("图片"),
    code: t("代码"),
    work: t("工作"),
    heart: t("收藏"),
    camera: t("相机"),
    globe: t("网络"),
    monitor: t("桌面"),
    home: t("主目录"),
    book: t("文档"),
  };
  return (
    <div className="symbol-grid">
      {Object.entries(symbols).map(([name, Icon]) => (
        <button
          key={name}
          title={labels[name]}
          aria-label={labels[name]}
          aria-pressed={value === name}
          onClick={() => onChange(name)}
        >
          <Icon size={22} />
        </button>
      ))}
      <button
        aria-label={t("自动匹配符号")}
        title={t("自动匹配符号")}
        aria-pressed={!value}
        onClick={() => onChange("")}
      >
        <Link2 size={22} />
      </button>
    </div>
  );
}
