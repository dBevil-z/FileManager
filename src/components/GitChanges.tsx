import { useState } from "react";
import { Copy, GitBranch } from "lucide-react";
import { useApp } from "../context";
import { t } from "../i18n";
import { DevSearch, matchTerms } from "../features/DevTools";
import { Button, Modal } from "./ui";

export type Repository = {
  branch: string;
  count: number;
  changes: { name: string; status: string; path: string }[];
};

export function GitChanges({
  git,
  close,
  reveal,
}: {
  git: Repository;
  close: () => void;
  reveal: (path: string, file?: string) => void;
}) {
  const app = useApp();
  const [query, setQuery] = useState("");
  const changes = git.changes.filter((c) =>
    matchTerms(query, c.name + " " + c.status),
  );
  return (
    <Modal
      wide
      title={t("Git 状态，只读")}
      icon={<GitBranch size={17} />}
      onClose={close}
      className="git-changes"
      footer={
        <>
          <span className="muted flex-1">
            {changes.length} / {git.count}
          </span>
          <Button
            disabled={!changes.length}
            onClick={() =>
              void app.saveText(changes.map((item) => item.name).join("\n"))
            }
          >
            <Copy size={13} />
            {t("复制相对路径")}
          </Button>
          <Button onClick={close}>{t("关闭")}</Button>
        </>
      }
    >
      <div className="git-tools">
        <GitBranch size={15} />
        <strong title={git.branch}>{git.branch}</strong>
        <DevSearch
          value={query}
          change={setQuery}
          label={t("筛选变更路径或状态")}
        />
      </div>
      <div className="git-rows">
        {changes.map((c) => (
          <button
            key={c.path}
            title={c.path}
            disabled={!c.path.startsWith("/")}
            onClick={() => {
              const path = c.path.replace(/\/$/, "");
              close();
              reveal(
                path.slice(0, path.lastIndexOf("/")) || "/",
                c.status.includes("D") ? undefined : path,
              );
            }}
          >
            <code>{c.status}</code>
            <span>{c.name}</span>
          </button>
        ))}
        {!changes.length && (
          <p className="muted">
            {git.changes.length ? t("没有匹配的项目") : t("工作目录干净")}
          </p>
        )}
      </div>
    </Modal>
  );
}
