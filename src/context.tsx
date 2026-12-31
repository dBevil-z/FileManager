import { createContext, useContext, type ReactNode } from "react";
import type { PluginItem } from "./features/Plugins";
import type { RecentVisit, SearchHistoryItem } from "./lib/search-history";
import type {
  Bootstrap,
  Catalog,
  Entry,
  Job,
  Page,
  SavedSearch,
  SearchFilters,
  Settings,
  WorkspaceLayout,
  OperationResult,
} from "./types";
export type AppContextValue = {
  boot: Bootstrap;
  catalog: Catalog;
  settings: Settings;
  updateVersion?: string;
  setUpdateVersion: (version?: string) => void;
  page: Page;
  activeMenu: Page;
  switchMenu: (page: Page, reset?: boolean) => void;
  volumeUnmounted: (path: string) => void;
  resetViewMemory: () => void;
  restartApp: (reason: "update" | "graphics") => Promise<void>;
  recentFolders: string[];
  rememberFolder: (path: string, displayPath?: string) => void;
  rememberOpenedFile: (entry: Pick<Entry, "path" | "name" | "kind">) => void;
  forgetRecentFolder: (path: string) => void;
  clearRecentFolders: () => void;
  recentVisits: RecentVisit[];
  forgetVisit: (path: string) => void;
  clearVisits: () => void;
  searchHistory: SearchHistoryItem[];
  rememberSearch: (filters: SearchFilters, scope: SavedSearch["scope"]) => void;
  forgetSearch: (index: number) => void;
  clearSearchHistory: () => void;
  plugins: PluginItem[];
  jobs: Job[];
  runPlugin: (id: string, selection?: string[], directory?: string) => void;
  captureLayout?: () => WorkspaceLayout;
  restoreLayout?: (layout: WorkspaceLayout) => Promise<void>;
  revealFile?: (path: string) => Promise<void>;
  openTab: (path: string) => void;
  navigate: (page: Page) => void;
  updateCatalog: (change: (value: Catalog) => Catalog) => Promise<void>;
  updateSettings: (
    change: Partial<Settings> | ((value: Settings) => Partial<Settings>),
  ) => Promise<void>;
  notify: (message: string, error?: boolean) => void;
  prompt: (
    title: string,
    initial?: string,
    hint?: string,
    selectionEnd?: number,
  ) => Promise<string | null>;
  confirm: (
    title: string,
    message: string,
    danger?: boolean,
  ) => Promise<boolean>;
  pickFiles: (options?: {
    directories?: boolean;
    filesOnly?: boolean;
    multiple?: boolean;
    limit?: number;
    initial?: string;
  }) => Promise<string[]>;
  showProperties: (paths: string[]) => void;
  showModal: (node: ReactNode | null) => void;
  refresh: number;
  refreshAll: () => void;
  open: (entry: Entry) => void;
  peek: (entry: Entry, entries?: Entry[], scope?: "selection") => void;
  operate: (
    kind: string,
    paths: string[],
    destination?: string,
  ) => Promise<OperationResult | null>;
  trackTagJob: (id: string) => void;
  saveText: (text: string) => Promise<void>;
};
export const AppContext = createContext<AppContextValue | null>(null);
export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error("App context is not available");
  return value;
}
