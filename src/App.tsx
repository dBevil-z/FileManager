import { t, setLanguage, useLanguage } from "./i18n";
import {
  useCallback,
  useReducer,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Folder,
  Layers,
  Maximize2,
  Minus,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  Plus,
  RotateCcw,
  Search,
  Terminal,
  X,
  AlertTriangle,
  Download,
  LoaderCircle,
  Command,
  FileText,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { AppContext, type AppContextValue } from "./context";
import { request, desktop, errorText, native } from "./api";
import { useAsync } from "./hooks/useAsync";
import {
  defaultSettings,
  emptyCatalog,
  type Bootstrap,
  type Catalog,
  type Entry,
  type HistoryItem,
  type Job,
  type OperationResult,
  type Page,
  type Revision,
  type Settings,
} from "./types";
import { basename, formatBytes, isFolder, normalizePath } from "./lib/files";
import { Sidebar } from "./components/Sidebar";
import { FileBrowser, command } from "./components/FileBrowser";
import { PreviewPane, Peek } from "./components/PreviewPane";
import { FilePicker } from "./components/FilePicker";
import {
  Button,
  ErrorState,
  IconButton,
  Loading,
  Modal,
  Menu,
} from "./components/ui";
import { FileIcon } from "./components/FileIcon";
import { Breadcrumbs } from "./components/Breadcrumbs";
import { ArchiveDialog, canExtract } from "./components/ArchiveDialog";
import { ConflictDialog } from "./components/ConflictDialog";
import { Workspaces, WorkspaceEditor } from "./features/Workspaces";
import { Bookmarks, BookmarkEditor } from "./features/Bookmarks";
import { Clean, Packages, TrashPage } from "./features/Tools";
import { SystemPage } from "./features/System";
import { Agents } from "./features/Agents";
import { SettingsPage } from "./features/Settings";
import { MarkdownEditor } from "./features/Markdown";
import { Shelf } from "./features/Shelf";
import { keyString, shortcutDefaults } from "./lib/shortcuts";
import {
  PluginsPage,
  PluginRunner,
  type PluginCatalog,
} from "./features/Plugins";
import { TaskCenter } from "./features/TaskCenter";
import { DirectoryCompare } from "./features/DirectoryCompare";
import { AdvancedSearch } from "./features/AdvancedSearch";
import { Checksums } from "./features/Checksums";
import { StartupUpdatePrompt } from "./features/Updates";
import { AboutPage } from "./features/About";
import { RemoteStoragePage } from "./features/RemoteStorage";
import { LanTransfer } from "./features/LanTransfer";
import { tabsReducer, restoreTabs } from "./lib/tabs";
import { clearPreviewCache } from "./lib/previews";
import { applySkin } from "./lib/themes";
import {
  endNativeDrag,
  takeDropKind,
  dropPath,
  nativeDropTarget,
  highlightNativeDropTarget,
} from "./lib/drag";
import {
  ViewMemory,
  isPage,
  menuForPage,
  pageKey,
  persistentPage,
  rememberMenu,
  resumeMenu,
} from "./lib/view-memory";
import { ViewMemoryContext, useViewMemory } from "./hooks/useViewState";
import { useViewScroll } from "./hooks/useViewScroll";
import { migrateRepositoryUrl } from "./lib/project";
import {
  recentFolders as normalizeRecentFolders,
  visitFolder,
} from "./lib/recent-folders";
import {
  normalizeRecentVisits,
  normalizeSearchHistory,
  rememberSearch,
  type RecentVisit,
} from "./lib/search-history";

export default function App() {
  useLanguage();
  const boot = useAsync(() => request<Bootstrap>("bootstrap"), []);
  if (boot.error)
    return (
      <div className="app-start">
        <ErrorState error={boot.error} retry={() => void boot.refresh()} />
      </div>
    );
  if (!boot.data)
    return (
      <div className="app-start">
        <div className="startup-mark">
          <Folder size={35} />
        </div>
        <Loading label={t("打开 FileManager…")} />
      </div>
    );
  return <DesktopSession boot={boot.data} />;
}
function DesktopSession({ boot }: { boot: Bootstrap }) {
  const [memory] = useState(
    () =>
      new ViewMemory(
        boot.session.data?.viewState,
        boot.settings.data?.rememberNavigation !== false,
      ),
  );
  useEffect(() => () => memory.dispose(), [memory]);
  return (
    <ViewMemoryContext.Provider value={memory}>
      <Desktop boot={boot} />
    </ViewMemoryContext.Provider>
  );
}
type HistoryLocation = { page: Page; menu: Page };
function Desktop({ boot }: { boot: Bootstrap }) {
  const memory = useViewMemory();
  const standalone =
    new URLSearchParams(location.search).get("window") === "shelf";
  let initialPage: Page =
    boot.settings.data?.rememberNavigation !== false &&
    isPage(boot.session.data?.page)
      ? persistentPage(boot.session.data.page)
      : {
          type: "folder",
          path:
            boot.places.find((p) => p.id === "downloads")?.path || boot.home,
        };
  if (initialPage.type === "folder")
    initialPage = {
      ...initialPage,
      path: normalizePath(initialPage.path, boot.home),
    };
  const [page, setPage] = useState<Page>(initialPage);
  const [activeMenu, setActiveMenu] = useState<Page>(() => {
    const saved = memory.get<unknown>("menu:active");
    return menuForPage(
      initialPage,
      boot.places.map((p) => ({ type: "folder", path: p.path })),
      isPage(saved) ? saved : undefined,
    );
  });
  const pageRef = useRef(page);
  pageRef.current = page;
  const menuRef = useRef(activeMenu);
  menuRef.current = activeMenu;
  const contentRef = useRef<HTMLDivElement>(null);
  useViewScroll(
    contentRef,
    pageKey(persistentPage(page)),
    page.type !== "folder" && page.type !== "remote" && page.type !== "search",
  );
  useLayoutEffect(() => {
    rememberMenu(memory, activeMenu, page);
  }, [memory, activeMenu, page]);
  const [folderTabs, tabAction] = useReducer(tabsReducer, undefined, () => {
    const restored = restoreTabs(
      boot.session.data?.folderTabs,
      boot.session.data?.activeTab,
      initialPage.type === "folder" ? initialPage.path : boot.home,
    );
    restored.items = restored.items.map((tab) => ({
      ...tab,
      path: normalizePath(tab.path, boot.home),
    }));
    return initialPage.type === "folder"
      ? tabsReducer(restored, { type: "navigate", path: initialPage.path })
      : restored;
  });
  const [tabMenu, setTabMenu] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const tabMenuIndex = folderTabs.items.findIndex(
    (tab) => tab.id === tabMenu?.id,
  );
  const activateTab = (id: string) => {
    const tab = folderTabs.items.find((t) => t.id === id);
    if (tab)
      navigate({ type: "folder", path: tab.path }, undefined, undefined, () => {
        tabAction({ type: "activate", id });
      });
  };
  const openTab = (path: string, duplicate = false) => {
    path = normalizePath(path, boot.home);
    if (
      folderTabs.items.length >= 12 &&
      (duplicate || !folderTabs.items.some((tab) => tab.path === path))
    ) {
      notify(t("最多打开 12 个标签页"), true);
      return;
    }
    navigate({ type: "folder", path }, undefined, undefined, () => {
      tabAction({
        type: duplicate ? "duplicate" : "open",
        path,
        id: crypto.randomUUID(),
      });
    });
  };
  const reopenTab = () => {
    if (!folderTabs.closed?.length) return;
    const action = { type: "reopen" as const, id: crypto.randomUUID() };
    const next = tabsReducer(folderTabs, action);
    if (next === folderTabs) {
      notify(t("最多打开 12 个标签页"), true);
      return;
    }
    navigate(
      {
        type: "folder",
        path: next.items.find((tab) => tab.id === next.active)!.path,
      },
      undefined,
      undefined,
      () => tabAction(action),
    );
  };
  const closeTabs = (ids: string[], all = false) => {
    const action = {
      type: "close-many" as const,
      ids,
      fallback: all ? { id: crypto.randomUUID(), path: boot.home } : undefined,
    };
    const next = tabsReducer(folderTabs, action);
    if (next === folderTabs) return;
    if (next.active === folderTabs.active) tabAction(action);
    else
      navigate(
        {
          type: "folder",
          path: next.items.find((tab) => tab.id === next.active)!.path,
        },
        undefined,
        undefined,
        () => tabAction(action),
      );
  };
  const closeTab = (id: string) => closeTabs([id]);

  const lastFolder = useRef(
    initialPage.type === "folder"
      ? initialPage.path
      : folderTabs.items.find((t) => t.id === folderTabs.active)!.path,
  );
  if (page.type === "folder") lastFolder.current = page.path;
  const pluginCatalog = useAsync(
    () =>
      standalone
        ? Promise.resolve({ plugins: [] } as unknown as PluginCatalog)
        : request<PluginCatalog>("plugins_list"),
    [],
  );

  const [past, setPast] = useState<HistoryLocation[]>([]);
  const [future, setFuture] = useState<HistoryLocation[]>([]);
  const [catalog, setCatalog] = useState<Catalog>({
    ...emptyCatalog,
    ...boot.catalog.data,
  });
  const catalogRef = useRef(catalog);
  const catalogRevision = useRef(boot.catalog.revision);
  const catalogQueue = useRef(Promise.resolve());
  const [settings, setSettings] = useState<Settings>({
    ...defaultSettings,
    ...boot.settings.data,
    repositoryUrl: migrateRepositoryUrl(boot.settings.data?.repositoryUrl),
  });
  useEffect(() => setLanguage(settings.language), [settings.language]);
  const settingsRef = useRef(settings);
  const settingsRevision = useRef(boot.settings.revision);
  const settingsQueue = useRef(Promise.resolve());
  const [recentFolders, setRecentFolders] = useState(() =>
    settings.rememberRecentFolders
      ? normalizeRecentFolders(boot.session.data?.recentFolders)
      : [],
  );
  const [recentVisits, setRecentVisits] = useState(() =>
    normalizeRecentVisits(
      boot.session.data?.recentVisits,
      recentFolders,
    ).filter(
      (item) => settings.rememberRecentFolders || item.kind !== "folder",
    ),
  );
  const [searchHistory, setSearchHistory] = useState(() =>
    normalizeSearchHistory(boot.session.data?.searchHistory),
  );
  const recordVisit = useCallback((entry: RecentVisit) => {
    const time = Date.now();
    setRecentVisits((current) =>
      normalizeRecentVisits([{ ...entry, time }, ...current]),
    );
  }, []);
  const rememberFolder = useCallback(
    (path: string, displayPath?: string) => {
      if (settingsRef.current.rememberRecentFolders && !standalone) {
        setRecentFolders((current) => visitFolder(current, path));
        recordVisit({
          path,
          name: basename(displayPath || path),
          kind: "folder",
        });
      }
    },
    [settings.rememberRecentFolders, standalone, recordVisit],
  );
  const rememberOpenedFile = useCallback(
    (entry: Pick<Entry, "path" | "name" | "kind">) => {
      if (settingsRef.current.rememberRecentFiles && !standalone)
        recordVisit(entry);
    },
    [standalone, recordVisit],
  );
  useEffect(() => {
    if (!settings.rememberRecentFolders) {
      setRecentFolders([]);
      setRecentVisits((current) =>
        current.filter((item) => item.kind !== "folder"),
      );
    }
  }, [settings.rememberRecentFolders]);
  const [modal, setModal] = useState<ReactNode>(null);
  const [auxModal, setAuxModal] = useState<ReactNode>(null);
  const [toast, setToast] = useState<{
    message: string;
    error?: boolean;
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [selection, setSelection] = useState<Entry[]>([]);
  const [preview, setPreview] = useState(true);
  const [sidebar, setSidebar] = useState(true);
  const [dual, setDual] = useState(Boolean(boot.session.data?.dual));
  const [rightPath, setRightPath] = useState(
    String(boot.session.data?.rightPath || boot.home),
  );
  const [activePane, setActivePane] = useState(0);
  const [split, setSplit] = useState(Number(boot.session.data?.split || 50));
  const [peek, setPeek] = useState<{ entry: Entry; entries: Entry[] } | null>(
    null,
  );
  const refreshPeek = useCallback((entries: Entry[]) => {
    setPeek((current) => {
      if (!current) return null;
      const entry = entries.find((e) => e.path === current.entry.path);
      if (!entry || entry === current.entry) return current;
      return {
        entry,
        entries: current.entries.length === 1 ? [entry] : entries,
      };
    });
  }, []);
  const [switcher, setSwitcher] = useState(false);
  const [shelf, setShelf] = useState(false);
  const [localShelfShortcut, setLocalShelfShortcut] = useState(!native);
  useEffect(() => {
    if (!native) return;
    let active = true;
    void desktop<boolean>("shelf_shortcut_local")
      .then((local) => {
        if (active) setLocalShelfShortcut(local === true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [settings.shelfShortcut]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [showJobs, setShowJobs] = useState(false);
  const history = useAsync(
    () =>
      showJobs
        ? request<{ items: HistoryItem[] }>("history")
        : Promise.resolve({ items: [] }),
    [showJobs, refresh],
  );
  const jobsSeen = useRef(new Set<string>());
  const [git, setGit] = useState<{
    branch: string;
    count: number;
    changes: { name: string; status: string; path: string }[];
  } | null>(null);
  const [showGit, setShowGit] = useState(false);
  const notify = useCallback(
    (message: string, error = false) => setToast({ message, error }),
    [],
  );
  const refreshAll = useCallback(() => {
    clearPreviewCache();
    setRefresh((v) => v + 1);
    void pluginCatalog.refresh();
  }, [pluginCatalog.refresh]);
  const [reveal, setReveal] = useState<{
    path: string;
    parent: string;
    at: number;
  } | null>(null);
  const navigate = useCallback(
    (
      next: Page,
      revealPath?: string,
      forcedMenu?: Page,
      onNavigate?: () => void,
    ) => {
      if (next.type === "folder")
        next = { ...next, path: normalizePath(next.path, boot.home) };
      const proceed = () => {
        if (onNavigate) onNavigate();
        else if (next.type === "folder")
          tabAction({ type: "navigate", path: next.path });
        if (next.type === "folder") setActivePane(0);
        setTabMenu(null);
        const current = pageRef.current;
        const previousMenu = menuRef.current;
        rememberMenu(memory, previousMenu, current);
        const menu =
          forcedMenu ||
          menuForPage(
            next,
            [...boot.places, ...catalogRef.current.favourites].map((p) => ({
              type: "folder",
              path: p.path,
            })),
            previousMenu,
          );
        setPast((p) => [
          ...p.slice(-39),
          { page: current, menu: previousMenu },
        ]);
        pageRef.current = next;
        menuRef.current = menu;
        setActiveMenu(menu);
        setPage(next);
        setFuture([]);
        setSelection([]);
        setReveal(
          next.type === "folder" && revealPath
            ? { path: revealPath, parent: next.path, at: Date.now() }
            : null,
        );
      };
      const event = new CustomEvent("filemanager-before-navigate", {
        cancelable: true,
        detail: { next, proceed },
      });
      if (window.dispatchEvent(event)) proceed();
    },
    [memory, boot],
  );
  const switchMenu = useCallback(
    (menu: Page, reset = false) => {
      if (menu.type === "folder") {
        const target = { ...menu, path: normalizePath(menu.path, boot.home) };
        if (
          folderTabs.items.length >= 12 &&
          !folderTabs.items.some((tab) => tab.path === target.path)
        ) {
          notify(t("最多打开 12 个标签页"), true);
          return;
        }
        navigate(target, undefined, target, () => {
          tabAction({
            type: "open",
            path: target.path,
            id: crypto.randomUUID(),
          });
          setActivePane(0);
        });
        return;
      }
      navigate(reset ? menu : resumeMenu(memory, menu), undefined, menu);
    },
    [navigate, memory, boot.home, folderTabs, notify],
  );
  const updateCatalog = useCallback(
    (change: (value: Catalog) => Catalog): Promise<void> => {
      const task = catalogQueue.current
        .catch(() => {})
        .then(async () => {
          const next = change(catalogRef.current);
          const result = await request<Revision<Catalog>>("catalog_save", {
            namespace: "catalog",
            data: next,
            revision: catalogRevision.current,
          });
          catalogRef.current = next;
          catalogRevision.current = result.revision;
          setCatalog(next);
        });
      catalogQueue.current = task;
      return task.catch(async (e) => {
        const latest = await request<Revision<Catalog>>("catalog_get", {
          namespace: "catalog",
        }).catch(() => null);
        if (latest?.data) {
          catalogRevision.current = latest.revision;
          catalogRef.current = { ...emptyCatalog, ...latest.data };
          setCatalog(catalogRef.current);
        }
        notify(errorText(e), true);
        throw e;
      });
    },
    [notify],
  );
  const updateSettings = useCallback(
    (
      change: Partial<Settings> | ((value: Settings) => Partial<Settings>),
    ): Promise<void> => {
      const task = settingsQueue.current
        .catch(() => {})
        .then(async () => {
          const before = settingsRef.current;
          const next = {
            ...before,
            ...(typeof change === "function" ? change(before) : change),
          };
          if (native) await desktop("configure", { settings: next });
          const result = await request<Revision<Settings>>("catalog_save", {
            namespace: "settings",
            data: next,
            revision: settingsRevision.current,
          }).catch(async (error) => {
            if (native)
              await desktop("configure", { settings: before }).catch(() => {});
            throw error;
          });
          settingsRevision.current = result.revision;
          settingsRef.current = next;
          setSettings(next);
        });
      settingsQueue.current = task;
      return task.catch((e) => {
        notify(errorText(e), true);
        throw e;
      });
    },
    [notify],
  );
  const prompt = useCallback<AppContextValue["prompt"]>(
    (title, initial = "", hint, selectionEnd) =>
      new Promise<string | null>((resolve) =>
        setAuxModal(
          <Prompt
            title={title}
            initial={initial}
            hint={hint}
            selectionEnd={selectionEnd}
            done={(value) => {
              setAuxModal(null);
              resolve(value);
            }}
          />,
        ),
      ),
    [],
  );
  const confirm = useCallback(
    (title: string, message: string, danger = false) =>
      new Promise<boolean>((resolve) =>
        setAuxModal(
          <Modal
            title={title}
            onClose={() => {
              setAuxModal(null);
              resolve(false);
            }}
            footer={
              <>
                <Button
                  onClick={() => {
                    setAuxModal(null);
                    resolve(false);
                  }}
                >
                  {t("取消")}
                </Button>
                <Button
                  tone={danger ? "danger" : "primary"}
                  onClick={() => {
                    setAuxModal(null);
                    resolve(true);
                  }}
                >
                  {t("确认")}
                </Button>
              </>
            }
          >
            <p className="confirmation-text">{message}</p>
          </Modal>,
        ),
      ),
    [],
  );
  const pickFiles = useCallback(
    (
      options: {
        directories?: boolean;
        filesOnly?: boolean;
        multiple?: boolean;
        initial?: string;
      } = {},
    ) =>
      new Promise<string[]>((resolve) =>
        setAuxModal(
          <FilePicker
            {...options}
            done={(paths) => {
              setAuxModal(null);
              resolve(paths);
            }}
          />,
        ),
      ),
    [],
  );
  const saveText = useCallback(
    async (text: string) => {
      try {
        if (native) await desktop("clipboard_write_text", { text });
        else await navigator.clipboard.writeText(text);
        notify(t("已复制到剪贴板"));
      } catch (e) {
        notify(errorText(e), true);
      }
    },
    [notify],
  );
  const operate = useCallback(
    async (
      kind: string,
      paths: string[],
      destination?: string,
    ): Promise<OperationResult | null> => {
      if (!paths.length) return null;
      try {
        const args = { kind, paths, destination, conflict: "ask" };
        const result = await request<OperationResult>("operate_check", args);
        if (result.requires_confirmation) {
          const resolutions = await new Promise<Record<string, string> | null>(
            (resolve) =>
              setModal(
                <ConflictDialog
                  conflicts={result.conflicts || []}
                  done={(value) => {
                    setModal(null);
                    resolve(value);
                  }}
                />,
              ),
          );
          if (!resolutions) return null;
          const replacement_versions = Object.fromEntries(
            (result.conflicts ?? [])
              .filter((item) => item.replacement_version)
              .map((item) => [item.source.path, item.replacement_version]),
          );
          Object.assign(args, { resolutions, replacement_versions });
        }
        await request("job_start", { op: "operate", args });
        setShowJobs(true);
        return { count: paths.length };
      } catch (e) {
        notify(errorText(e), true);
        refreshAll();
        return null;
      }
    },
    [notify, refreshAll],
  );
  function open(entry: Entry) {
    if (isFolder(entry)) navigate({ type: "folder", path: entry.path });
    else if (entry.kind === "markdown")
      navigate({ type: "markdown", path: entry.path, from: page });
    else if (canExtract(entry))
      void request<{ parent: string }>("reveal_info", { path: entry.path })
        .then(({ parent }) => {
          setModal(
            <ArchiveDialog
              mode="browse"
              entries={[entry]}
              directory={parent}
              close={() => setModal(null)}
            />,
          );
        })
        .catch((error) => notify(errorText(error), true));
    else
      void desktop("open", { path: entry.path })
        .then(() => rememberOpenedFile(entry))
        .catch((e) => notify(errorText(e), true));
  }
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        settings.theme === "system"
          ? media.matches
            ? "dark"
            : "light"
          : settings.theme;
      applySkin(
        settings.skin,
        document.documentElement.dataset.theme as "light" | "dark",
        settings.accent,
        settings.customSkins,
      );
      document.documentElement.dataset.reduceMotion = String(
        settings.reduceMotion,
      );
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [
    settings.theme,
    settings.accent,
    settings.skin,
    settings.reduceMotion,
    settings.customSkins,
  ]);
  useEffect(() => {
    const localValue = window.setTimeout(
      () => setToast(null),
      toast?.error ? 10000 : 3500,
    );
    return () => clearTimeout(localValue);
  }, [toast]);
  useEffect(() => {
    memory.setEnabled(settings.rememberNavigation);
  }, [memory, settings.rememberNavigation]);
  const sessionQueue = useRef(Promise.resolve());
  const flushSession = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (standalone) return;
    let timer: ReturnType<typeof setTimeout>;
    let dirty = false;
    const save = () => {
      clearTimeout(timer);
      dirty = false;
      const data = {
        page: persistentPage(page),
        dual,
        rightPath,
        split,
        folderTabs: folderTabs.items,
        activeTab: folderTabs.active,
        recentFolders,
        recentVisits,
        searchHistory,
        viewState: memory.snapshot(),
      };
      sessionQueue.current = sessionQueue.current
        .catch(() => {})
        .then(() => request("catalog_save", { namespace: "session", data }))
        .then(() => {});
      void sessionQueue.current.catch(() => {
        dirty = true;
      });
    };
    const schedule = () => {
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(save, 700);
    };
    flushSession.current = () => {
      save();
      return sessionQueue.current;
    };
    // WebKit can fire both events on reload and rejects redundant requests on exit.
    const savePending = () => {
      if (dirty) save();
    };
    const visibility = () => {
      if (document.hidden) savePending();
    };
    const unsubscribe = memory.subscribe(schedule);
    // Commit route changes immediately; debounce high-frequency scroll/controls.
    save();
    window.addEventListener("pagehide", savePending);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("pagehide", savePending);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [
    page,
    dual,
    rightPath,
    split,
    standalone,
    folderTabs,
    memory,
    recentFolders,
    recentVisits,
    searchHistory,
  ]);
  useEffect(() => {
    const poll = async () => {
      if (document.hidden) return;
      try {
        const next = await request<Job[]>("jobs");
        setJobs((current) =>
          JSON.stringify(current) === JSON.stringify(next) ? current : next,
        );
        const ids = new Set(next.map((j) => j.id));
        for (const id of jobsSeen.current)
          if (!ids.has(id)) jobsSeen.current.delete(id);
        for (const job of next)
          if (
            !jobsSeen.current.has(job.id) &&
            ["done", "failed", "cancelled"].includes(job.status)
          ) {
            jobsSeen.current.add(job.id);
            if (
              [
                "search",
                "directory_usage",
                "remote_usage",
                "remote_bucket_usage",
              ].includes(job.op)
            )
              continue;
            refreshAll();
            if (job.error) notify(t(job.error), job.status === "failed");
            else if (
              (job.result as OperationResult | undefined)?.requires_confirmation
            )
              notify(t("目标出现了新的同名项目，请重试并确认"), true);
          }
      } catch {}
    };
    void poll();
    const localValue = setInterval(() => void poll(), 2000);
    return () => clearInterval(localValue);
  }, [refreshAll, notify]);
  useEffect(() => {
    if (page.type !== "folder") {
      setGit(null);
      return;
    }
    let alive = true;
    const path = activePane === 1 && dual ? rightPath : page.path;
    const refreshGit = () =>
      request<any>("git_status", { path })
        .then((v) => {
          if (alive) setGit(v.repository ? v : null);
        })
        .catch(() => {
          if (alive) setGit(null);
        });
    void refreshGit();
    let timer: number;
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail !== path) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(refreshGit, 1200);
    };
    window.addEventListener("filemanager-directory-change", changed);
    return () => {
      window.removeEventListener("filemanager-directory-change", changed);
      window.clearTimeout(timer);
      alive = false;
    };
  }, [page, refresh, activePane, rightPath, dual]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement).closest(
          'input,textarea,[contenteditable="true"],[role="menu"]',
        )
      )
        return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (document.querySelector(".modal,.peek-backdrop")) return;
      if (
        page.type === "folder" &&
        ctrl &&
        ["t", "w", "Tab"].includes(
          e.key.toLowerCase() === "tab" ? "Tab" : e.key.toLowerCase(),
        )
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key.toLowerCase() === "t") {
          if (e.shiftKey) reopenTab();
          else openTab(page.path, true);
        } else if (e.key.toLowerCase() === "w") closeTab(folderTabs.active);
        else {
          const index = folderTabs.items.findIndex(
            (t) => t.id === folderTabs.active,
          );
          activateTab(
            folderTabs.items[
              (index + (e.shiftKey ? -1 : 1) + folderTabs.items.length) %
                folderTabs.items.length
            ].id,
          );
        }
        return;
      }

      if (
        e.code === "Space" &&
        (e.target as HTMLElement).closest(
          ".tree-toggle,.tree-status button,.directory-usage button,.remote-browser button",
        )
      )
        return;
      const shortcuts = { ...shortcutDefaults, ...settings.shortcuts };
      const pressed = keyString(e);
      const action = Object.keys(shortcuts).find(
        (key) => shortcuts[key] === pressed,
      );
      if (action) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (action === "search") setSwitcher((v) => !v);
        else if (action === "dual") setDual((v) => !v);
        else if (action === "undo" && page.type !== "folder") {
          void request<{ conflicts: string[] }>("undo")
            .then(async (result) => {
              const latest = await request<Revision<Catalog>>("catalog_get");
              catalogRef.current = { ...emptyCatalog, ...latest.data };
              catalogRevision.current = latest.revision;
              setCatalog(catalogRef.current);
              refreshAll();
              notify(
                result.conflicts.length
                  ? result.conflicts.join("；")
                  : t("已撤销"),
                !!result.conflicts.length,
              );
            })
            .catch((e) => notify(errorText(e), true));
        } else command(action);
        return;
      }
      if (localShelfShortcut && pressed === settings.shelfShortcut) {
        e.preventDefault();
        if (native)
          void desktop("shelf_toggle").catch((error) =>
            notify(errorText(error), true),
          );
        else setShelf((value) => !value);
        return;
      }
      if (page.type === "folder" && dual && e.key === "Tab" && !modal) {
        e.preventDefault();
        setActivePane((v) => 1 - v);
      }
      if (
        page.type === "folder" &&
        dual &&
        (e.key === "F5" || e.key === "F6")
      ) {
        e.preventDefault();
        void operate(
          e.key === "F5" ? "copy" : "move",
          selection.map((e) => e.path),
          activePane === 0 ? rightPath : page.path,
        );
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [
    page,
    dual,
    modal,
    selection,
    activePane,
    rightPath,
    operate,
    settings.shortcuts,
    settings.shelfShortcut,
    localShelfShortcut,
    folderTabs,
  ]);
  useEffect(() => {
    if (!native) return;
    let alive = true;
    const unlisten: (() => void)[] = [];
    const reload = async () => {
      const [c, s] = await Promise.all([
        request<Revision<Catalog>>("catalog_get", { namespace: "catalog" }),
        request<Revision<Settings>>("catalog_get", { namespace: "settings" }),
      ]);
      if (!alive) return;
      if (c.revision > catalogRevision.current) {
        catalogRef.current = { ...emptyCatalog, ...c.data };
        catalogRevision.current = c.revision;
        setCatalog(catalogRef.current);
      }
      if (s.revision > settingsRevision.current) {
        settingsRef.current = {
          ...defaultSettings,
          ...s.data,
          repositoryUrl: migrateRepositoryUrl(s.data?.repositoryUrl),
        };
        settingsRevision.current = s.revision;
        setSettings(settingsRef.current);
      }
      refreshAll();
    };
    const route = async (value: any) => {
      if (!value || standalone) return;
      if (value.path && value.select) {
        setActivePane(0);
        navigate({ type: "folder", path: value.path }, value.select);
      } else if (value.path) {
        const entry = await request<Entry>("file_info", { path: value.path });
        if (isFolder(entry)) navigate({ type: "folder", path: entry.path });
        else if (entry.kind === "markdown")
          navigate({ type: "markdown", path: entry.path });
        else {
          await desktop("open", { path: entry.path });
          rememberOpenedFile(entry);
        }
      } else if (value.page) navigate(value.page);
      else if (value.action === "new-workspace")
        setModal(<WorkspaceEditor close={() => setModal(null)} />);
      else if (value.action === "bookmark")
        setModal(
          <BookmarkEditor
            initialUrl={value.url}
            close={() => setModal(null)}
          />,
        );
    };
    void (async () => {
      const listeners = await Promise.all([
        listen<any>("filemanager-route", (e) => {
          void desktop("initial_route");
          void route(e.payload).catch((e) => notify(errorText(e), true));
        }),
        listen("filemanager-data-changed", () => {
          void reload().catch(() => {});
        }),
        listen<string>("filemanager-files-changed", ({ payload }) =>
          window.dispatchEvent(
            new CustomEvent("filemanager-directory-change", {
              detail: payload,
            }),
          ),
        ),
        listen<boolean>("filemanager-drag-ended", ({ payload }) => {
          endNativeDrag(payload);
        }),
      ]);
      if (alive) unlisten.push(...listeners);
      else listeners.forEach((f) => f());
      if (!standalone && alive) {
        await route(await desktop("initial_route"));
        const warnings = await desktop<string[]>("startup_warnings");
        if (warnings.length && alive) notify(warnings.join("；"), true);
      }
    })().catch((e) => notify(errorText(e), true));
    return () => {
      alive = false;
      unlisten.forEach((f) => f());
    };
  }, [navigate, refreshAll, notify, standalone, rememberOpenedFile]);
  useEffect(() => {
    if (!native || standalone) return;
    let off: (() => void) | undefined;
    let alive = true;
    void getCurrentWindow()
      .scaleFactor()
      .then((scale) =>
        getCurrentWindow().onDragDropEvent((event) => {
          if (event.payload.type === "leave" || modal || auxModal) {
            if (event.payload.type === "drop") endNativeDrag(true);
            else highlightNativeDropTarget(null);
            return;
          }
          const target = nativeDropTarget(event.payload.position, scale);
          if (event.payload.type !== "drop") {
            highlightNativeDropTarget(
              target?.closest<HTMLElement>("[data-path][data-drop-path]") ??
                null,
            );
            return;
          }
          highlightNativeDropTarget(null);
          const kind = takeDropKind(event.payload.paths);
          if (page.type === "folder") {
            const destination = dropPath(target);
            if (!destination) return;
            void operate(kind, event.payload.paths, destination);
          } else if (target) {
            const transfer = new DataTransfer();
            transfer.setData(
              "application/x-filemanager-paths",
              JSON.stringify(event.payload.paths),
            );
            target.dispatchEvent(
              new DragEvent("drop", {
                bubbles: true,
                cancelable: true,
                dataTransfer: transfer,
              }),
            );
          }
        }),
      )
      .then((fn) => {
        if (alive) off = fn;
        else fn();
      });
    return () => {
      alive = false;
      off?.();
      highlightNativeDropTarget(null);
    };
  }, [page, operate, standalone, modal, auxModal]);
  useEffect(() => {
    if (!native || standalone) return;
    void desktop("watch_directories", {
      paths:
        page.type === "folder"
          ? dual
            ? [page.path, rightPath]
            : [page.path]
          : [],
    }).catch(() => {});
  }, [page, dual, rightPath, standalone]);
  const context: AppContextValue = {
    boot,
    catalog,
    settings,
    page,
    activeMenu,
    switchMenu,
    resetViewMemory: () => {
      memory.clear();
      notify(t("已重置浏览位置，下次进入菜单时生效"));
    },
    recentFolders,
    rememberFolder,
    rememberOpenedFile,
    forgetRecentFolder: (path) => {
      setRecentFolders((current) => current.filter((item) => item !== path));
      setRecentVisits((current) =>
        current.filter((item) => item.path !== path || item.kind !== "folder"),
      );
    },
    clearRecentFolders: () => {
      setRecentFolders([]);
      setRecentVisits((current) =>
        current.filter((item) => item.kind !== "folder"),
      );
    },
    recentVisits,
    forgetVisit: (path) => {
      setRecentVisits((current) =>
        current.filter((item) => item.path !== path),
      );
      setRecentFolders((current) => current.filter((item) => item !== path));
    },
    clearVisits: () => {
      setRecentVisits([]);
      setRecentFolders([]);
    },
    searchHistory,
    rememberSearch: (filters, scope) => {
      if (!standalone && settingsRef.current.rememberSearchHistory)
        setSearchHistory((current) => rememberSearch(current, filters, scope));
    },
    forgetSearch: (index) =>
      setSearchHistory((current) => current.filter((_, at) => at !== index)),
    clearSearchHistory: () => setSearchHistory([]),
    restartApp: async (reason) => {
      const latestJobs = await request<Job[]>("jobs");
      if (
        latestJobs.some(
          (job) => job.status === "running" || job.status === "queued",
        )
      )
        throw new Error(t("请先等待后台任务完成，再重启。"));
      const restart = async () => {
        await Promise.all([settingsQueue.current, catalogQueue.current]);
        await flushSession.current();
        await desktop(
          reason === "graphics" ? "graphics_restart" : "update_restart",
        );
      };
      const proceed = () =>
        void restart().catch((e) => notify(errorText(e), true));
      const event = new CustomEvent("filemanager-before-navigate", {
        cancelable: true,
        detail: { next: pageRef.current, proceed },
      });
      if (window.dispatchEvent(event)) {
        await restart();
      }
    },
    plugins: pluginCatalog.data?.plugins || [],
    jobs,
    runPlugin: (id, selected, directory) => {
      const plugin = pluginCatalog.data?.plugins.find(
        (p) => p.manifest.id === id && p.enabled,
      );
      if (!plugin) {
        notify(t("插件未安装或已停用"), true);
        return;
      }
      if (plugin.manifest.host_tool === "lan-transfer") {
        setModal(
          <LanTransfer
            plugin={id}
            directory={
              directory ||
              (page.type === "folder" && activePane === 1 && dual
                ? rightPath
                : lastFolder.current)
            }
            selection={
              selected ||
              (page.type === "folder"
                ? selection.map((entry) => entry.path)
                : [])
            }
            close={() => setModal(null)}
          />,
        );
        return;
      }
      setModal(
        <PluginRunner
          plugin={plugin}
          directory={
            directory ||
            (page.type === "folder" && activePane === 1 && dual
              ? rightPath
              : lastFolder.current)
          }
          selection={
            selected ||
            (page.type === "folder" ? selection.map((e) => e.path) : [])
          }
          close={() => setModal(null)}
        />,
      );
    },
    captureLayout: () => ({
      tabs: folderTabs.items.map((item) => item.path),
      active: folderTabs.items.findIndex(
        (item) => item.id === folderTabs.active,
      ),
      rightPath: dual ? rightPath : null,
      split,
    }),
    restoreLayout: async (layout) => {
      const paths = [
        ...layout.tabs.slice(0, 12),
        ...(layout.rightPath ? [layout.rightPath] : []),
      ];
      const directories = await Promise.all(
        paths.map((path) =>
          request<Entry>("file_info", { path })
            .then(isFolder)
            .catch(() => false),
        ),
      );
      const items = layout.tabs.slice(0, 12).flatMap((path, index) =>
        directories[index]
          ? [
              {
                id: "workspace-" + index,
                path: normalizePath(path, boot.home),
              },
            ]
          : [],
      );
      if (!items.length) {
        notify(t("布局中的目录均不可用"), true);
        return;
      }
      const active =
        items.find((item) => item.id === "workspace-" + layout.active) ||
        items[0];
      tabAction({ type: "restore", state: { items, active: active.id } });
      const restoreRight = Boolean(layout.rightPath && directories.at(-1));
      setDual(restoreRight);
      if (layout.rightPath && restoreRight) setRightPath(layout.rightPath);
      setSplit(Math.max(25, Math.min(75, layout.split || 50)));
      setActivePane(0);
      navigate({ type: "folder", path: active.path });
      if (directories.some((directory) => !directory))
        notify(t("已跳过布局中不可用的目录"), true);
    },
    revealFile: async (path) => {
      const info = await request<{ parent: string; entry: Entry }>(
        "reveal_info",
        { path },
      );
      setActivePane(0);
      navigate({ type: "folder", path: info.parent }, info.entry.path);
    },
    openTab,
    navigate,
    updateCatalog,
    updateSettings,
    notify,
    prompt,
    confirm,
    pickFiles,
    showModal: setModal,
    refresh,
    refreshAll,
    open,
    peek: (entry, entries = [entry]) => setPeek({ entry, entries }),
    operate,
    saveText,
  };
  const title =
    page.type === "folder"
      ? basename(activePane === 1 && dual ? rightPath : page.path)
      : page.type === "workspace"
        ? catalog.workspaces.find((w) => w.id === page.id)?.name ||
          t("工作空间")
        : page.type === "bookmarks"
          ? catalog.collections.find((c) => c.id === page.id)?.name ||
            (page.favourites ? t("收藏书签") : t("书签"))
          : {
              search: t("高级搜索"),
              tasks: t("任务中心"),
              checksums: t("校验清单核对"),
              clean: t("智能清理"),
              packages: t("软件包"),
              plugins: t("插件中心"),
              remote: t("远程存储"),
              about: t("关于 FileManager"),
              agents: "AI Agents",
              system: t("关于本机"),
              settings: t("设置"),
              trash: t("回收站"),
              markdown: basename(page.type === "markdown" ? page.path : ""),
            }[page.type];
  const running = jobs.filter(
    (j) => j.status === "running" || j.status === "queued",
  );
  if (new URLSearchParams(location.search).get("window") === "shelf")
    return (
      <AppContext.Provider value={context}>
        <Shelf close={() => void getCurrentWindow().hide()} standalone />
        {modal}
        {auxModal}
        {toast && (
          <div className={`toast ${toast.error ? "error" : ""}`}>
            {toast.message}
          </div>
        )}
      </AppContext.Provider>
    );
  return (
    <AppContext.Provider value={context}>
      <div className={`app-shell ${!sidebar ? "sidebar-hidden" : ""}`}>
        {sidebar && (
          <Sidebar
            quickSearch={() => setSwitcher(true)}
            createWorkspace={() =>
              setModal(<WorkspaceEditor close={() => setModal(null)} />)
            }
          />
        )}
        <main className="main-shell">
          <header className="app-toolbar" data-tauri-drag-region>
            <IconButton
              label={sidebar ? t("收起侧栏") : t("显示侧栏")}
              onClick={() => setSidebar((v) => !v)}
            >
              {sidebar ? (
                <PanelLeftClose size={16} />
              ) : (
                <PanelLeftOpen size={16} />
              )}
            </IconButton>
            <div className="history-buttons">
              <IconButton
                label={t("后退")}
                disabled={!past.length}
                onClick={() => {
                  const previous = past.at(-1);
                  if (previous) {
                    const proceed = () => {
                      setFuture((v) => [{ page, menu: activeMenu }, ...v]);
                      setPast((v) => v.slice(0, -1));
                      if (previous.page.type === "folder")
                        tabAction({
                          type: "navigate",
                          path: previous.page.path,
                        });
                      setPage(previous.page);
                      setActiveMenu(previous.menu);
                      pageRef.current = previous.page;
                      menuRef.current = previous.menu;
                      setSelection([]);
                    };
                    if (
                      window.dispatchEvent(
                        new CustomEvent("filemanager-before-navigate", {
                          cancelable: true,
                          detail: { next: previous.page, proceed },
                        }),
                      )
                    )
                      proceed();
                  }
                }}
              >
                <ChevronLeft size={18} />
              </IconButton>
              <IconButton
                label={t("前进")}
                disabled={!future.length}
                onClick={() => {
                  if (future[0]) {
                    const next = future[0];
                    const proceed = () => {
                      setPast((v) => [...v, { page, menu: activeMenu }]);
                      if (next.page.type === "folder")
                        tabAction({ type: "navigate", path: next.page.path });
                      setPage(next.page);
                      setActiveMenu(next.menu);
                      pageRef.current = next.page;
                      menuRef.current = next.menu;
                      setSelection([]);
                      setFuture((v) => v.slice(1));
                    };
                    if (
                      window.dispatchEvent(
                        new CustomEvent("filemanager-before-navigate", {
                          cancelable: true,
                          detail: { next: next.page, proceed },
                        }),
                      )
                    )
                      proceed();
                  }
                }}
              >
                <ChevronRight size={18} />
              </IconButton>
            </div>
            {page.type === "folder" ? (
              <Breadcrumbs
                path={dual && activePane === 1 ? rightPath : page.path}
                onNavigate={(path) => {
                  if (dual && activePane === 1) setRightPath(path);
                  else navigate({ type: "folder", path });
                }}
              />
            ) : (
              <h1>{title}</h1>
            )}
            {page.type === "folder" && git && (
              <button
                className="git-status"
                title={t("Git 状态，只读")}
                onClick={() => setShowGit((v) => !v)}
              >
                <span>⑂</span>
                {git.branch}
                <b>{git.count}</b>
              </button>
            )}
            <div className="flex-1" />
            {page.type === "folder" && (
              <>
                <IconButton
                  label={t("打开终端")}
                  onClick={() =>
                    void desktop("terminal", {
                      path: activePane === 1 && dual ? rightPath : page.path,
                      app: settings.terminal,
                    }).catch((e) => notify(String(e), true))
                  }
                >
                  <Terminal size={16} />
                </IconButton>
                {dual && (
                  <IconButton
                    label={t("比较双栏目录")}
                    onClick={() => {
                      setModal(
                        <DirectoryCompare
                          left={page.path}
                          right={rightPath}
                          close={() => setModal(null)}
                        />,
                      );
                    }}
                  >
                    <ArrowLeftRight size={17} />
                  </IconButton>
                )}
                <IconButton
                  label={`${t("切换双栏")} (${settings.shortcuts.dual || shortcutDefaults.dual})`}
                  active={dual}
                  onClick={() => setDual((v) => !v)}
                >
                  <PanelTop size={16} className="rotate-90" />
                </IconButton>
                {dual && (
                  <IconButton
                    label={t("交换左右目录")}
                    onClick={() => {
                      const left = page.path;
                      navigate({ type: "folder", path: rightPath });
                      setRightPath(left);
                    }}
                  >
                    <ArrowLeftRight size={16} />
                  </IconButton>
                )}
              </>
            )}
            <IconButton
              label="Drop Shelf (Ctrl Alt Space)"
              active={shelf}
              onClick={() => {
                if (native) void desktop("shelf_toggle");
                else setShelf((v) => !v);
              }}
            >
              <Layers size={17} />
            </IconButton>
            <IconButton
              label={t("撤销 (Ctrl Z)")}
              onClick={async () => {
                try {
                  const r = await request<{
                    conflicts: string[];
                    count: number;
                    message?: string;
                  }>("undo");
                  const c = await request<Revision<Catalog>>("catalog_get", {
                    namespace: "catalog",
                  });
                  if (c.data) {
                    catalogRef.current = { ...emptyCatalog, ...c.data };
                    catalogRevision.current = c.revision;
                    setCatalog(catalogRef.current);
                  }
                  refreshAll();
                  notify(
                    r.conflicts.length
                      ? r.conflicts.join("；")
                      : r.message || t("已撤销 {0} 项", r.count),
                    !!r.conflicts.length,
                  );
                } catch (e) {
                  notify(errorText(e), true);
                }
              }}
            >
              <RotateCcw size={16} />
            </IconButton>
            <IconButton
              label={t("快速切换 (Ctrl K)")}
              onClick={() => setSwitcher(true)}
            >
              <Search size={17} />
            </IconButton>
            {native && (
              <div className="window-controls">
                <IconButton
                  label={t("最小化")}
                  onClick={() => void getCurrentWindow().minimize()}
                >
                  <Minus size={14} />
                </IconButton>
                <IconButton
                  label={t("最大化")}
                  onClick={() => void getCurrentWindow().toggleMaximize()}
                >
                  <Maximize2 size={12} />
                </IconButton>
                <IconButton
                  label={t("关闭窗口")}
                  onClick={() => void getCurrentWindow().close()}
                >
                  <X size={15} />
                </IconButton>
              </div>
            )}
          </header>
          {page.type === "folder" && (
            <div
              className="folder-tabs"
              role="tablist"
              aria-label={t("目录标签页")}
            >
              <IconButton
                label={t("恢复关闭的标签页 (Ctrl Shift T)")}
                disabled={!folderTabs.closed?.length}
                onClick={reopenTab}
              >
                <RotateCcw size={13} />
              </IconButton>
              {folderTabs.items.map((tab) => (
                <div
                  key={tab.id}
                  className={`folder-tab ${folderTabs.active === tab.id ? "active" : ""}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setTabMenu({ id: tab.id, x: e.clientX, y: e.clientY });
                  }}
                >
                  <button
                    role="tab"
                    aria-selected={folderTabs.active === tab.id}
                    title={tab.path}
                    onClick={() => activateTab(tab.id)}
                    onKeyDown={(e) => {
                      if (
                        e.key === "ContextMenu" ||
                        (e.shiftKey && e.key === "F10")
                      ) {
                        e.preventDefault();
                        const box = e.currentTarget.getBoundingClientRect();
                        setTabMenu({ id: tab.id, x: box.left, y: box.bottom });
                        return;
                      }
                      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                        e.preventDefault();
                        const index = folderTabs.items.findIndex(
                          (t) => t.id === tab.id,
                        );
                        activateTab(
                          folderTabs.items[
                            (index +
                              (e.key === "ArrowRight" ? 1 : -1) +
                              folderTabs.items.length) %
                              folderTabs.items.length
                          ].id,
                        );
                      }
                    }}
                  >
                    <Folder size={13} />
                    <span>{basename(tab.path) || "/"}</span>
                  </button>
                  <IconButton
                    label={t("关闭标签页 {0}", basename(tab.path))}
                    disabled={folderTabs.items.length === 1}
                    onClick={() => closeTab(tab.id)}
                  >
                    <X size={11} />
                  </IconButton>
                </div>
              ))}
              <IconButton
                label={t("新标签页 (Ctrl T)")}
                onClick={() => openTab(page.path, true)}
              >
                <Plus size={15} />
              </IconButton>
            </div>
          )}
          {tabMenu && tabMenuIndex >= 0 && (
            <Menu
              x={tabMenu.x}
              y={tabMenu.y}
              autoFocus
              close={() => setTabMenu(null)}
              items={[
                {
                  label: t("关闭标签页"),
                  disabled: folderTabs.items.length === 1,
                  action: () => closeTab(tabMenu.id),
                },
                {
                  label: t("关闭其他标签页"),
                  disabled: folderTabs.items.length === 1,
                  action: () =>
                    closeTabs(
                      folderTabs.items
                        .filter((tab) => tab.id !== tabMenu.id)
                        .map((tab) => tab.id),
                    ),
                },
                {
                  label: t("关闭左侧标签页"),
                  disabled: tabMenuIndex === 0,
                  action: () =>
                    closeTabs(
                      folderTabs.items
                        .slice(0, tabMenuIndex)
                        .map((tab) => tab.id),
                    ),
                },
                {
                  label: t("关闭右侧标签页"),
                  disabled: tabMenuIndex === folderTabs.items.length - 1,
                  action: () =>
                    closeTabs(
                      folderTabs.items
                        .slice(tabMenuIndex + 1)
                        .map((tab) => tab.id),
                    ),
                },
                {
                  label: t("关闭所有标签页"),
                  action: () =>
                    closeTabs(
                      folderTabs.items.map((tab) => tab.id),
                      true,
                    ),
                },
              ]}
            />
          )}
          <div className="main-content" ref={contentRef}>
            {page.type === "folder" ? (
              <>
                <div className="browsers">
                  <div
                    style={{ width: dual ? `${split}%` : "100%" }}
                    className="left-browser"
                  >
                    <FileBrowser
                      path={page.path}
                      memoryKey={folderTabs.active + ":left"}
                      onNavigate={(path) => navigate({ type: "folder", path })}
                      active={activePane === 0 || !dual}
                      onActivate={() => setActivePane(0)}
                      onSelect={setSelection}
                      onListing={peek ? refreshPeek : undefined}
                      reveal={reveal?.parent === page.path ? reveal : null}
                      showPreview={preview}
                      togglePreview={() => setPreview((v) => !v)}
                    />
                  </div>
                  {dual && (
                    <>
                      <div
                        className="pane-divider"
                        role="separator"
                        aria-label={t("调整双栏宽度")}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          const parent =
                            e.currentTarget.parentElement!.getBoundingClientRect();
                          const move = (e: PointerEvent) =>
                            setSplit(
                              Math.min(
                                75,
                                Math.max(
                                  25,
                                  ((e.clientX - parent.left) / parent.width) *
                                    100,
                                ),
                              ),
                            );
                          const up = () => {
                            window.removeEventListener("pointermove", move);
                            window.removeEventListener("pointerup", up);
                          };
                          window.addEventListener("pointermove", move);
                          window.addEventListener("pointerup", up);
                        }}
                      />
                      <div className="right-browser">
                        <FileBrowser
                          path={rightPath}
                          memoryKey="right"
                          onNavigate={setRightPath}
                          active={activePane === 1}
                          onActivate={() => setActivePane(1)}
                          onSelect={setSelection}
                          onListing={peek ? refreshPeek : undefined}
                          showPreview={preview}
                          togglePreview={() => setPreview((v) => !v)}
                        />
                      </div>
                    </>
                  )}
                </div>
                {preview && (
                  <PreviewPane
                    entry={selection[0]}
                    close={() => setPreview(false)}
                  />
                )}
              </>
            ) : page.type === "search" ? (
              <AdvancedSearch
                key={pageKey(page)}
                id={page.id}
                initialQuery={page.query}
                initialWorkspace={page.workspace}
                initialFolder={page.folder}
                folder={lastFolder.current}
              />
            ) : page.type === "tasks" ? (
              <TaskCenter />
            ) : page.type === "checksums" ? (
              <Checksums />
            ) : page.type === "workspace" ? (
              <Workspaces id={page.id} />
            ) : page.type === "bookmarks" ? (
              <Bookmarks key={pageKey(page)} page={page} />
            ) : page.type === "clean" ? (
              <Clean
                key={`${page.scope ?? ""}:${page.category ?? ""}`}
                scope={page.scope}
                initialCategory={page.category}
              />
            ) : page.type === "packages" ? (
              <Packages />
            ) : page.type === "plugins" ? (
              <PluginsPage />
            ) : page.type === "remote" ? (
              <RemoteStoragePage />
            ) : page.type === "about" ? (
              <AboutPage />
            ) : page.type === "agents" ? (
              <Agents />
            ) : page.type === "system" ? (
              <SystemPage />
            ) : page.type === "settings" ? (
              <SettingsPage />
            ) : page.type === "trash" ? (
              <TrashPage />
            ) : (
              <MarkdownEditor
                key={page.path}
                path={page.path}
                back={
                  page.from || {
                    type: "folder",
                    path: page.path.slice(0, page.path.lastIndexOf("/")),
                  }
                }
              />
            )}
          </div>
          <footer className="app-status">
            <span className="status-dot" />
            <span>{t(page.type === "remote" ? "远程存储" : "本地文件")}</span>
            <span className="status-divider" />
            <span>FileManager {boot.version}</span>
            <div className="flex-1" />
            <button onClick={() => setShowJobs((v) => !v)}>
              {running.length ? (
                <LoaderCircle size={12} className="spin" />
              ) : (
                <Check size={12} />
              )}
              {running.length
                ? t("{0} 个任务", running.length)
                : t("所有操作已同步")}
            </button>
            {page.type === "folder" && dual && (
              <span className="status-tip">{t("F5 复制 · F6 移动")}</span>
            )}
          </footer>
        </main>
        {showJobs && (
          <div className="jobs-popover">
            <header>
              <strong>{t("文件操作")}</strong>
              <Button
                onClick={() => {
                  setShowJobs(false);
                  switchMenu({ type: "tasks" });
                }}
              >
                {t("任务中心")}
              </Button>
              <IconButton
                label={t("关闭任务")}
                onClick={() => setShowJobs(false)}
              >
                <X size={14} />
              </IconButton>
            </header>
            {jobs.length ? (
              jobs
                .slice(-8)
                .reverse()
                .map((job) => (
                  <div className="job-item" key={job.id}>
                    <div>
                      <strong>
                        {(
                          {
                            operate: t("文件操作"),
                            archive_compress: t("压缩文件"),
                            archive_extract: t("解压文件"),
                            clean_scan: t("扫描存储"),
                            tidy_apply: t("整理文件"),
                            packages: t("读取软件包"),
                            remote_upload: t("远程上传"),
                            remote_download: t("远程下载"),
                            remote_transfer: t("批量远程传输"),
                            remote_sync_preview: t("目录同步预览"),
                          } as Record<string, string>
                        )[job.op] || t("后台任务")}
                      </strong>
                      <span>
                        {
                          {
                            queued: t("等待中"),
                            running: t("进行中"),
                            done: t("已完成"),
                            failed: t("失败"),
                            cancelled: t("已取消"),
                          }[job.status]
                        }
                      </span>
                      {["running", "queued"].includes(job.status) && (
                        <IconButton
                          label={t("取消任务")}
                          onClick={() =>
                            void request("job_cancel", { id: job.id })
                          }
                        >
                          <X size={13} />
                        </IconButton>
                      )}
                    </div>
                    <p>
                      {(job.error ? t(job.error) : job.current) ||
                        t("等待操作…")}
                      {job.status === "running" && job.bytes > 0
                        ? ` · ${formatBytes(job.bytes)}`
                        : ""}
                    </p>
                    {job.status === "running" && (
                      <div className="job-progress">
                        <i
                          style={{
                            width: job.total
                              ? `${(job.completed / job.total) * 100}%`
                              : "40%",
                          }}
                        />
                      </div>
                    )}
                  </div>
                ))
            ) : (
              <p className="muted">{t("暂无后台任务")}</p>
            )}
            {history.data?.items.some((item) =>
              ["running", "partial", "deferred"].includes(item.status),
            ) && (
              <div className="jobs-recovery">
                <strong>{t("待恢复的操作")}</strong>
                {history.data.items
                  .filter((item) =>
                    ["running", "partial", "deferred"].includes(item.status),
                  )
                  .map((item) => (
                    <div className="job-item" key={item.id}>
                      <p>
                        {t(item.label)} ·{" "}
                        {new Date(item.created).toLocaleString()}
                      </p>
                      <div>
                        <Button
                          disabled={running.length > 0}
                          onClick={async () => {
                            try {
                              const result = await request<{
                                conflicts: string[];
                              }>("undo", { id: item.id });
                              notify(
                                result.conflicts.join("；") || t("已撤销"),
                                result.conflicts.length > 0,
                              );
                              refreshAll();
                            } catch (e) {
                              notify(errorText(e), true);
                            }
                          }}
                        >
                          {t("恢复")}
                        </Button>
                        {item.status === "partial" && (
                          <Button
                            onClick={async () => {
                              try {
                                await request("defer_undo", { id: item.id });
                                refreshAll();
                              } catch (e) {
                                notify(errorText(e), true);
                              }
                            }}
                          >
                            {t("暂缓并保留记录")}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
        {showGit && git && (
          <div className="git-popover">
            <header>
              <strong>{git.branch}</strong>
              <IconButton
                label={t("关闭 Git 状态")}
                onClick={() => setShowGit(false)}
              >
                <X size={14} />
              </IconButton>
            </header>
            {git.changes.length ? (
              git.changes.map((c) => (
                <button
                  key={c.path}
                  onClick={() => {
                    setShowGit(false);
                    navigate(
                      {
                        type: "folder",
                        path: c.path.slice(0, c.path.lastIndexOf("/")),
                      },
                      c.path,
                    );
                  }}
                >
                  <code>{c.status}</code>
                  <span>{c.name}</span>
                </button>
              ))
            ) : (
              <p className="muted">{t("工作目录干净")}</p>
            )}
          </div>
        )}
        {shelf && <Shelf close={() => setShelf(false)} />}
        {switcher && (
          <QuickSwitcher
            close={() => setSwitcher(false)}
            folder={
              page.type === "folder"
                ? dual && activePane === 1
                  ? rightPath
                  : page.path
                : undefined
            }
          />
        )}
        <StartupUpdatePrompt
          paused={!!(modal || auxModal || peek || switcher || shelf)}
        />
        {modal}
        {auxModal}
        {peek && (
          <Peek
            {...peek}
            close={() => setPeek(null)}
            change={(entry) => setPeek((p) => p && { ...p, entry })}
          />
        )}
        {toast && (
          <div role="status" className={`toast ${toast.error ? "error" : ""}`}>
            {toast.error ? <AlertTriangle size={16} /> : <Check size={16} />}
            <span>{toast.message}</span>
            <IconButton label={t("关闭提示")} onClick={() => setToast(null)}>
              <X size={13} />
            </IconButton>
          </div>
        )}
      </div>
    </AppContext.Provider>
  );
}
function Prompt({
  title,
  initial,
  hint,
  selectionEnd,
  done,
}: {
  title: string;
  initial: string;
  hint?: string;
  selectionEnd?: number;
  done: (v: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (selectionEnd !== undefined)
      field.current?.setSelectionRange(0, selectionEnd);
  }, [selectionEnd]);
  return (
    <Modal
      title={title}
      onClose={() => done(null)}
      footer={
        <>
          <Button onClick={() => done(null)}>{t("取消")}</Button>
          <Button
            tone="primary"
            disabled={!value.trim()}
            onClick={() => done(value)}
          >
            {t("确认")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) done(value);
        }}
      >
        <input
          ref={field}
          className="prompt-input"
          autoFocus
          value={value}
          onFocus={
            selectionEnd === undefined ? (e) => e.target.select() : undefined
          }
          onChange={(e) => setValue(e.target.value)}
        />
        {hint && <p className="muted">{hint}</p>}
      </form>
    </Modal>
  );
}
function QuickSwitcher({
  close,
  folder,
}: {
  close: () => void;
  folder?: string;
}) {
  const { navigate, catalog, boot, page, open, recentFolders } =
    useContextApp();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Entry[]>([]);
  useEffect(() => {
    let alive = true;
    if (query.length < 2) {
      setSearch([]);
      return;
    }
    const localValue = setTimeout(
      () =>
        void request<{ entries: Entry[] }>("search", {
          query,
          roots:
            page.type === "workspace"
              ? catalog.workspaces.find((w) => w.id === page.id)?.paths || []
              : [folder || boot.home],
          limit: 40,
        })
          .then((v) => {
            if (alive) setSearch(v.entries);
          })
          .catch(() => {}),
      300,
    );
    return () => {
      alive = false;
      clearTimeout(localValue);
    };
  }, [query, folder, boot.home, page, catalog.workspaces]);
  const q = query.toLowerCase();
  return (
    <Modal title={t("快速切换")} onClose={close}>
      <div className="switcher-search">
        <Search size={18} />
        <input
          autoFocus
          placeholder={t("搜索位置、工作空间、书签或文件…")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <kbd>Esc</kbd>
      </div>
      <div className="switcher-results">
        {recentFolders
          .filter(
            (path) =>
              path.toLowerCase().includes(q) &&
              !boot.places.some((place) => place.path === path),
          )
          .slice(0, 8)
          .map((path) => (
            <button
              key={path}
              onClick={() => {
                close();
                navigate({ type: "folder", path });
              }}
            >
              <Folder size={17} />
              <span>{basename(path) || "/"}</span>
              <small>
                {t("最近访问目录")} · {path}
              </small>
            </button>
          ))}
        <button
          onClick={() => {
            close();
            navigate({
              type: "search",
              query: query.trim() || undefined,
              folder,
              workspace:
                page.type === "workspace" && page.id !== "all"
                  ? page.id
                  : undefined,
            });
          }}
        >
          <Search size={17} />
          <span>{t("高级搜索")}</span>
        </button>
        {boot.places
          .filter((p) => p.name.toLowerCase().includes(q))
          .map((p) => (
            <button
              key={p.id}
              onClick={() => {
                close();
                navigate({ type: "folder", path: p.path });
              }}
            >
              <Folder size={17} />
              <span>{t(p.name)}</span>
              <small>{p.path}</small>
            </button>
          ))}
        {catalog.workspaces
          .filter((w) => w.name.toLowerCase().includes(q))
          .map((w) => (
            <button
              key={w.id}
              onClick={() => {
                close();
                navigate({ type: "workspace", id: w.id });
              }}
            >
              <Layers size={17} />
              <span>{w.name}</span>
              <small>{t("工作空间")}</small>
            </button>
          ))}
        {catalog.bookmarks
          .filter((b) => `${b.title} ${b.url}`.toLowerCase().includes(q))
          .slice(0, 15)
          .map((b) => (
            <button
              key={b.id}
              onClick={() => {
                close();
                void desktop("open_url", { url: b.url });
              }}
            >
              <ArrowLeftRight size={17} />
              <span>{b.title}</span>
              <small>{b.site}</small>
            </button>
          ))}
        {search.map((e) => (
          <button
            key={e.path}
            onClick={() => {
              close();
              open(e);
            }}
          >
            <FileIcon entry={e} />
            <span>{e.name}</span>
            <small>{e.path}</small>
          </button>
        ))}
      </div>
    </Modal>
  );
}
import { useApp as useContextApp } from "./context";
