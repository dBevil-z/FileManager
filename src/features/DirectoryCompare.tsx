import { useEffect, useState } from "react";
import { useApp } from "../context";
import { errorText, request } from "../api";
import { t } from "../i18n";
import { useTask } from "../hooks/useTask";
import { formatBytes } from "../lib/files";
import { Button, ErrorState, Loading, Modal, Select } from "../components/ui";

type Difference = {
  key: string;
  path: string;
  status: string;
  left: { kind: string; size: number | null } | null;
  right: { kind: string; size: number | null } | null;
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
  const [applying, setApplying] = useState(false);
  const start = () => {
    setSelected([]);
    void task.run("compare_preview", { left, right });
  };
  useEffect(start, [left, right]);
  async function copy() {
    if (applying || !task.result || !selected.length) return;
    const rows = task.result.items.filter((item) =>
      selected.includes(item.key),
    );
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
      <p className="muted">
        {t("左栏")} {left}
        <br />
        {t("右栏")} {right}
      </p>
      <div className="workflow-actions">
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
        <input
          type="search"
          aria-label={t("筛选比较路径")}
          placeholder={t("筛选比较路径")}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </div>
      {task.busy && <Loading />}
      {task.error && <ErrorState error={task.error} />}
      {task.result && (
        <>
          <p role="status" className="muted">
            {t(
              "显示 {0} 项差异，省略 {1} 个同尺寸近似时间或两边均为目录的项目。",
              task.result.items.length,
              task.result.unverified,
            )}
            {task.result.truncated && t("结果已截断，请比较更小的目录。")}
          </p>
          <div className="workflow-list archive-members">
            {task.result.items
              .filter((row) =>
                row.path.toLowerCase().includes(filter.toLowerCase()),
              )
              .map((row) => (
                <label className="workflow-row" key={row.key}>
                  <span>
                    {(direction === "left"
                      ? row.left_stamp
                      : row.right_stamp) && (
                      <input
                        type="checkbox"
                        checked={selected.includes(row.key)}
                        disabled={
                          applying ||
                          (selected.length >= 1000 &&
                            !selected.includes(row.key))
                        }
                        onChange={(event) =>
                          setSelected((old) =>
                            event.target.checked
                              ? [...old, row.key]
                              : old.filter((path) => path !== row.key),
                          )
                        }
                      />
                    )}{" "}
                    {row.path}
                  </span>
                  <small>
                    {formatBytes(row.left?.size)} /{" "}
                    {formatBytes(row.right?.size)}
                  </small>
                  <small>{t(descriptions[row.status] || row.status)}</small>
                </label>
              ))}
          </div>
        </>
      )}
    </Modal>
  );
}
