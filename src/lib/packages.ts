import { t } from "../i18n";

export const reasons = {
  manual: "手动安装",
  dependency: "依赖",
  residual: "残留配置",
  old_version: "旧版本",
  unknown: "未知",
};
export type SoftwarePackage = {
  id: string;
  name: string;
  manager: string;
  version: string;
  reason: keyof typeof reasons;
  size: number | null;
  description: string;
  install_command: string;
  uninstall_command: string;
  update_version?: string;
  update_command?: string;
  revision?: string;
  architecture?: string;
  origin?: string;
  installation?: string;
  branch?: string;
};
export type SoftwareCache = { name: string; path: string; command: string };
export type PackageReport = {
  items: SoftwarePackage[];
  managers: string[];
  caches: SoftwareCache[];
  errors: { manager: string; error: string; kind?: string }[];
};
export type PackageDetails = {
  dependencies: string[];
  reverse_dependencies: string[];
  files: string[];
  file_count: number;
  truncated: boolean;
};

export const isInstalled = (p: SoftwarePackage) =>
  p.reason !== "old_version" && p.reason !== "residual";
export const packageSize = (items: SoftwarePackage[]) =>
  items.reduce((total, p) => total + (p.size ?? 0), 0);
export function packageSections(items: SoftwarePackage[]) {
  const installed = items.filter(isInstalled);
  const editions = new Map<string, Set<string>>();
  for (const p of items) {
    if (p.reason === "residual") continue;
    const key = p.manager + ":" + p.name;
    const versions = editions.get(key) || new Set<string>();
    versions.add(JSON.stringify([p.version, p.revision, p.branch]));
    editions.set(key, versions);
  }
  return {
    installed,
    updates: installed.filter((p) => p.update_version),
    versions: items.filter(
      (p) =>
        p.reason === "old_version" ||
        (p.reason !== "residual" &&
          (editions.get(p.manager + ":" + p.name)?.size || 0) > 1),
    ),
    residual: items.filter((p) => p.reason === "residual"),
  };
}

export function packageVersion(p: SoftwarePackage) {
  return [t(p.version || "未知"), p.revision && "r" + p.revision, p.branch]
    .filter(Boolean)
    .join(" · ");
}

export function packageCSV(items: SoftwarePackage[]) {
  const rows = [
    [
      t("名称"),
      t("来源"),
      t("版本"),
      t("候选版本"),
      t("架构"),
      t("修订号"),
      t("分支"),
      t("安装范围"),
      t("仓库"),
      t("安装类型"),
      t("大小（字节）"),
      t("描述"),
    ],
    ...items.map((p) => [
      p.name,
      p.manager,
      p.version,
      p.update_version,
      p.architecture,
      p.revision,
      p.branch,
      p.installation,
      p.origin,
      t(reasons[p.reason]),
      p.size,
      t(p.description),
    ]),
  ];
  // Quoting by itself does not stop spreadsheets evaluating a cell as a formula.
  const cell = (value: unknown) => {
    const s = String(value ?? "");
    return (
      '"' +
      (/^[\s\u0000-\u001f]*[=+@-]/u.test(s) ? "'" : "") +
      s.replaceAll('"', '""') +
      '"'
    );
  };
  return (
    "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
  );
}
export function installCommands(items: SoftwarePackage[]) {
  return [
    ...new Set(
      items
        .filter((p) => isInstalled(p) && p.reason !== "dependency")
        .map((p) => p.install_command)
        .filter((cmd) => cmd && !/[\r\n]/.test(cmd)),
    ),
  ];
}
