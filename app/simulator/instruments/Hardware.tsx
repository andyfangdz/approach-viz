import { rotate, ticks } from './scales';

export function Hardware() {
  return (
    <defs>
      <linearGradient id="case" x2="0.18" y2="1">
        <stop stopColor="#393b3d" />
        <stop offset=".5" stopColor="#191b1e" />
        <stop offset="1" stopColor="#0b0c0e" />
      </linearGradient>
      <linearGradient id="lip" x2=".25" y2="1">
        <stop stopColor="#64676a" />
        <stop offset=".23" stopColor="#15171a" />
        <stop offset=".71" stopColor="#050607" />
        <stop offset="1" stopColor="#454749" />
      </linearGradient>
      <radialGradient id="metal" cx=".34" cy=".25" r=".75">
        <stop stopColor="#c6c6c3" />
        <stop offset=".38" stopColor="#737578" />
        <stop offset=".9" stopColor="#232427" />
        <stop offset="1" stopColor="#101114" />
      </radialGradient>
      <radialGradient id="rubber" cx=".3" cy=".25" r=".8">
        <stop stopColor="#454649" />
        <stop offset=".8" stopColor="#141619" />
        <stop offset="1" stopColor="#060608" />
      </radialGradient>
      <g id="knob">
        <circle r="19" fill="url(#lip)" stroke="#080808" strokeWidth="2" />
        <circle r="16" fill="#111214" stroke="#777" />
        {ticks(32).map((i) => (
          <path
            key={i}
            transform={rotate(i * 11.25)}
            d="M0 -15.5v4"
            stroke="#525457"
            strokeWidth="1.3"
          />
        ))}
        <circle r="12.5" fill="url(#rubber)" stroke="#080808" />
      </g>
      <g id="screw">
        <circle r="6" fill="url(#metal)" stroke="#070808" />
        <path d="M-4 0H4M0 -4V4" stroke="#18191b" strokeWidth="2.2" />
      </g>
    </defs>
  );
}
