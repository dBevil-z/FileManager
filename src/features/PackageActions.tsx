import { useState } from "react";
import {
  ArrowDownToLine,
  Copy,
  Database,
  FileSpreadsheet,
  FolderOpen,
  Gauge,
  Terminal,
  X,
} from "lucide-react";
import { useApp } from "../context";
import { t } from "../i18n";
import { errorText, request } from "../api";
import { useTask } from "../hooks/useTask";
import { displayPath, formatBytes } from "../lib/files";
import {
  installCommands,
  packageCSV,
  type SoftwareCache,
  type SoftwarePackage,
} from "../lib/packages";
import { Button, Empty, IconButton, Modal } from "../components/ui";

export function PackageExport({
  items,
  selected,
}: {
  items: SoftwarePackage[];
  selected: boolean;
}) {
  const app = useApp();
  const [dialog, setDialog] = useState<{
    items: SoftwarePackage[];
    selected: boolean;
  }>();
  const [busy, setBusy] = useState(false);
  const commands = dialog ? installCommands(dialog.items) : [];
  async function save(script: boolean) {
    if (!dialog) return;
    setDialog(undefined);
    setBusy(true);
    try {
      const [directory] = await app.pickFiles({
        directories: true,
        multiple: false,
      });
      if (!directory) return;
      const name =
        "FileManager-packages-" +
        new Date().toISOString().replace(/[:.]/g, "-") +
        (script ? ".sh" : ".csv");
      const text = script
        ? "#!/usr/bin/env bash\n# Review each command before running. Versions are not pinned.\n" +
          commands.join("\n") +
          "\n"
        : packageCSV(dialog.items);
      await request("create_text", { directory, name, text });
      app.notify(t("已导出 {0}", name));
    } catch (e) {
      app.notify(errorText(e), true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        disabled={busy || !items.length}
        onClick={() => setDialog({ items, selected })}
        aria-label={t("导出清单")}
        title={t("导出清单")}
      >
        <ArrowDownToLine size={14} />
        <span>{t("导出清单")}</span>
      </Button>
      {dialog && (
        <Modal
          icon={<ArrowDownToLine size={16} />}
          title={t("导出清单")}
          className="pkg-export"
          onClose={() => setDialog(undefined)}
        >
          <p>
            {dialog.selected
              ? t("导出已勾选的 {0} 项", dialog.items.length)
              : t("导出当前筛选的全部 {0} 项", dialog.items.length)}
          </p>
          <button onClick={() => void save(false)}>
            <FileSpreadsheet size={20} />
            <span>
              {t("CSV 软件包清单")}
              <small>{t("包含名称、版本、来源、大小和安装类型。")}</small>
            </span>
          </button>
          <button disabled={!commands.length} onClick={() => void save(true)}>
            <Terminal size={20} />
            <span>
              {t("安装脚本 · {0} 条命令", commands.length)}
              <small>
                {t(
                  "跳过自动依赖、旧版本、残留配置和缺少命令的项目。生成脚本不锁定版本，不会自动运行。",
                )}
              </small>
            </span>
          </button>
        </Modal>
      )}
    </>
  );
}

export function PackageCaches({ caches }: { caches: SoftwareCache[] }) {
  if (!caches.length)
    return (
      <Empty
        title={t("没有发现已知的软件缓存")}
        icon={<Database size={28} />}
      />
    );
  return (
    <div className="pkg-caches">
      <p>
        {t(
          "按需统计缓存目录。清理命令只会复制，执行前请核对工具的实际缓存位置。",
        )}
      </p>
      {caches.map((c) => (
        <CacheRow key={c.path} cache={c} />
      ))}
    </div>
  );
}
function CacheRow({ cache }: { cache: SoftwareCache }) {
  const app = useApp();
  const task = useTask<{
    size: number;
    files: number;
    errors: number;
    truncated: boolean;
  }>();
  const value = task.result;
  return (
    <section>
      <header>
        <span className="pkg-icon manual">
          <Database size={17} />
        </span>
        <div className="flex-1">
          <strong>{cache.name}</strong>
          <div title={cache.path}>{displayPath(cache.path, app.boot.home)}</div>
        </div>
        {value && (
          <div className="pkg-measure">
            <strong>{formatBytes(value.size)}</strong>
            <div>
              {t("{0} 个文件", value.files)}
              {(!!value.errors || value.truncated) && " · " + t("部分统计")}
            </div>
          </div>
        )}
        <IconButton
          label={t("打开文件夹")}
          onClick={() => app.openTab(cache.path)}
        >
          <FolderOpen size={16} />
        </IconButton>
        {task.busy ? (
          <Button onClick={task.cancel}>
            <X size={14} />
            {t("取消")}
          </Button>
        ) : (
          <Button
            onClick={() => void task.run("folder_size", { path: cache.path })}
          >
            <Gauge size={14} />
            {value ? t("重新统计") : t("统计大小")}
          </Button>
        )}
      </header>
      {task.error && <p className="inline-warning">{t(task.error)}</p>}
      {cache.command && (
        <div>
          <code>{cache.command}</code>
          <Button onClick={() => void app.saveText(cache.command)}>
            <Copy size={13} />
            {t("复制清理命令")}
          </Button>
        </div>
      )}
    </section>
  );
}
