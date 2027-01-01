import { project } from "./lib/project";
export type Entry = {
  path: string;
  name: string;
  extension: string;
  kind: string;
  is_dir: boolean;
  is_symlink: boolean;
  target_is_dir: boolean;
  hidden: boolean;
  size: number | null;
  modified: number | null;
  created: number | null;
  accessed: number | null;
  mode?: number;
  allocated?: number;
  links?: number;
  inode_text?: string;
  inode: number;
  device: number;
  writable: boolean;
};
export type Directory = {
  snapshot?: string | null;
  show_hidden?: boolean;
  next_offset?: number;
  path: string;
  display_path: string;
  parent: string | null;
  entries: Entry[];
  total: number;
  warnings: string[];
  writable: boolean;
};
export type Revision<T> = { data: T | null; revision: number };
export type Place = { id: string; name: string; path: string };
export type WorkspaceLayout = {
  tabs: string[];
  active: number;
  rightPath: string | null;
  split: number;
};
export type Workspace = {
  layout?: WorkspaceLayout;
  id: string;
  name: string;
  description: string;
  color: string;
  paths: string[];
  links: string[];
  pinned: string[];
  archived?: boolean;
  view?: "cards" | "list" | "tiles";
  tab?: string;
};
export type Bookmark = {
  id: string;
  url: string;
  title: string;
  description?: string;
  image?: string;
  site?: string;
  collections: string[];
  tags: string[];
  favourite: boolean;
  created: number;
  kind?: string;
};
export type Collection = {
  id: string;
  name: string;
  icon: string;
  color: string;
};
export type SearchFilters = {
  query: string;
  kind: string;
  extension: string;
  min: string;
  max: string;
  days: string;
  textMode: boolean;
  showHidden?: boolean;
  tag?: string;
};
export type SavedSearch = {
  id: string;
  name: string;
  filters: SearchFilters;
  scope: {
    folder?: string;
    workspace?: string;
    machine?: boolean;
    mount?: boolean;
  };
};
export type TidyRule = {
  id: string;
  name: string;
  contains: string;
  extension: string;
  destination: string;
  enabled: boolean;
};
export type RenamePreset = {
  id: string;
  name: string;
  pattern: string;
  replacement: string;
  keepExtension: boolean;
};
export type Catalog = {
  tidyRules: TidyRule[];
  renamePresets: RenamePreset[];
  searches: SavedSearch[];
  workspaces: Workspace[];
  bookmarks: Bookmark[];
  collections: Collection[];
  favourites: Place[];
  folderStyles: Record<string, { color?: string; symbol?: string }>;
  fileTags: Record<string, string[]>;
  shelf: string[];
  holding: string[];
  quickAccess: string[];
  agentRoots: string[];
};
export type Settings = {
  customSkins?: import("./lib/themes").Skin[];
  themeBackground?: import("./lib/themes").ThemeBackground | null;
  themeBackgrounds?: Record<
    string,
    import("./lib/themes").ThemeBackground | null
  >;
  themeBackgroundScope?: "theme" | "global";
  theme: "system" | "light" | "dark";
  skin: string;
  reduceMotion: boolean;
  graphicsDevice: string;
  showSystemImage: boolean;
  rememberNavigation: boolean;
  rememberRecentFolders: boolean;
  rememberRecentFiles: boolean;
  rememberSearchHistory: boolean;
  checkUpdatesOnStartup: boolean;
  updateSource: "auto" | "github" | "accelerated";
  skippedUpdateVersion?: string;
  repositoryUrl: string;
  accent: string;
  folderStyle: "glass" | "plain" | "flat" | "paper" | "card" | "system";
  folderColor: string;
  language: string;
  terminal: string;
  editor: string;
  showTray: boolean;
  startAtLogin: boolean;
  openShortcut: string;
  shelfShortcut: string;
  shelfOnDrag: boolean;
  shelfOnHover: boolean;
  sounds: boolean;
  shortcuts: Record<string, string>;
  newFileTemplates: string[];
  listFields?: string[];
  indexWorkspaces: boolean;
  indexCollections: boolean;
  indexBookmarks: boolean;
  cacheLimitMB: number;
  thumbnailMode: "auto" | "icons";
};
export type Page =
  | { type: "folder"; path: string }
  | {
      type: "search";
      id?: string;
      query?: string;
      workspace?: string;
      folder?: string;
    }
  | { type: "places" }
  | { type: "favourites" }
  | { type: "tasks" }
  | { type: "checksums" }
  | { type: "workspace"; id: string }
  | { type: "bookmarks"; id?: string; tag?: string; favourites?: boolean }
  | { type: "clean"; scope?: string; category?: string }
  | { type: "packages" }
  | { type: "plugins" }
  | { type: "remote" }
  | { type: "about" }
  | { type: "agents" }
  | { type: "system" }
  | { type: "settings" }
  | { type: "trash" }
  | { type: "markdown"; path: string; from?: Page };
export type Bootstrap = {
  home: string;
  data_dir: string;
  version: string;
  platform: string;
  places: Place[];
  catalog: Revision<Catalog>;
  settings: Revision<Partial<Settings>>;
  session: Revision<Record<string, unknown>>;
};
export type OperationResult = {
  id?: string;
  count?: number;
  requires_confirmation?: boolean;
  conflicts?: {
    source: Entry;
    destination: Entry;
    can_replace?: boolean;
    replacement_version?: string | null;
  }[];
};
export type Job = {
  id: string;
  op: string;
  status: "queued" | "running" | "paused" | "done" | "cancelled" | "failed";
  completed: number;
  total: number;
  bytes: number;
  current: string;
  error?: string;
  result?: unknown;
  result_expired?: boolean;
  created?: number;
  finished_at?: number;
  remote_write?: { id: string; bucket: string | null };
  details?: Partial<
    Record<
      | "first_path"
      | "path"
      | "destination"
      | "local_dir"
      | "left"
      | "right"
      | "direction"
      | "name",
      string
    >
  > & { selection_count?: number };
};
export type LanTask = {
  id: string;
  url: string;
  expires_at: number;
  active: boolean;
  transfers: {
    id: string;
    name: string;
    direction: "upload" | "download";
    total: number;
    bytes: number;
    status: "running" | "done" | "failed" | "cancelled";
    error?: string;
  }[];
  files: {
    id: string;
    name: string;
    path: string;
    size: number;
    folder?: boolean;
  }[];
};
export type HistoryItem = {
  id: string;
  label: string;
  status: "ready" | "running" | "partial" | "deferred" | "empty" | "undone";
  created: number;
};
export const emptyCatalog: Catalog = {
  tidyRules: [],
  renamePresets: [],
  searches: [],
  workspaces: [],
  bookmarks: [],
  collections: [],
  favourites: [],
  folderStyles: {},
  fileTags: {},
  shelf: [],
  holding: [],
  quickAccess: [],
  agentRoots: [],
};
export const defaultSettings: Settings = {
  theme: "system",
  themeBackgrounds: {},
  themeBackgroundScope: "theme",
  skin: "graphite",
  reduceMotion: false,
  graphicsDevice: "auto",
  showSystemImage: true,
  rememberNavigation: true,
  rememberRecentFolders: true,
  rememberRecentFiles: true,
  rememberSearchHistory: true,
  checkUpdatesOnStartup: true,
  updateSource: "auto",
  repositoryUrl: project.repository,
  accent: "#8b73ef",
  folderStyle: "glass",
  folderColor: "#8870ed",
  language: "zh-CN",
  terminal: "konsole",
  editor: "code",
  showTray: true,
  startAtLogin: false,
  openShortcut: "Control+Alt+E",
  shelfShortcut: "Control+Alt+Space",
  shelfOnDrag: false,
  shelfOnHover: false,
  sounds: false,
  shortcuts: {},
  newFileTemplates: ["txt", "docx", "xlsx", "pptx", "md", "csv"],
  indexWorkspaces: true,
  indexCollections: true,
  indexBookmarks: true,
  cacheLimitMB: 512,
  thumbnailMode: "auto",
};
