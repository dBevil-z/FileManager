import { useViewState } from "../hooks/useViewState";
import { webAddress } from "../lib/web-address";
import { viewKey } from "../lib/view-memory";
import { getLocale, t } from "../i18n";
import { useEffect, useMemo, useState } from "react";
import {
  Bookmark as BookmarkIcon,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "../context";
import { desktop, request, errorText } from "../api";
import type { Bookmark, Catalog, Collection, Page } from "../types";
import {
  Button,
  Empty,
  Field,
  IconButton,
  Menu,
  Modal,
  Select,
} from "../components/ui";
import { DevSearch, matchTerms } from "./DevTools";
import { BookmarkScene } from "./BookmarkScene";
import "../styles/bookmarks.css";

function checkEntry(
  items: (Bookmark | Collection)[],
  original?: Bookmark | Collection,
) {
  if (!original) return;
  const current = items.find((item) => item.id === original.id);
  if (
    !current ||
    JSON.stringify(current, Object.keys(current).sort()) !==
      JSON.stringify(original, Object.keys(original).sort())
  )
    throw new Error(t("书签或集合已变化，请重新打开后再试。"));
}
function tagsOf(value: string) {
  return [
    ...new Set(
      value
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

type BookmarkPage = Extract<Page, { type: "bookmarks" }>;
export function Bookmarks({ page }: { page: BookmarkPage }) {
  const app = useApp();
  const { bookmarks, collections } = app.catalog;
  const collection = collections.find((c) => c.id === page.id);
  const scope = viewKey(
    "bookmarks",
    page.id || "",
    page.favourites ? "star" : "",
    page.tag || "",
  );
  const [query, setQuery] = useViewState(scope + ":query", "");
  const [tag, setTag] = useViewState(scope + ":tag", page.tag || "");
  const [filter, setFilter] = useViewState(scope + ":status", "");
  const [view, setView] = useViewState(
    scope + ":view",
    localStorage.getItem("filemanager-bookmark-view") || "grid",
  );
  const [sort, setSort] = useViewState(scope + ":sort", "newest");
  const [selected, setSelected] = useState(new Set<string>());
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(
    null,
  );
  const menuItem = menu && bookmarks.find((b) => b.id === menu.id);
  const menuImage = menuItem?.image && webAddress(menuItem.image)?.href;
  const [covers, setCovers] = useState(new Set<string>());
  const locale = getLocale();
  const { entries, tags, duplicates } = useMemo(() => {
    const seen = new Set<string>(),
      duplicates = new Set<string>();
    const byId = new Map(collections.map((c) => [c.id, c]));
    const entries = bookmarks
      .map((b) => {
        const url = webAddress(b.url);
        if (url) {
          if (seen.has(url.href)) duplicates.add(url.href);
          seen.add(url.href);
        }
        return {
          b,
          url,
          host: url?.hostname.replace(/^www\./, "") || t("链接无效"),
          groups: b.collections
            .map((id) => byId.get(id))
            .filter((c): c is Collection => !!c),
        };
      })
      .filter(
        ({ b }) =>
          (!page.id || b.collections.includes(page.id)) &&
          (!page.favourites || b.favourite),
      );
    const tags = [...new Set(entries.flatMap(({ b }) => b.tags))].sort();
    return { entries, tags, duplicates };
  }, [bookmarks, collections, page.id, page.favourites, locale]);
  const list = entries
    .filter(({ b, url, groups, host }) => {
      if (tag && !b.tags.includes(tag)) return false;
      if (
        (filter === "star" && !b.favourite) ||
        (filter === "ungrouped" && groups.length) ||
        (filter === "untagged" && b.tags.length) ||
        (filter === "duplicate" && (!url || !duplicates.has(url.href)))
      )
        return false;
      return matchTerms(
        query,
        [
          b.title,
          b.url,
          b.description,
          host,
          ...b.tags,
          ...groups.map((c) => c.name),
        ].join(" "),
      );
    })
    .sort((a, b) =>
      sort === "title"
        ? a.b.title.localeCompare(b.b.title, locale)
        : sort === "site"
          ? a.host.localeCompare(b.host, locale)
          : b.b.created - a.b.created,
    );
  const chosen = list.filter(({ b }) => selected.has(b.id)).map(({ b }) => b);
  const all = !!list.length && chosen.length === list.length;
  const filtered = !!(tag || query || filter);
  const clear = () => setSelected(new Set());
  function reset() {
    clear();
    setTag("");
    setQuery("");
    setFilter("");
  }
  function edit(bookmark?: Bookmark, initialUrl?: string) {
    app.showModal(
      <BookmarkEditor
        bookmark={bookmark}
        initialUrl={initialUrl}
        collection={collection?.id}
        favourite={page.favourites}
        close={() => app.showModal(null)}
      />,
    );
  }
  function editCollection(value?: Collection) {
    app.showModal(
      <CollectionEditor collection={value} close={() => app.showModal(null)} />,
    );
  }
  useEffect(() => {
    if (page.id && !collection) return;
    function paste(e: ClipboardEvent) {
      if (
        e.defaultPrevented ||
        document.querySelector('[role="dialog"],[role="menu"]') ||
        (e.target instanceof Element &&
          e.target.closest('input,textarea,[contenteditable="true"]'))
      )
        return;
      const text = e.clipboardData?.getData("text/plain").trim();
      if (text && /^https?:\/\/\S+$/i.test(text) && webAddress(text)) {
        e.preventDefault();
        edit(undefined, text);
      }
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [app.showModal, collection?.id, page.favourites, page.id]);
  function mutate(
    items: Bookmark[],
    change: (b: Bookmark, c: Catalog) => Bookmark,
  ) {
    const ids = new Set(items.map((b) => b.id));
    void app
      .updateCatalog((c) => {
        const next = c.bookmarks.map((b) => (ids.has(b.id) ? change(b, c) : b));
        return next.some((b, i) => b !== c.bookmarks[i])
          ? { ...c, bookmarks: next }
          : c;
      })
      .then(clear)
      .catch(() => {});
  }
  function favourite(b: Bookmark) {
    mutate([b], (current) => ({ ...current, favourite: !current.favourite }));
  }
  function removeGroup(items: Bookmark[]) {
    mutate(items, (b) => ({
      ...b,
      collections: b.collections.filter((id) => id !== page.id),
    }));
  }
  async function addTags() {
    const value = await app.prompt(t("添加标签"), "", t("用逗号分隔"));
    const tags = tagsOf(value || "");
    if (tags.length)
      mutate(chosen, (b) =>
        tags.every((tag) => b.tags.includes(tag))
          ? b
          : { ...b, tags: [...new Set([...b.tags, ...tags])] },
      );
  }
  async function remove(b: Bookmark) {
    if (
      !(await app.confirm(
        t("删除书签"),
        t("删除“{0}”并移除工作空间中的关联？", b.title || b.url),
        true,
      ))
    )
      return;
    void app
      .updateCatalog((c) => {
        checkEntry(c.bookmarks, b);
        return {
          ...c,
          bookmarks: c.bookmarks.filter((x) => x.id !== b.id),
          workspaces: c.workspaces.map((w) => ({
            ...w,
            links: w.links.filter((id) => id !== b.id),
          })),
        };
      })
      .then(clear)
      .catch(() => {});
  }
  if (page.id && !collection)
    return (
      <div className="bookmarks-page">
        <Empty icon={<Layers />} title={t("集合不存在")}>
          <Button onClick={() => app.switchMenu({ type: "bookmarks" }, true)}>
            {t("所有书签")}
          </Button>
        </Empty>
      </div>
    );
  const metrics: [string, number][] = [
    [t("书签"), entries.length],
    page.favourites
      ? [t("网站"), new Set(entries.map((row) => row.host)).size]
      : [t("收藏书签"), entries.filter(({ b }) => b.favourite).length],
    [t("标签"), tags.length],
  ];
  return (
    <div
      className="bookmarks-page"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.getData("application/x-filemanager-bookmark"))
          return;
        const text = (
          e.dataTransfer.getData("text/uri-list") ||
          e.dataTransfer.getData("text/plain")
        )
          .split("\n")
          .find((v) => /^https?:\/\//i.test(v.trim()))
          ?.trim();
        if (text && webAddress(text)) edit(undefined, text);
      }}
    >
      <header className="bm-banner">
        <BookmarkScene />
        {metrics.map(([key, count]) => (
          <div key={key}>
            {key}
            <strong>{count.toLocaleString(locale)}</strong>
          </div>
        ))}
      </header>
      <div className="bm-main">
        <Select
          aria-label={t("书签范围")}
          value={
            collection ? "id:" + collection.id : page.favourites ? "star" : ""
          }
          onChange={(e) => {
            const v = e.target.value;
            app.switchMenu(
              {
                type: "bookmarks",
                ...(v === "star"
                  ? { favourites: true }
                  : v
                    ? { id: v.slice(3) }
                    : {}),
              },
              true,
            );
          }}
        >
          <option value="">{t("所有书签")}</option>
          <option value="star">{t("收藏书签")}</option>
          {collections.map((c) => (
            <option key={c.id} value={"id:" + c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        {collection && (
          <IconButton
            label={t("编辑集合")}
            onClick={() => editCollection(collection)}
          >
            <Pencil size={14} />
          </IconButton>
        )}
        <span className="muted">{t("{0} 项", list.length)}</span>
        <div className="flex-1" />
        <Button onClick={() => editCollection()}>
          <Layers size={14} />
          {t("新建集合")}
        </Button>
        <Button tone="primary" onClick={() => edit()}>
          <Plus size={14} />
          {t("添加书签")}
        </Button>
      </div>
      <div className="bm-filters">
        <DevSearch
          label={t("搜索标题、链接与标签…")}
          value={query}
          change={(v) => {
            clear();
            setQuery(v);
          }}
        />
        <Select
          value={filter}
          onChange={(e) => {
            clear();
            setFilter(e.target.value);
          }}
          aria-label={t("书签状态")}
        >
          <option value="">{t("所有状态")}</option>
          {!page.favourites && <option value="star">{t("已收藏")}</option>}
          {!collection && <option value="ungrouped">{t("未归类")}</option>}
          <option value="untagged">{t("无标签")}</option>
          <option value="duplicate">{t("重复链接")}</option>
        </Select>
        {(tags.length > 0 || tag) && (
          <Select
            value={tag}
            onChange={(e) => {
              clear();
              setTag(e.target.value);
            }}
            aria-label={t("标签筛选")}
          >
            <option value="">{t("所有标签")}</option>
            {tag && !tags.includes(tag) && <option>{tag}</option>}
            {tags.map((tag) => (
              <option key={tag}>{tag}</option>
            ))}
          </Select>
        )}
        <Select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          aria-label={t("书签排序")}
        >
          <option value="newest">{t("最近添加")}</option>
          <option value="title">{t("标题")}</option>
          <option value="site">{t("网站")}</option>
        </Select>
        <Select
          value={view}
          onChange={(e) => {
            setView(e.target.value);
            localStorage.setItem("filemanager-bookmark-view", e.target.value);
          }}
          aria-label={t("书签视图")}
        >
          <option value="grid">{t("网格")}</option>
          <option value="title">{t("标题")}</option>
          <option value="masonry">{t("瀑布流")}</option>
          <option value="list">{t("列表")}</option>
        </Select>
        <IconButton label={t("重置筛选")} onClick={reset} disabled={!filtered}>
          <RotateCcw size={14} />
        </IconButton>
      </div>
      <div className="bm-content table-scroll">
        {!list.length ? (
          <Empty
            icon={<BookmarkIcon size={28} />}
            title={filtered ? t("没有找到书签") : t("留住一个好链接")}
          >
            {filtered ? (
              <Button onClick={reset}>{t("重置筛选")}</Button>
            ) : (
              <>
                <p>{t("粘贴或拖入网页链接，也可以手动添加。")}</p>
                <Button onClick={() => edit()}>
                  <Plus size={14} />
                  {t("添加第一个书签")}
                </Button>
              </>
            )}
          </Empty>
        ) : (
          <div className={"bm-results bm-" + view}>
            {list.map(({ b, url, host, groups }) => {
              const checked = selected.has(b.id);
              const duplicate = url && duplicates.has(url.href);
              const image = b.image && webAddress(b.image)?.href;
              return (
                <article
                  key={b.id}
                  className={"bm-card" + (checked ? " selected" : "")}
                  draggable={!!url}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      "application/x-filemanager-bookmark",
                      b.id,
                    );
                    e.dataTransfer.setData("text/uri-list", b.url);
                    e.dataTransfer.setData("text/plain", b.url);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ x: e.clientX, y: e.clientY, id: b.id });
                  }}
                >
                  <button
                    className="bm-go"
                    disabled={!url}
                    title={b.url}
                    onClick={() =>
                      void desktop("open_url", { url: b.url }).catch((e) =>
                        app.notify(errorText(e), true),
                      )
                    }
                  >
                    <span
                      className={"bm-letter tone-" + (host.charCodeAt(0) % 6)}
                    >
                      {host.charAt(0).toUpperCase()}
                      {image && covers.has(image) && (
                        <img
                          key={image}
                          src={image}
                          loading="lazy"
                          alt=""
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.hidden = true;
                          }}
                        />
                      )}
                    </span>
                    <span className="bm-copy">
                      <strong>{b.title || b.url}</strong>
                      <small>{host}</small>
                      {b.description && <span>{b.description}</span>}
                    </span>
                    <ExternalLink size={13} />
                  </button>
                  <div className="bm-tools">
                    <input
                      type="checkbox"
                      aria-label={t("选择 {0}", b.title || b.url)}
                      checked={checked}
                      onChange={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (checked) next.delete(b.id);
                          else next.add(b.id);
                          return next;
                        })
                      }
                    />
                    {duplicate && (
                      <span className="bm-duplicate">{t("重复链接")}</span>
                    )}
                    <div className="flex-1" />
                    <IconButton
                      label={b.favourite ? t("取消收藏") : t("加入收藏")}
                      onClick={() => favourite(b)}
                    >
                      <Star
                        size={15}
                        color={b.favourite ? "#e4a14d" : undefined}
                        fill={b.favourite ? "currentColor" : "none"}
                      />
                    </IconButton>
                    <IconButton
                      label={t("书签选项")}
                      onClick={(e) =>
                        setMenu({ x: e.clientX, y: e.clientY, id: b.id })
                      }
                    >
                      <MoreHorizontal size={16} />
                    </IconButton>
                  </div>
                  {(groups.length > 0 || b.tags.length > 0) && (
                    <div className="bm-tags">
                      {groups.slice(0, 1).map((c) => (
                        <button
                          key={c.id}
                          onClick={() =>
                            app.switchMenu(
                              { type: "bookmarks", id: c.id },
                              true,
                            )
                          }
                        >
                          <i style={{ background: c.color }} />
                          {c.name}
                        </button>
                      ))}
                      {b.tags.map((v) => (
                        <button
                          key={"tag:" + v}
                          aria-pressed={v === tag}
                          onClick={() => {
                            clear();
                            setTag(v === tag ? "" : v);
                          }}
                        >
                          #{v}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
      {!!list.length && (
        <footer className="bm-selection">
          <label className="check-label">
            <input
              type="checkbox"
              aria-label={t("全选结果")}
              checked={all}
              ref={(el) => {
                if (el) el.indeterminate = !!chosen.length && !all;
              }}
              onChange={() =>
                setSelected(new Set(all ? [] : list.map(({ b }) => b.id)))
              }
            />
            {chosen.length ? t("已选 {0} 项", chosen.length) : t("全选结果")}
          </label>
          {chosen.length ? (
            <>
              <Button
                onClick={() =>
                  void app.saveText(chosen.map((b) => b.url).join("\n"))
                }
              >
                <Link2 size={13} />
                {t("复制链接")}
              </Button>
              <Button onClick={() => void addTags()}>
                <Tag size={13} />
                {t("添加标签")}
              </Button>
              {!!collections.length && (
                <Select
                  aria-label={t("加入集合")}
                  value=""
                  onChange={(e) => {
                    const id = e.target.value;
                    if (id)
                      mutate(chosen, (b, c) =>
                        b.collections.includes(id) ||
                        !c.collections.some((group) => group.id === id)
                          ? b
                          : { ...b, collections: [...b.collections, id] },
                      );
                  }}
                >
                  <option value="" disabled>
                    {t("加入集合")}
                  </option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
              {collection && (
                <Button onClick={() => removeGroup(chosen)}>
                  {t("从集合移除")}
                </Button>
              )}
              <IconButton label={t("取消选择")} onClick={clear}>
                <X size={14} />
              </IconButton>
            </>
          ) : (
            <span className="muted">
              {t("粘贴或拖入网页链接，也可以手动添加。")}
            </span>
          )}
        </footer>
      )}
      {menu && menuItem && (
        <Menu
          x={menu.x}
          y={menu.y}
          autoFocus
          close={() => setMenu(null)}
          items={[
            {
              label: t("编辑书签…"),
              icon: <Pencil size={14} />,
              action: () => edit(menuItem),
            },
            {
              label: t("复制链接"),
              icon: <Link2 size={14} />,
              action: () => void app.saveText(menuItem.url),
            },
            {
              label: menuItem.favourite ? t("取消收藏") : t("加入收藏"),
              icon: <Star size={14} />,
              action: () => favourite(menuItem),
            },
            ...(menuImage && !covers.has(menuImage)
              ? [
                  {
                    label: t("加载网络封面"),
                    icon: <ImageIcon size={14} />,
                    action: () =>
                      setCovers((prev) => new Set(prev).add(menuImage)),
                  },
                ]
              : []),
            ...(collection
              ? [
                  {
                    label: t("从集合移除"),
                    action: () => removeGroup([menuItem]),
                  },
                ]
              : []),
            { separator: true, label: "" },
            {
              label: t("删除书签"),
              danger: true,
              icon: <Trash2 size={14} />,
              action: () => void remove(menuItem),
            },
          ]}
        />
      )}
    </div>
  );
}
export function BookmarkEditor({
  bookmark: initialBookmark,
  initialUrl = "",
  collection,
  favourite = false,
  close,
}: {
  bookmark?: Bookmark;
  initialUrl?: string;
  collection?: string;
  favourite?: boolean;
  close: () => void;
}) {
  const app = useApp();
  const [bookmark] = useState(initialBookmark);
  const [url, setUrl] = useState(bookmark?.url || initialUrl);
  const [title, setTitle] = useState(bookmark?.title || "");
  const [description, setDescription] = useState(bookmark?.description || "");
  const [image, setImage] = useState(bookmark?.image || "");
  const [collections, setCollections] = useState<string[]>(
    bookmark?.collections || (collection ? [collection] : []),
  );
  const [tags, setTags] = useState(bookmark?.tags.join(", ") || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = webAddress(url);
  const duplicate =
    parsed &&
    app.catalog.bookmarks.find(
      (b) => b.id !== bookmark?.id && webAddress(b.url)?.href === parsed.href,
    );
  const [starred, setStarred] = useState(bookmark?.favourite ?? favourite);
  const imageUrl = webAddress(image);

  async function fetchMeta() {
    if (!parsed) return;
    setBusy(true);
    setError("");
    try {
      const meta = await request<Partial<Bookmark>>("bookmark_metadata", {
        url: parsed.href,
      });
      setTitle((v) => v || meta.title || "");
      setDescription((v) => v || meta.description || "");
      if (meta.image && webAddress(meta.image))
        setImage((v) => v || meta.image || "");
    } catch (e) {
      setError(t("{0}。可手动填写标题后保存。", e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      icon={<BookmarkIcon size={16} />}
      className="bm-editor"
      title={bookmark ? t("编辑书签") : t("添加书签")}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("取消")}</Button>
          <Button
            tone="primary"
            disabled={!parsed || busy || !!(image.trim() && !imageUrl)}
            onClick={async () => {
              if (!parsed) return;
              if (
                duplicate &&
                !(await app.confirm(
                  t("重复链接"),
                  t("已存在书签“{0}”，仍要保存同一链接？", duplicate.title),
                ))
              )
                return;
              setBusy(true);
              const draft: Bookmark = {
                ...bookmark,
                id: bookmark?.id || crypto.randomUUID(),
                url: parsed.href,
                title: title.trim() || parsed.hostname,
                description,
                image: imageUrl?.href,
                site: parsed.hostname.replace(/^www\./, ""),
                collections,
                tags: tagsOf(tags),
                favourite: starred,
                created: bookmark?.created ?? Date.now(),
              };
              try {
                await app.updateCatalog((v) => {
                  checkEntry(v.bookmarks, bookmark);
                  const b = {
                    ...draft,
                    collections: collections.filter((id) =>
                      v.collections.some((c) => c.id === id),
                    ),
                  };
                  return {
                    ...v,
                    bookmarks: bookmark
                      ? v.bookmarks.map((x) => (x.id === b.id ? b : x))
                      : [...v.bookmarks, b],
                  };
                });
                close();
              } catch {
                setBusy(false);
              }
            }}
          >
            {t("保存书签")}
          </Button>
        </>
      }
    >
      <Field label={t("链接")}>
        <div className="form-row" style={{ marginBottom: 0 }}>
          <input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…"
            disabled={busy}
          />
          <Button disabled={!parsed || busy} onClick={() => void fetchMeta()}>
            {busy ? t("读取中…") : t("读取页面")}
          </Button>
        </div>
      </Field>
      {url.trim() && !parsed && (
        <p className="inline-warning">
          {t("请使用不含账号和密码的 HTTP 或 HTTPS 链接。")}
        </p>
      )}
      {duplicate && (
        <p className="inline-warning">
          {t("相同链接已保存为“{0}”", duplicate.title)}
        </p>
      )}
      <div className="bm-editor-fields">
        <Field label={t("标题")}>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("页面标题")}
          />
        </Field>
        <Field label={t("标签")}>
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder={t("用逗号分隔")}
          />
        </Field>
      </div>
      <Field label={t("描述")}>
        <textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      <Field label={t("封面图片地址")}>
        <input
          value={image}
          onChange={(e) => setImage(e.target.value)}
          placeholder={t("可选，HTTP / HTTPS 图片地址")}
        />
      </Field>
      {image.trim() && !imageUrl && (
        <p className="inline-warning">
          {t("请使用不含账号和密码的 HTTP 或 HTTPS 链接。")}
        </p>
      )}
      <label className="check-label">
        <input
          type="checkbox"
          checked={starred}
          onChange={(e) => setStarred(e.target.checked)}
        />
        {t("加入收藏")}
      </label>
      {app.catalog.collections.length > 0 && (
        <Field label={t("集合")}>
          <div className="bm-choices">
            {app.catalog.collections.map((c) => (
              <label className="check-label" key={c.id}>
                <input
                  type="checkbox"
                  checked={collections.includes(c.id)}
                  onChange={(e) =>
                    setCollections((v) =>
                      e.target.checked
                        ? [...v, c.id]
                        : v.filter((x) => x !== c.id),
                    )
                  }
                />
                <i style={{ background: c.color }} />
                {c.name}
              </label>
            ))}
          </div>
        </Field>
      )}
      {error && <p className="inline-warning">{error}</p>}
    </Modal>
  );
}
export function CollectionEditor({
  collection: initialCollection,
  close,
}: {
  collection?: Collection;
  close: () => void;
}) {
  const app = useApp();
  const [collection] = useState(initialCollection);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(collection?.name || "");
  const [color, setColor] = useState(collection?.color || "#9b83ed");
  return (
    <Modal
      icon={<Layers size={16} />}
      className="bm-collection-editor"
      title={collection ? t("编辑集合") : t("新建集合")}
      onClose={close}
      footer={
        <>
          {collection && (
            <Button
              tone="danger"
              disabled={saving}
              onClick={async () => {
                if (
                  !(await app.confirm(
                    t("删除集合"),
                    t("删除集合“{0}”？其中的书签会保留。", collection.name),
                    true,
                  ))
                )
                  return;
                setSaving(true);
                try {
                  await app.updateCatalog((v) => {
                    checkEntry(v.collections, collection);
                    return {
                      ...v,
                      collections: v.collections.filter(
                        (c) => c.id !== collection.id,
                      ),
                      bookmarks: v.bookmarks.map((b) => ({
                        ...b,
                        collections: b.collections.filter(
                          (x) => x !== collection.id,
                        ),
                      })),
                    };
                  });
                  close();
                  if (
                    app.page.type === "bookmarks" &&
                    app.page.id === collection.id
                  )
                    app.switchMenu({ type: "bookmarks" }, true);
                } catch {
                  setSaving(false);
                }
              }}
            >
              {t("删除集合")}
            </Button>
          )}
          <div className="flex-1" />
          <Button onClick={close}>{t("取消")}</Button>
          <Button
            tone="primary"
            disabled={saving || !name.trim()}
            onClick={async () => {
              const c: Collection = {
                id: collection?.id || crypto.randomUUID(),
                name: name.trim(),
                color,
                icon: collection?.icon || "layers",
              };
              setSaving(true);
              try {
                await app.updateCatalog((v) => {
                  checkEntry(v.collections, collection);
                  return {
                    ...v,
                    collections: collection
                      ? v.collections.map((x) => (x.id === c.id ? c : x))
                      : [...v.collections, c],
                  };
                });
                close();
              } catch {
                setSaving(false);
              }
            }}
          >
            {t("保存")}
          </Button>
        </>
      }
    >
      <div className="bm-editor-fields">
        <Field label={t("名称")}>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("集合名称")}
          />
        </Field>
        <Field label={t("颜色")}>
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </Field>
      </div>
      <div className="bm-collection-preview">
        <Layers size={17} color={color} />{" "}
        <strong>{name || t("集合名称")}</strong>
        {collection && (
          <span>
            {t(
              "{0} 项",
              app.catalog.bookmarks.filter((b) =>
                b.collections.includes(collection.id),
              ).length,
            )}
          </span>
        )}
      </div>
    </Modal>
  );
}
