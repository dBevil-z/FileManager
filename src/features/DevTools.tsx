import { Braces, Puzzle, Search } from "lucide-react";
import { getLocale } from "../i18n";
import "../styles/dev-tools.css";

export function DevHeader({
  plugins,
  stats,
}: {
  plugins?: boolean;
  stats: [string, number][] | null;
}) {
  const Icon = plugins ? Puzzle : Braces;
  return (
    <header className="dev-header">
      {stats?.map(([name, total]) => (
        <div key={name}>
          <strong>{total.toLocaleString(getLocale())}</strong>
          {name}
        </div>
      ))}
      <svg className="dev-art" viewBox="0 0 380 140" fill="none" aria-hidden>
        <g stroke="currentColor" strokeWidth="1.5">
          <path
            d="M0 38h103l32 32h165l29-29h60M50 120h76l23-23h139l22 22h70M137 0l22 22h115l32-32"
            opacity=".5"
          />
          <circle cx="103" cy="38" r="4" fill="currentColor" />
          <circle cx="126" cy="120" r="4" fill="currentColor" />
          <circle cx="329" cy="41" r="4" fill="currentColor" />
        </g>
        <g
          transform="translate(172 20) rotate(-10 50 50)"
          stroke="currentColor"
        >
          <rect
            x="-19"
            y="19"
            width="94"
            height="94"
            rx="21"
            fill="var(--dev-base)"
          />
          <rect
            x="-9"
            y="9"
            width="94"
            height="94"
            rx="21"
            fill="var(--dev-mid)"
          />
          <rect width="94" height="94" rx="21" fill="currentColor" />
          <Icon
            x="21"
            y="21"
            size={52}
            color="var(--dev-ink)"
            strokeWidth={1.55}
          />
        </g>
        <path
          d="M292 82h16m-8-8v16M146 44h10m-5-5v10M90 85h12m-6-6v12"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </header>
  );
}

export function DevSearch({
  value,
  change,
  label,
}: {
  value: string;
  change: (value: string) => void;
  label: string;
}) {
  return (
    <label className="search-input">
      <Search size={15} />
      <input
        type="search"
        value={value}
        onChange={(e) => change(e.target.value)}
        aria-label={label}
        placeholder={label}
      />
    </label>
  );
}

export function matchTerms(query: string, text: string) {
  const haystack = text.toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}
