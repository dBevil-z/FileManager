import { FolderInput } from "lucide-react";
import { useMemo, useState } from "react";
import { useApp } from "../context";
import { request, errorText } from "../api";
import { t } from "../i18n";
import {
  backupSections,
  exportBackup,
  mergeBackup,
  parseBackup,
  type BackupData,
} from "../lib/catalog-backup";
import { Button, Modal } from "../components/ui";

export function CatalogBackup() {
  const app = useApp();
  const [incoming, setIncoming] = useState<BackupData | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = useMemo(
    () => (incoming ? mergeBackup(app.catalog, incoming) : null),
    [app.catalog, incoming],
  );
  async function exportData() {
    setBusy(true);
    try {
      const text = exportBackup(app.catalog);
      const [directory] = await app.pickFiles({
        directories: true,
        multiple: false,
      });
      if (!directory) return;
      await request("create_text", {
        directory,
        name: `FileManager-catalog-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
        text,
      });
      app.notify(t("工作资料已导出"));
    } catch (error) {
      app.notify(t(errorText(error)), true);
    } finally {
      setBusy(false);
    }
  }
  async function importData() {
    setBusy(true);
    try {
      const [path] = await app.pickFiles({ filesOnly: true, multiple: false });
      if (!path) return;
      const result = await request<{ text: string }>("read_text", { path });
      setIncoming(parseBackup(result.text));
    } catch (error) {
      app.notify(t(errorText(error)), true);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!incoming || busy) return;
    setBusy(true);
    try {
      await app.updateCatalog(
        (catalog) => mergeBackup(catalog, incoming).catalog,
      );
      setIncoming(null);
      app.notify(t("资料已合并，可在操作历史中撤销。"));
    } catch (error) {
      app.notify(errorText(error), true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className="muted">
        {t(
          "备份工作空间、收藏目录、书签集合、书签、智能文件夹和文件标签；保存文件引用，实际文件需另行备份。",
        )}
      </p>
      <p className="muted">
        {t(
          "备份包含本机路径和书签地址，请妥善保管。远程连接、账号密码、浏览历史和应用设置不包含在内。",
        )}
      </p>
      <div className="workflow-actions">
        <Button disabled={busy} onClick={() => void exportData()}>
          {t("导出工作资料")}
        </Button>
        <Button disabled={busy} onClick={() => void importData()}>
          {t("导入工作资料")}
        </Button>
      </div>
      {incoming && preview && (
        <Modal
          icon={<FolderInput size={16} />}
          title={t("预览资料导入")}
          onClose={() => {
            if (!busy) setIncoming(null);
          }}
          footer={
            <>
              <Button disabled={busy} onClick={() => setIncoming(null)}>
                {t("取消")}
              </Button>
              <Button
                tone="primary"
                disabled={busy || !Object.values(preview.added).some(Boolean)}
                onClick={() => void save()}
              >
                {t("合并资料")}
              </Button>
            </>
          }
        >
          <p className="muted">
            {t(
              "合并会保留现有资料，重复项目沿用本机记录；工作空间名称与路径相同视为重复。",
            )}
          </p>
          <div className="workflow-list">
            {backupSections.map(([key, label]) => (
              <div className="workflow-row" key={key}>
                <span>{t(label)}</span>
                <small>
                  {t(
                    "新增 {0} 项 · 跳过 {1} 项",
                    preview.added[key],
                    incoming[key].length - preview.added[key],
                  )}
                </small>
              </div>
            ))}
            <div className="workflow-row">
              <span>{t("文件标签")}</span>
              <small>
                {t(
                  "新增 {0} 项 · 跳过 {1} 项",
                  preview.added.fileTags,
                  Object.keys(incoming.fileTags).length -
                    preview.added.fileTags,
                )}
              </small>
            </div>
          </div>
          <p className="muted">
            {t(
              "导入不会复制或移动实际文件；换机后请检查目录路径，缺少对应工作空间的搜索会跳过。",
            )}
          </p>
        </Modal>
      )}
    </>
  );
}
