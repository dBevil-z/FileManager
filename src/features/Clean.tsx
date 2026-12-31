import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Copy,
  Eraser,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  Mail,
  Package,
  PackageOpen,
  RefreshCw,
  ScanLine,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Video,
  X,
} from "lucide-react";
import { useApp } from "../context";
import { errorText, request } from "../api";
import { t } from "../i18n";
import { useAsync } from "../hooks/useAsync";
import { useTask } from "../hooks/useTask";
import { useViewState } from "../hooks/useViewState";
import { viewKey } from "../lib/view-memory";
import { applyFileTagChanges } from "../lib/file-tags";
import {
  basename,
  displayPath,
  formatBytes,
  undoMessage,
  type UndoResult,
} from "../lib/files";
import type { Job, OperationResult } from "../types";
import { Button, IconButton, Select } from "../components/ui";
import { CleanReview, type CleanReport } from "./CleanReview";
import { CleanScene } from "./CleanScene";
import "../styles/clean.css";

const tools = [
  {
    id: "duplicates",
    name: "重复文件",
    icon: Copy,
    color: "#8070db",
    hint: "比对文件内容，每组保留一份",
  },
  {
    id: "caches",
    name: "开发与应用缓存",
    icon: Eraser,
    color: "#21977f",
    hint: "检查缩略图和开发工具缓存",
  },
  { id: "large", name: "大文件", icon: HardDrive, color: "#4284d9" },
  { id: "old", name: "旧下载", icon: Clock3, color: "#cb812c" },
  {
    id: "installers",
    name: "安装包",
    icon: PackageOpen,
    color: "#bd7051",
    hint: "检查下载后留存的安装文件",
  },
  {
    id: "recordings",
    name: "录屏",
    icon: Video,
    color: "#ce567f",
    hint: "按视频文件名查找录屏",
  },
  {
    id: "mail",
    name: "邮件附件",
    icon: Mail,
    color: "#488fbe",
    hint: "检查 Akonadi 本地邮件数据",
  },
  {
    id: "packages",
    name: "软件包",
    icon: Package,
    color: "#72839b",
    hint: "查看残留配置和多个版本",
  },
];

type Disk = { used: number; free: number; total: number };
type Task = { id: string; apply: boolean; mode: string };
const idle: Task = { id: "", apply: false, mode: "" };

export function Clean({
  scope,
  initialCategory,
}: {
  scope?: string;
  initialCategory?: string;
}) {
  const app = useApp();
  const key =
    "transient:" + viewKey("clean", scope || "", initialCategory || "");
  const [roots, setRoots] = useViewState(key + ":roots", scope ? [scope] : []);
  const [large, setLarge] = useViewState(key + ":large", 500);
  const [days, setDays] = useViewState(key + ":days", 90);
  const [rules, setRules] = useState(false);
  const [task, setTask] = useViewState<Task>(key + ":job", idle);
  const [progress, setProgress] = useState<Job>();
  const [report, setReport] = useState<CleanReport>();
  const [receipt, setReceipt] = useViewState<OperationResult | null>(
    key + ":receipt",
    null,
    (v): v is OperationResult | null =>
      v === null || (typeof v === "object" && v !== null),
  );
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const starting = useRef(false);
  const disk = useAsync(
    () => request<{ home_disk?: Disk }>("system_info", { hide_names: true }),
    [app.refresh],
  );
  const busy = !!task.id && !report;
  const range =
    roots.length > 1
      ? t("{0} 个目录", roots.length)
      : roots[0]
        ? displayPath(roots[0], app.boot.home)
        : t("下载、桌面、文档、视频和常用缓存");
  const mode = tools.find((v) => v.id === task.mode);
  const location = roots.length
    ? range
    : task.mode === "mail"
      ? "~/.local/share/akonadi/file_db_data"
      : task.mode === "old"
        ? t("下载目录")
        : task.mode === "caches"
          ? t("开发与应用缓存")
          : range;
  const { refreshAll } = app;

  // Keep the task ID across navigation, never the file report. Applying invalidates the scan.
  useEffect(() => {
    if (!task.id) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const jobs = await request<Job[]>("jobs", {
          result_id: task.id,
          only_requested: true,
        });
        if (!alive) return;
        const job = jobs.find((j) => j.id === task.id);
        if (!job)
          throw new Error(
            t(task.apply ? "任务结果已过期" : "扫描结果已释放，请重新扫描"),
          );
        if (job.status === "done") {
          if (task.apply) {
            const { id, count } = (job.result as OperationResult) || {};
            setReceipt({ id, count });
            setTask(idle);
            refreshAll();
          } else {
            if (job.result_expired || !job.result)
              throw new Error(t("扫描结果已释放，请重新扫描"));
            setReport(job.result as CleanReport);
          }
          setProgress(undefined);
        } else if (job.status === "cancelled" || job.status === "failed") {
          throw new Error(
            t(
              !task.apply && job.status === "cancelled"
                ? "扫描已取消"
                : job.error || "任务未完成",
            ),
          );
        } else {
          setProgress(job);
          timer = setTimeout(() => void poll(), 450);
        }
      } catch (e) {
        if (!alive) return;
        setTask(idle);
        setProgress(undefined);
        setError(
          [
            errorText(e),
            task.apply ? t("部分文件可能已移动，请核对回收站后重新扫描。") : "",
          ]
            .join(" ")
            .trim(),
        );
        if (task.apply) refreshAll();
      }
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [task, setTask, setReceipt, refreshAll]);

  async function start(mode = "", items?: object) {
    if (starting.current || busy) return;
    starting.current = true;
    setPending(true);
    setError("");
    try {
      const { id } = await request<{ id: string }>("job_start", {
        op: items ? "clean_apply" : "clean_scan",
        args: items || {
          roots: roots.length ? roots : undefined,
          category: mode || undefined,
          large_mb: large,
          old_days: days,
        },
      });
      setRules(false);
      setReport(undefined);
      setReceipt(null);
      setTask({ id, mode, apply: !!items });
    } catch (e) {
      app.notify(errorText(e), true);
    } finally {
      starting.current = false;
      setPending(false);
    }
  }
  const initialScan = useRef(false);
  useEffect(() => {
    if (!initialScan.current && scope && !task.id && !receipt)
      void start(initialCategory);
    initialScan.current = true;
  }, [scope]);

  async function choose() {
    try {
      const picked = await app.pickFiles({ directories: true, multiple: true });
      if (picked.length) setRoots(picked);
    } catch (e) {
      app.notify(errorText(e), true);
    }
  }
  async function undo() {
    if (!receipt?.id || pending) return;
    setPending(true);
    try {
      const result = await request<UndoResult>("undo", { id: receipt.id });
      if (result.completed?.length) {
        await app.updateCatalog((catalog) => ({
          ...catalog,
          fileTags: applyFileTagChanges(catalog.fileTags, result.completed!),
        }));
      }
      refreshAll();
      if (!result.conflicts.length) setReceipt(null);
      app.notify(undoMessage(result), !!result.conflicts.length);
    } catch (e) {
      app.notify(errorText(e), true);
    } finally {
      setPending(false);
    }
  }
  if (report)
    return (
      <CleanReview
        key={task.id}
        report={report}
        id={task.id}
        mode={task.mode}
        location={location}
        paths={roots}
        large={large}
        days={days}
        pending={pending}
        back={() => {
          setTask(idle);
          setReport(undefined);
        }}
        again={() => void start(task.mode)}
        apply={(items) => start(task.mode, items)}
      />
    );
  const info = disk.data?.home_disk;
  const percent = info?.total
    ? Math.round((info.used / info.total) * 100)
    : null;
  return (
    <section className="clean-page">
      <div className="clean-home">
        <div className="clean-hero">
          <CleanScene percent={percent} busy={busy} />
          <div className="clean-capacity">
            {info ? (
              <>
                <HardDrive size={15} />
                {t("主目录磁盘")}
                <i />
                {t(
                  "{0} 可用，共 {1}",
                  formatBytes(info.free),
                  formatBytes(info.total),
                )}
              </>
            ) : disk.loading ? (
              t("正在读取磁盘容量…")
            ) : (
              t("无法读取磁盘容量")
            )}
          </div>
        </div>
        <div className="clean-launch">
          {busy ? (
            <Button
              className="clean-scan"
              onClick={() =>
                void request("job_cancel", { id: task.id }).catch((e) =>
                  app.notify(errorText(e), true),
                )
              }
            >
              <LoaderCircle className="spin" size={17} />
              {t("取消")}
            </Button>
          ) : (
            <Button
              className="clean-scan"
              disabled={pending}
              onClick={() => void start()}
            >
              <ScanLine size={18} />
              {t("开始扫描")}
            </Button>
          )}
          {busy ? (
            <div className="clean-progress" role="status">
              <strong>
                {task.apply
                  ? t("正在移到回收站…")
                  : mode
                    ? t("正在扫描 · {0}", t(mode.name))
                    : t("正在扫描…")}
              </strong>
              <span>
                {task.apply
                  ? progress?.current || t("正在检查文件…")
                  : t(progress?.current || "正在检查文件…")}
              </span>
              {progress && (
                <span>
                  {task.apply
                    ? t("已处理 {0} 项", progress.completed)
                    : t("已检查 {0} 项", progress.completed)}
                  {progress.bytes > 0 && " · " + formatBytes(progress.bytes)}
                </span>
              )}
            </div>
          ) : (
            <div className="clean-range">
              <button
                title={roots.join("\n") || t("选择扫描目录")}
                aria-label={t("选择扫描目录")}
                disabled={pending}
                onClick={choose}
              >
                <FolderOpen size={14} />
                <span>{range}</span>
                <ChevronRight size={13} />
              </button>
              {!!roots.length && (
                <IconButton
                  label={t("恢复默认范围")}
                  disabled={pending}
                  onClick={() => setRoots([])}
                >
                  <X size={14} />
                </IconButton>
              )}
            </div>
          )}
        </div>
        <div className="clean-tools">
          {error && (
            <div className="inline-warning" role="alert">
              {t(error)}
            </div>
          )}
          {receipt && (
            <div className="clean-receipt" role="status">
              <CheckCircle2 size={17} />
              <strong className="flex-1">
                {receipt.count != null
                  ? t("已将 {0} 个文件移到回收站", receipt.count)
                  : t("清理任务已完成")}
              </strong>
              {receipt.id && (
                <Button disabled={pending} onClick={undo}>
                  <Undo2 size={14} />
                  {t("撤销本次清理")}
                </Button>
              )}
              <IconButton
                label={t("关闭")}
                disabled={pending}
                onClick={() => setReceipt(null)}
              >
                <X size={14} />
              </IconButton>
            </div>
          )}
          {busy ? (
            <p className="clean-running">
              {location}
              <br />
              {t("可以离开此页面，任务会在后台继续。")}
            </p>
          ) : (
            <>
              {!scope && (
                <CleanOverview
                  roots={roots}
                  large={large}
                  days={days}
                  pending={pending}
                  scan={start}
                />
              )}
              <header>
                <h2 className="flex-1">{t("专项扫描")}</h2>
                <button
                  disabled={pending}
                  aria-expanded={rules}
                  onClick={() => setRules(!rules)}
                >
                  <SlidersHorizontal size={14} />
                  {t("扫描规则")}
                </button>
                <button onClick={() => app.navigate({ type: "trash" })}>
                  <Trash2 size={14} />
                  {t("回收站")}
                </button>
              </header>
              {rules && (
                <div className="clean-rules">
                  <label>
                    {t("大于")}
                    <Select
                      aria-label={t("大文件")}
                      value={large}
                      onChange={(e) => setLarge(Number(e.target.value))}
                    >
                      {[100, 500, 1024, 5120].map((n) => (
                        <option key={n} value={n}>
                          {formatBytes(n * 1024 ** 2)}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label>
                    {t("下载目录未修改时间")}
                    <Select
                      aria-label={t("旧下载")}
                      value={days}
                      onChange={(e) => setDays(Number(e.target.value))}
                    >
                      {[30, 90, 180, 365].map((n) => (
                        <option key={n} value={n}>
                          {t("超过 {0} 天", n)}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <p>
                    {t(
                      "重复文件按内容核对，单个文件最大 1 GB。旧下载仅检查下载目录。",
                    )}
                  </p>
                </div>
              )}
              <div className="clean-tool-grid">
                {tools.map(({ id, icon: Icon, color, name, hint }) => (
                  <button
                    key={id}
                    aria-label={t(name)}
                    disabled={pending}
                    onClick={() =>
                      id === "packages"
                        ? app.navigate({ type: "packages" })
                        : void start(id)
                    }
                  >
                    <span
                      className="clean-tile"
                      style={{ "--tile": color } as CSSProperties}
                    >
                      <Icon size={21} strokeWidth={1.8} />
                    </span>
                    <span className="flex-1">
                      <strong>{t(name)}</strong>
                      <small>
                        {id === "old"
                          ? t("下载目录中超过 {0} 天未修改", days)
                          : id === "large"
                            ? t(
                                "查找大于 {0} 的文件",
                                formatBytes(large * 1024 ** 2),
                              )
                            : t(hint!)}
                      </small>
                    </span>
                    {id === "packages" ? (
                      <ArrowUpRight size={16} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

type OverviewReport = {
  visited: number;
  truncated: boolean;
  errors: string[];
  categories: {
    id: string;
    count: number;
    size: number;
    files: { path: string; size: number }[];
  }[];
};

function CleanOverview({
  roots,
  large,
  days,
  pending,
  scan,
}: {
  roots: string[];
  large: number;
  days: number;
  pending: boolean;
  scan: (id: string) => void;
}) {
  const app = useApp();
  const { run, cancel, busy, result, error } = useTask<OverviewReport>();
  const refresh = useCallback(() => {
    void run("clean_scan", {
      overview: true,
      roots: roots.length ? roots : undefined,
      large_mb: large,
      old_days: days,
    });
  }, [run, roots, large, days]);
  useEffect(refresh, [refresh, app.refresh]);
  const categories = [...(result?.categories || [])].sort(
    (a, b) => b.size - a.size,
  );
  const total = categories.reduce((sum, group) => sum + group.size, 0);
  const partial = result?.truncated || !!result?.errors.length;
  return (
    <section className="clean-overview">
      <header>
        <h2>{t("快速检查")}</h2>
        <span className="flex-1" role="status">
          {busy ? (
            t("正在扫描…")
          ) : result ? (
            <>
              {t("已检查 {0} 项", result.visited)}
              {categories.length > 0 && (
                <b>{t("待核对 {0}", formatBytes(total))}</b>
              )}
              {partial && <> · {t("部分统计")}</>}
            </>
          ) : (
            !error && t("扫描已取消")
          )}
        </span>
        <button disabled={pending} onClick={busy ? cancel : refresh}>
          {busy ? <X size={14} /> : <RefreshCw size={14} />}
          {busy ? t("取消扫描") : t("刷新")}
        </button>
      </header>
      {error && (
        <p className="inline-warning" role="alert">
          {t(error)}
        </p>
      )}
      {result && (
        <p>
          {categories.length
            ? t("每类列出最大的 3 个文件。点击文件定位，点击分类进行专项扫描。")
            : partial
              ? t("已检查的文件中没有匹配项")
              : t("没有发现待处理项目")}
        </p>
      )}
      <div className="clean-samples">
        {categories.map(({ id, count, size, files }) => {
          const tool = tools.find((item) => item.id === id);
          if (!tool) return null;
          return (
            <div key={id}>
              <button
                className="clean-sample-heading"
                onClick={() => scan(id)}
                disabled={pending}
                title={t("专项扫描") + " · " + t(tool.name)}
              >
                <tool.icon size={16} color={tool.color} />
                <strong className="flex-1">{t(tool.name)}</strong>
                <span>
                  {t("{0} 项", count)} · {formatBytes(size)}
                </span>
                <ChevronRight size={14} />
              </button>
              {files.map((file) => {
                const path = displayPath(file.path, app.boot.home);
                return (
                  <button
                    key={file.path}
                    title={t("显示所在位置") + " · " + path}
                    disabled={pending}
                    onClick={() =>
                      void app
                        .revealFile?.(file.path)
                        .catch((e) => app.notify(errorText(e), true))
                    }
                  >
                    <span className="flex-1">{basename(path)}</span>
                    <span>{formatBytes(file.size)}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
}
