export function RemoteScene() {
  return (
    <svg className="remote-scene" viewBox="0 0 860 218" aria-hidden>
      <defs>
        <linearGradient id="remote-lake" x2="0" y2="1">
          <stop stopColor="#94dfdf" />
          <stop offset="1" stopColor="#317590" />
        </linearGradient>
        <path
          id="remote-pine"
          d="M0 0l-5 13 2-1-5 11 4-1-6 13H10L4 22l4 1-5-11 2 1Z"
        />
        <g id="remote-star">
          <path d="M0-5Q0 0 5 0Q0 0 0 5Q0 0-5 0Q0 0 0-5" fill="#fbffff" />
        </g>
      </defs>
      <g fill="#e9ffff">
        <circle cx="496" cy="98" r="55" opacity=".08" />
        <circle cx="496" cy="98" r="44" opacity=".15" />
        <circle cx="496" cy="98" r="33" fill="#fffada" />
        <use href="#remote-star" x="313" y="47" />
        <use href="#remote-star" x="606" y="55" />
        <use href="#remote-star" x="806" y="29" />
        <path
          d="M200 65h42l14-5h39l24 5h72l-46 4H206ZM437 92l22-4h50l19-5h22l46 7-88 2ZM599 73h104l-33-3-8-3h-34Z"
          opacity=".36"
        />
      </g>
      <path
        fill="#68adc0"
        d="M0 157L201 89l91 25 33-19 29 8 33-19 86 40 55-22 47 15 83-44 71 26 131-49v124H0Z"
      />
      <path
        fill="#3f87a0"
        d="M0 171l217-48 92 10 47-20 57 14 32-6 63 23 70-14 55-24 25 7 64-32 138 13v83H0Z"
      />
      <path
        fill="#2a6686"
        d="M0 84l130 7 40 21 92-53 52 34 31 35 40 7 70 27 250 6 155-85v98H0Z"
      />
      <path
        d="M183 105l79-46 52 34 31 35-60-33-13-14-15 12-22 1-17 10 8-13Z"
        fill="#acd9df"
      />
      <path d="M0 161h860v57H0Z" fill="url(#remote-lake)" />
      <path
        fill="#fef5cc"
        opacity=".7"
        d="M446 162h97l-75 3ZM468 169h53l-41 3ZM476 176h57l-31 2ZM422 187h83l-49 2ZM486 197h34l-12 2Z"
      />
      <path
        fill="#1c5367"
        d="M0 113l145-25 77 45 83 16 94 16-57 6-158 6-101 31H0ZM541 162l75-28 83-22 46 10 115-46v94Z"
      />
      <g fill="#163e52">
        {Array.from({ length: 15 }, (_, i) => (
          <use
            href="#remote-pine"
            key={i}
            transform={`translate(${214 + i * 11},${111 + i * 2.7 - (i % 3) * 5}) scale(${1 - i * 0.038})`}
          />
        ))}
        <path d="M0 147l155 4 80 28 114 9 89 30H0ZM488 218l103-37 97-10 56-42 116-10v99Z" />
        <path
          d="M683 160l16-85 14 85m-23-34h17l-11-27 12 27-22 25h25l-20-25 12-27"
          stroke="#163e52"
          strokeWidth="3"
          fill="none"
        />
        <g transform="translate(692 85) rotate(-31)">
          <path d="M-47-18a48 45 0 0 0 94 0Z" fill="#265171" />
          <ellipse cy="-18" rx="47" ry="8" fill="#c1e8e6" />
          <path
            d="M-35-17L0-53l35 36M0-52v39"
            fill="none"
            stroke="#285b77"
            strokeWidth="2"
          />
          <circle cy="-53" r="4" fill="#ffe1a0" />
          <path
            d="M-10-62Q0-71 10-62m-17-5Q0-74 7-67"
            fill="none"
            stroke="#f9ffff"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </g>
        <path d="M623 180v-28l32-18 28 17v31M678 166v-21h49v30" />
        <path
          d="M615 153l40-22 36 22m-6-8h44"
          fill="none"
          stroke="#102f46"
          strokeWidth="6"
        />
        <path
          fill="#ffcf8a"
          d="M638 155h10v12h-10ZM652 155h10v12h-10ZM694 151h6v6h-6Zm10 0h6v6h-6Z"
        />
      </g>
      <g fill="#102f46">
        <path d="M555 218l163-36 113-20 29 9v47Z" />
        {Array.from({ length: 12 }, (_, i) => (
          <use
            href="#remote-pine"
            key={i}
            transform={`translate(${724 + i * 13},${151 - i * 6 - (i % 3) * 12}) scale(${1 + i * 0.16})`}
          />
        ))}
      </g>
    </svg>
  );
}
