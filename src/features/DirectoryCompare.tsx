import { useEffect, useState } from "react";
import { FolderOpen, FolderSync } from "lucide-react";
import { ComparisonTable, NumberedPages } from "./RemoteStorageTools";
import { displayPath } from "../lib/files";
import { useApp } from "../context";
import { errorText, request } from "../api";
import { t } from "../i18n";
import { useTask } from "../hooks/useTask";
import { Button, ErrorState, Loading, Modal, Select } from "../components/ui";

type Difference = {
  key: string;
  path: string;
  status: string;
  left: {
    kind: "file" | "directory" | "unsupported";
    size: number | null;
  } | null;
  right: {
    kind: "file" | "directory" | "unsupported";
    size: number | null;
  } | null;
  left_stamp: string | null;
  right_stamp: string | null;
};
const descriptions: Record<string, string> = {
  local_only: "仅左栏存在",
  remote_only: "仅右栏存在",
  size_differs: "文件大小不同",
  metadata_differs: "修改时间不同",
  type_conflict: "文件与目录冲突",
  parent_conflict: "上级目录冲突",
  unsupported: "符号链接或特殊文件",
};

export function DirectoryCompare({
  left,
  right,
  close,
}: {
  left: string;
  right: string;
  close: () => void;
}) {
  const app = useApp();
  const task = useTask<{
    items: Difference[];
    roots: string[];
    unverified: number;
    truncated: boolean;
  }>();
  const [direction, setDirection] = useState<"left" | "right">("left");
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState("");
  const [applying, setApplying] = useState(false);
  const query = filter.toLowerCase();
  const matches = (task.result?.items || []).filter(
    (row) =>
      (!status || row.status === status) &&
      row.path.toLowerCase().includes(query),
  );
  const page = matches.slice(offset, offset + 100);
  const start = () => {
    setOffset(0);
    setSelected([]);
    void task.run("compare_preview", { left, right });
  };
  useEffect(start, [left, right]);
  async function copy() {
    if (applying || !task.result || !selected.length) return;
    const keys = new Set(selected);
    const rows = task.result.items.filter((item) => keys.has(item.key));
    const chosen = Object.fromEntries(
      rows.map((row) => [
        row.key,
        direction === "left" ? row.left_stamp : row.right_stamp,
      ]),
    );
    setApplying(true);
    try {
      if (
        !(await app.confirm(
          t("复制所选缺失文件"),
          t(
            "复制 {0} 个文件到 {1}？",
            rows.length,
            direction === "left" ? right : left,
          ),
        ))
      )
        return;
      await request("job_start", {
        op: "compare_apply",
        args: {
          left,
          right,
          direction,
          selected: chosen,
          roots: task.result.roots,
        },
      });
      app.notify(t("已加入后台任务，可在底部查看进度"));
      close();
    } catch (error) {
      app.notify(errorText(error), true);
    } finally {
      setApplying(false);
    }
  }
  return (
    <Modal
      wide
      title={t("比较双栏目录")}
      icon={<FolderSync size={16} />}
      className="transfer-review"
      onClose={() => {
        if (!applying) close();
      }}
      footer={
        <>
          <Button disabled={applying} onClick={close}>
            {t("关闭")}
          </Button>
          {task.busy ? (
            <Button onClick={task.cancel}>{t("取消扫描")}</Button>
          ) : (
            <Button disabled={applying} onClick={start}>
              {t("重新扫描")}
            </Button>
          )}
          <Button
            tone="primary"
            disabled={applying || !selected.length || task.busy}
            onClick={() => void copy()}
          >
            {t("复制所选（{0}）", selected.length)}
          </Button>
        </>
      }
    >
      <div className="compare-roots">
        {[left, right].map((path, index) => (
          <div key={index}>
            <FolderOpen size={15} aria-hidden />
            <strong>{index ? t("右栏") : t("左栏")}</strong>
            <span title={path}>{displayPath(path, app.boot.home)}</span>
          </div>
        ))}
      </div>
      <div className="remote-sync-filter">
        <Select
          aria-label={t("复制方向")}
          value={direction}
          disabled={applying}
          onChange={(event) => {
            setDirection(event.target.value === "right" ? "right" : "left");
            setSelected([]);
          }}
        >
          <option value="left">{t("左栏 → 右栏")}</option>
          <option value="right">{t("右栏 → 左栏")}</option>
        </Select>
        <Select
          aria-label={t("比较结果筛选")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setOffset(0);
          }}
        >
          <option value="">{t("所有结果")}</option>
          {Object.entries(descriptions).map(([value, label]) => (
            <option key={value} value={value}>
              {t(label)}
            </option>
          ))}
        </Select>
        <input
          type="search"
          aria-label={t("筛选比较路径")}
          placeholder={t("筛选比较路径")}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setOffset(0);
          }}
        />
      </div>
      {task.busy && <Loading />}
      {task.error && <ErrorState error={task.error} />}
      {task.result && (
        <>
          <p role="status" className="remote-dialog-summary">
            {t(
              "显示 {0} 项差异，省略 {1} 个同尺寸近似时间或两边均为目录的项目。",
              matches.length,
              task.result.unverified,
            )}
            {task.result.truncated && t("结果已截断，请比较更小的目录。")}
          </p>
          <ComparisonTable
            key={offset}
            columns={[t("左栏"), t("右栏")]}
            rows={page.map((row) => ({
              ...row,
              result: t(descriptions[row.status] || row.status),
              eligible: !!(direction === "left"
                ? row.left_stamp
                : row.right_stamp),
            }))}
            chosen={selected}
            change={setSelected}
            disabled={applying}
          />
          <NumberedPages
            offset={offset}
            total={matches.length}
            change={setOffset}
          />
        </>
      )}
    </Modal>
  );
}
