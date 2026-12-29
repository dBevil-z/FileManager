import {
  Children,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Search, SearchX, X, type LucideIcon } from "lucide-react";
import { t } from "../i18n";
import { Empty, IconButton } from "../components/ui";
import { useViewState } from "../hooks/useViewState";
import "../styles/settings.css";

type Group = {
  id: string;
  title: string;
  icon: LucideIcon;
  keywords?: string;
  action?: ReactElement<{ title: string }>;
  content: ReactElement<{ children: ReactNode }>;
};

function normalize(value: string) {
  return value
    .toLowerCase()
    .replaceAll("control+", "ctrl+")
    .replace(/\s+/g, "");
}

export function SettingsLayout({ groups }: { groups: Group[] }) {
  const [selected, setSelected] = useViewState(
    "settings:section",
    groups[0].id,
  );
  const active = groups.find((g) => g.id === selected) ?? groups[0];
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const term = normalize(query);
  useEffect(() => {
    function find(e: KeyboardEvent) {
      if (
        !e.defaultPrevented &&
        e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f" &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault();
        search.current?.select();
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);
  // Match the labels before mounting any panels that read or poll native data.
  const sections = (term ? groups : [active])
    .map((group) => {
      const rows = Children.toArray(group.content.props.children);
      const all =
        !term ||
        normalize(group.title).includes(term) ||
        normalize(group.action?.props.title ?? "").includes(term);
      const matches = all
        ? rows
        : rows.filter((row) => {
            if (
              !isValidElement<{
                title?: string;
                description?: ReactNode;
                keywords?: string;
                "data-keywords"?: string;
              }>(row)
            )
              return false;
            const { title, description, keywords } = row.props;
            return [
              title,
              typeof description === "string" && description,
              keywords,
              row.props["data-keywords"],
              !title && group.keywords,
            ].some((v) => v && normalize(v).includes(term));
          });
      return { ...group, matches, action: all ? group.action : null };
    })
    .filter((g) => g.matches.length);
  return (
    <div className="settings-page">
      <div className="settings-index">
        <div className="settings-find">
          <Search size={15} />
          <input
            ref={search}
            aria-label={t("搜索设置")}
            placeholder={t("搜索设置")}
            value={query}
            onChange={(e) => {
              if (term && results.current) results.current.scrollTop = 0;
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
          />
          {query ? (
            <IconButton
              label={t("清除搜索")}
              onClick={() => {
                setQuery("");
                search.current?.focus();
              }}
            >
              <X size={14} />
            </IconButton>
          ) : (
            <kbd>Ctrl F</kbd>
          )}
        </div>
        <nav aria-label={t("设置分类")}>
          {groups.map(({ title, icon: Icon, id }) => (
            <button
              key={id}
              title={title}
              aria-pressed={!term && active.id === id}
              onClick={() => {
                setSelected(id);
                setQuery("");
              }}
            >
              <Icon size={16} />
              <span>{title}</span>
            </button>
          ))}
        </nav>
      </div>
      <div
        key={term ? "search" : active.id}
        ref={results}
        className={term ? "settings-results" : "settings-results table-scroll"}
        data-scroll-key={active.id}
      >
        {sections.map(({ id, icon: Icon, title, matches, action }) => (
          <section key={id} className="settings-section">
            <header>
              <Icon size={18} />
              <h3>{title}</h3>
              {action}
            </header>
            <div className="settings-group">{matches}</div>
          </section>
        ))}
        {!sections.length && (
          <Empty icon={<SearchX />} title={t("未找到匹配的设置")}>
            <span>{t("试试主题、快捷键或缓存")}</span>
          </Empty>
        )}
      </div>
    </div>
  );
}
