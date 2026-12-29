import { useState } from "react";
import { ListChecks } from "lucide-react";
import { useApp } from "../context";
import { useAsync } from "../hooks/useAsync";
import { errorText, request } from "../api";
import { t } from "../i18n";
import { formatBytes, shortDate } from "../lib/files";
import { Button, Empty, ErrorState, Select } from "../components/ui";
import { TransferReport, type TransferSummary } from "./RemoteStorageTools";
import type { HistoryItem, Job } from "../types";

const operations: Record<string, string> = {
  operate: "文件操作",
  archive_compress: "压缩文件",
  archive_extract: "解压文件",
  archive_inspect: "查看压缩包内容",
  search: "搜索",
  compare_preview: "比较双栏目录",
  compare_apply: "同步目录",
  remote_sync_preview: "目录同步预览",
  remote_sync_apply: "传输所选缺失文件",
  remote_transfer: "批量远程传输",
  remote_transfer_retry: "重试失败文件",
  checksum_verify: "校验清单核对",
  remote_upload: "远程上传",
  remote_download: "远程下载",
  tidy_plan: "整理预览",
  tidy_apply: "整理文件",
  clean_scan: "扫描存储",
  clean_apply: "清理文件",
  batch_tools: "批量工具",
  folder_size: "统计目录大小",
  directory_usage: "统计目录大小",
  remote_usage: "统计远程目录大小",
  remote_bucket_usage: "统计 Bucket 用量",
  packages: "读取软件包",
  plugin_run: "运行插件",
  agent_usage: "用量统计",
  agent_projects: "扫描项目",
};
const statuses: Record<Job["status"], string> = {
  queued: "等待中",
  running: "进行中",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
};
const historyStatuses: Record<HistoryItem["status"], string> = {
  ready: "可撤销",
  running: "操作中断或仍在进行",
  partial: "待恢复",
  deferred: "已暂缓",
  empty: "无变更",
  undone: "已撤销",
};
type TaskResult = Partial<TransferSummary> & {
  path?: string;
  outputs?: string[];
  requires_confirmation?: boolean;
  count?: number;
  failures?: { path: string; error: string }[];
};

export function TaskCenter() {
  const app = useApp();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [tab, setTab] = useState<"jobs" | "history">("jobs");
  const [expanded, setExpanded] = useState<string>();
  const current = app.jobs.find((job) => job.id === expanded);
  const result = useAsync(async () => {
    if (!current || ["queued", "running"].includes(current.status)) return null;
    const items = await request<Job[]>("jobs", { result_id: current.id });
    return (
      (items.find((item) => item.id === current.id)?.result as TaskResult) ||
      null
    );
  }, [current?.id, current?.status]);
  const history = useAsync(
    async () =>
      tab === "history" ? request<{ items: HistoryItem[] }>("history") : null,
    [tab, app.refresh],
  );
  const q = query.toLowerCase().trim();
  const jobs = app.jobs
    .filter((job) => {
      const text = [
        t(operations[job.op] || job.op),
        t(statuses[job.status]),
        job.current,
        job.error,
        ...Object.values(job.details || {}),
      ].join(" ");
      return (
        (!status || job.status === status) && text.toLowerCase().includes(q)
      );
    })
    .slice()
    .reverse();
  async function reveal(path: string) {
    try {
      await app.revealFile?.(path);
    } catch (error) {
      app.notify(errorText(error), true);
    }
  }
  async function undo(id: string) {
    try {
      if (
        !(await app.confirm(
          t("撤销选中的操作"),
          t("撤销会检查文件状态，并保留之后出现的同名文件。"),
        ))
      )
        return;
      const result = await request<{ conflicts: string[]; message?: string }>(
        "undo",
        { id },
      );
      app.refreshAll();
      app.notify(
        result.conflicts.join("；") || t(result.message || "已撤销"),
        result.conflicts.length > 0,
      );
    } catch (error) {
      app.notify(errorText(error), true);
    }
  }
  function details(job: Job) {
    const value = result.data;
    const rightToLeft = job.details?.direction === "right";
    const download = job.details?.direction === "download";
    const remotePath = job.details?.path || t("远程起始目录");
    const source = download
      ? remotePath
      : rightToLeft
        ? job.details?.right
        : job.details?.first_path ||
          job.details?.left ||
          job.details?.local_dir ||
          job.details?.path;
    const target = download
      ? job.details?.local_dir || job.details?.destination
      : rightToLeft
        ? job.details?.left
        : job.details?.destination ||
          job.details?.right ||
          (job.details?.direction === "upload" ? remotePath : undefined);
    const localTarget =
      job.details?.direction === "upload" ? undefined : value?.path || target;
    return (
      <div className="task-details">
        {source && (
          <p>
            {t("源路径")} <code>{source}</code>
          </p>
        )}
        {target && (
          <p>
            {t("目标路径")} <code>{target}</code>
          </p>
        )}
        {job.error && (
          <p role="status" className="error-text">
            {t(job.error)}
          </p>
        )}
        {result.error && <p className="error-text">{result.error}</p>}
        {job.result_expired && (
          <p className="muted">{t("任务详细结果已过期")}</p>
        )}
        {value?.requires_confirmation && (
          <p>{t("目标出现了新的同名项目，请重试并确认")}</p>
        )}
        {!!value?.outputs?.length && (
          <p>
            {t("产物")}{" "}
            {value.outputs.map((path) => (
              <Button key={path} onClick={() => void reveal(path)}>
                {path}
              </Button>
            ))}
          </p>
        )}
        {value?.failures?.map((entry) => (
          <p key={entry.path} className="error-text">
            {entry.path} · {entry.error}
          </p>
        ))}
        <div className="workflow-inline">
          {localTarget && (
            <Button onClick={() => void reveal(localTarget)}>
              {t(value?.path ? "定位产物" : "定位目标")}
            </Button>
          )}
          {value?.report_id && value.connection_id && (
            <Button
              onClick={() =>
                app.showModal(
                  <TransferReport
                    id={value.connection_id!}
                    bucket={value.bucket || undefined}
                    reportId={value.report_id!}
                    close={() => app.showModal(null)}
                  />,
                )
              }
            >
              {t("查看逐项结果")}
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <section className="tool-page workflow-page">
      <header className="workflow-header">
        <h1>{t("任务中心")}</h1>
      </header>
      <div className="workflow-actions">
        <Button
          tone={tab === "jobs" ? "primary" : "normal"}
          onClick={() => setTab("jobs")}
        >
          {t("后台任务")}
        </Button>
        <Button
          tone={tab === "history" ? "primary" : "normal"}
          onClick={() => setTab("history")}
        >
          {t("操作历史")}
        </Button>
        <input
          type="search"
          aria-label={t("搜索任务")}
          placeholder={t("搜索任务")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {tab === "jobs" && (
          <Select
            aria-label={t("任务状态")}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t("所有状态")}</option>
            {Object.entries(statuses).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </Select>
        )}
      </div>
      {tab === "jobs" ? (
        jobs.length ? (
          <div className="workflow-list">
            {jobs.map((job) => (
              <div key={job.id}>
                <div className="workflow-row">
                  <button
                    className="job-link"
                    aria-expanded={expanded === job.id}
                    onClick={() =>
                      setExpanded(expanded === job.id ? undefined : job.id)
                    }
                  >
                    <span>
                      {t(operations[job.op] || job.op)}
                      <small>{job.current}</small>
                    </span>
                  </button>
                  {job.total > 0 && (
                    <small>
                      {job.completed} / {job.total}
                    </small>
                  )}
                  {job.bytes > 0 && <small>{formatBytes(job.bytes)}</small>}
                  <small>{t(statuses[job.status])}</small>
                  {(job.status === "running" || job.status === "queued") && (
                    <Button
                      onClick={() => {
                        void request("job_cancel", { id: job.id }).catch(
                          (error) => app.notify(errorText(error), true),
                        );
                      }}
                    >
                      {t("取消")}
                    </Button>
                  )}
                </div>
                {expanded === job.id && details(job)}
              </div>
            ))}
          </div>
        ) : (
          <Empty icon={<ListChecks size={24} />} title={t("没有匹配的任务")} />
        )
      ) : history.error ? (
        <ErrorState error={history.error} />
      ) : (
        <div className="workflow-list">
          {history.data?.items
            .filter((item) => t(item.label).toLowerCase().includes(q))
            .map((item) => (
              <div className="workflow-row" key={item.id}>
                <span>{t(item.label)}</span>
                <small>{shortDate(item.created / 1000)}</small>
                <small>{t(historyStatuses[item.status])}</small>
                {["ready", "partial", "deferred"].includes(item.status) && (
                  <Button onClick={() => void undo(item.id)}>
                    {t("撤销")}
                  </Button>
                )}
              </div>
            ))}
        </div>
      )}
    </section>
  );
}
