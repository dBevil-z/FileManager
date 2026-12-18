import { useEffect, useRef, useState } from "react";
import { Clock3, FolderOpen, Star, X } from "lucide-react";
import { useApp } from "../context";
import { request, errorText } from "../api";
import { t } from "../i18n";
import { basename, isFolder } from "../lib/files";
import type { Entry } from "../types";
import { Button, Empty, IconButton, Modal } from "../components/ui";

export function RecentFolders({ close }: { close: () => void }) {
  const app = useApp();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const paths = app.recentFolders.filter((path) =>
    path.toLowerCase().includes(query.toLowerCase()),
  );
  async function open(path: string) {
    setBusy(true);
    try {
      const entry = await request<Entry>("file_info", { path });
      if (!mounted.current) return;
      if (!isFolder(entry))
        throw new Error(t("此位置已不是文件夹，可从记录中移除。"));
      close();
      app.navigate({ type: "folder", path });
    } catch (error) {
      if (mounted.current) app.notify(errorText(error), true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <Modal
      wide
      title={t("最近访问目录")}
      onClose={close}
      footer={
        <>
          <Button
            disabled={!app.recentFolders.length}
            onClick={async () => {
              if (
                await app.confirm(
                  t("清空访问记录"),
                  t("仅清除目录访问记录，保留文件和收藏。"),
                )
              )
                app.clearRecentFolders();
            }}
          >
            {t("清空访问记录")}
          </Button>
          <Button onClick={close}>{t("关闭")}</Button>
        </>
      }
    >
      <p className="muted">
        {t("按访问顺序保留最近 20 个目录，可在设置中关闭记录。")}
      </p>
      <input
        className="prompt-input"
        type="search"
        autoFocus
        aria-label={t("搜索最近目录")}
        placeholder={t("搜索最近目录")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {paths.length ? (
        <div className="workflow-list">
          {paths.map((path) => {
            const pinned = app.catalog.favourites.some(
              (item) => item.path === path,
            );
            return (
              <div className="workflow-row" key={path}>
                <button
                  className="job-link"
                  title={path}
                  disabled={busy}
                  onClick={() => void open(path)}
                >
                  <FolderOpen size={18} />
                  <span>
                    {basename(path) || "/"}
                    <small>{path}</small>
                  </span>
                </button>
                <IconButton
                  label={t(pinned ? "已收藏" : "收藏此目录")}
                  disabled={pinned || busy}
                  onClick={() => {
                    void app
                      .updateCatalog((catalog) => ({
                        ...catalog,
                        favourites: catalog.favourites.some(
                          (item) => item.path === path,
                        )
                          ? catalog.favourites
                          : [
                              ...catalog.favourites,
                              {
                                id: crypto.randomUUID(),
                                name: basename(path) || "/",
                                path,
                              },
                            ],
                      }))
                      .catch(() => {});
                  }}
                >
                  <Star size={15} />
                </IconButton>
                <IconButton
                  label={t("移除此记录")}
                  onClick={() => app.forgetRecentFolder(path)}
                >
                  <X size={15} />
                </IconButton>
              </div>
            );
          })}
        </div>
      ) : (
        <Empty icon={<Clock3 size={24} />} title={t("没有最近访问的目录")} />
      )}
    </Modal>
  );
}
