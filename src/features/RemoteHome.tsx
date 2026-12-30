import { useViewState } from "../hooks/useViewState";
import {
  ArrowUpRight,
  Cloud,
  CloudCog,
  Cloudy,
  CloudSun,
  CloudDownload,
  Database,
  FolderLock,
  HardDrive,
  KeyRound,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Server,
} from "lucide-react";
import { Button, Empty, IconButton, Select } from "../components/ui";
import { t } from "../i18n";
import type { Kind, Profile } from "./RemoteStorage";
import { RemoteScene } from "./RemoteScene";

export const providerName: Record<Kind, string> = {
  minio: "MinIO",
  s3: "S3",
  oss: "阿里云 OSS",
  smb: "NAS（SMB）",
  sftp: "SFTP",
  ftp: "FTP / FTPS",
  alipan: "阿里云盘",
  baidu: "百度网盘",
  webdav: "云盘（WebDAV）",
};
export function driveKind({ provider }: Profile["config"]): Kind {
  return provider.kind === "webdav" && provider.service === "clouddrive2"
    ? "alipan"
    : provider.kind;
}

export function details(config: Profile["config"]) {
  const { provider, endpoint, root } = config;
  const scope =
    "bucket" in provider
      ? provider.bucket
      : provider.kind === "smb"
        ? provider.share
        : "";
  return [endpoint, scope, root].filter(Boolean).join(" / ");
}

export const protocols = [
  [
    "云盘",
    [
      ["alipan", Cloudy],
      ["baidu", CloudSun],
      ["webdav", CloudDownload],
    ],
  ],
  [
    "对象存储",
    [
      ["minio", Database],
      ["s3", Cloud],
      ["oss", CloudCog],
    ],
  ],
  [
    "文件服务器",
    [
      ["smb", HardDrive],
      ["sftp", FolderLock],
      ["ftp", Server],
    ],
  ],
] as const;

const kinds = [...protocols[0][1], ...protocols[1][1], ...protocols[2][1]];
const descriptions: Record<Kind, string> = {
  minio: "私有对象存储",
  s3: "Amazon S3 与兼容服务",
  oss: "阿里云对象存储",
  smb: "局域网共享文件夹",
  sftp: "通过 SSH 访问文件",
  ftp: "FTP 或 TLS 加密传输",
  alipan: "CloudDrive2 · WebDAV",
  baidu: "扫码授权 · 只读",
  webdav: "坚果云、Nextcloud、OpenList",
};
export function DriveIcon({ kind }: { kind: Kind }) {
  const Icon = kinds.find(([id]) => id === kind)?.[1] || Server;
  return (
    <i className={"drive-icon " + kind}>
      <Icon size={20} aria-hidden />
    </i>
  );
}

export function RemoteHome({
  connections,
  open,
  edit,
  pins,
  pin,
  loading,
  refresh,
}: {
  connections: Profile[];
  open: (id: string) => void;
  edit: (item: Profile | Kind) => void;
  pins: string[];
  pin: (id: string) => void;
  loading: boolean;
  refresh: () => void;
}) {
  const [query, setQuery] = useViewState("transient:remote:query", "");
  const [filter, setFilter] = useViewState("transient:remote:filter", "all");
  const shown = connections.filter(({ config, id, needs_secret }) => {
    const kind = driveKind(config);
    if (
      filter !== "all" &&
      filter !== kind &&
      filter !== config.provider.kind &&
      !(filter === "locked" && needs_secret) &&
      !(filter === "pinned" && pins.includes(id)) &&
      !(filter === "readonly" && config.read_only)
    )
      return false;
    return [
      config.label,
      kind,
      config.provider.kind,
      t(providerName[kind]),
      details(config),
      config.provider.kind === "webdav" ? config.provider.service : "",
    ]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  return (
    <div className="remote-home">
      <header className="remote-horizon">
        <RemoteScene />
        <h2>{t("远程存储")}</h2>
        <p>
          {connections.length
            ? t(
                "{0} 个连接 · {1} 个只读 · {2} 个需要凭据",
                connections.length,
                connections.filter((p) => p.config.read_only).length,
                connections.filter((p) => p.needs_secret).length,
              )
            : t("连接云盘、NAS、对象存储或文件服务器，浏览、预览和传输文件。")}
        </p>
        <Button tone="primary" onClick={() => edit("minio")}>
          <Plus size={16} />
          {t("添加连接")}
        </Button>
      </header>
      <div className="remote-shelf table-scroll">
        {connections.length > 0 && (
          <>
            <div className="remote-heading">
              <h3>{t("我的连接")}</h3>
              <label className="search-input">
                <Search size={14} />
                <input
                  type="search"
                  aria-label={t("搜索连接")}
                  placeholder={t("搜索名称、地址或协议")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <Select
                aria-label={t("筛选连接")}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">{t("全部连接")}</option>
                <option value="pinned">{t("已置顶")}</option>
                <option value="readonly">{t("只读")}</option>
                <option value="locked">{t("需要凭据")}</option>
                {kinds.map(([id]) => (
                  <option key={id} value={id}>
                    {t(providerName[id])}
                  </option>
                ))}
              </Select>
              <IconButton
                label={t("刷新连接")}
                disabled={loading}
                onClick={refresh}
              >
                <RefreshCw size={15} className={loading ? "spin" : ""} />
              </IconButton>
            </div>
            {shown.length ? (
              <nav className="remote-drives" aria-label={t("远程连接")}>
                {shown.map((item) => {
                  const { id, config, needs_secret } = item;
                  const pinned = pins.includes(id);
                  return (
                    <div className="remote-drive" key={id}>
                      <button
                        className="remote-connection"
                        title={details(config)}
                        onClick={() => open(id)}
                      >
                        <DriveIcon kind={driveKind(config)} />
                        <span>
                          <strong>{config.label}</strong>
                          <small>{details(config)}</small>
                        </span>
                      </button>
                      <div className="drive-foot">
                        <b>{t(providerName[driveKind(config)])}</b>
                        {config.read_only && <span>{t("只读")}</span>}
                        {needs_secret && (
                          <span className="drive-lock">
                            <KeyRound size={12} />
                            {t("需要凭据")}
                          </span>
                        )}
                        <IconButton
                          label={t("编辑远程连接")}
                          disabled={loading}
                          onClick={() => edit(item)}
                        >
                          <Pencil size={14} />
                        </IconButton>
                        <IconButton
                          label={t(pinned ? "取消置顶" : "置顶连接")}
                          active={pinned}
                          aria-pressed={pinned}
                          onClick={() => pin(id)}
                        >
                          <Pin
                            size={14}
                            fill={pinned ? "currentColor" : "none"}
                          />
                        </IconButton>
                      </div>
                    </div>
                  );
                })}
              </nav>
            ) : (
              <Empty icon={<Search />} title={t("没有匹配的连接")}>
                <Button
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                >
                  {t("重置筛选")}
                </Button>
              </Empty>
            )}
          </>
        )}
        <div className="remote-heading">
          <h3>{t("按协议添加")}</h3>
        </div>
        <div className="remote-kinds">
          {kinds.map(([kind]) => (
            <button
              key={kind}
              className={kind === "webdav" ? "remote-cloud" : undefined}
              aria-label={t("添加 {0} 连接", t(providerName[kind]))}
              onClick={() => edit(kind)}
            >
              <DriveIcon kind={kind} />
              <span>
                <strong>{t(providerName[kind])}</strong>
                <small>{t(descriptions[kind])}</small>
              </span>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
