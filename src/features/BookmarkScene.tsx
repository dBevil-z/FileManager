export function BookmarkScene() {
  return (
    <svg
      viewBox="0 0 390 146"
      aria-hidden="true"
      className="bm-scene"
      fill="none"
    >
      <defs>
        <linearGradient id="bm-sheet" x2="0" y2="1">
          <stop stopColor="#fffcde" />
          <stop offset="1" stopColor="#ffcf97" />
        </linearGradient>
        <linearGradient id="bm-ribbon" x2=".4" y2="1">
          <stop stopColor="#ff8869" />
          <stop offset="1" stopColor="#df394c" />
        </linearGradient>
      </defs>
      <circle cx="232" cy="119" r="120" fill="#ffdd8124" />
      <circle cx="232" cy="119" r="133" stroke="#fff8b74a" />
      <path
        d="M0 150Q60 62 143 115T318 96Q360 68 406 81V154"
        fill="#ef8567"
        opacity=".46"
      />
      <path
        d="M0 134Q135 80 220 132T402 95V157H0"
        fill="#932d56"
        opacity=".47"
      />
      <g transform="translate(150 20) rotate(-10 72 54)">
        <rect x="-19" y="12" width="150" height="101" rx="10" fill="#7e3856" />
        <rect x="-11" y="6" width="150" height="101" rx="10" fill="#ec9769" />
        <rect width="150" height="101" rx="10" fill="url(#bm-sheet)" />
        <path
          d="M0 21h150V10a10 10 0 0 0-10-10H10A10 10 0 0 0 0 10Z"
          fill="#863b59"
        />
        <g fill="#ffc58f">
          <circle cx="14" cy="11" r="3" />
          <circle cx="24" cy="11" r="3" />
          <circle cx="34" cy="11" r="3" />
        </g>
        <path
          d="M15 39h56m-56 18h63m-63 13h41m-41 13h52"
          stroke="#d9916c"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path d="M93 0h38v81l-19-14-19 14Z" fill="url(#bm-ribbon)" />
        <path
          d="m112 21 4 8 9 1-6.5 6 1.5 9-8-4-8 4 1.5-9-6.5-6 9-1Z"
          fill="#ffedbd"
        />
      </g>
      <path
        d="m93 35 4 12 12 4-12 4-4 12-4-12-12-4 12-4ZM332 57l3 9 9 3-9 3-3 9-3-9-9-3 9-3ZM126 15l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z"
        fill="#ffe78a"
      />
    </svg>
  );
}
