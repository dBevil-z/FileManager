import { useMemo } from "react";
import { Database, Folder, HardDrive } from "lucide-react";
import { request } from "../api";
import { useAsync } from "../hooks/useAsync";
import { useTask } from "../hooks/useTask";
import { t } from "../i18n";
import { formatBytes } from "../lib/files";
import { usagePercent, type DiskUsage } from "../lib/system-info";
import type { Connection } from "../features/RemoteBrowser";
import type { Entry } from "../types";

type Capacity = { disk: DiskUsage | null };
type Summary = Capacity & {
  size: number;
  files: number;
  folders: number;
  errors: number;
  truncated: boolean;
};

export function DirectoryUsage({
  path,
  entries,
  partial,
  conn,
  supportsCapacity,
  minio,
}: {
  path: string;
  entries: (Pick<Entry, "is_dir" | "size"> &
    Partial<Pick<Entry, "device" | "inode">>)[];
  partial: boolean;
  conn?: Connection;
  supportsCapacity?: boolean;
  minio?: boolean;
}) {
  const op = conn ? "remote_usage" : "directory_usage";
  const args = { ...conn, path };
  const supported = !conn || supportsCapacity;
  const capacity = useAsync(
    () => (supported ? request<Capacity>(op, args) : Promise.resolve(null)),
    [path, conn?.id, conn?.bucket, conn?.revision, supported],
  );
  const task = useTask<Summary>();
  const scan = task.result;
  const disk = scan?.disk ?? capacity.data?.disk;
  const percent = usagePercent(disk?.used, disk?.total);
  const { files, known, size } = useMemo(() => {
    let files = 0,
      known = 0,
      size = 0;
    const seen = new Set<string>();
    for (const entry of entries) {
      if (entry.is_dir) continue;
      files++;
      if (entry.size == null) continue;
      known++;
      const { device, inode } = entry;
      if (
        inode &&
        Number.isSafeInteger(inode) &&
        Number.isSafeInteger(device)
      ) {
        const key = `${device}:${inode}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      size += entry.size;
    }
    return { files, known, size };
  }, [entries]);
  const label = scan
    ? scan.truncated || scan.errors
      ? t("目录（部分）")
      : t("目录（含子目录）")
    : partial
      ? conn
        ? t("本页文件")
        : t("已载入文件")
      : t("本层文件");
  const counts = t(
    "{0} 个文件夹 · {1} 个文件",
    scan?.folders ?? entries.length - files,
    scan?.files ?? files,
  );
  return (
    <div className="directory-usage">
      <span className="usage-folder" title={counts}>
        <Folder size={13} aria-hidden="true" />
        {label}{" "}
        {scan
          ? formatBytes(scan.size)
          : known === files
            ? formatBytes(size)
            : known
              ? t("至少 {0}", formatBytes(size))
              : "—"}
        <button
          type="button"
          onClick={() =>
            task.busy
              ? task.cancel()
              : void task.run(op, { ...args, recursive: true })
          }
        >
          {task.busy ? t("取消统计") : scan ? t("重新统计") : t("含子目录统计")}
        </button>
      </span>
      {task.error && (
        <span role="alert" className="danger-text" title={t(task.error)}>
          {t("统计失败")}
        </span>
      )}
      {!minio && (
        <span className="usage-disk" title={capacity.error || undefined}>
          <HardDrive size={13} aria-hidden="true" />
          {disk && percent !== null ? (
            <>
              {t(
                "已用 {0} / {1}",
                formatBytes(disk.used),
                formatBytes(disk.total),
              )}
              <progress
                max={100}
                value={percent}
                aria-label={t("磁盘使用率")}
              />
              {t("可用 {0}", formatBytes(disk.free))}
            </>
          ) : supported && capacity.loading ? (
            t("正在读取磁盘容量…")
          ) : conn ? (
            t("远端未提供容量")
          ) : (
            t("磁盘容量不可用")
          )}
        </span>
      )}
    </div>
  );
}

type BucketUsage = {
  used: number;
  total: number | null;
  prefix: boolean;
  partial: boolean;
  reported: boolean;
};

export function MinioBucketUsage({ conn }: { conn: Connection }) {
  const info = useAsync(
    () => request<BucketUsage>("remote_bucket_usage", conn),
    [conn.id, conn.revision, conn.bucket],
  );
  const task = useTask<BucketUsage>();
  const stats = task.result ?? info.data;
  const total = info.data?.total;
  const percent = usagePercent(stats?.used, total);
  return (
    <span
      className="usage-disk"
      role="status"
      title={
        task.error ||
        info.error ||
        (stats?.reported
          ? t("MinIO 返回的用量可能有延迟")
          : t("按当前可见的对象大小汇总，不含历史版本"))
      }
    >
      <Database size={13} aria-hidden="true" />
      {info.loading ? (
        t("正在读取 Bucket 用量…")
      ) : stats?.used == null ? (
        <>
          {t("无法读取 Bucket 用量")}
          <button type="button" onClick={() => void info.refresh()}>
            {t("重新尝试")}
          </button>
        </>
      ) : (
        <>
          {stats.prefix ? t("起始目录已用") : t("Bucket 已用")}{" "}
          {stats.partial
            ? t("至少 {0}", formatBytes(stats.used))
            : formatBytes(stats.used)}
          {percent !== null && (
            <>
              {" / "}
              {formatBytes(total)}
              <progress
                max={100}
                value={percent}
                aria-label={t("Bucket 配额使用率")}
              />
            </>
          )}
          {stats.partial && (
            <button
              type="button"
              onClick={() =>
                task.busy
                  ? task.cancel()
                  : void task.run("remote_bucket_usage", {
                      ...conn,
                      full: true,
                    })
              }
            >
              {task.busy
                ? t("取消统计")
                : task.result || task.error
                  ? t("重新统计")
                  : t("继续统计")}
            </button>
          )}
          {task.error && <span className="danger-text">{t("统计失败")}</span>}
        </>
      )}
    </span>
  );
}
