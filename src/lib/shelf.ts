import type { AppContextValue } from "../context";
import { t } from "../i18n";

export async function addShelfFolders(app: AppContextValue) {
  const paths = await app.pickFiles({ directories: true, multiple: true });
  if (!paths.some((path) => !app.catalog.shelf.includes(path))) return;
  await app
    .updateCatalog((catalog) => {
      const shelf = [...new Set([...catalog.shelf, ...paths])];
      if (shelf.length === catalog.shelf.length) return catalog;
      if (shelf.length > 9)
        throw new Error(t("最多固定九个目录，请减少选择或先取消固定。"));
      return { ...catalog, shelf };
    })
    .catch(() => {});
}
