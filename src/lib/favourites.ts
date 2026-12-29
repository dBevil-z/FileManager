import type { AppContextValue } from "../context";
import type { Place } from "../types";
import { t } from "../i18n";
import { basename, displayPath, normalizePath } from "./files";

export async function addFavourites(app: AppContextValue, paths?: string[]) {
  const selected =
    paths ?? (await app.pickFiles({ directories: true, multiple: true }));
  if (!selected.length) return;
  const pathOf = (path: string) => normalizePath(path, app.boot.home);
  const additions = [...new Set(selected.map(pathOf))];
  await app
    .updateCatalog((catalog) => {
      const existing = new Set(
        catalog.favourites.map((item) => pathOf(item.path)),
      );
      const added = additions
        .filter((path) => !existing.has(path))
        .map((path) => ({
          id: crypto.randomUUID(),
          name: basename(displayPath(path, "")),
          path,
        }));
      if (!added.length) {
        app.notify(t("所选目录已在收藏中"));
        return catalog;
      }
      return { ...catalog, favourites: [...catalog.favourites, ...added] };
    })
    .catch(() => {});
}

export async function renameFavourite(app: AppContextValue, place: Place) {
  const name = (await app.prompt(t("收藏名称"), place.name))?.trim();
  if (!name || name === place.name) return;
  await app
    .updateCatalog((catalog) => {
      if (
        !catalog.favourites.some(
          (p) =>
            p.id === place.id && p.path === place.path && p.name === place.name,
        )
      )
        throw new Error(t("收藏已变化，请重试"));
      return {
        ...catalog,
        favourites: catalog.favourites.map((p) =>
          p.id === place.id ? { ...p, name } : p,
        ),
      };
    })
    .catch(() => {});
}

export async function removeFavourites(app: AppContextValue, ids: string[]) {
  const selection = new Set(ids);
  const places = app.catalog.favourites.filter((p) => selection.has(p.id));
  if (
    !places.length ||
    !(await app.confirm(
      t("移除收藏"),
      t("移除 {0} 个收藏目录的快捷方式，保留原文件夹和内容。", places.length) +
        "\n" +
        places.map((p) => p.name).join("、"),
    ))
  )
    return;
  await app
    .updateCatalog((catalog) => {
      const favourites = catalog.favourites.filter(
        (p) =>
          !places.some(
            (v) => v.id === p.id && v.path === p.path && v.name === p.name,
          ),
      );
      if (catalog.favourites.length - favourites.length !== places.length)
        throw new Error(t("收藏已变化，请重试"));
      return { ...catalog, favourites };
    })
    .catch(() => {});
}

export async function moveFavourite(
  app: AppContextValue,
  id: string,
  toId: string,
) {
  if (id === toId) return;
  await app
    .updateCatalog((catalog) => {
      const favourites = [...catalog.favourites];
      const from = favourites.findIndex((p) => p.id === id);
      const to = favourites.findIndex((p) => p.id === toId);
      if (from < 0 || to < 0) throw new Error(t("收藏已变化，请重试"));
      const [moved] = favourites.splice(from, 1);
      favourites.splice(to, 0, moved);
      return { ...catalog, favourites };
    })
    .catch(() => {});
}
