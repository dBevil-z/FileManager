import { useMemo, useState } from "react";
import { Tag, X } from "lucide-react";
import { useApp } from "../context";
import { normalizeFileTags, MAX_FILE_TAGS } from "../lib/file-tags";
import type { Entry } from "../types";
import { Button, IconButton, Modal } from "./ui";
import { t } from "../i18n";

function splitTags(value: string) {
  return value
    .split(/[，,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function FileTagsDialog({
  entries,
  close,
}: {
  entries: Pick<Entry, "path" | "name">[];
  close: () => void;
}) {
  const app = useApp();
  const initial = useMemo(() => {
    if (!entries.length) return [];
    const first = new Set(
      normalizeFileTags(app.catalog.fileTags[entries[0].path] || []),
    );
    const shared = entries.slice(1).reduce(
      (tags, entry) => {
        const current = new Set(
          normalizeFileTags(app.catalog.fileTags[entry.path] || []),
        );
        return tags.filter((tag) => current.has(tag));
      },
      [...first],
    );
    return normalizeFileTags(shared);
  }, [app.catalog.fileTags, entries]);
  const [tags, setTags] = useState(initial);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  function add(value = input) {
    const next = normalizeFileTags([...tags, ...splitTags(value)]);
    setTags(next);
    if (value === input) setInput("");
  }
  async function save() {
    setBusy(true);
    try {
      await app.updateCatalog((catalog) => {
        const fileTags = { ...catalog.fileTags };
        for (const entry of entries) {
          if (tags.length) fileTags[entry.path] = normalizeFileTags(tags);
          else delete fileTags[entry.path];
        }
        return { ...catalog, fileTags };
      });
      close();
    } catch {
      // updateCatalog already reports the failure.
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t("文件标签")}
      icon={<Tag size={16} />}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <span className="muted flex-1">
            {t("已选 {0} 项", entries.length)} ·{" "}
            {t("最多 {0} 个标签", MAX_FILE_TAGS)}
          </span>
          <Button disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button tone="primary" disabled={busy} onClick={() => void save()}>
            {t("保存")}
          </Button>
        </>
      }
    >
      <p className="file-dialog-summary">
        {entries.map((entry) => entry.name).join("、")}
      </p>
      <div className="file-tags-editor">
        <div className="file-tags-list" aria-label={t("当前标签")}>
          {tags.length ? (
            tags.map((tag) => (
              <span className="badge" key={tag}>
                {tag}
                <IconButton
                  label={t("移除标签 {0}", tag)}
                  onClick={() =>
                    setTags((old) => old.filter((item) => item !== tag))
                  }
                >
                  <X size={12} />
                </IconButton>
              </span>
            ))
          ) : (
            <span className="muted">{t("尚未添加标签")}</span>
          )}
        </div>
        <form
          className="form-row"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <input
            autoFocus
            value={input}
            maxLength={256}
            placeholder={t("输入标签，使用逗号分隔")}
            aria-label={t("添加标签")}
            onChange={(event) => setInput(event.target.value)}
          />
          <Button
            type="submit"
            disabled={!input.trim() || tags.length >= MAX_FILE_TAGS}
          >
            {t("添加")}
          </Button>
        </form>
        <small className="muted">{t("保存后会替换所选项目的标签。")}</small>
      </div>
    </Modal>
  );
}
