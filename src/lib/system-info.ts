import { getLocale, t } from "../i18n";
import { formatBytes } from "./files";

export type DiskUsage = {
  total: number | null;
  used: number | null;
  free: number | null;
};
export type SystemVolume = {
  device?: { kind: "external" | "phone" };
  path: string | null;
  name: string | null;
  filesystem: string;
  read_only?: boolean;
  disk: DiskUsage | null;
};
export type SystemInfo = {
  os?: string | null;
  kernel?: string | null;
  hostname?: string | null;
  user?: string | null;
  cpu?: string | null;
  threads?: number | null;
  hardware?: {
    vendor?: string | null;
    model?: string | null;
    family?: string | null;
    architecture?: string | null;
  };
  session?: {
    desktop?: string | null;
    type?: string | null;
    timezone?: string | null;
    firmware?: string | null;
  };
  memory?: {
    total: number | null;
    available: number | null;
    swap_total: number | null;
    swap_free: number | null;
  };
  home_disk?: DiskUsage | null;
  disks?: SystemVolume[];
  displays?: string[] | null;
  batteries?: {
    name: string;
    capacity: number | null;
    status: string | null;
  }[];
  security?: {
    secure_boot?: boolean | null;
    apparmor?: boolean | null;
    disk_encryption?: unknown;
  };
  load_average?: number[] | null;
  uptime_seconds?: number | null;
  captured_at?: number | null;
};

export function usedBytes(
  total: number | null | undefined,
  available: number | null | undefined,
) {
  return total != null &&
    available != null &&
    Number.isFinite(total) &&
    Number.isFinite(available) &&
    total >= 0 &&
    available >= 0
    ? Math.max(0, total - available)
    : null;
}
export function usagePercent(
  used: number | null | undefined,
  total: number | null | undefined,
) {
  return used != null &&
    total != null &&
    Number.isFinite(used) &&
    Number.isFinite(total) &&
    total > 0
    ? Math.max(0, Math.min(100, Math.round((used / total) * 100)))
    : null;
}
export function uptimeText(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0)
    return t("未知");
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 1440)
    return t(
      "{0} 天 {1} 小时",
      Math.floor(minutes / 1440),
      Math.floor((minutes % 1440) / 60),
    );
  if (minutes >= 60)
    return t("{0} 小时 {1} 分钟", Math.floor(minutes / 60), minutes % 60);
  return t("{0} 分钟", minutes);
}
export function volumeName(volume: SystemVolume, index: number, hide: boolean) {
  if (volume.path === "/") return t("系统磁盘");
  if (volume.path === "/home") return t("用户目录卷");
  return hide
    ? t("存储卷 {0}", index + 1)
    : volume.name || volume.path || t("存储卷 {0}", index + 1);
}
export function encryptedVolume(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const node = value as Record<string, unknown>;
  return (
    node.type === "crypt" ||
    [node.blockdevices, node.children].some(
      (items) => Array.isArray(items) && items.some(encryptedVolume),
    )
  );
}
export const securityText = (value: boolean | null | undefined) =>
  t(value == null ? "未能读取" : value ? "已启用" : "未启用");
export function displayInfo(value: string) {
  return {
    name: value.split(/\s+/)[0],
    resolution:
      value.match(/\b\d+x\d+(?=[+-]\d)/)?.[0]?.replace("x", " × ") || null,
    primary: /\bprimary\b/.test(value),
  };
}
export function systemSummary(
  info: SystemInfo,
  hide: boolean,
  version: string,
) {
  const row = (label: string, value: unknown) =>
    `${label}: ${value == null || value === "" ? t("未知") : String(value)}`;
  const memory = info.memory;
  const session = info.session;
  const result = [
    `FileManager ${version} · ${t("系统信息摘要")}`,
    row(
      t("设备型号"),
      [
        ...new Set(
          [
            info.hardware?.vendor,
            info.hardware?.family,
            info.hardware?.model,
          ].filter(Boolean),
        ),
      ].join(" "),
    ),
    row(t("操作系统"), info.os),
    row(t("内核"), info.kernel),
    row(t("处理器"), info.cpu),
    row(t("逻辑处理器"), info.threads),
    row(t("架构"), info.hardware?.architecture),
    row(t("物理内存"), formatBytes(memory?.total)),
    row(t("当前可用"), formatBytes(memory?.available)),
    row(t("交换空间"), formatBytes(memory?.swap_total)),
    row(t("已运行"), uptimeText(info.uptime_seconds)),
    row(t("桌面环境"), session?.desktop),
    row(t("会话协议"), session?.type),
    row(t("时区"), session?.timezone),
    row("Secure Boot", securityText(info.security?.secure_boot)),
    row("AppArmor", securityText(info.security?.apparmor)),
    row(
      t("磁盘加密"),
      info.security?.disk_encryption == null
        ? t("未能读取")
        : encryptedVolume(info.security.disk_encryption)
          ? t("检测到加密卷")
          : t("当前信息无法确定"),
    ),
  ];
  if (!hide)
    result.splice(
      2,
      0,
      row(t("设备名称"), info.hostname),
      row(t("当前用户"), info.user),
    );
  for (const [index, volume] of (info.disks || []).entries()) {
    result.push(
      row(
        volumeName(volume, index, hide),
        `${volume.filesystem} · ${formatBytes(volume.disk?.total)} · ${t("可用 {0}", formatBytes(volume.disk?.free))}`,
      ),
    );
    if (!hide && volume.path) result.push(row(t("挂载位置"), volume.path));
  }
  if (info.load_average?.length === 3)
    result.push(
      row(
        t("系统负载（1 / 5 / 15 分钟）"),
        info.load_average
          .map((v) =>
            v.toLocaleString(getLocale(), { maximumFractionDigits: 2 }),
          )
          .join(" / "),
      ),
    );
  result.push(row(t("显示输出"), info.displays?.length || t("当前会话未提供")));
  for (const battery of info.batteries || [])
    result.push(
      row(
        t("电池"),
        battery.capacity == null ? t("未知") : `${battery.capacity}%`,
      ),
    );
  if (hide) result.push(t("设备名、用户名与个人挂载位置已隐藏。"));
  return result.join("\n");
}
