import { getLocale, t } from "../i18n";
import { MarkdownImage } from "../components/MarkdownImage";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useDeferredValue,
} from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Search,
  X,
  Columns2,
  Eye,
  List,
  Maximize2,
  Pencil,
  RotateCcw,
  Save,
} from "lucide-react";
import ReactMarkdown, {
  type ExtraProps,
  type Components,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import { useApp } from "../context";
import { desktop, errorText, request } from "../api";
import { useAsync } from "../hooks/useAsync";
import { basename } from "../lib/files";
import type { Page } from "../types";
import { Button, ErrorState, IconButton, Loading } from "../components/ui";
import "../styles/editor.css";

function renderHeading(level: number) {
  const Tag = `h${level}` as "h1";
  return ({ node, children }: ExtraProps & { children?: React.ReactNode }) => (
    <Tag data-offset={node?.position?.start.offset}>{children}</Tag>
  );
}
const DocumentPreview = memo(function DocumentPreview({
  path,
  text,
}: {
  path: string;
  text: string;
}) {
  const components = useMemo<Components>(
    () => ({
      h1: renderHeading(1),
      h2: renderHeading(2),
      h3: renderHeading(3),
      h4: renderHeading(4),
      h5: renderHeading(5),
      h6: renderHeading(6),
      a: ({ href, children }) => (
        <a
          href={href}
          onClick={(e) => {
            e.preventDefault();
            if (href && /^https?:/.test(href))
              void desktop("open_url", { url: href });
          }}
        >
          {children}
        </a>
      ),
      img: ({ src, alt }) => (
        <MarkdownImage document={path} src={src} alt={alt} />
      ),
    }),
    [path],
  );
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {text}
    </ReactMarkdown>
  );
});
export function MarkdownEditor({ path, back }: { path: string; back: Page }) {
  const app = useApp();
  const load = useAsync(
    () =>
      request<{ text: string; revision: string; line_ending: string }>(
        "read_text",
        { path },
      ),
    [path],
  );
  const [text, setText] = useState("");
  const [original, setOriginal] = useState("");
  const [revision, setRevision] = useState("");
  const [view, setView] = useState("split");
  const [toc, setToc] = useState(false);
  const [saving, setSaving] = useState(false);
  const [external, setExternal] = useState(false);
  const previewText = useDeferredValue(text.slice(0, 65536));
  const dirty = text !== original;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const textarea = useRef<HTMLTextAreaElement>(null);
  const article = useRef<HTMLElement>(null);
  const opened = useRef("");
  const findField = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [match, setMatch] = useState<number | null>(null);
  const [headings, setHeadings] = useState<
    { label: string; level: number; offset: number }[]
  >([]);
  const lines = useMemo(() => text.split("\n").length, [text]);
  useEffect(() => {
    if (load.data) {
      if (opened.current !== path) {
        opened.current = path;
        app.rememberOpenedFile({
          path,
          name: basename(path),
          kind: "markdown",
        });
      }
      // Textarea selections use LF offsets, even for CRLF files.
      const source = load.data.text.replaceAll("\r\n", "\n");
      setMatch(null);
      setText(source);
      setOriginal(source);
      setRevision(load.data.revision);
      setExternal(false);
    }
  }, [load.data]);
  async function save() {
    if (saving || !dirty || !revision || load.loading || load.error) return;
    setSaving(true);
    try {
      const result = await request<{ revision: string }>("write_text", {
        path,
        text:
          load.data?.line_ending === "crlf"
            ? text.replaceAll("\n", "\r\n")
            : text,
        revision,
      });
      setOriginal(text);
      setRevision(result.revision);
      setExternal(false);
      app.notify(t("文稿已保存"));
    } catch (e) {
      setExternal(true);
      app.notify(errorText(e), true);
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    const before = (e: Event) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      const { proceed } = (e as CustomEvent).detail;
      void app
        .confirm(t("文稿尚未保存"), t("放弃当前修改并离开？"), true)
        .then((ok) => {
          if (ok) proceed();
        });
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener("filemanager-before-navigate", before);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("filemanager-before-navigate", before);
      window.removeEventListener("beforeunload", unload);
    };
  }, []);
  function openFind() {
    if (view === "preview") setView("split");
    const el = textarea.current;
    if (
      el &&
      el.selectionStart !== el.selectionEnd &&
      el.selectionEnd - el.selectionStart <= 200
    ) {
      const selected = el.value.slice(el.selectionStart, el.selectionEnd);
      if (!selected.includes("\n")) setQuery(selected);
    }
    setFinding(true);
    setMatch(null);
    findField.current?.focus();
    findField.current?.select();
  }
  function focusSource(start: number, end = start) {
    const el = textarea.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(start, end);
    if (el.scrollHeight <= el.clientHeight) return;
    // Measure wrapped lines with the same font, content width and padding.
    const probe = el.cloneNode(false) as HTMLTextAreaElement;
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText =
      "position:absolute;visibility:hidden;overflow:hidden;min-height:0;height:0;width:" +
      el.clientWidth +
      "px";
    probe.value = text.slice(0, end);
    el.after(probe);
    el.scrollTop = probe.scrollHeight - el.clientHeight / 2;
    probe.remove();
  }
  function find(previous: boolean) {
    const el = textarea.current;
    if (!query || !el) return;
    const pos = previous
      ? el.selectionStart === 0
        ? -1
        : text.lastIndexOf(query, el.selectionStart - 1)
      : text.indexOf(query, el.selectionEnd);
    const match =
      pos >= 0 ? pos : previous ? text.lastIndexOf(query) : text.indexOf(query);
    setMatch(match);
    if (match >= 0) {
      focusSource(match, match + query.length);
      findField.current?.focus({ preventScroll: true });
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector(".modal,.peek-backdrop")
      )
        return;
      if (e.key === "Escape" && finding) {
        setFinding(false);
        textarea.current?.focus();
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      } else if (e.key.toLowerCase() === "f" && load.data) {
        e.preventDefault();
        openFind();
      } else if (e.key.toLowerCase() === "g" && finding) {
        e.preventDefault();
        find(e.shiftKey);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    let active = true;
    if (!revision || saving || load.loading || load.error || external) return;
    let checking = false;
    const timer = setInterval(() => {
      if (document.hidden || checking) return;
      checking = true;
      void request<{ revision: string }>("read_text", {
        path,
        revision_only: true,
      })
        .then((v) => {
          if (active && revision && v.revision !== revision) setExternal(true);
        })
        .catch(() => {})
        .finally(() => {
          checking = false;
        });
    }, 6000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [path, revision, saving, load.loading, load.error, external]);
  useLayoutEffect(() => {
    if (!toc || !article.current) return;
    setHeadings(
      [...article.current.querySelectorAll<HTMLElement>("[data-offset]")]
        .slice(0, 300)
        .map((el) => ({
          label: el.textContent || "…",
          level: Number(el.tagName.slice(1)),
          offset: Number(el.dataset.offset),
        })),
    );
  }, [toc, previewText, load.loading]);
  return (
    <div className="markdown-editor">
      <header className="editor-toolbar">
        <Button onClick={() => app.navigate(back)}>
          <ArrowLeft size={13} />
          {t("返回")}
        </Button>
        <span className="editor-save-state" data-dirty={dirty}>
          {saving
            ? t("正在保存…")
            : load.loading || load.error
              ? ""
              : dirty
                ? t("未保存的修改")
                : t("已保存")}
        </span>
        <div className="flex-1" />
        <IconButton
          label={t("查找文稿内容")}
          disabled={!load.data}
          active={finding}
          onClick={openFind}
        >
          <Search size={16} />
        </IconButton>
        <IconButton
          label={t("复制全文")}
          disabled={!text}
          onClick={() => void app.saveText(text)}
        >
          <Copy size={15} />
        </IconButton>
        <IconButton
          label={t("文稿目录")}
          active={toc}
          onClick={() => setToc((v) => !v)}
        >
          <List size={16} />
        </IconButton>
        <div className="segmented">
          {(
            [
              ["edit", Pencil, t("编辑")],
              ["split", Columns2, t("分屏")],
              ["preview", Eye, t("预览")],
            ] as const
          ).map(([v, Icon, label]) => (
            <IconButton
              label={label}
              active={view === v}
              key={v}
              onClick={() => {
                setView(v);
                if (v === "preview") setFinding(false);
              }}
            >
              <Icon size={15} />
            </IconButton>
          ))}
        </div>
        <IconButton
          label={t("还原修改")}
          disabled={!dirty || saving || load.loading}
          onClick={async () => {
            if (
              await app.confirm(
                t("还原未保存的修改？"),
                t("将恢复为上次读取或保存的内容。"),
              )
            ) {
              setMatch(null);
              setText(original);
            }
          }}
        >
          <RotateCcw size={15} />
        </IconButton>
        <IconButton
          label={t("全屏编辑")}
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen();
            else void document.documentElement.requestFullscreen();
          }}
        >
          <Maximize2 size={15} />
        </IconButton>
        <Button
          tone="primary"
          disabled={!dirty || saving || load.loading || !!load.error}
          onClick={() => void save()}
        >
          <Save size={13} />
          {t("保存")}
        </Button>
      </header>
      {finding && (
        <div className="editor-find">
          <Search size={14} />
          <input
            ref={findField}
            aria-label={t("查找文稿内容")}
            placeholder={t("在源文中查找")}
            autoFocus
            value={query}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setQuery(e.target.value);
              setMatch(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                find(e.shiftKey);
              }
            }}
          />
          <span role="status" className="editor-match">
            {match === null ? (
              t("区分大小写")
            ) : match < 0 ? (
              t("未找到匹配项")
            ) : (
              <>
                {t("第 {0} 行", text.slice(0, match).split("\n").length)}
                <span>
                  {text
                    .slice(Math.max(0, match - 10), match)
                    .split("\n")
                    .at(-1)}
                  <mark>{query}</mark>
                  {
                    text
                      .slice(match + query.length, match + query.length + 12)
                      .split("\n")[0]
                  }
                </span>
              </>
            )}
          </span>
          <IconButton
            disabled={!query}
            label={t("上一个匹配项")}
            onClick={() => find(true)}
          >
            <ChevronUp size={15} />
          </IconButton>
          <IconButton
            disabled={!query}
            label={t("下一个匹配项")}
            onClick={() => find(false)}
          >
            <ChevronDown size={15} />
          </IconButton>
          <IconButton
            label={t("关闭查找")}
            onClick={() => {
              setFinding(false);
              textarea.current?.focus();
            }}
          >
            <X size={14} />
          </IconButton>
        </div>
      )}
      {external && (
        <div className="inline-warning" style={{ margin: 12 }}>
          {t(
            "文件在其他应用中发生变化。为避免覆盖，请复制当前草稿后重新载入。",
          )}
          <Button
            onClick={() => void app.saveText(text)}
            style={{ marginLeft: 10 }}
          >
            {t("复制草稿")}
          </Button>
          <Button
            onClick={async () => {
              if (
                !dirty ||
                (await app.confirm(
                  t("重新载入文件？"),
                  t("当前草稿将被文件中的最新内容替换。"),
                ))
              )
                void load.refresh();
            }}
            style={{ marginLeft: 8 }}
          >
            {t("重新载入")}
          </Button>
        </div>
      )}
      {load.loading ? (
        <Loading />
      ) : load.error ? (
        <ErrorState error={load.error} retry={() => void load.refresh()} />
      ) : (
        <div className="editor-body">
          {toc && (
            <aside className="editor-toc">
              <h4>
                {t("文稿目录")} · {headings.length}
              </h4>
              {!headings.length && <p>{t("暂无标题")}</p>}
              {headings.map((h) => (
                <button
                  style={{ paddingInlineStart: (h.level - 1) * 10 + 8 }}
                  key={h.offset}
                  title={h.label}
                  onClick={() => {
                    focusSource(h.offset);
                    if (view !== "edit")
                      article.current
                        ?.querySelector(`[data-offset="${h.offset}"]`)
                        ?.scrollIntoView({ block: "start" });
                  }}
                >
                  {h.label}
                </button>
              ))}
            </aside>
          )}
          {view !== "preview" && (
            <textarea
              ref={textarea}
              aria-label={t("Markdown 编辑器")}
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setMatch(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Tab") {
                  e.preventDefault();
                  const localValue = e.currentTarget,
                    start = localValue.selectionStart,
                    end = localValue.selectionEnd;
                  setMatch(null);
                  setText(text.slice(0, start) + "  " + text.slice(end));
                  setTimeout(() => {
                    localValue.selectionStart = localValue.selectionEnd =
                      start + 2;
                  });
                }
              }}
            />
          )}
          {(view !== "edit" || toc) && (
            <article ref={article} hidden={view === "edit"}>
              {text.length > 65536 && (
                <p className="inline-warning">
                  {t("文稿较大，仅渲染前 64 KiB；编辑与保存保留完整内容。")}
                </p>
              )}
              <div className="markdown-content">
                <DocumentPreview path={path} text={previewText} />
              </div>
            </article>
          )}
        </div>
      )}
      <footer className="editor-status">
        <span>Markdown</span>
        <span>
          {text.length.toLocaleString(getLocale())}
          {t(" 字符")}
        </span>
        <span>
          {lines}
          {t(" 行")}
        </span>
        <div className="flex-1" />
        <span>UTF-8</span>
        <span>{load.data?.line_ending?.toUpperCase() || "LF"}</span>
        <span>
          {finding
            ? t("Ctrl+G 下一个 · Ctrl+Shift+G 上一个")
            : t("Ctrl+F 查找 · Ctrl+S 保存")}
        </span>
      </footer>
    </div>
  );
}
