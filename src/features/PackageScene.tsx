import { memo, useId } from "react";

export const PackageScene = memo(function PackageScene() {
  const id = useId();
  return (
    <svg
      className="pkg-scene"
      viewBox="0 0 780 190"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <pattern
          id={id + "-lights"}
          width="30"
          height="31"
          patternUnits="userSpaceOnUse"
        >
          <path
            fill="var(--window)"
            d="M1 3h4v5H1Zm10 0h4v5h-4Zm10 10h4v5h-4ZM1 23h4v5H1Z"
          />
          <path fill="#ffdb93" d="M1 13h4v5H1ZM21 3h4v5h-4Zm-10 20h4v5h-4Z" />
        </pattern>
        <path
          id={id + "-city"}
          d="M0 181h59v-22h34v-9h15v22h24v-44h34v30h21v-17h21v-22h32v35h13v-21h15v-18h5v-8h6V83h2v24h5v8h5v18h12v31h15v-24h23v-14h22v38h13v-10h46v18h18v-13h32v8h24v-15h23v-19h32v17h28v-32h10v-7h3V93h2v18h3v7h8v20h15v-31h37v45h21v-26h18v-24h12v-9h10V71h2v22h8v9h13v52h15v-40h45v84H0Z"
        />
        <linearGradient id={id + "-a"} x1="0" x2=".15" y2="1">
          <stop stopColor="#fff4cd" />
          <stop offset=".52" stopColor="#fdb366" />
          <stop offset="1" stopColor="#bd604e" />
        </linearGradient>
      </defs>
      <g className="pkg-stars" fill="#fff">
        {Array.from({ length: 47 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 349) % 780}
            cy={(i * i * 13 + 7) % 106}
            r={i % 4 ? 0.65 : 1}
            opacity=".6"
          />
        ))}
        <path d="M283 22l1 5 5 1-5 1-1 5-1-5-5-1 5-1ZM689 19l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z" />
      </g>
      <circle cx="626" cy="83" r="37" fill="#fff2c4" />
      <path
        fill="#ffe4ce"
        opacity=".52"
        d="M511 101h63l47-5h102l-39 4-38 1-16 3H526ZM90 82h94l43-5 102 4-70 4-135 3Zm485-30h56l19-3 87 2 43-5v6l-112 3h-47Z"
      />
      <path
        fill="var(--distant)"
        d="M0 167l162-45 57 2 51-22 86 19 43-6 39 15 50 3 45-20 25 3 68-32 53 18 87-36 34 6v122H0z"
      />
      <use href={"#" + id + "-city"} fill="var(--tower)" />
      <use
        href={"#" + id + "-city"}
        fill={"url(#" + id + "-lights)"}
        opacity=".85"
      />
      <path
        fill="var(--roof)"
        d="M0 172h115v-12h53v21h36v-14h66v-18h31v21h56v-17h19v-7h15v7h14v27h66v-6h36v-8h40v-17h29v14h41v-44h32v31h18v-8h8v-20h6v-8h7v8h7v36h47v-35h38v69H0Z"
      />
      <path
        stroke="#f8ba82"
        strokeWidth="4"
        strokeDasharray="3 7 12 12 4 17"
        d="M220 176h58m-4-17h22m64 3h36m-6 10h19m104 6h32m9-21h24m7 15h22m16-40h32m-30 8h19m0 8h-22m56-15h15m-12 10h12m8 25h66m-13-32h22m-22 9h22"
      />
      <g transform="translate(433 60) rotate(-5)">
        <path d="M52-7l43-26h10L94-1l10 33H94L54 9Z" fill="#cf6254" />
        <path d="M64 0h45L96 6H66Z" fill="#823c50" />
        <path
          d="M-85 0C-84-44 15-44 79-6Q88 0 79 6C17 43-85 45-85 0Z"
          fill={"url(#" + id + "-a)"}
        />
        <path d="M-85 0C-74-19 17-22 84 0C21-11-62-10-85 0Z" fill="#fff3d7" />
        <path
          d="M-85 0C-68 12 28 13 84 0C12 27-79 24-85 0Z"
          fill="#a54f53"
          opacity=".85"
        />
        <path
          d="M-53-27Q-67 0-52 28l13 3q-19-28 0-62Zm69 1Q26 0 17 25l9-3q9-20 0-45Z"
          fill="#a74845"
          opacity=".85"
        />
        <path
          d="M-47 27l7 14h35l11-15m-43 15l7 19m26-19-3 19"
          stroke="#643449"
          fill="none"
          strokeWidth="2"
        />
        <path d="M-46 31h53l-11 14h-35Z" fill="#453153" />
        <path d="M-37 35h6v5h-6zm10 0h6v5h-6zm10 0h6v5h-6Z" fill="#ffe799" />
        <path d="M-32 57h30v24h-30Z" fill="#ffbf75" />
        <path d="M-11 57h9v24h-9Z" fill="#cd754a" />
        <path d="M-24 57h6v9h-6Zm-4 16h7v5h-7Z" fill="#fff0d3" />
      </g>
    </svg>
  );
});
