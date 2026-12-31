import { t, getLocale } from "../i18n";
import type { Entry } from "../types";

export type UndoResult = {
  conflicts: string[];
  count?: number;
  message?: string;
  completed?: { from: string; to: string }[];
};
export function undoMessage({ conflicts, count, message }: UndoResult) {
  if (conflicts.length) return conflicts.map((error) => t(error)).join(" · ");
  if (message) return t(message);
  return count == null ? t("已撤销") : t("已撤销 {0} 项", count);
}

export function formatBytes(
  bytes: number | null | undefined,
  decimals = 1,
): string {
  if (bytes == null) return "—";
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(
    Math.floor(Math.log(Math.abs(bytes)) / Math.log(1024)),
    4,
  );
  return `${(bytes / 1024 ** index).toLocaleString(getLocale(), { maximumFractionDigits: index === 0 ? 0 : decimals })} ${units[index]}`;
}
// Reuse formatters across rows, including when the user changes language.
const dates = new Map<string, Intl.DateTimeFormat>();
export function shortDate(
  seconds: number | null | undefined,
  dateOnly = false,
): string {
  if (!seconds) return t("未知");
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return t("未知");
  const now = new Date();
  const sameDay = () =>
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  const today = sameDay();
  if (today && dateOnly) return t("今天");
  const sameYear = date.getFullYear() === now.getFullYear();
  if (!today) {
    now.setDate(now.getDate() - 1);
    if (sameDay()) return t("昨天");
  }
  const locale = getLocale();
  const key = locale + (today ? "-time" : sameYear ? "-day" : "-year");
  let formatter = dates.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(
      locale,
      today
        ? { hour: "2-digit", minute: "2-digit" }
        : {
            year: sameYear ? undefined : "numeric",
            month: "short",
            day: "numeric",
          },
    );
    dates.set(key, formatter);
  }
  const formatted = formatter.format(date);
  return today ? t("今天 {0}", formatted) : formatted;
}
const kinds = new Map(
  Object.entries({
    folder: "文件夹",
    image: "图像",
    video: "视频",
    audio: "音频",
    pdf: "PDF 文档",
    markdown: "Markdown",
    document: "文稿",
    spreadsheet: "电子表格",
    presentation: "演示文稿",
    archive: "压缩归档",
    installer: "安装包",
    code: "源代码",
    text: "文本文稿",
    file: "文件",
  }),
);
export function kindLabel(entry: Entry): string {
  if (entry.is_symlink)
    return entry.target_is_dir ? t("文件夹链接") : t("符号链接");
  return t(kinds.get(entry.kind) ?? "文件");
}
// Match the backend's lexical path decoding without resolving symlinks or opaque byte tokens.
export function normalizePath(path: string, home: string): string {
  if (path.startsWith("fileos:bytes:")) return path;
  const absolute =
    path === "~"
      ? home
      : path.startsWith("~/")
        ? home + path.slice(1)
        : path.startsWith("/")
          ? path
          : home + "/" + path;
  const parts: string[] = [];
  for (const part of absolute.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return "/" + parts.join("/");
}
export function displayPath(path: string, home: string, parent = false) {
  let display = path;
  if (path.startsWith("fileos:bytes:")) {
    try {
      const bytes = atob(
        path
          .slice("fileos:bytes:".length)
          .replace(/-/g, "+")
          .replace(/_/g, "/"),
      );
      display = new TextDecoder().decode(
        Uint8Array.from(bytes, (char) => char.charCodeAt(0)),
      );
    } catch {
      return path;
    }
  }
  if (parent) display = display.slice(0, display.lastIndexOf("/")) || "/";
  return home && (display === home || display.startsWith(home + "/"))
    ? "~" + display.slice(home.length)
    : display;
}

export const isFolder = (entry: Entry) => entry.is_dir || entry.target_is_dir;
export const basename = (path: string) =>
  path === "/"
    ? t("文件系统")
    : path.replace(/\/$/, "").split("/").pop() || path;
const groups = new Map(
  Object.entries({
    image: "图像",
    video: "视频",
    audio: "音频",
    pdf: "PDF",
    document: "文档",
    spreadsheet: "文档",
    presentation: "文档",
    markdown: "文档",
    text: "文档",
    code: "代码",
    archive: "归档",
    installer: "安装包",
  }),
);
export function groupLabel(entry: Entry): string {
  if (/\.(crdownload|download|part|partial|tmp)$/i.test(entry.name))
    return t("下载中");
  if (/screenshot|截图|屏幕快照/i.test(entry.name) && entry.kind === "image")
    return t("截图");
  return t(groups.get(entry.kind) ?? "其他");
}
export const kindColors: Record<string, string> = {
  folder: "#8a73ee",
  image: "#e785ad",
  video: "#649de9",
  audio: "#e99d58",
  pdf: "#e9787b",
  document: "#6e9de3",
  spreadsheet: "#62b997",
  presentation: "#e9ab5a",
  markdown: "#8794b5",
  code: "#9c81e5",
  archive: "#cc9d61",
  installer: "#8e96a7",
};
