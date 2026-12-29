import { useId } from "react";
import { t } from "../i18n";

export function CleanScene({
  percent,
  busy,
}: {
  percent: number | null;
  busy: boolean;
}) {
  const id = useId();
  return (
    <>
      <div className="clean-bay" aria-hidden="true">
        <svg viewBox="0 0 1200 300" preserveAspectRatio="none">
          <defs>
            <linearGradient id={id + "-sea"} x2="0" y2="1">
              <stop stopColor="var(--horizon)" />
              <stop offset="1" stopColor="var(--deep)" />
            </linearGradient>
            <linearGradient id={id + "-light"}>
              <stop stopColor="#ffefbb" stopOpacity="0" />
              <stop offset="1" stopColor="#ffefbb" stopOpacity=".72" />
            </linearGradient>
            <path
              id={id + "-tree"}
              d="M0 0l-5 14 3-1-6 12 4-1-8 16 5-1-9 19 14-3v9h4v-9l14 3-9-19 5 1-8-16 4 1-6-12 3 1Z"
            />
            <g id={id + "-grove"}>
              <use href={"#" + id + "-tree"} />
              <use
                href={"#" + id + "-tree"}
                transform="translate(13 18) scale(.52 .73)"
              />
              <use
                href={"#" + id + "-tree"}
                transform="translate(23 9) scale(.67 .84)"
              />
              <use
                href={"#" + id + "-tree"}
                transform="translate(34 31) scale(.5)"
              />
            </g>
          </defs>
          <g className="clean-night" fill="white">
            {Array.from({ length: 57 }, (_, i) => (
              <circle
                key={i}
                cx={(i * 541) % 1199}
                cy={(i * i * 17 + 6) % 136}
                r={i % 5 === 0 ? 1.1 : 0.7}
                opacity={0.25 + (i % 6) / 10}
              />
            ))}
            <path d="M350 42l1 5 5 1-5 1-1 5-1-5-5-1 5-1ZM891 64l1 5 5 1-5 1-1 5-1-5-5-1 5-1Z" />
          </g>
          <g fill="#fff" opacity=".22">
            <path d="M0 97l54 5 66-5 60 10 81 5-120 3-100-4-41 3ZM300 98l88 4 40 5-66-3ZM793 120l122-15 42 1 36-7 80 5-117 5Z" />
          </g>
          <path
            fill="var(--distant)"
            d="M0 93l74 14 28 14 44-8 66 17 15-8 48 4 16-5 40 10 45 1 60 20 98 18 176 14 66-19 46 2 66-33 68 6 54-15 74-8 76-31 40 14v109H0Z"
          />
          <path
            fill="var(--shore)"
            d="M0 111l90 16 80 20 21-2 73 20 43 3 90 21h330l56-7 55-14 35-3 22-10 48 3 86-18 41 2 51-19 79-4v94H0Z"
          />
          <path fill={"url(#" + id + "-sea)"} d="M0 187h1200v113H0z" />
          <g fill="#ffe8c2" opacity=".57">
            <path d="M126 189h163l-35 2-45 2-6 2-59-2 37-2ZM148 199h92l-27 3h-39ZM194 207l75 2-64 1ZM146 214h86l-47 2ZM160 224h57l-15 2ZM177 239l53-2-12 2Z" />
          </g>
          <g fill="var(--shore)" opacity=".42">
            {Array.from({ length: 38 }, (_, i) => (
              <ellipse
                key={i}
                cx={(i * 83) % 1200}
                cy={191 + ((i * i * 11) % 80)}
                rx={12 + (i % 8) * 6}
                ry=".9"
              />
            ))}
          </g>
          <g fill="var(--rock)">
            <path d="M0 125l39 13 19 17 40 8 57 25-73 4 18 6 49 12-59 16-90 3Z" />
            <use
              href={"#" + id + "-grove"}
              transform="translate(12 74) scale(1.5 1.3)"
            />
            <use
              href={"#" + id + "-grove"}
              transform="translate(53 121) scale(.85 .68)"
            />
            <use
              href={"#" + id + "-grove"}
              transform="translate(98 145) scale(.64 .55)"
            />
            <path d="M285 210h48l-8 6h-32ZM311 163h1v49h-1z" />
            <path fill="#ffedcc" d="M309 165v42h-21q13-14 21-42Zm5 12v29h13Z" />
            <path d="M290 218h39l-11 2h-20Zm11 5h14l-5 2Z" opacity=".5" />
            <path d="M1200 125l-65 22-73 29-40 1-43 11-33 1-23 11 72 4 48 15-17 12 174 11Z" />
            <use
              href={"#" + id + "-grove"}
              transform="translate(1181 61) scale(-1.5 1.52)"
            />
            <use
              href={"#" + id + "-grove"}
              transform="translate(1116 110) scale(-.82 .91)"
            />
            <use
              href={"#" + id + "-grove"}
              transform="translate(1076 138) scale(-.63 .65)"
            />
            <path
              d="M987 181v-19l14-9 15 12v16Zm30-89h16l7 87h-30Z"
              fill="#f8d9af"
            />
            <path
              d="M1024 93h9l7 86h-15Zm-28 88v-20l7-5 15 8v17Z"
              fill="#ac6870"
            />
            <path d="M985 165l15-14h8l12 14h-14l-7-8-10 8Zm30-68-4-7h28l-4 7Zm1-7V75h18v15Zm-4-15 13-11 13 11Zm12-10v-8h2v8Zm-3 42h4v7h-4Zm0 22h4v7h-4Zm0 22h4v7h-4Z" />
            <path
              d="M1018 77h12v11h-12Zm-26 92h4v6h-4Zm13 0h5v6h-5Z"
              fill="#fff1b5"
            />
            <path
              fill={"url(#" + id + "-light)"}
              d="M763 76l259 2v9l-259 61Z"
            />
            <path d="M0 189l74 24 54 3 39 17 81 14 45 19 96 12 57 22H0Zm1200 3-86 21-32 18-80 5-46 23-63 4-106 37h413Z" />
            <use
              href={"#" + id + "-grove"}
              transform="translate(19 136) scale(1.9 1.45)"
            />
            <use
              href={"#" + id + "-grove"}
              transform="translate(96 177) scale(.76 .63)"
            />
            <use
              href={"#" + id + "-grove"}
              transform="translate(1191 150) scale(-1.3 1.2)"
            />
          </g>
          <path
            d="M231 87q6-3 11 1 2-6 10-7M258 67q5 0 7 3 3-5 9-5M275 88q4-1 7 2 3-5 7-5"
            stroke="var(--rock)"
            strokeWidth="1.6"
            fill="none"
          />
        </svg>
      </div>
      <div
        className={"clean-meter" + (busy ? " scanning" : "")}
        title={t("主目录磁盘")}
      >
        <svg viewBox="0 0 180 180" aria-hidden="true">
          <defs>
            <linearGradient id={id} x2="1" y2=".3">
              <stop stopColor="#6dceff" />
              <stop offset="1" stopColor="#71f5d1" />
            </linearGradient>
          </defs>
          <circle
            cx="90"
            cy="90"
            r="76"
            fill="none"
            stroke="#fff"
            opacity=".2"
            strokeWidth="10"
          />
          <circle
            cx="90"
            cy="90"
            r="76"
            fill="none"
            stroke={"url(#" + id + ")"}
            strokeWidth="10"
            strokeLinecap="round"
            transform="rotate(-90 90 90)"
            strokeDasharray={`${(busy ? 26 : percent || 0) * Math.PI * 1.52} 480`}
          />
          <circle
            cx="90"
            cy="90"
            r="87"
            fill="none"
            stroke="#fff"
            opacity=".55"
            strokeWidth="4"
            strokeDasharray="1 5.83"
          />
        </svg>
        <strong>
          {percent ?? "—"}
          <small>%</small>
        </strong>
        {t("已使用")}
      </div>
    </>
  );
}
