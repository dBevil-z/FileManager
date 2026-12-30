import { DevHeader, DevSearch, matchTerms } from "./DevTools";
import { useViewState } from "../hooks/useViewState";
import { useEffect, useRef, useState } from "react";
import {
  Puzzle,
  Download,
  Upload,
  ShieldCheck,
  Play,
  RefreshCw,
  X,
  Trash2,
  FileText,
  Hash,
  FolderTree,
  ScanText,
  Copy,
  ExternalLink,
  CheckCircle2,
  Wifi,
} from "lucide-react";
import { t } from "../i18n";
import { desktop, errorText, request } from "../api";
import { useAsync } from "../hooks/useAsync";
import { useApp } from "../context";
import type { Job } from "../types";
import {
  Badge,
  Button,
  Empty,
  ErrorState,
  Field,
  IconButton,
  Loading,
  Modal,
  Select,
  Toggle,
} from "../components/ui";
import { formatBytes } from "../lib/files";
export type PluginManifest = {
  host_tool?: "lan-transfer";
  schema_version: number;
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  category: string;
  permissions: string[];
  placements: string[];
  inputs: {
    id: string;
    label: string;
    type: "text" | "select";
    options: string[];
    default: string;
  }[];
};
export type PluginItem = {
  manifest: PluginManifest;
  official: boolean;
  installed: boolean;
  enabled: boolean;
  error?: string;
  update: boolean;
  available_version?: string;
};
export type PluginCatalog = {
  plugins: PluginItem[];
  api_version: number;
  runtime: string;
  remote_enabled: boolean;
};
type Report = { name: string; content: string };
type RunResult = {
  output: {
    title: string;
    summary?: string;
    columns?: string[];
    rows?: (string | number | null | boolean)[][];
    reports?: Report[];
  };
  elapsed_ms: number;
  runtime: string;
};
export const permissions: Record<
  string,
  { name: string; description: string }
> = {
  "context:metadata": {
    name: "读取选择与目录清单",
    description: "读取本次选择的名称、大小、时间及当前目录的一层清单。",
  },
  "files:read": {
    name: "读取所选文件",
    description: "读取本次选中文件或选中文件夹内的内容，用于校验、文本分析。",
  },
  "directories:scan": {
    name: "扫描指定目录",
    description: "递归统计当前或选中目录；不跟随符号链接，不跨文件系统。",
  },
  "lan:transfer": {
    name: "局域网收发文件",
    description:
      "手动开启临时局域网服务，仅共享电脑上手动添加的文件；可随时增删，并向指定目录接收文件。关闭或到期后停止。",
  },
};
const icons: Record<string, typeof Puzzle> = {
  "official.checksums": Hash,
  "official.inventory": FileText,
  "official.text-inspector": ScanText,
  "official.space-analyzer": FolderTree,
  "official.lan-transfer": Wifi,
};
function pluginLabel(
  m: PluginManifest,
  key: "name" | "category" | "description",
) {
  if (m.id === "official.lan-transfer" && key === "description")
    return t(
      "用临时链接或二维码分享文件和文件夹。可设置密码、有效期和上传权限。",
    );
  return m.id.startsWith("official.") ? t(m[key]) : m[key];
}

export function PluginsPage() {
  const app = useApp();
  const list = useAsync(
    () => request<PluginCatalog>("plugins_list"),
    [app.refresh],
  );
  const [query, setQuery] = useViewState("plugins:query", "");
  const [tab, setTab] = useViewState("plugins:tab", "discover");
  const [permission, setPermission] = useViewState("plugins:permission", "all");
  const [busy, setBusy] = useState(false);
  async function review(source: Record<string, string>) {
    setBusy(true);
    try {
      const inspected = await request<{
        manifest: PluginManifest;
        sha256: string;
        script_bytes: number;
      }>("plugin_inspect", source);
      app.showModal(
        <InstallReview
          info={inspected}
          source={source}
          close={() => app.showModal(null)}
          done={() => {
            app.showModal(null);
            app.refreshAll();
          }}
        />,
      );
    } catch (e) {
      app.notify(errorText(e), true);
    } finally {
      setBusy(false);
    }
  }
  async function importPackage() {
    const files = await app.pickFiles({ multiple: false });
    if (files[0]) await review({ path: files[0] });
  }
  const all = list.data?.plugins || [];
  const installed = all.filter((p) => p.installed);
  const enabled = installed.filter((p) => p.enabled);
  const updates = installed.filter((p) => p.update);
  const tabs = [
    ["discover", t("发现插件"), all],
    ["installed", t("已安装"), installed],
    ["enabled", t("已启用"), enabled],
    ["disabled", t("已停用"), installed.filter((p) => !p.enabled)],
    ["updates", t("可更新"), updates],
  ] as const;
  const current = tabs.find(([key]) => key === tab) ?? tabs[0];
  const visible = current[2].filter(
    ({ manifest: m }) =>
      (permission === "all" || m.permissions.includes(permission)) &&
      matchTerms(
        query,
        [
          m.name,
          m.description,
          m.category,
          m.id,
          m.author,
          pluginLabel(m, "name"),
          pluginLabel(m, "description"),
          pluginLabel(m, "category"),
        ].join(" "),
      ),
  );
  return (
    <div className="dev-page plugins-page">
      <DevHeader
        plugins
        stats={
          list.data
            ? [
                [t("可用插件"), all.length],
                [t("已启用"), enabled.length],
                [t("可更新"), updates.length],
              ]
            : null
        }
      />
      <div className="dev-bar">
        <nav aria-label={t("插件状态")}>
          {tabs.map(([key, label]) => (
            <button
              key={key}
              aria-pressed={current[0] === key}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        <IconButton
          label={t("刷新插件")}
          disabled={list.loading}
          onClick={() => void list.refresh()}
        >
          <RefreshCw size={15} />
        </IconButton>
        <IconButton
          label={t("开发指南")}
          onClick={() =>
            app.showModal(<PluginHelp close={() => app.showModal(null)} />)
          }
        >
          <FileText size={15} />
        </IconButton>
        <Button
          tone="primary"
          aria-label={t("导入插件包")}
          title={t("导入插件包")}
          disabled={busy}
          onClick={() => void importPackage()}
        >
          <Upload size={14} />
          <span>{t("导入插件包")}</span>
        </Button>
      </div>
      <div className="dev-body">
        <div className="page-toolbar">
          <DevSearch
            value={query}
            change={setQuery}
            label={t("搜索插件、作者或分类")}
          />
          <Select
            value={permission}
            aria-label={t("插件权限")}
            onChange={(e) => setPermission(e.target.value)}
          >
            <option value="all">{t("全部权限")}</option>
            {Object.entries(permissions).map(([key, p]) => (
              <option key={key} value={key}>
                {t(p.name)}
              </option>
            ))}
          </Select>
          {(query || permission !== "all" || current[0] !== "discover") && (
            <IconButton
              label={t("重置筛选")}
              onClick={() => {
                setQuery("");
                setPermission("all");
                setTab("discover");
              }}
            >
              <X size={14} />
            </IconButton>
          )}
        </div>
        {list.error ? (
          <ErrorState error={list.error} retry={() => void list.refresh()} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !visible.length ? (
          <Empty icon={<Puzzle size={28} />} title={t("没有匹配的插件")}>
            {query || permission !== "all"
              ? t("请调整搜索条件或重置筛选。")
              : t("可以从发现页安装，或导入 .fmp / .zip 插件包。")}
          </Empty>
        ) : (
          <div className="plugin-grid">
            {visible.map((item) => {
              const m = item.manifest;
              const Icon = icons[m.id] || Puzzle;
              return (
                <article className="plugin-card" key={m.id} data-plugin={m.id}>
                  <div className="plugin-card-top">
                    <span className="plugin-icon">
                      <Icon size={24} strokeWidth={1.5} />
                    </span>
                    <div>
                      <h3 title={m.id}>{pluginLabel(m, "name")}</h3>
                      <p>
                        {m.author} · v{m.version}
                        {item.update && item.available_version && (
                          <strong> → v{item.available_version}</strong>
                        )}
                      </p>
                    </div>
                    <Badge>{pluginLabel(m, "category")}</Badge>
                  </div>
                  <p className="plugin-description">
                    {pluginLabel(m, "description")}
                  </p>
                  <div className="plugin-permissions">
                    {m.permissions.map((p) => (
                      <button
                        key={p}
                        title={t(permissions[p]?.description || p)}
                        aria-pressed={permission === p}
                        onClick={() =>
                          setPermission(permission === p ? "all" : p)
                        }
                      >
                        <ShieldCheck size={12} />
                        {t(permissions[p]?.name || p)}
                      </button>
                    ))}
                  </div>
                  {item.error && (
                    <p className="inline-warning">{t(item.error)}</p>
                  )}
                  <div className="plugin-card-bottom">
                    {item.installed ? (
                      <>
                        <Toggle
                          label={t("启用 {0}", pluginLabel(m, "name"))}
                          checked={item.enabled}
                          onChange={(enabled) =>
                            void request("plugin_manage", {
                              id: m.id,
                              action: "enable",
                              enabled,
                            })
                              .then(() => app.refreshAll())
                              .catch((e) => app.notify(errorText(e), true))
                          }
                        />
                        <span className="muted">
                          {item.enabled ? t("已启用") : t("已停用")}
                        </span>
                        <span className="flex-1" />
                        <button
                          className="plugin-remove"
                          title={t("卸载插件")}
                          aria-label={t("卸载 {0}", pluginLabel(m, "name"))}
                          onClick={async () => {
                            if (
                              await app.confirm(
                                t("卸载插件"),
                                t(
                                  "卸载 {0}？原文件和导出的报告会保留。",
                                  pluginLabel(m, "name"),
                                ),
                                true,
                              )
                            )
                              try {
                                await request("plugin_manage", {
                                  id: m.id,
                                  action: "remove",
                                });
                                app.refreshAll();
                              } catch (e) {
                                app.notify(errorText(e), true);
                              }
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                        {item.update && (
                          <Button
                            disabled={busy}
                            onClick={() => void review({ builtin: m.id })}
                          >
                            {t("更新")}
                          </Button>
                        )}
                        <Button
                          disabled={!item.enabled}
                          onClick={() => app.runPlugin(m.id)}
                        >
                          <Play size={12} />
                          {t("运行")}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Badge>
                          {item.official ? t("随应用提供") : t("本地插件")}
                        </Badge>
                        <span className="flex-1" />
                        <Button
                          tone="primary"
                          disabled={busy}
                          onClick={() => void review({ builtin: m.id })}
                        >
                          <Download size={12} />
                          {t("安装")}
                        </Button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
      {list.data && (
        <footer className="dev-footer">
          <span>{t("共 {0} 项", visible.length)}</span>
          <span>{t("内置官方目录 · 本地安装与更新 · 联网市场尚未启用")}</span>
          <span>
            {list.data.runtime} · API {list.data.api_version}
          </span>
        </footer>
      )}
    </div>
  );
}
export function InstallReview({
  info,
  source,
  close,
  done,
}: {
  info: { manifest: PluginManifest; sha256: string; script_bytes: number };
  source: Record<string, string>;
  close: () => void;
  done: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal
      icon={<ShieldCheck size={16} />}
      title={t("审核并安装插件")}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button
            disabled={busy}
            tone="primary"
            onClick={async () => {
              setBusy(true);
              try {
                await request("plugin_install", {
                  ...source,
                  sha256: info.sha256,
                  grants: info.manifest.permissions,
                });
                done();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? t("正在安装…") : t("授权并安装")}
          </Button>
        </>
      }
    >
      <h3>
        {pluginLabel(info.manifest, "name")}{" "}
        <Badge>v{info.manifest.version}</Badge>
      </h3>
      <p className="plugin-review-description">
        {pluginLabel(info.manifest, "description")}
      </p>
      <p className="muted">
        {info.manifest.author} · {formatBytes(info.script_bytes)}
      </p>
      <div className="permission-review">
        {info.manifest.permissions.map((p) => (
          <div key={p}>
            <ShieldCheck size={18} />
            <div>
              <strong>{t(permissions[p]?.name || p)}</strong>
              <p>{t(permissions[p]?.description || "")}</p>
            </div>
          </div>
        ))}
      </div>
      <p className="muted">
        {t(
          info.manifest.host_tool === "lan-transfer"
            ? "此工具由宿主管理临时传输服务，仅在你点击开始后开启。脚本不获得网络访问能力。"
            : "插件无法直接访问网络、启动进程或修改文件。报告仅在你点击导出后保存。每次运行限时 30 秒，JavaScript 堆限额 32 MiB。",
        )}
      </p>
      <details className="plugin-integrity">
        <summary>SHA-256</summary>
        <code>{info.sha256}</code>
      </details>
      {error && <ErrorState error={error} />}
    </Modal>
  );
}
export function PluginRunner({
  plugin,
  directory,
  selection,
  close,
}: {
  plugin: PluginItem;
  directory: string;
  selection: string[];
  close: () => void;
}) {
  const app = useApp();
  const m = plugin.manifest;
  const [chosenPaths, setChosenPaths] = useState(selection);
  const [inputs, setInputs] = useState<Record<string, string>>(
    Object.fromEntries(m.inputs.map((f) => [f.id, f.default])),
  );
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [page, setPage] = useState(0);
  const [report, setReport] = useState<Report | null>(null);
  const busy =
    starting || job?.status === "queued" || job?.status === "running";
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  useEffect(() => {
    if (!job?.id || !["queued", "running"].includes(job.status)) return;
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const jobs = await request<Job[]>("jobs", { result_id: job.id });
        const latest = jobs.find((j) => j.id === job.id);
        if (!done && latest) {
          setJob(latest);
          if (latest.result_expired) setError(t("结果已释放，请重新运行插件"));
        }
      } catch (e) {
        if (!done) setError(errorText(e));
      }
      if (!done) timer = setTimeout(() => void poll(), 600);
    };
    void poll();
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [job?.id, job?.status]);
  const result = job?.status === "done" ? (job.result as RunResult) : undefined;
  async function save(report: Report) {
    const dirs = await app.pickFiles({
      directories: true,
      multiple: false,
      initial: directory,
    });
    if (!dirs[0]) return;
    const name = await app.prompt(
      t("导出报告"),
      report.name,
      t("同名文件不会被覆盖。"),
    );
    if (!name) return;
    if (/[\/\\\0]/.test(name) || name === "." || name === "..") {
      app.notify(t("请输入有效的文件名"), true);
      return;
    }
    try {
      await request("create_text", {
        directory: dirs[0],
        name,
        text: report.content,
      });
      app.refreshAll();
      app.notify(t("报告已保存，可在操作历史中撤销"));
    } catch (e) {
      app.notify(errorText(e), true);
    }
  }
  return (
    <Modal
      icon={<Puzzle size={16} />}
      title={pluginLabel(m, "name")}
      wide
      onClose={() => {
        if (job && busy)
          void request("job_cancel", { id: job.id }).catch(() => {});
        close();
      }}
      footer={
        <>
          <span className="muted">
            {t("所选 {0} 项", chosenPaths.length)} ·{" "}
            {result ? `${result.elapsed_ms} ms` : t("QuickJS · 按需运行")}
          </span>
          <span className="flex-1" />
          {busy ? (
            <Button
              tone="danger"
              disabled={!job}
              onClick={() =>
                void request("job_cancel", { id: job?.id }).catch((e) =>
                  setError(errorText(e)),
                )
              }
            >
              {t("取消运行")}
            </Button>
          ) : (
            <Button onClick={close}>{t("关闭")}</Button>
          )}
          <Button
            tone="primary"
            disabled={busy}
            onClick={async () => {
              setStarting(true);
              setError("");
              setJob(null);
              setPage(0);
              setReport(null);
              try {
                const next = await request<{ id: string }>("job_start", {
                  op: "plugin_run",
                  args: { id: m.id, directory, selection: chosenPaths, inputs },
                });
                if (alive.current)
                  setJob({
                    id: next.id,
                    op: "plugin_run",
                    status: "queued",
                    completed: 0,
                    total: 0,
                    bytes: 0,
                    current: "",
                  });
                else
                  void request("job_cancel", { id: next.id }).catch(() => {});
              } catch (e) {
                setError(errorText(e));
              } finally {
                if (alive.current) setStarting(false);
              }
            }}
          >
            <Play size={13} />
            {result ? t("重新运行") : t("运行插件")}
          </Button>
        </>
      }
    >
      <p className="plugin-review-description">
        {pluginLabel(m, "description")}
      </p>
      <div className="plugin-inputs">
        {m.inputs.map((f) => (
          <Field
            key={f.id}
            label={m.id.startsWith("official.") ? t(f.label) : f.label}
          >
            {f.type === "select" ? (
              <Select
                value={inputs[f.id]}
                disabled={busy}
                onChange={(e) =>
                  setInputs({ ...inputs, [f.id]: e.target.value })
                }
              >
                {f.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </Select>
            ) : (
              <input
                value={inputs[f.id]}
                disabled={busy}
                maxLength={4096}
                onChange={(e) =>
                  setInputs({ ...inputs, [f.id]: e.target.value })
                }
              />
            )}
          </Field>
        ))}
      </div>
      <p className="plugin-context">{directory}</p>
      <div className="plugin-scope-actions">
        <Button
          disabled={busy}
          onClick={async () => {
            const paths = await app.pickFiles({
              multiple: true,
              directories:
                m.permissions.includes("directories:scan") &&
                !m.permissions.includes("files:read"),
              initial: directory,
            });
            if (paths.length) {
              setChosenPaths(paths);
              setJob(null);
              setError("");
              setReport(null);
            }
          }}
        >
          {t("选择处理项目")}
        </Button>
        <span className="muted">
          {chosenPaths.length
            ? t("已选择 {0} 项", chosenPaths.length)
            : t("未选择文件；目录工具使用当前目录")}
        </span>
      </div>
      {busy && <Loading label={job?.current || t("正在处理…")} />}
      {(error || job?.error) && (
        <ErrorState error={error || job?.error || ""} />
      )}
      {result && (
        <section className="plugin-result">
          <h3>
            <CheckCircle2 size={17} />
            {result.output.title}
          </h3>
          <p className="muted">{result.output.summary}</p>
          {result.output.columns && (
            <>
              <div className="plugin-table">
                <table>
                  <thead>
                    <tr>
                      {result.output.columns.map((c, i) => (
                        <th key={i}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.output.rows
                      ?.slice(page * 100, (page + 1) * 100)
                      .map((row, i) => (
                        <tr key={i}>
                          {row.map((cell, j) => (
                            <td key={j}>{String(cell ?? "")}</td>
                          ))}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {(result.output.rows?.length || 0) > 100 && (
                <div className="plugin-pagination">
                  <Button
                    disabled={!page}
                    onClick={() => setPage((v) => v - 1)}
                  >
                    {t("上一页")}
                  </Button>
                  <span>
                    {page + 1} /{" "}
                    {Math.ceil((result.output.rows?.length || 0) / 100)}
                  </span>
                  <Button
                    disabled={
                      (page + 1) * 100 >= (result.output.rows?.length || 0)
                    }
                    onClick={() => setPage((v) => v + 1)}
                  >
                    {t("下一页")}
                  </Button>
                </div>
              )}
            </>
          )}
          {!!result.output.reports?.length && (
            <div className="plugin-reports">
              {result.output.reports.map((r) => (
                <div key={r.name}>
                  <FileText size={14} />
                  <strong>{r.name}</strong>
                  <Button onClick={() => setReport(report === r ? null : r)}>
                    {t("预览")}
                  </Button>
                  <Button onClick={() => void app.saveText(r.content)}>
                    <Copy size={12} />
                    {t("复制")}
                  </Button>
                  <Button onClick={() => void save(r)}>
                    <Download size={12} />
                    {t("另存为")}
                  </Button>
                </div>
              ))}
            </div>
          )}
          {report && (
            <pre className="plugin-report-preview">
              {report.content.slice(0, 24000)}
              {report.content.length > 24000
                ? t("\n… 预览已截断；导出包含完整内容。")
                : ""}
            </pre>
          )}
        </section>
      )}
    </Modal>
  );
}
function PluginHelp({ close }: { close: () => void }) {
  const app = useApp();
  return (
    <Modal
      icon={<FileText size={16} />}
      title={t("插件开发指南")}
      wide
      onClose={close}
    >
      <p>
        {t(
          "插件包是仅包含 manifest.json 和 main.js 的 ZIP 文件，扩展名为 .fmp。模板与完整 API 说明位于项目 plugins/template 和 docs/plugins.md。",
        )}
      </p>
      <pre className="plugin-report-preview">
        {t(
          `function main(context, api) {\n  return {\n    title: '我的插件',\n    columns: ['名称', '字节'],\n    rows: context.selection.map(f => [f.name, f.size])\n  };\n}`,
        )}
      </pre>
      <p className="muted">
        {t(
          "API v1 为同步任务模型。可返回表格、摘要和报告；UI、导出和文件授权由宿主管理。JS 无 DOM、Node.js、网络与系统命令。",
        )}
      </p>
      <Button
        onClick={() =>
          void desktop("open_url", { url: app.settings.repositoryUrl }).catch(
            (e) => app.notify(errorText(e), true),
          )
        }
      >
        <ExternalLink size={14} />
        GitHub
      </Button>
    </Modal>
  );
}
