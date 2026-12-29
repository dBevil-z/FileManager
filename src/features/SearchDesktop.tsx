import { useEffect, useId, useState, type CSSProperties } from "react";
import {
  Clock3,
  FileArchive,
  FileText,
  Film,
  HardDrive,
  Image,
  Sheet,
  FileType2,
} from "lucide-react";
import { getLocale, t } from "../i18n";
import type { SearchFilters } from "../types";
import { filterTags, searchKindLabel } from "./SearchPanels";

const shortcuts = [
  {
    Icon: Clock3,
    color: "#7863da",
    filter: { days: "1" },
    label: "近 24 小时",
  },
  {
    Icon: HardDrive,
    color: "#54708e",
    filter: { min: "100" },
    label: "大文件",
  },
  { Icon: FileText, color: "#377fe6", filter: { kind: "document" } },
  { Icon: Sheet, color: "#199b79", filter: { kind: "spreadsheet" } },
  { Icon: FileType2, color: "#e65663", filter: { kind: "pdf" } },
  { Icon: Image, color: "#de668e", filter: { kind: "image" } },
  { Icon: Film, color: "#7852cb", filter: { kind: "video" } },
  { Icon: FileArchive, color: "#ce822f", filter: { kind: "archive" } },
] as const;

export function SearchShortcuts({
  filters,
  onSearch,
}: {
  filters: SearchFilters;
  onSearch: (next: SearchFilters) => void;
}) {
  return (
    <div className="search-shortcuts" role="group" aria-label={t("快捷搜索")}>
      {shortcuts.map((item) => {
        const { Icon, color, filter } = item;
        const label =
          "label" in item ? t(item.label) : searchKindLabel(item.filter.kind);
        const next = { ...filters, ...filter };
        return (
          <button
            type="button"
            key={label}
            title={filterTags(next)
              .map(([, value]) => value)
              .join(" · ")}
            onClick={() => onSearch(next)}
          >
            <span style={{ "--tile": color } as CSSProperties}>
              <Icon size={24} strokeWidth={1.8} />
            </span>
            {label}
          </button>
        );
      })}
    </div>
  );
}

function DesktopClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(
      () => setNow(new Date()),
      60000 - (Date.now() % 60000),
    );
    return () => window.clearTimeout(timer);
  }, [now]);
  return (
    <time className="search-clock" dateTime={now.toISOString()}>
      <strong>
        {now.toLocaleTimeString(getLocale(), {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        })}
      </strong>
      {now.toLocaleDateString(getLocale(), {
        month: "long",
        day: "numeric",
        weekday: "long",
      })}
    </time>
  );
}

export function SearchLandscape() {
  const id = useId();
  return (
    <>
      <div className="search-sky" aria-hidden="true">
        <svg viewBox="0 0 1200 320" preserveAspectRatio="none">
          <defs>
            <path
              id={id}
              d="M0 0l-4 13 2-1-5 10 3-1-6 12 4-2-7 14 5-2-8 15 14-3v8h4v-8l14 3-8-15 5 2-7-14 4 2-6-12 3 1-5-10 2 1Z"
            />
            <g id={id + "-trees"}>
              <use href={"#" + id} transform="translate(0 0) scale(.6 1)" />
              <use href={"#" + id} transform="translate(9 23) scale(.43 .74)" />
              <use
                href={"#" + id}
                transform="translate(15 14) scale(.49 .83)"
              />
              <use
                href={"#" + id}
                transform="translate(24 31) scale(.37 .66)"
              />
              <use
                href={"#" + id}
                transform="translate(30 24) scale(.48 .83)"
              />
              <use
                href={"#" + id}
                transform="translate(40 39) scale(.37 .62)"
              />
            </g>
          </defs>
          <g className="search-stars" fill="#fff">
            {Array.from({ length: 74 }, (_, i) => (
              <circle
                key={i}
                cx={(i * 503) % 1200}
                cy={(i * i * 17 + 13) % 131}
                r={i % 4 === 0 ? 1.25 : 0.7}
                opacity={0.28 + (i % 5) * 0.13}
              />
            ))}
            <path d="M273 37l2 7 7 2-7 1-2 7-1-7-7-1 7-2zM735 75l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z" />
            <path d="M412 15l-77 44 5-1zM844 68l-36 19 3-.3z" opacity=".7" />
          </g>
          <g fill="var(--haze)" opacity=".4">
            <path d="M0 82l68 4 38-2 28 6 126 12-126-4-28 4L0 95ZM187 120l126-8 47 3 68-2-82 9Z" />
            <path d="M800 123l230-17 56-10 80 2 34-5v15l-115 1-96 12ZM750 148l118-14 62 2 35-4 130-1-202 12Z" />
          </g>
          <path
            fill="var(--far)"
            d="M0 102l78 23 39 18 82 13 42-16 34 3 47-17 31 16 58 13 83 41 101 19 100-33 68-10 82-30 20 4 76-27 69 13 65-28 125-18v234H0Z"
          />
          <path
            fill="var(--ridge)"
            d="M0 92l44 16 11-4 31 10 32-21 16 2 49-31 32 22 7-1 29 27 16 2 54 36 61 13 28 20 150 48 215-35 78-29 35 1 30-18 13 2 90-46 12 3 49-33 35 28 83-23v239H0Z"
          />
          <path
            fill="var(--snow)"
            d="M100 136l83-72 32 22 7-1 29 27 16 2 54 36-63-25-6 5-35-26-13-3-12-17-7 17-12-2-34 27 17-25ZM971 140l50-34 12 3 49-33 35 28-41-15-16 21 4-12-31 22-9-6Z"
          />
          <path
            fill="var(--slope)"
            d="M0 120q42 13 120 21l33 16 32 3 86 35 95 9 271 66 226-58 119-36 49-19 37 7 72-30 60-1v187H0Z"
          />
          <g fill="var(--woods)">
            <path d="M0 148l34 7 41 20 57 12 29 22 57 13 84 46 636-5 74-55 44-9 43-27 26-4 58-32 17-4v188H0Z" />
            <use href={"#" + id + "-trees"} transform="translate(12 102)" />
            <use
              href={"#" + id + "-trees"}
              transform="translate(63 127) scale(.87)"
            />
            <use
              href={"#" + id + "-trees"}
              transform="translate(106 113) scale(.91 1.27)"
            />
            <use
              href={"#" + id + "-trees"}
              transform="translate(153 173) scale(.7)"
            />
            <use
              href={"#" + id + "-trees"}
              transform="translate(1190 52) scale(-1.6 1.65)"
            />
            <use
              href={"#" + id + "-trees"}
              transform="translate(1142 119) scale(-.9 .84)"
            />
            <use
              href={"#" + id + "-trees"}
              transform="translate(1075 138) scale(-.85 .98)"
            />
            <path d="M1091 141l19-11 19 11-5 1v13h5v3h-5l4 19h-5l-3-19h-20l-3 26h-5l4-26h-5v-3h5v-13Z" />
            <path d="M1100 143h20v7h-20Z" fill="#ffd597" />
            <path
              d="M1106 143v7m7-7v7m-3-19v-14m-12 41 23 16m0-16-25 18"
              stroke="var(--woods)"
              strokeWidth="2"
            />
          </g>
        </svg>
      </div>
      <DesktopClock />
    </>
  );
}
