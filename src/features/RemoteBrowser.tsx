import { useViewMemory, useViewState } from "../hooks/useViewState";
import { useViewScroll } from "../hooks/useViewScroll";
import { viewKey } from "../lib/view-memory";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Download,
  Copy,
  FolderInput,
  Search,
  Star,
  Folder,
  FolderPlus,
  RefreshCw,
  Database,
  Upload,
  X,
} from "lucide-react";
import { errorText, request } from "../api";
import {
  Button,
  Empty,
  ErrorState,
  IconButton,
  Loading,
  Select,
} from "../components/ui";
import { useApp } from "../context";
import type { Job } from "../types";
import { getLocale, t } from "../i18n";
import { formatBytes } from "../lib/files";
import { DirectoryUsage, MinioBucketUsage } from "../components/DirectoryUsage";
import {
  FileViewSwitch,
  isFileView,
  type FileView,
} from "../components/FileViewSwitch";
import {
  ItemButton,
  ItemCheck,
  ItemTools,
  RemoteItems,
  type ItemActions,
} from "./RemoteItems";
import { RemotePreview } from "./RemotePreview";
import type { Listing, Profile, RemoteEntry } from "./RemoteStorage";
import {
  SyncPreview,
  TransferReport,
  type TransferSummary,
} from "./RemoteStorageTools";

export type Connection = { id: string; revision: number; bucket?: string };

const cachePrefix = (conn: Connection) =>
  viewKey("remote-pages", conn.id, conn.revision, conn.bucket || "") + ":";

type CachedPages = {
  pages: { number: number; listing: Listing }[];
  index: number;
  cursor: string | null;
  loadedAt: number;
  lastWrite: number;
};
function useRemotePages(
  conn: Connection,
  path: string,
  mode: "current" | "parent" | "tree" = "current",
  lastWrite = 0,
) {
  const remember = mode !== "tree";
  const memory = useViewMemory();
  const scope = viewKey(
    "remote-pages",
    conn.id,
    conn.revision,
    conn.bucket || "",
    path,
  );
  const cacheKey = cachePrefix(conn) + path;
  const [pages, setPages] = useState<CachedPages["pages"]>([]);
  const [index, setIndex] = useState(0);
  const [loadedScope, setLoadedScope] = useState("");
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState(0);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const cursor = useRef<string | null>(null);
  const active = useRef(false);
  const loadedAt = useRef(0);
  const latest = useRef({ scope: loadedScope, pages, index, error });
  latest.current = { scope: loadedScope, pages, index, error };
  const closeCursor = useCallback(
    (token: string | null) => {
      if (token)
        void request("remote_list_close", { id: conn.id, cursor: token }).catch(
          () => {},
        );
    },
    [conn.id],
  );
  const refresh = useCallback(
    async (resume = false) => {
      const version = ++generation.current;
      const saved = resume ? memory.get<number>(scope + ":page") : 1;
      const target =
        typeof saved === "number" && Number.isInteger(saved)
          ? Math.max(1, Math.min(1000, saved))
          : 1;
      closeCursor(cursor.current);
      cursor.current = null;
      active.current = true;
      setLoading(true);
      setError("");
      setPages([]);
      setIndex(0);
      setRestoring(target > 1 ? target : 0);
      try {
        let window: CachedPages["pages"] = [];
        for (let number = 1; number <= target; number++) {
          const token: string | null = cursor.current;
          const listing: Listing = await request<Listing>("remote_list", {
            ...conn,
            path,
            page_size: 100,
            ...(token ? { cursor: token } : {}),
          });
          if (version !== generation.current) {
            closeCursor(listing.next_cursor);
            return;
          }
          cursor.current = listing.next_cursor;
          loadedAt.current = Date.now();
          window = [...window, { number, listing }].slice(-20);
          setPages(window);
          setIndex(window.length - 1);
          setLoadedScope(scope);
          if (!listing.next_cursor) break;
        }
        if (remember) memory.set(scope + ":page", window.at(-1)?.number || 1);
      } catch (e) {
        if (version === generation.current) setError(errorText(e));
      } finally {
        if (version === generation.current) {
          setLoading(false);
          active.current = false;
          setRestoring(0);
        }
      }
    },
    [
      scope,
      conn.id,
      conn.revision,
      conn.bucket,
      path,
      closeCursor,
      memory,
      remember,
    ],
  );
  useEffect(() => {
    const saved = memory.takeRuntime<CachedPages>(cacheKey);
    if (!remember || !saved || saved.lastWrite !== lastWrite) {
      // Only the current directory should replay a saved page on a cache miss.
      if (saved) closeCursor(saved.cursor);
      void refresh(mode === "current");
    } else {
      generation.current++;
      cursor.current = saved.cursor;
      loadedAt.current = saved.loadedAt;
      setPages(saved.pages);
      setIndex(saved.index);
      setLoadedScope(scope);
      setLoading(false);
      setRestoring(0);
      setError("");
      active.current = false;
    }
    return () => {
      generation.current++;
      const token = cursor.current;
      cursor.current = null;
      const value = latest.current;
      if (
        remember &&
        value.scope === scope &&
        value.pages.length &&
        !value.error &&
        !active.current
      ) {
        // Keep a bounded metadata window for a quick return; never persist tokens.
        memory.cacheRuntime(
          cacheKey,
          {
            pages: value.pages,
            index: value.index,
            cursor: token,
            loadedAt: loadedAt.current,
            lastWrite,
          },
          () => closeCursor(token),
          240_000 - (Date.now() - loadedAt.current),
        );
      } else closeCursor(token);
    };
  }, [scope, refresh, closeCursor, memory, remember, lastWrite, mode]);
  const next = async () => {
    if (active.current) return;
    if (index + 1 < pages.length) {
      setIndex(index + 1);
      if (remember) memory.set(scope + ":page", pages[index + 1].number);
      return;
    }
    const token = cursor.current;
    if (!token) return;
    const version = generation.current;
    setLoading(true);
    active.current = true;
    setError("");
    try {
      const listing = await request<Listing>("remote_list", {
        ...conn,
        path,
        page_size: 100,
        cursor: token,
      });
      if (version !== generation.current) {
        closeCursor(listing.next_cursor);
        return;
      }
      cursor.current = listing.next_cursor;
      loadedAt.current = Date.now();
      const number = (pages.at(-1)?.number || 0) + 1;
      const updated = [...pages, { number, listing }].slice(-20);
      setPages(updated);
      setIndex(updated.length - 1);
      if (remember) memory.set(scope + ":page", number);
    } catch (e) {
      if (version === generation.current) setError(errorText(e));
    } finally {
      if (version === generation.current) {
        setLoading(false);
        active.current = false;
      }
    }
  };
  const reload = useCallback(() => refresh(false), [refresh]);
  const listing = loadedScope === scope ? pages[index]?.listing : undefined;
  const [expanded, setExpanded] = useState(new Set<RemoteEntry>());
  useEffect(() => {
    setExpanded((old) => (old.size ? new Set() : old));
  }, [listing]);
  return {
    listing,
    expanded,
    toggleExpanded: (entry: RemoteEntry) => {
      const next = new Set(expanded);
      if (!next.delete(entry)) next.add(entry);
      setExpanded(next);
    },
    number: loadedScope === scope ? pages[index]?.number || 1 : 1,
    loading: loading || (!error && loadedScope !== scope),
    restoring,
    error,
    refresh: reload,
    next,
    previous: () => {
      const next = Math.max(0, index - 1);
      setIndex(next);
      if (remember) memory.set(scope + ":page", pages[next]?.number || 1);
    },
    hasPrevious: index > 0,
    hasNext: index + 1 < pages.length || Boolean(cursor.current),
  };
}

type ViewProps = { view: FileView; switcher: ReactNode };

export function RemoteBrowser({ profile }: { profile: Profile }) {
  const [view, setView] = useViewState<FileView>(
    "remote:view",
    "list",
    isFileView,
  );
  const layout = {
    view,
    switcher: <FileViewSwitch view={view} onChange={setView} />,
  };
  const [bucket, setBucket] = useViewState<string | null>(
    viewKey("remote", profile.id, profile.revision, "bucket"),
    null,
  );
  const provider = profile.config.provider;
  const allBuckets =
    (provider.kind === "minio" || provider.kind === "s3") && !provider.bucket;
  if (!allBuckets) return <RemoteFiles profile={profile} {...layout} />;
  if (!bucket)
    return <BucketList profile={profile} enter={setBucket} {...layout} />;
  return (
    <>
      <nav className="remote-bucket-nav" aria-label={t("Bucket 导航")}>
        <Button onClick={() => setBucket(null)}>
          <ArrowLeft size={15} aria-hidden="true" />
          {t("所有 Bucket")}
        </Button>
        <Database size={16} aria-hidden="true" />
        <strong>{bucket}</strong>
      </nav>
      <RemoteFiles
        key={bucket}
        profile={profile}
        bucket={bucket}
        enterBucket={setBucket}
        {...layout}
      />
    </>
  );
}

function BucketList({
  profile,
  enter,
  view,
  switcher,
}: ViewProps & {
  profile: Profile;
  enter: (bucket: string) => void;
}) {
  const scope = viewKey("remote-buckets", profile.id, profile.revision);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useViewState(scope + ":query", "");
  const [manual, setManual] = useState("");
  const data = useRemotePages(
    { id: profile.id, revision: profile.revision },
    "",
  );
  useViewScroll(
    scrollRef,
    viewKey(scope, data.number, view),
    !data.loading,
    ".feature-page",
  );
  const entries =
    data.listing?.entries.filter((e) =>
      e.name.toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? [];
  const date = new Intl.DateTimeFormat(getLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const pagination = (
    <nav className="remote-pagination" aria-label={t("Bucket 分页")}>
      <Button
        disabled={data.loading || !data.hasPrevious}
        onClick={data.previous}
      >
        {t("上一页")}
      </Button>
      <span>{t("第 {0} 页", data.number)}</span>
      <Button
        disabled={data.loading || !data.hasNext}
        onClick={() => void data.next()}
      >
        {t("下一页")}
      </Button>
    </nav>
  );
  return (
    <>
      <div className="remote-toolbar" ref={scrollRef}>
        <h3>{t("所有 Bucket")}</h3>
        <IconButton
          label={t("刷新 Bucket 列表")}
          disabled={data.loading}
          onClick={() => void data.refresh()}
        >
          <RefreshCw size={16} />
        </IconButton>
      </div>
      {view !== "columns" && (
        <p className="muted remote-bucket-hint">
          {t("这里只显示账号有权限列出的桶。选择一个桶后浏览目录和传输文件。")}
        </p>
      )}
      <form
        className="remote-bucket-open"
        onSubmit={(e) => {
          e.preventDefault();
          if (manual.trim()) enter(manual.trim());
        }}
      >
        <label htmlFor="remote-bucket-name">{t("直接打开 Bucket")}</label>
        <input
          id="remote-bucket-name"
          value={manual}
          maxLength={63}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder={t("输入已授权的 Bucket 名称")}
          onChange={(e) => setManual(e.target.value)}
        />
        <Button type="submit">{t("打开 Bucket")}</Button>
      </form>
      <div className="remote-list-filter">
        {switcher}
        <input
          aria-label={t("筛选本页 Bucket")}
          placeholder={t("筛选本页 Bucket")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {data.error ? (
        <ErrorState error={t(data.error)} retry={() => void data.refresh()} />
      ) : data.loading ? (
        <div>
          <Loading
            label={
              data.restoring
                ? t("正在恢复第 {0} 页…", data.restoring)
                : undefined
            }
          />
          {data.restoring > 0 && (
            <Button onClick={() => void data.refresh()}>
              {t("从第一页打开")}
            </Button>
          )}
        </div>
      ) : !entries.length ? (
        <Empty
          icon={<Database size={26} aria-hidden="true" />}
          title={t(query ? "本页没有匹配的 Bucket" : "没有可列出的 Bucket")}
        />
      ) : view === "icons" ? (
        <div className="remote-grid file-row icons table-scroll">
          {entries.map((entry) => (
            <ItemButton
              key={entry.name}
              entry={entry}
              open={() => enter(entry.name)}
              bucket
              large
              subtitle={formatModified(entry, date)}
            />
          ))}
        </div>
      ) : view === "columns" ? (
        <div className="remote-columns">
          <section className="remote-column">
            <ColumnLabel name={t("所有 Bucket")} count={entries.length} />
            {entries.map((entry) => (
              <ItemButton
                key={entry.name}
                entry={entry}
                open={() => enter(entry.name)}
                bucket
                trail={false}
              />
            ))}
          </section>
          <div className="remote-column-hint">
            <Database size={34} strokeWidth={1.4} />
            {t(
              "这里只显示账号有权限列出的桶。选择一个桶后浏览目录和传输文件。",
            )}
          </div>
        </div>
      ) : (
        <div className="remote-table-wrap">
          <table className="remote-table remote-buckets-table">
            <thead>
              <tr>
                <th>Bucket</th>
                <th>{t("创建时间")}</th>
                <th>{t("操作")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.name}>
                  <td>
                    <ItemButton
                      entry={entry}
                      open={() => enter(entry.name)}
                      bucket
                    />
                  </td>
                  <td>{formatModified(entry, date)}</td>
                  <td>
                    <Button onClick={() => enter(entry.name)}>
                      {t("打开")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(data.hasNext || data.hasPrevious || data.number > 1) && pagination}
    </>
  );
}

function formatModified(entry: RemoteEntry, date: Intl.DateTimeFormat) {
  return entry.modified === null || Math.abs(entry.modified) > 8.64e15
    ? "—"
    : date.format(entry.modified);
}

function RemotePlaces({
  base,
  path,
  enter,
  busy,
  loaded,
}: {
  base: string;
  path: string;
  enter: (path: string) => void;
  busy: boolean;
  loaded: boolean;
}) {
  const app = useApp();
  const [saved, setSaved] = useViewState<string[]>(
    base + ":places",
    [],
    (v): v is string[] =>
      Array.isArray(v) && v.every((s) => typeof s === "string"),
  );
  const active = saved.includes(path);
  async function jump() {
    const value = await app.prompt(
      t("跳转到远程目录"),
      path || "/",
      t("相对于起始目录，例如 projects/docs/。输入 / 回到起始目录。"),
    );
    if (value === null || !value) return;
    if (value === "/") return enter("");
    const dir = value.replace(/^\//, "").replace(/\/$/, "");
    if (
      !dir ||
      dir.trimStart() !== dir ||
      dir.split("/").some((part) => !part || part === "." || part === "..") ||
      /[\u0000-\u001f\u007f-\u009f]/.test(dir) ||
      new TextEncoder().encode(dir + "/").length > 4096
    ) {
      app.notify(
        t("远程路径无效，不能包含空段、控制字符或 . / .. 路径段"),
        true,
      );
      return;
    }
    enter(dir + "/");
  }
  return (
    <>
      <IconButton
        label={t("跳转到远程目录")}
        disabled={busy}
        onClick={() => void jump()}
      >
        <FolderInput size={16} />
      </IconButton>
      {path && (
        <IconButton
          label={t(active ? "取消收藏此目录" : "收藏此目录")}
          active={active}
          aria-pressed={active}
          disabled={!active && !loaded}
          onClick={() => {
            if (active) setSaved(saved.filter((p) => p !== path));
            else if (saved.length >= 12)
              app.notify(t("每个位置最多收藏 12 个目录"), true);
            else setSaved([...saved, path]);
          }}
        >
          <Star size={15} fill={active ? "currentColor" : "none"} />
        </IconButton>
      )}
      {saved.length > 0 && (
        <Select
          aria-label={t("常用目录")}
          disabled={busy}
          value=""
          onChange={(e) => enter(e.target.value)}
        >
          <option value="" disabled>
            {t("常用目录")}
          </option>
          {saved.map((dir) => (
            <option key={dir} value={dir}>
              {dir}
            </option>
          ))}
        </Select>
      )}
    </>
  );
}

function RemoteFiles({
  profile,
  bucket,
  enterBucket,
  view,
  switcher,
}: ViewProps & {
  enterBucket?: (bucket: string) => void;
  profile: Profile;
  bucket?: string;
}) {
  const app = useApp();
  const memory = useViewMemory();
  const placeVersion =
    memory.get<number>(
      viewKey("remote-place-version", profile.id, profile.revision),
    ) ?? profile.revision;
  const base = viewKey(
    "remote-files",
    profile.id,
    profile.revision,
    bucket || "",
  );
  const [path, setPath] = useViewState(base + ":path", "");
  const scope = viewKey(base, path);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useViewState(scope + ":query", "");
  const [category, setCategory] = useViewState(scope + ":type", "all");
  const [sort, setSort] = useViewState(base + ":sort", "default");
  const [selected, setSelected] = useViewState<string[]>(
    scope + ":selected",
    [],
    (v): v is string[] =>
      Array.isArray(v) && v.every((p) => typeof p === "string"),
  );
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<RemoteEntry | null>(null);
  const [sync, setSync] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{
    id: string;
    uploadPath?: string;
    finished?: Job;
  } | null>(null);
  const [outcome, setOutcome] = useState<TransferSummary | null>(null);
  const conn = {
    id: profile.id,
    revision: profile.revision,
    ...(bucket ? { bucket } : {}),
  };
  const [mutatedAt, setMutatedAt] = useState(0);
  const lastWrite = app.jobs.reduce(
    (latest, job) =>
      job.remote_write?.id === conn.id &&
      (job.remote_write.bucket ?? undefined) === bucket
        ? Math.max(latest, job.finished_at ?? 0)
        : latest,
    mutatedAt,
  );
  const data = useRemotePages(conn, path, "current", lastWrite);
  useViewScroll(
    scrollRef,
    viewKey(scope, data.number, view),
    !data.loading,
    ".feature-page",
  );
  const listing = data.listing;
  const job =
    transfer &&
    (transfer.finished ?? app.jobs.find((j) => j.id === transfer.id));
  const pending = Boolean(
    transfer && (!job || job.status === "queued" || job.status === "running"),
  );
  const jobStatus = job?.status;
  const { kind } = profile.config.provider;
  const minio = kind === "minio";
  // Keep bucket totals across navigation. Start only after a successful listing.
  const [usageVersion, setUsageVersion] = useState(0);
  useEffect(() => {
    if (minio && listing) setUsageVersion((v) => v || 1);
  }, [minio, listing]);
  function refresh() {
    if (minio) setUsageVersion((v) => v && v + 1);
    return data.refresh();
  }
  useEffect(() => {
    if (!transfer || !job || pending) return;
    setTransfer({ ...transfer, finished: job });
    let disposed = false;
    void request<{ id: string; result?: TransferSummary }[]>("jobs", {
      result_id: transfer.id,
      only_requested: true,
    })
      .then((jobs) => {
        if (!disposed)
          setOutcome(jobs.find((j) => j.id === transfer.id)?.result ?? null);
      })
      .catch((e) => !disposed && app.notify(t(errorText(e)), true));
    return () => {
      disposed = true;
    };
    // A completed transfer stays visible across navigation. Handle it only once.
  }, [transfer?.id, jobStatus]);
  const enter = (next: string) => {
    if (!busy) setPath(next);
  };
  const names = new Intl.Collator(getLocale(), {
    numeric: true,
    sensitivity: "base",
  });
  const search = query.trim().toLowerCase();
  const matches = (entry: RemoteEntry) =>
    (category === "all" ||
      (category === "folders" ? entry.is_dir : !entry.is_dir)) &&
    entry.name.toLowerCase().includes(search);
  function orderPage(rows: RemoteEntry[]) {
    if (sort === "default") return rows;
    return [...rows].sort((a, b) => {
      if (sort === "size" || sort === "modified") {
        const delta = (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity);
        if (delta) return delta;
      }
      return names.compare(a.name, b.name);
    });
  }
  function filterPage(entries: RemoteEntry[], expanded: Set<RemoteEntry>) {
    // Keep expanded branches mounted so filtering can still reach their child pages.
    return orderPage(entries.filter((e) => expanded.has(e) || matches(e)));
  }
  const rows = filterPage(
    listing?.entries ?? [],
    view === "list" ? data.expanded : new Set(),
  );
  const visible = new Set(rows.filter(matches).map((e) => e.path));
  const chosen = new Set(selected);
  const additions = [...visible].filter((path) => !chosen.has(path));
  const overflow = chosen.size + additions.length > 1000;
  const locked = busy || data.loading || !listing;
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      app.notify(t(errorText(e)), true);
    } finally {
      setBusy(false);
    }
  };
  function choose(directories: boolean, multiple = false) {
    return app.pickFiles({
      directories,
      multiple,
      filesOnly: !directories,
      limit: multiple ? 1000 : undefined,
    });
  }
  async function upload(directories: boolean) {
    const files = await choose(directories, true);
    if (!files.length) return;
    const result = await request<{ id: string }>("job_start", {
      op: "remote_transfer",
      args: { ...conn, direction: "upload", path, local_paths: files },
    });
    setOutcome(null);
    setTransfer({ id: result.id, uploadPath: path });
  }
  async function download(paths: string[]) {
    const [directory] = await choose(true);
    if (!directory) return;
    const result = await request<{ id: string }>("job_start", {
      op: "remote_transfer",
      args: { ...conn, direction: "download", paths, local_dir: directory },
    });
    setOutcome(null);
    setTransfer(result);
  }
  function invalidateListings() {
    memory.dispose(cachePrefix(conn));
    // Removing the last object can also remove its implicit parent prefixes.
    setMutatedAt((previous) =>
      Math.max(previous + 1, lastWrite + 1, Date.now()),
    );
  }
  async function mkdir() {
    const name = await app.prompt(t("新建文件夹"));
    if (!name) return;
    await request("remote_mkdir", { ...conn, path, name });
    invalidateListings();
    setSelected([]);
  }
  async function remove(entry: RemoteEntry) {
    if (
      !(await app.confirm(
        t("删除远程项目"),
        t("永久删除远程项目「{0}」？此操作无法从本地回收站恢复。", entry.path),
        true,
      ))
    )
      return;
    await request("remote_delete", { ...conn, path: entry.path });
    invalidateListings();
    setSelected((old) =>
      old.filter(
        (p) => p !== entry.path && !(entry.is_dir && p.startsWith(entry.path)),
      ),
    );
  }
  function toggle(path: string) {
    setSelected((old) =>
      old.includes(path)
        ? old.filter((p) => p !== path)
        : old.length < 1000
          ? [...old, path]
          : old,
    );
  }
  const pieces = path ? path.slice(0, -1).split("/") : [];
  const date = new Intl.DateTimeFormat(getLocale(), {
    dateStyle: "short",
    timeStyle: "short",
  });
  const actions: RowActions = {
    filterPage,
    orderPage,
    conn,
    date,
    selected: chosen,
    toggle,
    enter,
    preview: setPreview,
    locked: busy || pending,
    download: (entry) => void run(() => download([entry.path])),
    remove:
      profile.config.read_only || kind === "webdav"
        ? undefined
        : (entry) => void run(() => remove(entry)),
  };
  const selectPage = (
    <input
      type="checkbox"
      aria-label={t("选择本层本页")}
      title={t("选择本层本页")}
      disabled={data.loading || !visible.size || overflow}
      checked={!!visible.size && !additions.length}
      onChange={(e) =>
        setSelected(
          e.target.checked
            ? [...selected, ...additions]
            : selected.filter((p) => !visible.has(p)),
        )
      }
    />
  );
  const content = (
    <>
      {data.error && (
        <ErrorState error={t(data.error)} retry={() => void refresh()} />
      )}
      {data.loading ? (
        <div>
          <Loading
            label={
              data.restoring
                ? t("正在恢复第 {0} 页…", data.restoring)
                : t("正在读取远程目录…")
            }
          />
          {data.restoring > 0 && (
            <Button onClick={() => void data.refresh()}>
              {t("从第一页打开")}
            </Button>
          )}
        </div>
      ) : (
        listing && (
          <>
            {listing.skipped > 0 && (
              <p className="muted remote-note">
                {t("有 {0} 个条目无法显示。", listing.skipped)}
              </p>
            )}
            {!rows.length ? (
              <Empty
                icon={<Folder size={24} aria-hidden="true" />}
                title={t(
                  query || category !== "all"
                    ? "本页没有匹配项目"
                    : listing.next_cursor
                      ? "本页没有可显示项目"
                      : "此页为空",
                )}
              />
            ) : view === "icons" ? (
              <div className="remote-grid file-row icons table-scroll">
                <RemoteItems rows={rows} actions={actions} large />
              </div>
            ) : view === "columns" ? (
              <RemoteItems rows={rows} actions={actions} large={false} />
            ) : (
              <div className="remote-table-wrap">
                <table className="remote-table remote-selectable">
                  <colgroup>
                    <col className="remote-col-check" />
                    <col />
                    <col className="remote-col-size" />
                    <col className="remote-col-date" />
                    <col className="remote-col-actions" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">{selectPage}</th>
                      <th scope="col">{t("名称")}</th>
                      <th scope="col">{t("大小")}</th>
                      <th scope="col">{t("修改时间")}</th>
                      <th scope="col">{t("操作")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((entry) => (
                      <RemoteRow
                        key={entry.path}
                        entry={entry}
                        depth={0}
                        page={data}
                        actions={actions}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )
      )}
    </>
  );
  const pagination = (
    <div className="remote-pagination">
      <Button
        disabled={!data.hasPrevious || data.loading}
        onClick={data.previous}
      >
        {t("上一页")}
      </Button>
      <span aria-live="polite">{t("第 {0} 页", data.number)}</span>
      <Button
        disabled={!data.hasNext || data.loading || Boolean(data.error)}
        onClick={() => void data.next()}
      >
        {t("下一页")}
      </Button>
    </div>
  );
  return (
    <>
      <div className="remote-toolbar" ref={scrollRef}>
        <nav aria-label={t("远程目录")} className="remote-breadcrumbs">
          <IconButton
            label={t("上级目录")}
            disabled={!path || busy}
            onClick={() =>
              enter(
                pieces.length > 1 ? pieces.slice(0, -1).join("/") + "/" : "",
              )
            }
          >
            <ArrowLeft size={16} />
          </IconButton>
          <button
            type="button"
            onClick={() => enter("")}
            aria-current={!path ? "location" : undefined}
          >
            {t("起始目录")}
          </button>
          {pieces.map((piece, i) => (
            <span key={i}>
              <span aria-hidden="true"> / </span>
              <button
                type="button"
                title={piece}
                aria-current={i === pieces.length - 1 ? "location" : undefined}
                onClick={() => enter(pieces.slice(0, i + 1).join("/") + "/")}
              >
                {piece}
              </button>
            </span>
          ))}
          <RemotePlaces
            base={viewKey(
              "remote-files",
              profile.id,
              placeVersion,
              bucket || "",
            )}
            path={path}
            enter={enter}
            busy={busy}
            loaded={!!listing && !data.loading}
          />
        </nav>
        <div className="remote-actions">
          <IconButton
            label={t("刷新")}
            disabled={data.loading}
            onClick={() => {
              setSelected([]);
              void refresh();
            }}
          >
            <RefreshCw size={16} />
          </IconButton>
          <Button disabled={locked || pending} onClick={() => setSync(true)}>
            <ArrowLeftRight size={15} aria-hidden="true" />
            {t("同步预览")}
          </Button>
          {!profile.config.read_only && (
            <>
              <Button
                disabled={locked || pending}
                onClick={() => void run(mkdir)}
              >
                <FolderPlus size={15} aria-hidden="true" />
                {t("新建文件夹")}
              </Button>
              <Button
                disabled={locked || pending}
                onClick={() => void run(() => upload(true))}
              >
                <Folder size={15} aria-hidden="true" />
                {t("上传文件夹")}
              </Button>
              <Button
                tone="primary"
                disabled={locked || pending}
                onClick={() => void run(() => upload(false))}
              >
                <Upload size={15} aria-hidden="true" />
                {t("上传文件")}
              </Button>
            </>
          )}
        </div>
      </div>
      {transfer && (
        <div className="remote-transfer" role="status">
          <div>
            <strong>
              {t(transfer.uploadPath !== undefined ? "远程上传" : "远程下载")}
            </strong>
            <span>
              {pending
                ? job?.status === "running"
                  ? t(
                      "已处理 {0}/{1} 项 · {2}",
                      job.completed,
                      job.total || "…",
                      formatBytes(job.bytes),
                    )
                  : t("等待中")
                : outcome
                  ? t(
                      "完成 {0} 项，失败 {1} 项，未处理 {2} 项",
                      outcome.completed,
                      outcome.failed,
                      outcome.pending,
                    )
                  : job?.error
                    ? t(job.error)
                    : t(jobStatus === "cancelled" ? "已取消" : "传输完成")}
            </span>
          </div>
          {pending && (
            <progress
              aria-label={t("传输进度")}
              max={job?.total || undefined}
              value={
                job?.total ? Math.min(job.total, job.completed) : undefined
              }
            />
          )}
          {outcome?.report_id && (
            <Button onClick={() => setReport(outcome.report_id)}>
              {t("查看逐项结果")}
            </Button>
          )}
          <IconButton
            label={t(pending ? "取消任务" : "关闭")}
            onClick={() =>
              pending
                ? void request("job_cancel", { id: transfer.id }).catch((e) =>
                    app.notify(t(errorText(e)), true),
                  )
                : setTransfer(null)
            }
          >
            <X size={15} />
          </IconButton>
        </div>
      )}
      <div className="remote-list-filter">
        {switcher}
        <label className="search-input">
          <Search size={14} />
          <input
            type="search"
            aria-label={t("筛选本页")}
            placeholder={t("筛选本页")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Select
          aria-label={t("本页类型")}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="all">{t("所有类型")}</option>
          <option value="folders">{t("仅目录")}</option>
          <option value="files">{t("仅文件")}</option>
        </Select>
        <Select
          aria-label={t("本页排序")}
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="default">{t("原始顺序")}</option>
          <option value="name">{t("名称 A–Z")}</option>
          <option value="modified">{t("最近修改优先")}</option>
          <option value="size">{t("由大到小")}</option>
        </Select>
        <span className="muted">{t("本页 {0} 项", visible.size)}</span>
      </div>
      <div className="remote-selection-bar">
        {view !== "list" && selectPage}
        {(data.hasNext || data.number > 1) && pagination}
        <span>{t("已选择 {0} 项", selected.length)}</span>
        {selected.length > 0 && (
          <>
            <Button
              disabled={busy || pending}
              onClick={() => void run(() => download(selected))}
            >
              <Download size={15} aria-hidden="true" />
              {t("下载所选")}
            </Button>
            <Button onClick={() => void app.saveText(selected.join("\n"))}>
              <Copy size={14} />
              {t("复制相对路径")}
            </Button>
            <Button onClick={() => setSelected([])}>{t("清除选择")}</Button>
            <small className="muted">
              {t("包含其他页和筛选隐藏的选择。目录递归传输，同名文件保留。")}
            </small>
          </>
        )}
      </div>
      {(overflow || selected.length >= 1000) && (
        <p className="remote-note" role="status">
          {t(
            selected.length >= 1000
              ? "已达到 1,000 项选择上限。"
              : "最多选择 1,000 项，请减少勾选或缩小筛选范围。",
          )}
        </p>
      )}
      {view === "columns" ? (
        <RemoteColumns
          actions={actions}
          path={path}
          pieces={pieces}
          lastWrite={lastWrite}
          enterBucket={enterBucket}
          count={visible.size}
        >
          {content}
        </RemoteColumns>
      ) : (
        content
      )}
      <div className="directory-usage">
        {listing && (
          <DirectoryUsage
            key={scope}
            path={path}
            entries={listing.entries}
            partial={
              data.number > 1 ||
              data.hasNext ||
              listing.truncated ||
              listing.skipped > 0
            }
            conn={conn}
            supportsCapacity={kind === "sftp" || kind === "smb"}
            minio={minio}
          />
        )}
        {minio && usageVersion > 0 && (
          <MinioBucketUsage key={`${usageVersion}:${lastWrite}`} conn={conn} />
        )}
      </div>
      {preview && (
        <RemotePreview
          conn={conn}
          entry={preview}
          close={() => setPreview(null)}
          download={
            busy || pending
              ? undefined
              : () => {
                  setPreview(null);
                  void run(() => download([preview.path]));
                }
          }
        />
      )}
      {sync && (
        <SyncPreview
          profile={profile}
          bucket={bucket}
          path={path}
          choose={() => choose(true)}
          close={() => setSync(false)}
        />
      )}
      {report && (
        <TransferReport
          id={profile.id}
          bucket={bucket}
          reportId={report}
          close={() => setReport(null)}
        />
      )}
    </>
  );
}

type RowActions = ItemActions & {
  orderPage: (entries: RemoteEntry[]) => RemoteEntry[];
  filterPage: (
    entries: RemoteEntry[],
    expanded: Set<RemoteEntry>,
  ) => RemoteEntry[];
  conn: Connection;
  date: Intl.DateTimeFormat;
};

type RowProps = { entry: RemoteEntry; depth: number; actions: RowActions };

function RemoteRow({
  entry,
  depth,
  actions,
  page,
}: RowProps & {
  page: Pick<ReturnType<typeof useRemotePages>, "expanded" | "toggleExpanded">;
}) {
  const expanded = page.expanded.has(entry);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const selected = actions.selected.has(entry.path);
  return (
    <>
      <tr aria-selected={selected}>
        <td>
          <ItemCheck entry={entry} actions={actions} />
        </td>
        <td>
          <div
            className="remote-tree-name"
            style={{ paddingLeft: `min(${depth * 16}px, 40%)` }}
          >
            {entry.is_dir ? (
              <IconButton
                label={
                  expanded
                    ? t("收起 {0}", entry.name)
                    : t("展开 {0}", entry.name)
                }
                aria-expanded={expanded}
                className="remote-tree-toggle"
                onClick={() => page.toggleExpanded(entry)}
              >
                <Chevron size={15} />
              </IconButton>
            ) : (
              <span className="remote-tree-toggle" />
            )}
            <ItemButton
              entry={entry}
              open={() =>
                entry.is_dir
                  ? actions.enter(entry.path)
                  : actions.preview(entry)
              }
            />
          </div>
        </td>
        <td>{entry.size === null ? "—" : formatBytes(entry.size)}</td>
        <td>{formatModified(entry, actions.date)}</td>
        <td>
          <ItemTools entry={entry} actions={actions} />
        </td>
      </tr>
      {expanded && (
        <RemoteChildren entry={entry} depth={depth + 1} actions={actions} />
      )}
    </>
  );
}

function RemoteChildren({ entry, depth, actions }: RowProps) {
  const data = useRemotePages(actions.conn, entry.path, "tree");
  const { listing, loading, error, hasNext, hasPrevious } = data;
  const rows = actions.filterPage(listing?.entries ?? [], data.expanded);
  return (
    <>
      {(loading ||
        error ||
        !rows.length ||
        (listing?.skipped ?? 0) > 0 ||
        hasNext ||
        hasPrevious) && (
        <tr>
          <td />
          <td colSpan={4}>
            <div
              className="remote-tree-status"
              role="status"
              style={{ paddingLeft: `min(${depth * 16 + 22}px, 40%)` }}
            >
              {error ? (
                <>
                  {t(error)}
                  <Button onClick={() => void data.refresh()}>
                    {t("重新尝试")}
                  </Button>
                </>
              ) : loading ? (
                t("正在读取远程目录…")
              ) : (
                <>
                  {(hasNext || hasPrevious) && (
                    <>
                      <Button disabled={!hasPrevious} onClick={data.previous}>
                        {t("上一页")}
                      </Button>
                      <span>{t("第 {0} 页", data.number)}</span>
                      <Button
                        disabled={!hasNext}
                        onClick={() => void data.next()}
                      >
                        {t("下一页")}
                      </Button>
                    </>
                  )}
                  {listing &&
                    listing.skipped > 0 &&
                    t("有 {0} 个条目无法显示。", listing.skipped)}
                  {!rows.length &&
                    t(
                      listing?.entries.length
                        ? "本页没有匹配项目"
                        : hasNext || hasPrevious || listing?.skipped
                          ? "本页没有可显示项目"
                          : "此目录为空",
                    )}
                </>
              )}
            </div>
          </td>
        </tr>
      )}
      {!loading &&
        !error &&
        rows.map((child) => (
          <RemoteRow
            key={child.path}
            entry={child}
            depth={depth}
            page={data}
            actions={actions}
          />
        ))}
    </>
  );
}

function ColumnLabel({
  name,
  count,
  open,
}: {
  name: string;
  count: number;
  open?: () => void;
}) {
  return (
    <div className="column-label">
      {open ? (
        <button title={name} onClick={open}>
          {name}
        </button>
      ) : (
        <strong title={name}>{name}</strong>
      )}
      <span>{count}</span>
    </div>
  );
}

function RemoteColumns({
  actions,
  path,
  pieces,
  enterBucket,
  lastWrite,
  count,
  children,
}: {
  actions: RowActions;
  path: string;
  pieces: string[];
  enterBucket?: (bucket: string) => void;
  lastWrite: number;
  count: number;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const fromKeyboard = useRef(false);
  useLayoutEffect(() => {
    if (root.current) root.current.scrollLeft = root.current.scrollWidth;
    if (fromKeyboard.current) {
      root.current
        ?.querySelector<HTMLElement>(".remote-current-column")
        ?.focus({ preventScroll: true });
      fromKeyboard.current = false;
    }
  }, [path]);
  // Bound the number of readers opened by a deep bookmark. Breadcrumbs retain the full path.
  const start = Math.max(0, pieces.length - 3);
  const { conn } = actions;
  return (
    <div
      className="remote-columns"
      ref={root}
      onPointerDownCapture={() => {
        fromKeyboard.current = false;
      }}
      onKeyDownCapture={(e) => {
        fromKeyboard.current =
          (e.key === "Enter" || e.key === " ") &&
          e.target instanceof Element &&
          !!e.target.closest(".remote-entry, .column-label button");
      }}
    >
      {enterBucket && conn.bucket && pieces.length < 3 && (
        <ParentColumn
          conn={{ id: conn.id, revision: conn.revision }}
          path=""
          label={t("所有 Bucket")}
          current={conn.bucket + "/"}
          bucket
          open={(entry) => enterBucket(entry.name)}
        />
      )}
      {pieces.slice(start).map((piece, offset) => {
        const level = start + offset;
        const parent = level ? pieces.slice(0, level).join("/") + "/" : "";
        return (
          <ParentColumn
            key={parent}
            conn={conn}
            path={parent}
            label={pieces[level - 1] ?? conn.bucket ?? t("起始目录")}
            current={parent + piece + "/"}
            lastWrite={lastWrite}
            orderPage={actions.orderPage}
            jump={() => actions.enter(parent)}
            open={(entry) =>
              entry.is_dir ? actions.enter(entry.path) : actions.preview(entry)
            }
          />
        );
      })}
      <section
        className="remote-column remote-current-column table-scroll"
        key={path}
        tabIndex={-1}
        aria-label={pieces.at(-1) ?? conn.bucket ?? t("起始目录")}
      >
        <ColumnLabel
          name={pieces.at(-1) ?? conn.bucket ?? t("起始目录")}
          count={count}
        />
        {children}
      </section>
    </div>
  );
}

function ParentColumn({
  conn,
  path,
  current,
  label,
  open,
  jump,
  bucket,
  lastWrite,
  orderPage,
}: {
  conn: Connection;
  path: string;
  current: string;
  label: string;
  open: (entry: RemoteEntry) => void;
  jump?: () => void;
  bucket?: boolean;
  lastWrite?: number;
  orderPage?: RowActions["orderPage"];
}) {
  const data = useRemotePages(conn, path, "parent", lastWrite);
  const entries = data.listing?.entries ?? [];
  const column = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const parent = column.current;
    const child = parent?.querySelector<HTMLElement>('[aria-current="step"]');
    if (parent && child)
      parent.scrollTop = Math.max(0, child.offsetTop - parent.clientHeight / 2);
  }, [current, data.listing, data.loading]);
  return (
    <section className="remote-column" ref={column}>
      <ColumnLabel name={label} count={entries.length} open={jump} />
      {data.error ? (
        <ErrorState error={t(data.error)} retry={() => void data.refresh()} />
      ) : data.loading ? (
        <Loading />
      ) : (
        <>
          {(orderPage ? orderPage(entries) : entries).map((entry) => (
            <ItemButton
              key={entry.path}
              entry={entry}
              bucket={bucket}
              trail={entry.path === current}
              open={() => open(entry)}
            />
          ))}
          {!entries.length && (
            <p className="muted remote-note">{t("本页没有可显示项目")}</p>
          )}
          {(data.hasNext || data.hasPrevious) && (
            <div className="remote-pagination">
              <Button disabled={!data.hasPrevious} onClick={data.previous}>
                {t("上一页")}
              </Button>
              <span>{t("第 {0} 页", data.number)}</span>
              <Button disabled={!data.hasNext} onClick={() => void data.next()}>
                {t("下一页")}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
