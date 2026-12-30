import {
  useEffect,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  Copy,
  FolderOpen,
  Layers,
  Link2,
  MoreHorizontal,
  PanelsTopLeft,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useViewState } from "../hooks/useViewState";
import { viewKey } from "../lib/view-memory";
import { getLocale, t } from "../i18n";
import { useApp } from "../context";
import { request, desktop, errorText } from "../api";
import { useAsync } from "../hooks/useAsync";
import { useSearch } from "../hooks/useSearch";
import type { Bookmark, Catalog, Entry, Workspace } from "../types";
import {
  basename,
  displayPath,
  formatBytes,
  isFolder,
  shortDate,
} from "../lib/files";
import { webAddress } from "../lib/web-address";
import { webDropPaths } from "../lib/drag";
import { FileIcon, GlassFolder } from "../components/FileIcon";
import {
  Button,
  Empty,
  ErrorState,
  Field,
  IconButton,
  Loading,
  Menu,
  Modal,
  Select,
} from "../components/ui";
import { DevSearch, matchTerms } from "./DevTools";
import "../styles/workspaces.css";
const colors = [
  "#9c7fea",
  "#7d9be4",
  "#6ebaa9",
  "#dbb56e",
  "#d88ba8",
  "#a3a8b7",
];
function bookmarkText(b: Bookmark) {
  return [b.title, b.site, b.url, b.description, ...b.tags].join(" ");
}
function menuPoint(e: MouseEvent<HTMLElement>) {
  e.preventDefault();
  const box = e.currentTarget.getBoundingClientRect();
  return { x: e.clientX || box.left, y: e.clientY || box.bottom };
}

function searchUses(catalog: Catalog, id: string) {
  return catalog.searches.some((s) => s.scope.workspace === id);
}
function useWorkspaceActions() {
  const app = useApp();
  function edit(workspace?: Workspace) {
    app.showModal(
      <WorkspaceEditor
        workspace={workspace}
        close={() => app.showModal(null)}
      />,
    );
  }
  function update(id: string, change: (w: Workspace) => Partial<Workspace>) {
    return app
      .updateCatalog((v) => ({
        ...v,
        workspaces: v.workspaces.map((w) =>
          w.id === id ? { ...w, ...change(w) } : w,
        ),
      }))
      .catch(() => {});
  }
  function add(w: Workspace, paths: string[]) {
    if (!paths.some((p) => !w.paths.includes(p))) return;
    void update(w.id, (current) => ({
      paths: [...new Set([...current.paths, ...paths])],
    }));
  }
  function launch(w: Workspace) {
    if (!w.layout || !app.restoreLayout) return;
    void app
      .restoreLayout(w.layout)
      .catch((e) => app.notify(errorText(e), true));
  }
  return { edit, update, add, launch };
}

function WorkspaceSky() {
  return (
    <svg className="ws-sky" viewBox="0 0 440 150" aria-hidden="true">
      <path
        fill="#908bf0"
        opacity=".2"
        d="M0 150 76 89 144 123 233 55 320 105 391 53 440 94V150Z"
      />
      <path
        fill="#272765"
        opacity=".68"
        d="M31 150 129 113 185 128 272 91 336 120 440 68V150Z"
      />
      <g
        transform="rotate(-13 243 80)"
        fill="none"
        stroke="#c9d2ff"
        strokeOpacity=".45"
      >
        <ellipse cx="243" cy="80" rx="170" ry="38" strokeDasharray="4 5" />
        <circle cx="363" cy="53" r="4" fill="#ffdea0" />
        <circle cx="117" cy="105" r="6" fill="#9ce7ed" />
      </g>
      <path d="M231 73 284 45 343 70 287 103Z" fill="#6f78db" />
      <path
        d="M157 94 237 55 327 92 245 136Z"
        fill="#383e94"
        stroke="#adbaff"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d="M157 81 237 42 327 79 245 123Z"
        fill="#7c7ae9"
        stroke="#c0c6ff"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M157 68 237 29 327 66 245 110Z"
        fill="#cecaff"
        stroke="#e4eaff"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path fill="#7778ce" d="m186 68 52-26 23 10-52 27z" />
      <path fill="#a6fbef" d="m219 83 52-26 23 10-51 27z" />
      <path fill="#ffe195" d="M220 46 251 8 284 42 252 61Z" />
      <path fill="#ef975a" d="m251 8 1 53 32-19z" />
      <path fill="#fff7ca" d="m234 29 17-21 16 17-12 3-4-5-8 9z" />
      <path
        d="M143 18v14m-7-7h14M353 85v18m-9-9h18M391 15v10m-5-5h10"
        stroke="#ffe9aa"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Workspaces({ id }: { id: string }) {
  const app = useApp();
  const { edit, update, add, launch } = useWorkspaceActions();
  const [query, setQuery] = useViewState("workspaces:list:query", "");
  const [archived, setArchived] = useViewState(
    "workspaces:list:archived",
    false,
  );
  const [view, setView] = useViewState("workspaces:list:view", "cards");
  const [sort, setSort] = useViewState("workspaces:list:sort", "default");
  const [popup, setPopup] = useState<{
    x: number;
    y: number;
    id: string;
  } | null>(null);
  const { workspaces, bookmarks } = app.catalog;
  const workspace = workspaces.find((w) => w.id === id);
  if (id !== "all" && workspace)
    return <WorkspaceDetail key={workspace.id} workspace={workspace} />;
  const selected = workspaces.find((w) => w.id === popup?.id);
  const active = workspaces.filter((w) => !w.archived);
  const members = new Map(bookmarks.map((b) => [b.id, bookmarkText(b)]));
  const group = archived ? workspaces.filter((w) => w.archived) : active;
  const list = group.filter(
    (w) =>
      !query ||
      matchTerms(
        query,
        [
          w.name,
          w.description,
          ...w.paths.map((p) => displayPath(p, "")),
          ...w.links.map((l) => members.get(l)),
          ...(w.layout?.tabs || []),
          w.layout?.rightPath,
        ].join(" "),
      ),
  );
  if (sort === "name")
    list.sort((a, b) =>
      a.name.localeCompare(b.name, getLocale(), { numeric: true }),
    );
  if (sort === "items")
    list.sort(
      (a, b) =>
        b.paths.length + b.links.length - a.paths.length - a.links.length,
    );
  if (sort === "layout")
    list.sort((a, b) => Number(!!b.layout) - Number(!!a.layout));
  return (
    <div className="workspaces-page">
      <header className="ws-hero">
        <div>
          <strong>{group.length}</strong>
          {archived ? t("已归档") : t("工作空间")}
        </div>
        <div>
          <strong>{group.reduce((n, w) => n + w.paths.length, 0)}</strong>
          {t("关联位置")}
        </div>
        <div>
          <strong>{group.filter((w) => w.layout).length}</strong>
          {t("已保存布局")}
        </div>
        <WorkspaceSky />
      </header>
      <div className="page-tabs ws-tabs">
        <button
          className={!archived ? "active" : ""}
          onClick={() => setArchived(false)}
        >
          {t("所有工作空间")}
          <span>{active.length}</span>
        </button>
        <button
          className={archived ? "active" : ""}
          onClick={() => setArchived(true)}
        >
          {t("已归档")}
          <span>{workspaces.length - active.length}</span>
        </button>
        <div className="flex-1" />
        <Button tone="primary" onClick={() => edit()}>
          <Plus size={14} />
          {t("新建工作空间")}
        </Button>
      </div>
      <div className="ws-toolbar">
        <DevSearch
          value={query}
          change={setQuery}
          label={t("搜索空间、路径或关联书签")}
        />
        <Select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          aria-label={t("工作空间排序")}
        >
          <option value="default">{t("默认顺序")}</option>
          <option value="name">{t("名称")}</option>
          <option value="items">{t("项目数")}</option>
          <option value="layout">{t("布局优先")}</option>
        </Select>
        <Select
          value={view}
          onChange={(e) => setView(e.target.value)}
          aria-label={t("工作空间视图")}
        >
          <option value="cards">{t("卡片")}</option>
          <option value="tiles">{t("小卡片")}</option>
          <option value="list">{t("列表")}</option>
        </Select>
      </div>
      <div className="feature-page ws-scroll">
        {!list.length ? (
          <Empty
            icon={archived ? <Archive /> : <Layers />}
            title={
              query
                ? t("没有找到工作空间")
                : archived
                  ? t("还没有归档空间")
                  : t("创建第一个工作空间")
            }
          >
            {query ? (
              <Button onClick={() => setQuery("")}>{t("清除搜索")}</Button>
            ) : archived ? (
              <Button onClick={() => setArchived(false)}>
                {t("所有工作空间")}
              </Button>
            ) : (
              <>
                <p>{t("添加文件、文件夹和链接，它们会保留在原来的位置。")}</p>
                <Button onClick={() => edit()}>{t("新建工作空间")}</Button>
              </>
            )}
          </Empty>
        ) : (
          <div className={"ws-grid ws-" + view}>
            {list.map((w) => {
              const open = (e: MouseEvent<HTMLElement>) =>
                setPopup({ ...menuPoint(e), id: w.id });
              return (
                <article
                  className="ws-project"
                  key={w.id}
                  style={{ "--ws": w.color } as CSSProperties}
                  onContextMenu={open}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    add(w, webDropPaths(e));
                  }}
                >
                  <button
                    className="workspace-cover"
                    title={w.name}
                    onClick={() =>
                      app.navigate({ type: "workspace", id: w.id })
                    }
                  >
                    <GlassFolder name={w.name} color={w.color} symbol="work" />
                    <span>
                      <strong>{w.name}</strong>
                      <small>
                        {w.description ||
                          w.paths
                            .slice(0, 2)
                            .map((p) => basename(displayPath(p, "")))
                            .join(" · ") ||
                          t("工作空间")}
                      </small>
                    </span>
                  </button>
                  <IconButton
                    className="ws-options"
                    label={t("{0} 的选项", w.name)}
                    onClick={open}
                  >
                    <MoreHorizontal size={16} />
                  </IconButton>
                  <footer>
                    <FolderOpen size={14} />
                    {w.paths.length}
                    <span>{t(" 个位置")}</span>
                    <Link2 size={14} />
                    {w.links.length}
                    <span>{t(" 个链接")}</span>
                    {w.layout && app.restoreLayout ? (
                      <button
                        onClick={() => launch(w)}
                        title={w.layout.tabs.join("\n")}
                        aria-label={t("打开项目布局") + " · " + w.name}
                      >
                        <PanelsTopLeft size={14} />
                        {t("打开布局")}
                      </button>
                    ) : (
                      <IconButton
                        label={t("添加项目") + " · " + w.name}
                        onClick={async () =>
                          add(w, await app.pickFiles({ multiple: true }))
                        }
                      >
                        <Plus size={15} />
                      </IconButton>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </div>
      {popup && selected && (
        <Menu
          {...popup}
          close={() => setPopup(null)}
          items={[
            { label: t("编辑工作空间…"), action: () => edit(selected) },
            {
              label: t("复制全部路径"),
              icon: <Copy size={14} />,
              disabled: !selected.paths.length,
              action: () => void app.saveText(selected.paths.join("\n")),
            },
            {
              label: selected.archived ? t("恢复工作空间") : t("归档工作空间"),
              icon: <Archive size={14} />,
              action: () =>
                void update(selected.id, () => ({
                  archived: !selected.archived,
                })),
            },
            { separator: true, label: "" },
            {
              label: t("移除工作空间"),
              icon: <Trash2 size={14} />,
              danger: true,
              action: async () => {
                const inUse = t(
                  "有智能文件夹使用此空间。请先更改搜索范围，或改为归档工作空间。",
                );
                if (searchUses(app.catalog, selected.id))
                  return app.notify(inUse, true);
                if (
                  await app.confirm(
                    t("移除工作空间？"),
                    selected.name +
                      "\n" +
                      t(
                        "此操作只移除工作空间中的引用，实际文件仍在原来的位置。",
                      ),
                    true,
                  )
                )
                  await app
                    .updateCatalog((v) => {
                      if (searchUses(v, selected.id)) throw new Error(inUse);
                      return {
                        ...v,
                        workspaces: v.workspaces.filter(
                          (w) => w.id !== selected.id,
                        ),
                      };
                    })
                    .catch(() => {});
              },
            },
          ]}
        />
      )}
    </div>
  );
}
export function WorkspaceEditor({
  workspace,
  close,
}: {
  workspace?: Workspace;
  close: () => void;
}) {
  const app = useApp();
  const [name, setName] = useState(workspace?.name || "");
  const [description, setDescription] = useState(workspace?.description || "");
  const [color, setColor] = useState(workspace?.color || colors[0]);
  const [paths, setPaths] = useState<string[]>(workspace?.paths || []);
  const [links, setLinks] = useState<string[]>(workspace?.links || []);
  const [capture, setCapture] = useState(false);
  const [linkQuery, setLinkQuery] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const w: Workspace = {
        ...workspace,
        id: workspace?.id || crypto.randomUUID(),
        name: name.trim(),
        description,
        color,
        paths,
        links,
        pinned: workspace?.pinned.filter((path) => paths.includes(path)) || [],
        ...(capture && app.captureLayout
          ? { layout: app.captureLayout() }
          : {}),
      };
      await app.updateCatalog((v) => {
        if (
          workspace &&
          JSON.stringify(v.workspaces.find((x) => x.id === w.id)) !==
            JSON.stringify(workspace)
        )
          throw new Error(t("空间内容已变更，请重新打开编辑器。"));
        const valid = {
          ...w,
          links: w.links.filter((id) => v.bookmarks.some((b) => b.id === id)),
        };
        return {
          ...v,
          workspaces: workspace
            ? v.workspaces.map((x) => (x.id === w.id ? valid : x))
            : [...v.workspaces, valid],
        };
      });
      close();
      app.navigate({ type: "workspace", id: w.id });
    } catch {
      // updateCatalog already displays the save error. Keep the editor open.
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      icon={<Layers size={16} />}
      title={workspace ? t("编辑工作空间") : t("新建工作空间")}
      className="ws-editor"
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button
            tone="primary"
            disabled={!name.trim() || busy}
            onClick={() => void save()}
          >
            {workspace ? t("保存") : t("创建工作空间")}
          </Button>
        </>
      }
    >
      <Field label={t("名称")}>
        <input
          autoFocus
          placeholder={t("例如：产品设计、旅行、个人项目")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label={t("描述")}>
        <textarea
          rows={2}
          placeholder={t("关于这个空间…")}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      <Field label={t("颜色")}>
        <div className="color-options">
          {colors.map((c) => (
            <button
              key={c}
              style={{ backgroundColor: c }}
              className={color === c ? "selected" : ""}
              aria-label={c}
              onClick={() => setColor(c)}
            />
          ))}
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </div>
      </Field>
      <Field
        label={t("位置 · {0}", paths.length)}
        hint={t("文件仍保存在原来的位置，工作空间仅保存引用。")}
      >
        <div className="selection-strip">
          {paths.map((p) => (
            <button
              key={p}
              title={displayPath(p, "")}
              aria-label={t("移除引用") + " " + p}
              onClick={() => setPaths((v) => v.filter((x) => x !== p))}
            >
              {basename(displayPath(p, ""))} ×
            </button>
          ))}
        </div>
        <div className="ws-add">
          <Button
            onClick={async () => {
              const chosen = await app.pickFiles({ multiple: true });
              setPaths((v) => [...new Set([...v, ...chosen])]);
            }}
          >
            <Plus size={13} />
            {t("添加文件与文件夹")}
          </Button>
          {app.captureLayout && (
            <Button
              onClick={() => {
                const layout = app.captureLayout!();
                setPaths((v) => [
                  ...new Set([
                    ...v,
                    ...layout.tabs,
                    ...(layout.rightPath ? [layout.rightPath] : []),
                  ]),
                ]);
              }}
            >
              <PanelsTopLeft size={13} />
              {t("添加已打开的目录")}
            </Button>
          )}
        </div>
      </Field>
      {!workspace && app.captureLayout && (
        <label className="check-label">
          <input
            type="checkbox"
            checked={capture}
            onChange={(e) => setCapture(e.target.checked)}
          />
          {t("同时保存当前标签和双栏布局")}
        </label>
      )}
      {app.catalog.bookmarks.length > 0 && (
        <Field label={t("关联书签")}>
          <DevSearch
            value={linkQuery}
            change={setLinkQuery}
            label={t("搜索关联书签")}
          />
          <div className="ws-bookmarks">
            {app.catalog.bookmarks
              .filter((b) => matchTerms(linkQuery, bookmarkText(b)))
              .map((b) => (
                <label className="check-label" key={b.id}>
                  <input
                    type="checkbox"
                    checked={links.includes(b.id)}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setLinks((v) =>
                        checked ? [...v, b.id] : v.filter((x) => x !== b.id),
                      );
                    }}
                  />
                  <span title={b.url}>{b.title}</span>
                </label>
              ))}
          </div>
        </Field>
      )}
    </Modal>
  );
}

function WorkspaceDetail({ workspace: w }: { workspace: Workspace }) {
  const app = useApp();
  const { edit, add, launch, update } = useWorkspaceActions();
  const [tab, setTab] = useViewState(viewKey("workspace", w.id, "tab"), "all");
  const [view, setView] = useViewState(
    viewKey("workspace", w.id, "view"),
    w.view || "cards",
  );
  const [query, setQuery] = useViewState(
    viewKey("workspace", w.id, "query"),
    "",
  );
  const [recursive, setRecursive] = useViewState(
    viewKey("workspace", w.id, "recursive"),
    false,
  );
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    path: string;
  } | null>(null);
  const pathKey = w.paths.join("\0");
  const entries = useAsync(
    async (signal) => {
      const values: PromiseSettledResult<Entry>[] = [];
      for (let i = 0; i < w.paths.length && !signal.aborted; i += 4) {
        const paths = w.paths.slice(i, i + 4);
        values.push(
          ...(await Promise.allSettled(
            paths.map((path) => request<Entry>("file_info", { path })),
          )),
        );
      }
      return values.map((v, i) => ({
        path: w.paths[i],
        entry: v.status === "fulfilled" ? v.value : null,
        error: v.status === "rejected" ? errorText(v.reason) : "",
      }));
    },
    [pathKey, app.refresh],
  );
  const links = app.catalog.bookmarks.filter((b) => w.links.includes(b.id));
  const matching = links.filter((b) => matchTerms(query, bookmarkText(b)));
  const missing = entries.data?.filter((row) => !row.entry) || [];
  const deep =
    recursive &&
    query.trim().length > 1 &&
    w.paths.length > 0 &&
    tab !== "links" &&
    tab !== "missing";
  const search = useSearch();
  const [waiting, setWaiting] = useState(deep);
  useEffect(() => {
    search.reset();
    setWaiting(deep);
    if (!deep) return;
    const timer = setTimeout(() => {
      setWaiting(false);
      void search.run({
        query: query.trim(),
        roots: w.paths,
        limit: 300,
        ephemeral: true,
      });
    }, 300);
    return () => {
      clearTimeout(timer);
      search.cancel();
    };
  }, [
    deep,
    query,
    pathKey,
    app.refresh,
    search.cancel,
    search.reset,
    search.run,
  ]);
  const rows = deep
    ? (search.result?.entries ?? []).map((entry) => ({
        entry,
        path: entry.path,
        error: "",
      }))
    : entries.data || [];
  const filtered = rows.filter(({ path, entry }) => {
    if (
      !deep &&
      !matchTerms(query, [entry?.name, displayPath(path, "")].join(" "))
    )
      return false;
    switch (tab) {
      case "missing":
        return !entry;
      case "folders":
        return entry && isFolder(entry);
      case "image":
        return entry?.kind === "image";
      case "pdf":
        return (
          entry &&
          [
            "pdf",
            "document",
            "text",
            "spreadsheet",
            "presentation",
            "markdown",
          ].includes(entry.kind)
        );
      default:
        return true;
    }
  });
  if (tab === "recent")
    filtered.sort(
      (a, b) => (b.entry?.modified || 0) - (a.entry?.modified || 0),
    );
  const save = (change: (current: Workspace) => Partial<Workspace>) =>
    update(w.id, change);
  async function addItems() {
    add(w, await app.pickFiles({ multiple: true }));
  }
  function checkLayout(current: Workspace | undefined) {
    if (!current || JSON.stringify(current.layout) !== JSON.stringify(w.layout))
      throw new Error(t("工作空间或布局已变更，请刷新后重试。"));
  }
  async function saveLayout() {
    if (
      !app.captureLayout ||
      (w.layout && !(await app.confirm(t("替换项目布局"), w.name)))
    )
      return;
    const layout = app.captureLayout();
    try {
      await app.updateCatalog((v) => {
        checkLayout(v.workspaces.find((x) => x.id === w.id));
        return {
          ...v,
          workspaces: v.workspaces.map((x) =>
            x.id === w.id ? { ...x, layout } : x,
          ),
        };
      });
      app.notify(t("项目布局已保存"));
    } catch {
      /* Catalog reports the error. */
    }
  }
  async function relink(path: string) {
    const inLayout =
      w.layout?.tabs.includes(path) || w.layout?.rightPath === path;
    const [to] = await app.pickFiles({
      multiple: false,
      directories: inLayout,
    });
    if (!to || to === path) return;
    const replace = (p: string) => (p === path ? to : p);
    await save((current) => {
      checkLayout(current);
      const layout = current.layout;
      return {
        paths: [...new Set(current.paths.map(replace))],
        pinned: [...new Set(current.pinned.map(replace))],
        ...(inLayout && layout
          ? {
              layout: {
                ...layout,
                tabs: layout.tabs.map(replace),
                rightPath: layout.rightPath === path ? to : layout.rightPath,
              },
            }
          : {}),
      };
    });
  }
  const tabs = [
    ["all", t("全部项目")],
    ["folders", t("文件夹")],
    ["image", t("图像")],
    ["pdf", t("文档")],
    ["recent", t("最近变化")],
    ["links", t("链接")],
    ...(missing.length || tab === "missing" ? [["missing", t("失联")]] : []),
  ];
  const menuPath = menu?.path || "";
  const member = w.paths.includes(menuPath);
  const pinned = w.pinned.includes(menuPath);
  const entry = filtered.find((v) => v.path === menuPath)?.entry;
  const showLinks = tab === "links";
  const loading = deep
    ? waiting || (search.busy && !filtered.length)
    : entries.loading;
  const available = filtered.flatMap((v) => (v.entry ? [v.entry] : []));
  return (
    <div
      className="workspaces-page ws-detail"
      style={{ "--ws": w.color } as CSSProperties}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        add(w, webDropPaths(e));
      }}
    >
      <div className="ws-toolbar ws-actions">
        <Button onClick={() => app.navigate({ type: "workspace", id: "all" })}>
          <ArrowLeft size={14} />
          {t("工作空间")}
        </Button>
        <span className="flex-1" />
        {app.captureLayout && (
          <Button onClick={() => void saveLayout()}>
            <PanelsTopLeft size={14} />
            {t("保存当前布局")}
          </Button>
        )}
        {w.layout && app.restoreLayout && (
          <Button
            tone="primary"
            title={w.layout.tabs.join("\n")}
            onClick={() => launch(w)}
          >
            {t("打开项目布局")}
          </Button>
        )}
        <IconButton label={t("编辑工作空间")} onClick={() => edit(w)}>
          <MoreHorizontal size={18} />
        </IconButton>
      </div>
      <section className="workspace-detail-cover">
        <GlassFolder name={w.name} color={w.color} symbol="work" />
        <div className="ws-title">
          <h2 title={w.name}>{w.name}</h2>
          {w.description && <p title={w.description}>{w.description}</p>}
          <small>
            {w.archived && t("已归档") + " · "}
            {t("{0} 个位置 · {1} 个链接", w.paths.length, links.length)}
            {w.layout &&
              " · " +
                t("{0} 个标签", w.layout.tabs.length) +
                (w.layout.rightPath ? " · " + t("双栏") : "")}
          </small>
        </div>
        <Button onClick={() => void addItems()}>
          <Plus size={13} />
          {t("添加项目")}
        </Button>
      </section>
      <div className="page-tabs ws-tabs">
        {tabs.map(([value, label]) => (
          <button
            key={value}
            className={tab === value ? "active" : ""}
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
          >
            {label}
            {value === "missing" && <span>{missing.length}</span>}
            {value === "links" && <span>{links.length}</span>}
          </button>
        ))}
      </div>
      <div className="ws-toolbar">
        <DevSearch
          value={query}
          change={setQuery}
          label={showLinks ? t("搜索关联书签") : t("搜索空间内的文件…")}
        />
        {showLinks ? (
          <Button onClick={() => edit(w)}>{t("选择书签")}</Button>
        ) : (
          <>
            {tab !== "missing" && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={recursive}
                  onChange={(e) => setRecursive(e.target.checked)}
                />
                {t("跨目录")}
              </label>
            )}
            {deep && search.busy ? (
              <Button
                onClick={() => {
                  search.cancel();
                  setRecursive(false);
                }}
              >
                {t("停止搜索")}
              </Button>
            ) : (
              <IconButton label={t("刷新")} onClick={app.refreshAll}>
                <RefreshCw size={14} />
              </IconButton>
            )}
            <Select
              aria-label={t("项目视图")}
              value={view}
              onChange={(e) => {
                const next = e.target.value as typeof view;
                setView(next);
                void save(() => ({ view: next }));
              }}
            >
              <option value="cards">{t("卡片")}</option>
              <option value="tiles">{t("小图标")}</option>
              <option value="list">{t("列表")}</option>
            </Select>
            <IconButton
              label={t("在高级搜索中打开")}
              disabled={!w.paths.length}
              onClick={() =>
                app.navigate({
                  type: "search",
                  workspace: w.id,
                  query: query.trim(),
                })
              }
            >
              <Search size={16} />
            </IconButton>
          </>
        )}
      </div>
      <div className="feature-page ws-scroll">
        {tab === "all" && !query && w.pinned.length > 0 && (
          <div className="ws-pins">
            {w.pinned.slice(0, 6).map((path) => {
              const e = entries.data?.find((x) => x.path === path)?.entry;
              return (
                <button
                  key={path}
                  title={displayPath(path, "")}
                  disabled={!e}
                  onClick={() => e && app.open(e)}
                >
                  <Pin size={12} />
                  <span>{e?.name || basename(displayPath(path, ""))}</span>
                </button>
              );
            })}
          </div>
        )}
        {showLinks ? (
          matching.length ? (
            <div className="ws-links">
              {matching.map((b) => {
                const url = webAddress(b.url);
                return (
                  <article key={b.id}>
                    <button
                      disabled={!url}
                      onClick={() =>
                        url &&
                        void desktop("open_url", { url: url.href }).catch((e) =>
                          app.notify(errorText(e), true),
                        )
                      }
                    >
                      <Link2 size={16} />
                      <span>
                        <strong>{b.title}</strong>
                        <small title={url?.href}>
                          {url?.href || t("链接无效")}
                        </small>
                      </span>
                      <ArrowUpRight size={14} />
                    </button>
                    <IconButton
                      label={t("复制链接")}
                      disabled={!url}
                      onClick={() => url && void app.saveText(b.url)}
                    >
                      <Copy size={14} />
                    </IconButton>
                  </article>
                );
              })}
            </div>
          ) : (
            <Empty
              icon={<Link2 />}
              title={query ? t("没有找到书签") : t("还没有关联链接")}
            >
              {query ? (
                <Button onClick={() => setQuery("")}>{t("清除搜索")}</Button>
              ) : (
                <Button onClick={() => edit(w)}>{t("选择书签")}</Button>
              )}
            </Empty>
          )
        ) : deep && search.error ? (
          <ErrorState error={search.error} retry={app.refreshAll} />
        ) : loading ? (
          <Loading />
        ) : deep && (!search.result || search.result.cancelled) ? (
          <Empty icon={<Search />} title={t("搜索已停止")}>
            <Button onClick={app.refreshAll}>{t("重新尝试")}</Button>
          </Empty>
        ) : !filtered.length ? (
          <Empty
            icon={<Layers size={22} />}
            title={
              query || tab !== "all"
                ? t("没有匹配的项目")
                : t("为这件事留一个空间")
            }
          >
            {query || tab !== "all" ? (
              <Button
                onClick={() => {
                  setQuery("");
                  setTab("all");
                }}
              >
                {t("重置筛选")}
              </Button>
            ) : (
              <>
                <p>{t("添加文件、文件夹和链接，它们会保留在原来的位置。")}</p>
                <Button onClick={() => void addItems()}>{t("添加项目")}</Button>
              </>
            )}
          </Empty>
        ) : (
          <div className={"ws-items ws-" + view}>
            {filtered.map(({ path, entry, error }) => {
              const open = (e: MouseEvent<HTMLElement>) =>
                setMenu({ ...menuPoint(e), path });
              return (
                <article key={path} onContextMenu={open}>
                  {entry ? (
                    <button
                      className="ws-preview"
                      title={t("快速预览")}
                      aria-label={t("快速预览") + " " + entry.name}
                      onClick={() => app.peek(entry, available)}
                    >
                      <FileIcon entry={entry} thumbnail={view !== "list"} />
                    </button>
                  ) : (
                    <div className="ws-preview">
                      <FolderOpen size={25} />
                    </div>
                  )}
                  <button
                    className="ws-item-name"
                    disabled={!entry}
                    title={displayPath(path, "")}
                    onClick={() => entry && app.open(entry)}
                  >
                    <strong>
                      {entry?.name || basename(displayPath(path, ""))}
                    </strong>
                    {entry ? (
                      <small>
                        {tab === "recent"
                          ? shortDate(entry.modified)
                          : displayPath(path, app.boot.home, true)}
                      </small>
                    ) : (
                      <small title={error} className="danger-text">
                        {t("原位置已失联")}
                      </small>
                    )}
                  </button>
                  {!entry ? (
                    <Button onClick={() => void relink(path)}>
                      {t("重新定位")}
                    </Button>
                  ) : (
                    view === "list" && <small>{formatBytes(entry.size)}</small>
                  )}
                  <IconButton
                    className="ws-options"
                    label={t("项目选项")}
                    onClick={open}
                  >
                    <MoreHorizontal size={15} />
                  </IconButton>
                </article>
              );
            })}
          </div>
        )}
        {deep && (search.result?.truncated || !!search.result?.skipped) && (
          <p className="muted">
            {search.result?.reason === "result_limit"
              ? t("搜索结果较多，仅显示前 300 项。")
              : t("只完成了部分搜索")}
          </p>
        )}
      </div>
      {menu && (
        <Menu
          {...menu}
          close={() => setMenu(null)}
          items={[
            {
              label: t("复制路径"),
              icon: <Copy size={14} />,
              action: () => void app.saveText(menuPath),
            },
            {
              label: t("在文件夹中显示"),
              icon: <FolderOpen size={14} />,
              disabled: !entry || !app.revealFile,
              action: () =>
                void app
                  .revealFile?.(menuPath)
                  .catch((e) => app.notify(errorText(e), true)),
            },
            {
              label: pinned ? t("取消固定") : t("固定到顶部"),
              icon: <Pin size={14} />,
              disabled: !pinned && (!entry || w.pinned.length >= 6),
              action: () =>
                void save((current) =>
                  pinned
                    ? { pinned: current.pinned.filter((p) => p !== menuPath) }
                    : current.pinned.length >= 6
                      ? {}
                      : {
                          paths: [...new Set([...current.paths, menuPath])],
                          pinned: [...new Set([...current.pinned, menuPath])],
                        },
                ),
            },
            {
              label: t("加入全局快速访问"),
              icon: <Star size={14} />,
              disabled: !entry || app.catalog.quickAccess.includes(menuPath),
              action: () =>
                void app
                  .updateCatalog((v) => ({
                    ...v,
                    quickAccess: [...new Set([...v.quickAccess, menuPath])],
                  }))
                  .catch(() => {}),
            },
            member
              ? {
                  label: t("移除引用"),
                  icon: <X size={14} />,
                  action: () =>
                    void save((current) => ({
                      paths: current.paths.filter((p) => p !== menuPath),
                      pinned: current.pinned.filter((p) => p !== menuPath),
                    })),
                }
              : {
                  label: t("添加到工作空间"),
                  icon: <Plus size={14} />,
                  action: () => add(w, [menuPath]),
                },
          ]}
        />
      )}
    </div>
  );
}
