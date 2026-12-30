import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  BatteryMedium,
  Check,
  Clock3,
  Copy,
  Cpu,
  EyeOff,
  HardDrive,
  Image as ImageIcon,
  Search,
  Sparkles,
  Info,
  Layers,
  Monitor,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import deviceImage from "../assets/system-device.png";
import { useApp } from "../context";
import { useViewState } from "../hooks/useViewState";
import { useAsync } from "../hooks/useAsync";
import { volumeGroups } from "../hooks/useVolumes";
import { request } from "../api";
import { devicePhoto } from "../lib/device-image";
import { getLocale, t } from "../i18n";
import { formatBytes } from "../lib/files";
import {
  displayInfo,
  encryptedVolume,
  securityText,
  systemSummary,
  uptimeText,
  usagePercent,
  usedBytes,
  volumeName,
  type SystemInfo,
} from "../lib/system-info";
import {
  Badge,
  Button,
  ErrorState,
  IconButton,
  Loading,
  Toggle,
} from "../components/ui";

import "../styles/device.css";

const tabs = [
  { id: "overview", label: "概览", icon: Monitor },
  { id: "storage", label: "存储", icon: HardDrive },
  { id: "details", label: "详细信息", icon: Layers },
] as const;
function Details({
  title,
  rows,
  query = "",
}: {
  title: string;
  rows: [string, string | null | undefined, boolean?][];
  query?: string;
}) {
  const app = useApp();
  const visible = rows.filter(([label, value]) =>
    [title, label, value || t("未知")]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  if (!visible.length) return null;
  return (
    <section className="system-detail-section">
      <h3>{title}</h3>
      <dl>
        {visible.map(([label, value, enabled]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={enabled ? "system-protection-enabled" : ""}>
              {enabled === true ? (
                <Check size={12} />
              ) : enabled === false ? (
                <Info size={12} />
              ) : null}{" "}
              {value || t("未知")}
              {value && (
                <IconButton
                  label={t("复制字段 {0}", label)}
                  onClick={() => void app.saveText(value)}
                >
                  <Copy size={13} />
                </IconButton>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
function Usage({
  value,
  label,
  ring = false,
}: {
  value: number | null;
  label: string;
  ring?: boolean;
}) {
  return (
    <div
      className={`${ring ? "system-gauge" : "system-meter"} ${value != null && value >= 90 ? "high" : ""}`}
      role={value === null ? "img" : "meter"}
      aria-label={value === null ? `${label} · ${t("未能读取")}` : label}
      aria-valuemin={value === null ? undefined : 0}
      aria-valuemax={value === null ? undefined : 100}
      aria-valuenow={value ?? undefined}
      aria-valuetext={value === null ? undefined : `${value}%`}
      style={
        ring
          ? {
              background: `conic-gradient(var(--${value != null && value >= 90 ? "danger" : "accent"}) ${value || 0}%, var(--line-strong) 0)`,
            }
          : undefined
      }
    >
      <span style={ring ? undefined : { width: `${value || 0}%` }}>
        {ring ? (value === null ? "—" : `${value}%`) : null}
      </span>
    </div>
  );
}
const powerStates: Record<string, string> = {
  Charging: "充电中",
  Discharging: "使用电池",
  Full: "已充满",
  "Not charging": "未在充电",
  Unknown: "未知",
};

function DeviceImage({ hardware }: { hardware: SystemInfo["hardware"] }) {
  const photo = devicePhoto(hardware);
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const ready = !!photo && loaded === photo.image && failed !== photo.image;
  useEffect(() => {
    if (!photo || ready || failed === photo.image) return;
    const timer = setTimeout(() => setFailed(photo.image), 8000);
    return () => clearTimeout(timer);
  }, [photo, ready, failed]);
  return (
    <figure>
      <div className={`system-device-art ${ready ? "official" : ""}`}>
        <img
          src={deviceImage}
          alt={ready ? "" : t("笔记本电脑示意图")}
          aria-hidden={ready || undefined}
          width={1536}
          height={1024}
          decoding="async"
        />
        {photo && failed !== photo.image && (
          <img
            className={`system-product-photo ${ready ? "ready" : ""}`}
            src={photo.image}
            alt={ready ? t("{0} 官方产品图", photo.name) : ""}
            aria-hidden={!ready || undefined}
            referrerPolicy="no-referrer"
            decoding="async"
            onLoad={() => setLoaded(photo.image)}
            onError={() => setFailed(photo.image)}
          />
        )}
      </div>
    </figure>
  );
}

export function SystemPage() {
  const app = useApp();
  const [query, setQuery] = useState("");
  const [lowSpace, setLowSpace] = useState(false);
  const showImage = app.settings.showSystemImage !== false;
  const [hide, setHide] = useViewState("system:hide", true);
  const [tab, setTab] = useViewState<(typeof tabs)[number]["id"]>(
    "system:tab",
    "overview",
  );
  const data = useAsync(
    () => request<SystemInfo>("system_info", { hide_names: hide }),
    [hide, app.refresh],
  );
  const s = data.data;
  const memory = s?.memory;
  const memoryUsed = usedBytes(memory?.total, memory?.available);
  const memoryPercent = usagePercent(memoryUsed, memory?.total);
  const home = s?.home_disk;
  const homePercent = usagePercent(home?.used, home?.total);
  const disks = [...(s?.disks ?? [])].sort((a, b) =>
    (a.device?.kind ?? "").localeCompare(b.device?.kind ?? ""),
  );
  const lowCount = disks.filter(
    ({ disk }) => (usagePercent(disk?.used, disk?.total) ?? 0) >= 90,
  ).length;
  const displays = s?.displays || [];
  const batteries = s?.batteries || [];
  const session = s?.session;
  const encryption = s?.security?.disk_encryption;
  const encrypted = encryption == null ? null : encryptedVolume(encryption);
  const protections = [
    {
      label: "Secure Boot",
      enabled: s?.security?.secure_boot === true,
      detail: securityText(s?.security?.secure_boot),
    },
    {
      label: "AppArmor",
      enabled: s?.security?.apparmor === true,
      detail: securityText(s?.security?.apparmor),
    },
    {
      label: t("磁盘加密"),
      enabled: encrypted === true,
      detail: t(
        encrypted == null
          ? "未能读取"
          : encrypted
            ? "检测到加密卷"
            : "当前信息无法确定",
      ),
    },
  ];
  return (
    <div className="feature-page system-page">
      <div className="system-page-inner">
        <header className="system-page-heading">
          <nav
            className="system-tabs"
            role="tablist"
            aria-label={t("本机信息分类")}
          >
            {tabs.map((item, index) => (
              <button
                key={item.id}
                id={`system-tab-${item.id}`}
                role="tab"
                aria-selected={tab === item.id}
                aria-controls={`system-panel-${item.id}`}
                tabIndex={tab === item.id ? 0 : -1}
                onClick={() => setTab(item.id)}
                onKeyDown={(event) => {
                  if (
                    !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                      event.key,
                    )
                  )
                    return;
                  event.preventDefault();
                  const next =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : (index +
                            (event.key === "ArrowRight" ? 1 : -1) +
                            tabs.length) %
                          tabs.length;
                  setTab(tabs[next].id);
                  event.currentTarget.parentElement
                    ?.querySelectorAll<HTMLButtonElement>("button")
                    [next]?.focus();
                }}
              >
                <item.icon size={14} />
                {t(item.label)}
              </button>
            ))}
          </nav>
          <div className="system-actions">
            <label>
              <ImageIcon size={13} />
              {t("显示设备图片")}
              <Toggle
                label={t("显示设备图片")}
                checked={showImage}
                onChange={(enabled) =>
                  void app
                    .updateSettings({ showSystemImage: enabled })
                    .catch(() => {})
                }
              />
            </label>
            <label>
              <EyeOff size={13} />
              {t("隐藏名称")}
              <Toggle label={t("隐藏名称")} checked={hide} onChange={setHide} />
            </label>
            <IconButton
              label={t("刷新系统信息")}
              disabled={data.loading}
              onClick={() => void data.refresh()}
            >
              <RefreshCw
                size={15}
                className={data.loading ? "spin" : undefined}
              />
            </IconButton>
            <Button
              disabled={!s || data.loading || !!data.error}
              onClick={() =>
                s && void app.saveText(systemSummary(s, hide, app.boot.version))
              }
            >
              <Copy size={13} />
              {t("复制摘要")}
            </Button>
          </div>
        </header>
        {data.error ? (
          <ErrorState error={data.error} retry={() => void data.refresh()} />
        ) : !s ? (
          <Loading label={t("正在读取设备信息…")} />
        ) : (
          <>
            <div
              role="tabpanel"
              id={`system-panel-${tab}`}
              aria-labelledby={`system-tab-${tab}`}
              className="system-tab-content"
            >
              {tab === "overview" && (
                <>
                  <section
                    className={`system-device-story${showImage ? "" : " without-image"}`}
                    aria-label={t("设备概览")}
                  >
                    {showImage && <DeviceImage hardware={s.hardware} />}
                    <div className="system-device-copy">
                      <p className="system-eyebrow">
                        {s.hardware?.vendor || "LINUX"}
                      </p>
                      <h3>
                        {s.hardware?.family ||
                          s.hardware?.model ||
                          t("我的电脑")}
                      </h3>
                      <p className="system-os">{s.os || t("未知系统")}</p>
                      <div className="system-identity">
                        {hide ? (
                          <>
                            <EyeOff size={12} />
                            {t("设备名称已隐藏")}
                          </>
                        ) : (
                          s.hostname || t("未知")
                        )}
                        {s.hardware?.family &&
                          s.hardware.model &&
                          s.hardware.model !== s.hardware.family && (
                            <span> · {s.hardware.model}</span>
                          )}
                      </div>
                      <div className="system-device-specs">
                        <div className="system-cpu-spec">
                          <Cpu size={16} />
                          <span>
                            <small>{t("处理器")}</small>
                            <strong>{s.cpu || t("未知")}</strong>
                          </span>
                        </div>
                        <div>
                          <Layers size={16} />
                          <span>
                            <small>{t("物理内存")}</small>
                            <strong>{formatBytes(memory?.total)}</strong>
                          </span>
                        </div>
                        <div>
                          <Monitor size={16} />
                          <span>
                            <small>{t("架构")}</small>
                            <strong>
                              {s.hardware?.architecture || t("未知")}
                            </strong>
                          </span>
                        </div>
                      </div>
                    </div>
                  </section>
                  <div className="system-quickline">
                    <span>
                      <Clock3 size={13} />
                      {t("已运行")} {uptimeText(s.uptime_seconds)}
                    </span>
                    <span>
                      <Cpu size={13} />
                      {s.threads ? t("{0} 个逻辑处理器", s.threads) : t("未知")}
                    </span>
                    {session?.desktop && (
                      <span>
                        {session.desktop}
                        {session.type && ` · ${session.type}`}
                      </span>
                    )}
                    {batteries[0]?.capacity != null && (
                      <span>
                        <BatteryMedium size={14} />
                        {batteries[0].capacity}% ·{" "}
                        {t(
                          powerStates[batteries[0].status || ""] ||
                            batteries[0].status ||
                            "未知",
                        )}
                      </span>
                    )}
                  </div>
                  <div className="system-resource-pair">
                    <section>
                      <Usage ring value={memoryPercent} label={t("内存占用")} />
                      <div>
                        <h3>{t("内存占用")}</h3>
                        <strong>
                          {formatBytes(memoryUsed)}
                          <small>/ {formatBytes(memory?.total)}</small>
                        </strong>
                        <p>
                          {t("当前可用 {0}", formatBytes(memory?.available))}
                        </p>
                      </div>
                    </section>
                    <section>
                      <Usage ring value={homePercent} label={t("主目录存储")} />
                      <div>
                        <h3>{t("主目录存储")}</h3>
                        <strong>
                          {formatBytes(home?.used)}
                          <small>/ {formatBytes(home?.total)}</small>
                        </strong>
                        <p>{t("可用 {0}", formatBytes(home?.free))}</p>
                      </div>
                      <IconButton
                        label={t("查看存储卷")}
                        onClick={() => setTab("storage")}
                      >
                        <ArrowUpRight size={15} />
                      </IconButton>
                    </section>
                  </div>
                  <div className="system-overview-notes">
                    <span>
                      <ShieldCheck size={14} />
                      {t("安全与启动")}
                    </span>
                    {protections.map((item) => (
                      <span
                        key={item.label}
                        className={item.enabled ? "enabled" : ""}
                      >
                        {item.enabled && <Check size={12} />}
                        {item.label} · {item.detail}
                      </span>
                    ))}
                  </div>
                </>
              )}
              {tab === "storage" && (
                <section className="system-storage-list">
                  <header>
                    <h3>{t("存储空间")}</h3>
                    <span className="flex-1">
                      {t("{0} 个挂载卷", disks.length)}
                    </span>
                    {lowCount > 0 && (
                      <button
                        className="system-low"
                        aria-pressed={lowSpace}
                        onClick={() => setLowSpace(!lowSpace)}
                      >
                        {t("空间紧张")} · {lowCount}
                      </button>
                    )}
                    <Button onClick={() => app.navigate({ type: "clean" })}>
                      <Sparkles size={14} />
                      {t("智能清理")}
                    </Button>
                  </header>
                  {disks.length ? (
                    disks.map((volume, index) => {
                      const percent = usagePercent(
                        volume.disk?.used,
                        volume.disk?.total,
                      );
                      if (
                        lowSpace &&
                        lowCount > 0 &&
                        (percent == null || percent < 90)
                      )
                        return null;
                      const availablePath =
                        !hide || volume.path === "/" || volume.path === "/home"
                          ? volume.path
                          : null;
                      const group = volumeGroups.find(
                        (g) => g.id === volume.device?.kind,
                      );
                      const Icon = group?.icon ?? HardDrive;
                      return (
                        <article key={volume.path || index}>
                          <Icon size={19} />
                          <div className="system-volume-name">
                            <h4>
                              {volumeName(volume, index, hide)}
                              {group && <Badge>{t(group.title)}</Badge>}
                              {volume.read_only && <Badge>{t("只读")}</Badge>}
                            </h4>
                            <p>
                              {!hide && volume.path
                                ? volume.path
                                : volume.filesystem || t("未知")}
                            </p>
                          </div>
                          <div className="system-volume-capacity">
                            <strong>
                              {t("可用 {0}", formatBytes(volume.disk?.free))}
                            </strong>
                            <span>
                              {t(
                                "已用 {0} / {1}",
                                formatBytes(volume.disk?.used),
                                formatBytes(volume.disk?.total),
                              )}
                            </span>
                          </div>
                          <div className="system-volume-usage">
                            <Usage
                              value={percent}
                              label={volumeName(volume, index, hide)}
                            />
                            <small>
                              {percent == null ? "—" : `${percent}%`}
                              {percent != null &&
                                percent >= 90 &&
                                ` · ${t("空间紧张")}`}
                            </small>
                          </div>
                          <IconButton
                            label={
                              availablePath
                                ? t(
                                    "打开存储位置 {0}",
                                    volumeName(volume, index, hide),
                                  )
                                : t("显示名称后可定位此存储卷")
                            }
                            disabled={!availablePath}
                            onClick={() =>
                              availablePath &&
                              app.navigate({
                                type: "folder",
                                path: availablePath,
                              })
                            }
                          >
                            <ArrowUpRight size={15} />
                          </IconButton>
                        </article>
                      );
                    })
                  ) : (
                    <p className="system-unavailable">
                      {t("当前环境未提供存储信息。")}
                    </p>
                  )}
                  <Details
                    title={t("内存与负载")}
                    rows={[
                      [t("物理内存"), formatBytes(memory?.total)],
                      [t("当前可用"), formatBytes(memory?.available)],
                      [
                        t("交换空间"),
                        memory?.swap_total === 0
                          ? t("未配置交换空间")
                          : `${formatBytes(usedBytes(memory?.swap_total, memory?.swap_free))} / ${formatBytes(memory?.swap_total)}`,
                      ],
                      [
                        t("系统负载（1 / 5 / 15 分钟）"),
                        s.load_average
                          ?.map((value) =>
                            value.toLocaleString(getLocale(), {
                              maximumFractionDigits: 2,
                            }),
                          )
                          .join(" / "),
                      ],
                    ]}
                  />
                </section>
              )}
              {tab === "details" && (
                <>
                  <div className="system-filter search-input">
                    <Search size={14} />
                    <input
                      aria-label={t("查找配置项或参数值")}
                      placeholder={t("查找配置项或参数值")}
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <div className="system-details-grid">
                    <Details
                      query={query}
                      title={t("硬件配置")}
                      rows={[
                        [
                          t("设备型号"),
                          [
                            s.hardware?.vendor,
                            s.hardware?.family,
                            s.hardware?.model,
                          ]
                            .filter(Boolean)
                            .join(" "),
                        ],
                        [t("处理器"), s.cpu],
                        [
                          t("逻辑处理器"),
                          s.threads == null ? null : String(s.threads),
                        ],
                        [t("物理内存"), formatBytes(memory?.total)],
                        [t("架构"), s.hardware?.architecture],
                      ]}
                    />
                    <Details
                      query={query}
                      title={t("系统环境")}
                      rows={[
                        [t("操作系统"), s.os],
                        [t("内核"), s.kernel],
                        [t("桌面环境"), session?.desktop],
                        [t("会话协议"), session?.type],
                        [t("时区"), session?.timezone],
                        [t("固件启动"), session?.firmware],
                        [t("持续运行"), uptimeText(s.uptime_seconds)],
                      ]}
                    />
                    <Details
                      query={query}
                      title={t("显示输出")}
                      rows={
                        displays.length
                          ? displays.map((display, index) => {
                              const screen = displayInfo(display);
                              return [
                                t("显示器 {0}", index + 1),
                                [
                                  screen.resolution || t("分辨率未提供"),
                                  screen.name,
                                  screen.primary && t("主显示输出"),
                                ]
                                  .filter(Boolean)
                                  .join(" · "),
                              ];
                            })
                          : [[t("显示信息"), t("显示信息暂不可用")]]
                      }
                    />
                    <Details
                      query={query}
                      title={t("电源与电池")}
                      rows={
                        batteries.length
                          ? batteries.map((battery, index) => [
                              t("电池 {0}", index + 1),
                              `${battery.capacity == null ? t("未知") : `${Math.min(100, Math.max(0, battery.capacity))}%`} · ${t(powerStates[battery.status || ""] || battery.status || "未知")}`,
                            ])
                          : [[t("电池"), t("未检测到电池")]]
                      }
                    />
                    <Details
                      query={query}
                      title={t("安全与启动")}
                      rows={protections.map((item) => [
                        item.label,
                        item.detail,
                        item.enabled,
                      ])}
                    />
                  </div>
                  <p className="system-no-match muted">{t("没有匹配的结果")}</p>
                </>
              )}
            </div>
            <footer className="system-footer">
              <span>
                {s.captured_at
                  ? t(
                      "更新于 {0}",
                      new Date(s.captured_at * 1000).toLocaleTimeString(
                        getLocale(),
                        { hour: "2-digit", minute: "2-digit" },
                      ),
                    )
                  : t("本机读取")}
              </span>
              <span>FileManager {app.boot.version}</span>
              <Button onClick={() => app.navigate({ type: "settings" })}>
                {t("查看应用资源")}
                <ArrowUpRight size={13} />
              </Button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
