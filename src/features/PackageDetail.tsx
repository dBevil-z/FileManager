import { useState } from "react";
import {
  ArrowLeft,
  ArrowUpCircle,
  Box,
  ChevronRight,
  Copy,
  FolderOpen,
  History,
  Package,
  PackageOpen,
  Puzzle,
  Search,
  X,
} from "lucide-react";
import { useApp } from "../context";
import { t } from "../i18n";
import { request, errorText } from "../api";
import { useAsync } from "../hooks/useAsync";
import { Button, ErrorState, IconButton, Loading } from "../components/ui";
import { formatBytes } from "../lib/files";
import {
  packageVersion,
  reasons,
  type PackageDetails,
  type SoftwarePackage,
} from "../lib/packages";

export function PackageIcon({ pkg }: { pkg: SoftwarePackage }) {
  const Icon = pkg.update_version
    ? ArrowUpCircle
    : {
        manual: Package,
        dependency: Puzzle,
        residual: PackageOpen,
        old_version: History,
        unknown: Box,
      }[pkg.reason];
  return (
    <span
      className={"pkg-icon " + (pkg.update_version ? "update" : pkg.reason)}
    >
      <Icon size={17} />
    </span>
  );
}

export function PackageDetail({
  item,
  items,
  close,
}: {
  item: SoftwarePackage;
  items: SoftwarePackage[];
  close: () => void;
}) {
  const [trail, setTrail] = useState<SoftwarePackage[]>([]);
  const [tab, setTab] = useState("info");
  const pkg = trail.at(-1) || item;
  const showApt = pkg.manager === "apt" && pkg.reason !== "residual";
  return (
    <aside className="pkg-detail" aria-label={t("软件包信息")}>
      <header>
        {trail.length > 0 && (
          <IconButton
            label={t("返回上一个软件包")}
            onClick={() => {
              setTrail(trail.slice(0, -1));
              setTab("dependencies");
            }}
          >
            <ArrowLeft size={15} />
          </IconButton>
        )}
        <PackageIcon pkg={pkg} />
        <strong className="flex-1" title={pkg.name}>
          {pkg.name}
        </strong>
        <CopyButton text={pkg.name} label={t("复制包名")} />
        <IconButton label={t("关闭软件包详情")} onClick={close}>
          <X size={16} />
        </IconButton>
      </header>
      {showApt && (
        <div className="pkg-detail-tabs">
          {[
            ["info", "概览"],
            ["dependencies", "依赖关系"],
            ["files", "安装文件"],
          ].map(([id, label]) => (
            <button
              key={id}
              aria-pressed={id === tab}
              onClick={() => setTab(id)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      )}
      {tab === "info" ? (
        <PackageOverview pkg={pkg} />
      ) : (
        <PackageContents
          key={pkg.id}
          pkg={pkg}
          tab={tab}
          items={items}
          jump={(next) => {
            setTrail([...trail, next]);
            setTab("info");
          }}
        />
      )}
    </aside>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const app = useApp();
  return (
    <IconButton label={label} onClick={() => void app.saveText(text)}>
      <Copy size={14} />
    </IconButton>
  );
}

function PackageOverview({ pkg: p }: { pkg: SoftwarePackage }) {
  const info = [
    [t("版本"), t(p.version || "未知")],
    [t("候选版本"), p.update_version],
    [t("来源"), p.manager],
    [t("架构"), p.architecture],
    [t("修订号"), p.revision],
    [t("分支"), p.branch],
    [t("安装范围"), p.installation],
    [t("仓库"), p.origin],
    [t("安装类型"), t(reasons[p.reason])],
    [t("占用空间"), p.size == null ? t("未知") : formatBytes(p.size)],
  ];
  const commands = [
    [t("复制更新命令"), p.update_command],
    [t("复制安装命令"), p.install_command],
    [
      p.reason === "residual" ? t("复制清除残留命令") : t("复制卸载命令"),
      p.uninstall_command,
    ],
  ];
  return (
    <div className="pkg-overview">
      {p.description && <p>{t(p.description)}</p>}
      <dl>
        {info.map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      {commands.map(
        ([label, cmd]) =>
          cmd && (
            <div className="pkg-command" key={label}>
              <div>
                {label}
                <CopyButton label={label!} text={cmd} />
              </div>
              <code>{cmd}</code>
            </div>
          ),
      )}
      <p className="muted">{t("命令只会复制到剪贴板，请在终端核对后执行。")}</p>
    </div>
  );
}

function PackageContents({
  pkg,
  tab,
  items,
  jump,
}: {
  pkg: SoftwarePackage;
  tab: string;
  items: SoftwarePackage[];
  jump: (p: SoftwarePackage) => void;
}) {
  const app = useApp();
  const details = useAsync(
    () =>
      request<PackageDetails>("package_details", {
        manager: pkg.manager,
        name: pkg.name,
      }),
    [pkg.id],
  );
  if (details.loading) return <Loading />;
  if (details.error || !details.data)
    return <ErrorState error={t(details.error)} retry={details.refresh} />;
  const data = details.data;
  return (
    <DetailList
      key={tab}
      files={tab === "files"}
      data={data}
      open={(path) =>
        void app.revealFile?.(path).catch((e) => app.notify(errorText(e), true))
      }
      related={
        new Map(
          items
            .filter((i) => i.manager === "apt" && i.reason !== "residual")
            .map((i) => [i.name, i]),
        )
      }
      jump={jump}
    />
  );
}

function DetailList({
  files,
  data,
  open,
  related,
  jump,
}: {
  files: boolean;
  data: PackageDetails;
  open: (path: string) => void;
  related: Map<string, SoftwarePackage>;
  jump: (p: SoftwarePackage) => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(60);
  const filter = (rows: string[]) =>
    rows.filter((row) =>
      row.toLowerCase().includes(query.trim().toLowerCase()),
    );
  const paths = files ? filter(data.files) : [];
  return (
    <div className="pkg-contents">
      <div className="search-input">
        <Search size={14} />
        <input
          aria-label={t("筛选当前列表")}
          placeholder={t("筛选当前列表")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(60);
          }}
        />
      </div>
      <div className="pkg-entries" key={query}>
        {files ? (
          <>
            <h4>{t("已登记路径 {0} / {1}", paths.length, data.file_count)}</h4>
            {data.truncated && (
              <p className="inline-warning">
                {t("路径过多，仅显示和筛选已载入的部分。")}
              </p>
            )}
            {paths.slice(0, limit).map((path) => (
              <div className="pkg-path" key={path}>
                <button title={t("显示所在位置")} onClick={() => open(path)}>
                  <FolderOpen size={14} />
                  <span>{path}</span>
                </button>
                <CopyButton label={t("复制路径")} text={path} />
              </div>
            ))}
            {paths.length > limit && (
              <Button onClick={() => setLimit(limit + 60)}>
                {t("载入更多")}
              </Button>
            )}
          </>
        ) : (
          <>
            <p className="muted">
              {t("仅列出本机已安装包中直接声明的依赖，不包含虚拟包解析。")}
            </p>
            {(
              [
                ["直接依赖", data.dependencies],
                ["被以下软件包依赖", data.reverse_dependencies],
              ] as const
            ).map(([name, list]) => {
              const matches = filter(list);
              return (
                <section key={name}>
                  <h4>
                    {t(name)} · {matches.length}
                  </h4>
                  {matches.slice(0, limit).map((name) => {
                    const p = related.get(name);
                    return (
                      <button
                        className="pkg-link"
                        key={name}
                        disabled={!p}
                        onClick={() => p && jump(p)}
                      >
                        <span className="flex-1">{name}</span>
                        {p && (
                          <>
                            <small>{packageVersion(p)}</small>
                            <ChevronRight size={14} />
                          </>
                        )}
                      </button>
                    );
                  })}
                  {matches.length > limit && (
                    <Button onClick={() => setLimit(limit + 60)}>
                      {t("载入更多")}
                    </Button>
                  )}
                </section>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
