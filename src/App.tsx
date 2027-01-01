import { getLocale, t, setLanguage, useLanguage } from "./i18n";
import {
  lazy,
  Suspense,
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
  CircleHelp,
  TextCursorInput,
  Download,
  LoaderCircle,
  Command,
  FileText,
  GitBranch,
  Wifi,
  Activity,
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
  type LanTask,
  type OperationResult,
  type Page,
  type Revision,
  type Settings,
} from "./types";
import {
  basename,
  isFolder,
  normalizePath,
  displayPath,
  undoMessage,
  type UndoResult,
} from "./lib/files";
import { QuickSwitcher } from "./components/QuickSwitcher";
import { Sidebar } from "./components/Sidebar";
import { FileBrowser, command } from "./components/FileBrowser";
import { FilePicker } from "./components/FilePicker";
import {
  Button,
  ErrorState,
  IconButton,
  Loading,
  Modal,
  Menu,
} from "./components/ui";
import { PathBar } from "./components/PathBar";
import { ArchiveDialog, canExtract } from "./components/ArchiveDialog";
import { ConflictDialog } from "./components/ConflictDialog";
import { Workspaces, WorkspaceEditor } from "./features/Workspaces";
import { Bookmarks, BookmarkEditor } from "./features/Bookmarks";
import { Shelf } from "./features/Shelf";
import { keyString, shortcutDefaults } from "./lib/shortcuts";
import { applyFileTagChanges } from "./lib/file-tags";
import {
  PluginsPage,
  InstallReview,
  type PluginManifest,
  PluginRunner,
  type PluginCatalog,
} from "./features/Plugins";
import { GitChanges, type Repository } from "./components/GitChanges";
import {
  LanTaskRow,
  TaskCenter,
  TaskRow,
  undoOperation,
} from "./features/TaskCenter";
import { DirectoryCompare } from "./features/DirectoryCompare";
import { StartupUpdatePrompt } from "./features/Updates";
import { Onboarding } from "./features/Onboarding";
import { LanTransfer } from "./features/LanTransfer";
import { tabsReducer, restoreTabs } from "./lib/tabs";
import { clearPreviewCache } from "./lib/previews";
import { applySkin, resolveThemeBackground, skins } from "./lib/themes";
import { customSkins } from "./lib/theme-packages";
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
  withinFolder,
} from "./lib/view-memory";
import {
  ViewMemoryContext,
  useViewMemory,
  useViewState,
} from "./hooks/useViewState";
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

const SystemPicker = lazy(() => import("./components/SystemPicker"));
const Clean = lazy(() =>
  import("./features/Clean").then((m) => ({ default: m.Clean })),
);
const Packages = lazy(() =>
  import("./features/Packages").then((m) => ({ default: m.Packages })),
);
const TrashPage = lazy(() =>
  import("./features/Trash").then((m) => ({ default: m.TrashPage })),
);
const SystemPage = lazy(() =>
  import("./features/System").then((m) => ({ default: m.SystemPage })),
);
const Agents = lazy(() =>
  import("./features/Agents").then((m) => ({ default: m.Agents })),
);
const SettingsPage = lazy(() =>
  import("./features/Settings").then((m) => ({ default: m.SettingsPage })),
);
const MarkdownEditor = lazy(() =>
  import("./features/Markdown").then((m) => ({ default: m.MarkdownEditor })),
);
const AdvancedSearch = lazy(() =>
  import("./features/AdvancedSearch").then((m) => ({
    default: m.AdvancedSearch,
  })),
);
const Checksums = lazy(() =>
  import("./features/Checksums").then((m) => ({ default: m.Checksums })),
);
const AboutPage = lazy(() =>
  import("./features/About").then((m) => ({ default: m.AboutPage })),
);
const RemoteStoragePage = lazy(() =>
  import("./features/RemoteStorage").then((m) => ({
    default: m.RemoteStoragePage,
  })),
);
const PlacesPage = lazy(() =>
  import("./features/Places").then((m) => ({ default: m.PlacesPage })),
);
const PreviewPane = lazy(() =>
  import("./components/PreviewPane").then((m) => ({ default: m.PreviewPane })),
);
const Peek = lazy(() =>
  import("./components/PreviewPane").then((m) => ({ default: m.Peek })),
);
const FileProperties = lazy(() =>
  import("./components/PreviewPane").then((m) => ({
    default: m.FileProperties,
  })),
);

function loadSettings(data?: Partial<Settings> | null): Settings {
  const hasLegacyBackground = data && Object.hasOwn(data, "themeBackground");
  const scope = data?.themeBackgroundScope ?? "theme";
  const themeBackgrounds =
    data?.themeBackgrounds ??
    (hasLegacyBackground
      ? { [data?.skin ?? defaultSettings.skin]: data?.themeBackground ?? null }
      : {});
  return {
    ...defaultSettings,
    ...data,
    themeBackgrounds,
    themeBackgroundScope: scope,
    repositoryUrl: migrateRepositoryUrl(data?.repositoryUrl),
  };
}

export default function App() {
  useLanguage();
  const boot = useAsync(async (signal) => {
    const data = await request<Bootstrap>("bootstrap");
    if (!signal.aborted)
      await setLanguage(
        data.settings.data?.language ?? defaultSettings.language,
      );
    return data;
  }, []);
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
  const windowKind = new URLSearchParams(location.search).get("window");
  const chooser = windowKind === "chooser";
  const standalone = chooser || windowKind === "shelf";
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
      [...boot.places, ...(boot.catalog.data?.favourites || [])].map((p) => ({
        type: "folder",
        path: p.path,
      })),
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
  const draggedTab = useRef(false);
  // Reorder with pointer capture so GTK file drops stay separate.
  function tabAtPointer(e: React.PointerEvent) {
    return document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>(".folder-tab");
  }
  const tabsRef = useRef<HTMLDivElement>(null);
  const pendingItems = useRef(new Map<string, string[]>());
  const closeTabMenu = useCallback(() => setTabMenu(null), []);
  useLayoutEffect(() => {
    const selected = tabsRef.current?.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    selected?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [folderTabs, page.type]);
  const activateTab = (id: string) => {
    const tab = folderTabs.items.find((t) => t.id === id);
    if (tab)
      navigate(
        { type: "folder", path: tab.path },
        pendingItems.current.get(tab.path),
        undefined,
        () => {
          pendingItems.current.delete(tab.path);
          tabAction({ type: "activate", id });
        },
      );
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
  const [settings, setSettings] = useState<Settings>(() =>
    loadSettings(boot.settings.data),
  );
  useLayoutEffect(() => {
    void setLanguage(settings.language);
  }, [settings.language]);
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
  const [lan, setLan] = useState<{
    plugin: string;
    directory: string;
    selection: string[];
  } | null>(null);
  const [lanTask, setLanTask] = useState<LanTask | null>(null);
  const [lanHidden, setLanHidden] = useState(false);
  const openLan = useCallback(() => setLanHidden(false), []);
  const stopLan = useCallback(async () => {
    const current = lanTask;
    if (!current) return;
    await request("lan_stop", { id: current.id });
    setLanTask(null);
    setLan(null);
    setLanHidden(false);
  }, [lanTask]);
  const [modal, setModal] = useState<ReactNode>(null);
  const [auxModal, setAuxModal] = useState<ReactNode>(null);
  const [showOnboarding, setShowOnboarding] = useState(
    !standalone && boot.settings.revision === 0 && boot.settings.data == null,
  );
  const [updateVersion, setUpdateVersion] = useState<string>();
  const [properties, setProperties] = useState<string[]>([]);
  const [toast, setToast] = useState<{
    message: string;
    error?: boolean;
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [remoteHome, showRemoteHome] = useReducer((n: number) => n + 1, 0);
  const [selection, setSelection] = useState<Entry[]>([]);
  const [preview, setPreview] = useViewState("browser:preview", true);
  const [sidebar, setSidebar] = useState(true);
  const [dual, setDual] = useState(Boolean(boot.session.data?.dual));
  const [rightPath, setRightPath] = useState(
    normalizePath(String(boot.session.data?.rightPath || boot.home), boot.home),
  );
  const [activePane, setActivePane] = useState(0);
  const activeFolder =
    dual && activePane === 1
      ? rightPath
      : page.type === "folder"
        ? page.path
        : lastFolder.current;
  const [split, setSplit] = useState(Number(boot.session.data?.split || 50));
  const [peek, setPeek] = useState<{
    entry: Entry;
    entries: Entry[];
    scope?: "selection";
  } | null>(null);
  const refreshPeek = useCallback((entries: Entry[]) => {
    setPeek((current) => {
      if (!current) return null;
      const entry = entries.find((e) => e.path === current.entry.path);
      if (!entry || entry === current.entry) return current;
      if (!current.scope)
        return {
          entry,
          entries: current.entries.length === 1 ? [entry] : entries,
        };
      // Keep a multi-selection preview scoped to the original files across refreshes.
      const fresh = new Map(entries.map((item) => [item.path, item]));
      return {
        scope: current.scope,
        entry,
        entries: current.entries.map((item) => fresh.get(item.path) ?? item),
      };
    });
  }, []);
  const [switcher, setSwitcher] = useState(false);
  const [shelf, setShelf] = useState(false);
  const [localShelfShortcut, setLocalShelfShortcut] = useState(!native);
  useEffect(() => {
    if (!native || chooser) return;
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
  const pendingTagMoves = useRef(new Set<string>());
  const trackTagJob = useCallback((id: string) => {
    if (id) pendingTagMoves.current.add(id);
  }, []);
  const [showJobs, setShowJobs] = useState(false);
  const history = useAsync(
    () =>
      showJobs
        ? request<{ items: HistoryItem[] }>("history")
        : Promise.resolve({ items: [] }),
    [showJobs, refresh],
  );
  const jobsSeen = useRef(new Set<string>());
  const [git, setGit] = useState<Repository | null>(null);
  const [showGit, setShowGit] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [expandedJob, setExpandedJob] = useState<string>();
  useEffect(() => {
    if (!showJobs) return;
    const dismiss = (event: Event) => {
      if (document.querySelector(".modal,.peek-backdrop")) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
      } else if (
        event.target instanceof Element &&
        event.target.closest(".jobs-popover,.app-status button")
      )
        return;
      setShowJobs(false);
    };
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [showJobs]);
  const notify = useCallback(
    (message: string, error = false) =>
      setToast({ message: error ? t(message) : message, error }),
    [],
  );
  const refreshAll = useCallback(() => {
    clearPreviewCache();
    setRefresh((v) => v + 1);
    void pluginCatalog.refresh();
  }, [pluginCatalog.refresh]);
  const [reveal, setReveal] = useState<{
    right?: boolean;
    path: string;
    items?: string[];
    parent: string;
    at: number;
  } | null>(null);
  const navigate = useCallback(
    (
      next: Page,
      revealPath?: string | string[],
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
        const items = Array.isArray(revealPath) ? revealPath : undefined;
        const target = typeof revealPath === "string" ? revealPath : items?.[0];
        setReveal(
          next.type === "folder" && target
            ? { path: target, items, parent: next.path, at: Date.now() }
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
          if (next === catalogRef.current) return;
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
            icon={
              danger ? <AlertTriangle size={17} /> : <CircleHelp size={17} />
            }
            className={danger ? "dialog-danger" : undefined}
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
  const pickFiles = useCallback<AppContextValue["pickFiles"]>(
    (options = {}) =>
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
        const started = await request<{ id: string }>("job_start", {
          op: "operate",
          args,
        });
        if (kind === "move" && started.id) {
          // Apply only the moves the worker reports as completed. A filesystem
          // error or cancellation must not leave catalog tags at a new path.
          pendingTagMoves.current.add(started.id);
        }
        setShowJobs(true);
        return { count: paths.length };
      } catch (e) {
        notify(errorText(e), true);
        refreshAll();
        return null;
      }
    },
    [notify, refreshAll, updateCatalog],
  );
  function goToLocation(path: string, file?: string) {
    if (page.type === "folder" && dual && activePane === 1) {
      const parent = normalizePath(path, boot.home);
      setRightPath(parent);
      setReveal(
        file ? { right: true, path: file, parent, at: Date.now() } : null,
      );
    } else navigate({ type: "folder", path }, file);
  }
  function open(entry: Entry) {
    if (isFolder(entry)) {
      goToLocation(entry.path);
    } else if (entry.kind === "markdown")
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
      const skin =
        [...skins, ...customSkins(settings.customSkins)].find(
          (value) => value.id === settings.skin,
        ) || skins[1];
      applySkin(
        settings.skin,
        document.documentElement.dataset.theme as "light" | "dark",
        settings.accent,
        settings.customSkins,
        resolveThemeBackground(
          skin,
          settings.themeBackgrounds,
          settings.themeBackground,
          settings.themeBackgroundScope,
        ),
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
    settings.themeBackground,
    settings.themeBackgrounds,
    settings.themeBackgroundScope,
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
    if (chooser) return;
    let polling = false;
    const poll = async () => {
      if (document.hidden || polling) return;
      polling = true;
      try {
        const next = await request<Job[]>("jobs");
        setJobs((current) =>
          JSON.stringify(current) === JSON.stringify(next) ? current : next,
        );
        for (const job of next) {
          if (
            !pendingTagMoves.current.has(job.id) ||
            !["done", "failed", "cancelled"].includes(job.status)
          )
            continue;
          pendingTagMoves.current.delete(job.id);
          // Regular job polling intentionally omits result payloads. Fetch this
          // terminal operation explicitly before applying tag mappings.
          void request<Job[]>("jobs", { result_id: job.id })
            .then(([detail]) => {
              const completed = (
                detail?.result as {
                  completed?: { from?: string; to?: string | null }[];
                }
              )?.completed;
              const mappings = Array.isArray(completed)
                ? completed.filter(
                    // A null destination is a temporary trash move. Keep its
                    // tags at the original path so a later restore can move them.
                    (item): item is { from: string; to: string } =>
                      typeof item?.from === "string" &&
                      typeof item?.to === "string",
                  )
                : [];
              if (mappings.length) {
                return updateCatalog((catalog) => ({
                  ...catalog,
                  fileTags: applyFileTagChanges(catalog.fileTags, mappings),
                }));
              }
            })
            .catch(() => {});
        }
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
                "folder_size",
                "directory_usage",
                "remote_usage",
                "remote_bucket_usage",
              ].includes(job.op)
            )
              continue;
            if (
              ![
                "clean_scan",
                "checksum_verify",
                "compare_preview",
                "archive_inspect",
                "remote_sync_preview",
                "packages",
                "agent_usage",
                "agent_projects",
                "tidy_plan",
              ].includes(job.op)
            )
              refreshAll();
            if (job.error) notify(t(job.error), job.status === "failed");
            else if (
              (job.result as OperationResult | undefined)?.requires_confirmation
            )
              notify(t("目标出现了新的同名项目，请重试并确认"), true);
          }
      } catch {
      } finally {
        polling = false;
      }
    };
    void poll();
    const localValue = setInterval(() => void poll(), 2000);
    return () => clearInterval(localValue);
  }, [refreshAll, notify, updateCatalog]);
  useEffect(() => {
    setGit(null);
    setShowGit(false);
  }, [page, activeFolder]);
  useEffect(() => {
    if (chooser || page.type !== "folder") return;
    let alive = true;
    const path = activePane === 1 && dual ? rightPath : page.path;
    const refreshGit = () =>
      request<Repository & { repository: boolean }>("git_status", { path })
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
    if (chooser) return;
    const k = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      if (
        (e.target as HTMLElement).closest(
          'input,textarea,select,[contenteditable="true"],[role="menu"],.jobs-popover,.app-status,.markdown-editor button,.shelf-window',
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
        !ctrl &&
        !e.altKey &&
        !e.shiftKey &&
        (e.target as HTMLElement).closest(
          ".tree-toggle,.tree-status button,.directory-usage button,.remote-browser button,.list-heading button,.browser-tools button,.app-toolbar button,.folder-tabs button,.pane-location",
        )
      )
        return;
      const shortcuts = { ...shortcutDefaults, ...settings.shortcuts };
      const pressed = keyString(e);
      const action = Object.keys(shortcuts).find(
        (key) => shortcuts[key] === pressed,
      );
      if (
        page.type === "bookmarks" &&
        action === "paste" &&
        pressed === "Control+V"
      )
        return;
      if (
        action === "peek" &&
        pressed === "Space" &&
        (e.target as HTMLElement).closest(
          ".advanced-search,.clean-page,.packages-page,.remote-page,.dev-page,.checksums-page,.about-page,.system-page,.settings-page,.trash-page,.tasks-page,.places-page,.workspaces-page,.bookmarks-page,.sidebar",
        )
      )
        return;
      if (
        (e.target as HTMLElement).closest(".sidebar,.preview-pane") &&
        !["search", "dual", "path", "undo"].includes(action || "") &&
        !(localShelfShortcut && pressed === settings.shelfShortcut)
      )
        return;
      if (
        !action &&
        page.type === "folder" &&
        !dual &&
        e.key === "F5" &&
        !ctrl &&
        !e.altKey
      ) {
        e.preventDefault();
        refreshAll();
        return;
      }
      if (action) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (action === "search") setSwitcher((v) => !v);
        else if (action === "dual") setDual((v) => !v);
        else if (action === "undo" && page.type !== "folder") {
          void request<UndoResult>("undo")
            .then(async (result) => {
              if (result.completed?.length) {
                await updateCatalog((catalog) => ({
                  ...catalog,
                  fileTags: applyFileTagChanges(
                    catalog.fileTags,
                    result.completed!,
                  ),
                }));
              }
              const latest = await request<Revision<Catalog>>("catalog_get");
              catalogRef.current = { ...emptyCatalog, ...latest.data };
              catalogRevision.current = latest.revision;
              setCatalog(catalogRef.current);
              refreshAll();
              notify(undoMessage(result), !!result.conflicts.length);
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
      if (
        page.type === "folder" &&
        dual &&
        e.key === "Tab" &&
        !modal &&
        (!lan || lanHidden)
      ) {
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
    lan,
    lanHidden,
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
    if (!native || chooser) return;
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
        settingsRef.current = loadSettings(s.data);
        settingsRevision.current = s.revision;
        setSettings(settingsRef.current);
      }
      refreshAll();
    };
    const route = async (value: any) => {
      if (!value || standalone) return;
      if (value.properties) {
        setProperties(value.properties);
      } else if (value.folders?.length) {
        const [first, ...others]: { path: string; items: string[] }[] =
          value.folders;
        navigate(
          { type: "folder", path: first.path },
          first.items,
          undefined,
          () => {
            tabAction({ type: "navigate", path: first.path });
            pendingItems.current.clear();
            for (const { path, items } of others) {
              tabAction({ type: "open", path, id: crypto.randomUUID() });
              if (items.length) pendingItems.current.set(path, items);
            }
            if (others.length)
              tabAction({ type: "navigate", path: first.path });
          },
        );
      } else if (value.path && value.select) {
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
      } else if (value.page?.type === "remote") {
        // An explicit launcher request opens the connection list without contacting a saved host.
        if (
          pageRef.current.type === "remote" &&
          document.querySelector(".modal")
        )
          return;
        navigate({ type: "remote" }, undefined, undefined, () => {
          memory.set("remote:selected", "");
          showRemoteHome();
        });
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
        listen<{ shelf?: boolean }>("portal-shortcut-status", ({ payload }) => {
          if (payload && typeof payload.shelf === "boolean") {
            setLocalShelfShortcut(!payload.shelf);
          }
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
        if (warnings.length && alive)
          notify(warnings.map((warning) => t(warning)).join(" · "), true);
      }
    })().catch((e) => notify(errorText(e), true));
    return () => {
      alive = false;
      unlisten.forEach((f) => f());
    };
  }, [navigate, refreshAll, notify, standalone, rememberOpenedFile, memory]);
  useEffect(() => {
    if (!native || standalone) return;
    let off: (() => void) | undefined;
    let alive = true;
    void getCurrentWindow()
      .scaleFactor()
      .then((scale) =>
        getCurrentWindow().onDragDropEvent((event) => {
          if (
            event.payload.type === "leave" ||
            document.querySelector(".modal,.peek-backdrop")
          ) {
            if (event.payload.type === "drop") endNativeDrag(true);
            else highlightNativeDropTarget(null);
            return;
          }
          const target = nativeDropTarget(event.payload.position, scale);
          if (event.payload.type !== "drop") {
            highlightNativeDropTarget(
              target?.closest<HTMLElement>(
                "[data-path][data-drop-path],.sidebar-item[data-drop-path],.folder-tab [data-drop-path],.breadcrumbs [data-drop-path]",
              ) ?? null,
            );
            return;
          }
          highlightNativeDropTarget(null);
          const kind = takeDropKind(event.payload.paths);
          if (
            page.type === "folder" ||
            target?.closest(".sidebar,.places-page")
          ) {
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
  }, [page, operate, standalone]);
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
    updateVersion,
    setUpdateVersion,
    page,
    activeMenu,
    switchMenu,
    volumeUnmounted: (root) => {
      const current = pageRef.current;
      if (current.type === "folder" && withinFolder(current.path, root))
        switchMenu({ type: "places" });
      setRightPath((path) => (withinFolder(path, root) ? boot.home : path));
    },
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
        (p) => p.manifest.id === id,
      );
      if (plugin?.manifest.host_tool === "lan-transfer") {
        const open = () => {
          if (lan && selected?.length)
            notify(t("请先停止当前分享，再创建新链接。"), true);
          setLanHidden(false);
          setLan(
            (current) =>
              current ?? {
                plugin: id,
                directory:
                  directory ||
                  (page.type === "folder" && activePane === 1 && dual
                    ? rightPath
                    : lastFolder.current),
                selection: selected ?? [],
              },
          );
        };
        if (plugin.enabled) open();
        else if (!plugin.installed && plugin.official) {
          const source = { builtin: id };
          void request<{
            manifest: PluginManifest;
            sha256: string;
            script_bytes: number;
          }>("plugin_inspect", source)
            .then((info) =>
              setModal(
                <InstallReview
                  info={info}
                  source={source}
                  close={() => setModal(null)}
                  done={() => {
                    setModal(null);
                    refreshAll();
                    open();
                  }}
                />,
              ),
            )
            .catch((e) => notify(errorText(e), true));
        } else {
          notify(t("插件未安装或已停用"), true);
          switchMenu({ type: "plugins" });
        }
        return;
      }
      if (!plugin?.enabled) {
        notify(t("插件未安装或已停用"), true);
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
    showProperties: setProperties,
    showModal: setModal,
    refresh,
    refreshAll,
    open,
    peek: (entry, entries = [entry], scope) =>
      setPeek({ entry, entries, scope }),
    operate,
    trackTagJob,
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
              places: t("位置"),
              favourites: t("收藏目录"),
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
  const runningCount = running.length + (lanTask?.active ? 1 : 0);
  if (standalone)
    return (
      <AppContext.Provider value={context}>
        {chooser ? (
          <Suspense fallback={<Loading />}>
            <SystemPicker />
          </Suspense>
        ) : (
          <Shelf close={() => void getCurrentWindow().hide()} standalone />
        )}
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
          <header
            className={
              page.type === "folder"
                ? "app-toolbar folder-toolbar"
                : "app-toolbar"
            }
            data-tauri-drag-region
          >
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
                      setActivePane(0);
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
                      setActivePane(0);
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
              <PathBar
                key={JSON.stringify([
                  folderTabs.active,
                  dual && activePane,
                  activeFolder,
                ])}
                path={activeFolder}
                up={() => command("up")}
                onNavigate={goToLocation}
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
                <GitBranch size={14} />
                <span className="branch-name">{git.branch}</span>
                <b>{git.count}</b>
              </button>
            )}
            <div
              className="window-drag-space"
              data-tauri-drag-region
              aria-hidden="true"
            />
            {page.type === "folder" && (
              <>
                <IconButton
                  label={t("打开终端")}
                  onClick={() =>
                    void desktop("terminal", {
                      path: activeFolder,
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
              label={`Drop Shelf (${settings.shelfShortcut})`}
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
                  const r = await request<UndoResult>("undo");
                  if (r.completed?.length) {
                    await updateCatalog((catalog) => ({
                      ...catalog,
                      fileTags: applyFileTagChanges(
                        catalog.fileTags,
                        r.completed!,
                      ),
                    }));
                  }
                  const c = await request<Revision<Catalog>>("catalog_get", {
                    namespace: "catalog",
                  });
                  if (c.data) {
                    catalogRef.current = { ...emptyCatalog, ...c.data };
                    catalogRevision.current = c.revision;
                    setCatalog(catalogRef.current);
                  }
                  refreshAll();
                  notify(undoMessage(r), !!r.conflicts.length);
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
              ref={tabsRef}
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
                  data-tab-id={tab.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setTabMenu({ id: tab.id, x: e.clientX, y: e.clientY });
                  }}
                >
                  <button
                    role="tab"
                    aria-selected={folderTabs.active === tab.id}
                    title={displayPath(tab.path, "")}
                    data-drop-path={tab.path}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        closeTab(tab.id);
                      }
                    }}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      draggedTab.current = false;
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId))
                        return;
                      const over = tabAtPointer(e);
                      const old = tabsRef.current?.querySelector(".tab-target");
                      if (old === over) return;
                      old?.classList.remove("tab-target");
                      if (over?.dataset.tabId !== tab.id) {
                        draggedTab.current = true;
                        over?.classList.add("tab-target");
                      }
                    }}
                    onPointerUp={(e) => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId))
                        return;
                      const to = tabAtPointer(e)?.dataset.tabId;
                      if (to && to !== tab.id) {
                        draggedTab.current = true;
                        tabAction({ type: "move", id: tab.id, to });
                      }
                    }}
                    onLostPointerCapture={() =>
                      tabsRef.current
                        ?.querySelector(".tab-target")
                        ?.classList.remove("tab-target")
                    }
                    onClick={(e) => {
                      if (!draggedTab.current || !e.detail) activateTab(tab.id);
                    }}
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
                        e.stopPropagation();
                        const index = folderTabs.items.findIndex(
                          (t) => t.id === tab.id,
                        );
                        const next =
                          (index +
                            (e.key === "ArrowRight" ? 1 : -1) +
                            folderTabs.items.length) %
                          folderTabs.items.length;
                        activateTab(folderTabs.items[next].id);
                        tabsRef.current
                          ?.querySelectorAll<HTMLElement>('[role="tab"]')
                          [next]?.focus();
                      }
                    }}
                  >
                    <Folder size={13} />
                    <span>{basename(displayPath(tab.path, "")) || "/"}</span>
                  </button>
                  <IconButton
                    label={t(
                      "关闭标签页 {0}",
                      basename(displayPath(tab.path, "")),
                    )}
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
              close={closeTabMenu}
              items={[
                {
                  label: t("复制标签页"),
                  icon: <Copy size={15} />,
                  disabled: folderTabs.items.length >= 12,
                  action: () =>
                    openTab(folderTabs.items[tabMenuIndex].path, true),
                },
                {
                  label: t("复制目录路径"),
                  action: () =>
                    void saveText(folderTabs.items[tabMenuIndex].path),
                },
                {
                  label: t("在右栏打开"),
                  icon: <PanelTop className="rotate-90" size={15} />,
                  action: () => {
                    setRightPath(folderTabs.items[tabMenuIndex].path);
                    setDual(true);
                    setActivePane(1);
                  },
                },
                ...[-1, 1].map((delta) => ({
                  label: delta < 0 ? t("标签页左移") : t("标签页右移"),
                  disabled: !folderTabs.items[tabMenuIndex + delta],
                  action: () =>
                    tabAction({
                      type: "move",
                      id: tabMenu.id,
                      to: folderTabs.items[tabMenuIndex + delta].id,
                    }),
                })),
                { separator: true, label: "" },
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
                    style={{
                      width: dual
                        ? `clamp(208px, ${split}%, 100% - 213px)`
                        : "100%",
                    }}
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
                      reveal={
                        !reveal?.right && reveal?.parent === page.path
                          ? reveal
                          : null
                      }
                      dual={dual}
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
                        aria-orientation="vertical"
                        aria-valuemin={25}
                        aria-valuemax={75}
                        aria-valuenow={Math.round(split)}
                        tabIndex={0}
                        title={t("双击平分双栏")}
                        onDoubleClick={() => setSplit(50)}
                        onKeyDown={(e) => {
                          if (
                            !["ArrowLeft", "ArrowRight", "Home"].includes(e.key)
                          )
                            return;
                          e.stopPropagation();
                          e.preventDefault();
                          setSplit((v) =>
                            e.key === "Home"
                              ? 50
                              : Math.max(
                                  25,
                                  Math.min(
                                    75,
                                    v + (e.key === "ArrowRight" ? 5 : -5),
                                  ),
                                ),
                          );
                        }}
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
                          onNavigate={(next) => {
                            setRightPath(next);
                            setReveal(null);
                          }}
                          reveal={
                            reveal?.right && reveal.parent === rightPath
                              ? reveal
                              : null
                          }
                          active={activePane === 1}
                          onActivate={() => setActivePane(1)}
                          onSelect={setSelection}
                          onListing={peek ? refreshPeek : undefined}
                          dual={dual}
                          showPreview={preview}
                          togglePreview={() => setPreview((v) => !v)}
                        />
                      </div>
                    </>
                  )}
                </div>
                {preview && (
                  <Suspense fallback={<Loading />}>
                    <PreviewPane
                      entry={selection[0]}
                      selection={selection}
                      folder={activeFolder}
                      close={() => setPreview(false)}
                    />
                  </Suspense>
                )}
              </>
            ) : (
              <Suspense key={page.type} fallback={<Loading />}>
                {page.type === "search" ? (
                  <AdvancedSearch
                    key={pageKey(page)}
                    id={page.id}
                    initialQuery={page.query}
                    initialWorkspace={page.workspace}
                    initialFolder={page.folder}
                    folder={lastFolder.current}
                  />
                ) : page.type === "places" || page.type === "favourites" ? (
                  <PlacesPage
                    key={page.type}
                    favourites={page.type === "favourites"}
                  />
                ) : page.type === "tasks" ? (
                  <TaskCenter
                    lan={lanTask}
                    openLan={openLan}
                    stopLan={stopLan}
                  />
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
                  <RemoteStoragePage key={remoteHome} />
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
              </Suspense>
            )}
          </div>
          <footer className="app-status">
            <span className="status-dot" />
            <span>{t(page.type === "remote" ? "远程存储" : "本地文件")}</span>
            <span className="status-divider" />
            <span>FileManager {boot.version}</span>
            {lan && lanHidden && (
              <button
                className="lan-resume"
                onClick={() => setLanHidden(false)}
              >
                <Wifi size={13} />
                {t("局域网传输")}
              </button>
            )}
            <div className="flex-1" />
            <button
              aria-expanded={showJobs}
              onClick={() => setShowJobs((v) => !v)}
            >
              {runningCount ? (
                <LoaderCircle size={12} className="spin" />
              ) : (
                <Check size={12} />
              )}
              {runningCount
                ? t("{0} 个任务", runningCount)
                : t("所有操作已同步")}
            </button>
            {page.type === "folder" && dual && (
              <span className="status-tip">{t("F5 复制 · F6 移动")}</span>
            )}
          </footer>
        </main>
        {showJobs && (
          <div
            className="jobs-popover"
            role="region"
            aria-label={t("文件操作")}
          >
            <header>
              <Activity size={16} />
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
            {jobs.length || lanTask ? (
              <>
                {lanTask && (
                  <LanTaskRow
                    task={lanTask}
                    open={expandedJob === lanTask.id}
                    toggle={() =>
                      setExpandedJob((current) =>
                        current === lanTask.id ? undefined : lanTask.id,
                      )
                    }
                    openLan={openLan}
                    stopLan={stopLan}
                  />
                )}
                {[
                  ...running.slice().reverse(),
                  ...jobs
                    .filter(
                      (job) =>
                        job.status !== "running" && job.status !== "queued",
                    )
                    .reverse(),
                ]
                  .slice(0, Math.max(8, running.length))
                  .map((job) => (
                    <TaskRow
                      key={job.id}
                      job={job}
                      open={expandedJob === job.id}
                      toggle={() =>
                        setExpandedJob((current) =>
                          current === job.id ? undefined : job.id,
                        )
                      }
                    />
                  ))}
              </>
            ) : (
              <p className="muted">{t("暂无后台任务")}</p>
            )}
            {history.error && <p className="danger-text">{t(history.error)}</p>}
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
                        {item.status === "running" &&
                          t("操作中断或仍在进行") + " · "}
                        {t(item.label)} ·{" "}
                        {new Date(item.created).toLocaleString(getLocale())}
                      </p>
                      <div>
                        <Button
                          disabled={
                            runningCount > 0 || undoing || history.loading
                          }
                          onClick={() => {
                            setUndoing(true);
                            void undoOperation(context, item).finally(() =>
                              setUndoing(false),
                            );
                          }}
                        >
                          {t("恢复")}
                        </Button>
                        {item.status === "partial" && (
                          <Button
                            disabled={undoing || history.loading}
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
          <GitChanges
            git={git}
            close={() => setShowGit(false)}
            reveal={goToLocation}
          />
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
          paused={
            !!(
              showOnboarding ||
              modal ||
              (lan && !lanHidden) ||
              auxModal ||
              peek ||
              switcher ||
              shelf ||
              showGit
            )
          }
        />
        {showOnboarding && (
          <Modal
            wide
            title={t("设置")}
            onClose={() => {
              setShowOnboarding(false);
              void updateSettings({}).catch(() => {});
            }}
          >
            <Onboarding onComplete={() => setShowOnboarding(false)} />
          </Modal>
        )}
        {lan && (
          <LanTransfer
            {...lan}
            minimized={lanHidden}
            minimize={() => setLanHidden(true)}
            onTask={setLanTask}
            close={() => {
              setLanTask(null);
              setLan(null);
              setLanHidden(false);
            }}
          />
        )}
        {modal}
        {auxModal}
        {properties.length > 0 && (
          <Suspense fallback={<Loading />}>
            <FileProperties
              paths={properties}
              close={() => setProperties([])}
            />
          </Suspense>
        )}
        {peek && (
          <Suspense fallback={<Loading />}>
            <Peek
              {...peek}
              close={() => setPeek(null)}
              change={(entry) => setPeek((p) => p && { ...p, entry })}
            />
          </Suspense>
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
      icon={<TextCursorInput size={16} />}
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
          aria-label={title}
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
