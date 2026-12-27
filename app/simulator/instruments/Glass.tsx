import type { ReactNode } from 'react';
import type { Update } from '../flight';
import { Hardware } from './Hardware';
import {
  horizontalDeflection,
  verticalDeflection,
  arc,
  clamp,
  Compass,
  Dots,
  heading,
  pitch,
  radians,
  rotate,
  speeds,
  standardRate,
  standardRateBank,
  ticks,
  turnRate
} from './scales';

const cyan = '#45eafa',
  green = '#50ff69',
  magenta = '#ff57fe';

function Unit({ y, children }: { y: number; children: ReactNode }) {
  return (
    <g transform={`translate(3 ${y})`}>
      <rect width="380" height="400" rx="12" fill="url(#case)" stroke="#050609" strokeWidth="4" />
      <rect x="5" y="5" width="370" height="390" rx="9" stroke="#4c4d50" fill="none" />
      <rect
        x="8"
        y="8"
        width="364"
        height="322"
        rx="6"
        fill="url(#glass)"
        stroke="#08090b"
        strokeWidth="3"
      />
      <rect
        x="26"
        y="51"
        width="328"
        height="248"
        fill="#030405"
        stroke="#383a3c"
        strokeWidth="2"
      />
      <path d="M164 331h52l-7 10h-38Z" fill="#111" stroke="#414246" />
      <circle cx="53" cy="361" r="24" fill="url(#lip)" stroke="black" strokeWidth="3" />
      <circle cx="53" cy="361" r="18" fill="url(#rubber)" stroke="#606062" />
      <path d="M53 350v12M48 354a9 9 0 1 0 10 0" stroke="white" strokeWidth="3" fill="none" />
      <circle cx="123" cy="363" r="8" fill="url(#metal)" stroke="#121212" strokeWidth="2" />
      <circle cx="190" cy="363" r="8" fill="#050608" stroke="#383b3d" strokeWidth="2" />
      <use href="#knob" transform="translate(314 360) scale(1.85)" />
      <svg x="30" y="55" width="320" height="240" overflow="hidden">
        {children}
      </svg>
    </g>
  );
}

function Deviation({ x, y, ft, color }: { x: number; y: number; ft: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-8" y="-53" width="16" height="106" fill="#06080c88" stroke="#bbb" />
      <g transform="rotate(90)">
        <Dots spacing={21} size={3.2} />
      </g>
      <path d="M-8 0H8" stroke="white" strokeWidth="2" />
      <path
        transform={`translate(0 ${42 * verticalDeflection(ft)})`}
        d="M-7 0L0 -8L7 0L0 8Z"
        fill={color}
        stroke="black"
      />
    </g>
  );
}

// The worker track is true. Resolve the wind triangle in the same magnetic frame as the heading bug.
function groundVector(f: Update) {
  const wind = (f.controls.windFromDeg - f.headingDeg) * radians;
  const across = -f.controls.windKt * Math.sin(wind);
  const along = f.tasKt - f.controls.windKt * Math.cos(wind);
  return { drift: Math.atan2(across, along) / radians, speed: Math.hypot(across, along) };
}

function HeadingTape({ f, drift }: { f: Update; drift: number }) {
  const base = Math.floor(f.headingDeg / 10) * 10;
  const delta = ((f.controls.headingDeg - f.headingDeg + 540) % 360) - 180;
  return (
    <svg x="66" y="18" width="167" viewBox="5 0 167 24" height="24" overflow="hidden">
      {ticks(7).map((i) => {
        const mark = base + (i - 3) * 10;
        return (
          <g key={i} transform={`translate(${99 + (mark - f.headingDeg) * 4} 0)`}>
            <text y="11" fontSize="12">
              {heading(mark).slice(0, 3)}
            </text>
            <path
              stroke="white"
              d="M0 23v-10M4 23v-3M8 23v-3M12 23v-3M16 23v-3M20 23v-6M24 23v-3M28 23v-3M32 23v-3M36 23v-3"
            />
          </g>
        );
      })}
      <path
        transform={`translate(${99 + Math.max(-83, Math.min(57, 4 * delta))} 0)`}
        fill={cyan}
        stroke="black"
        d="M-9 23v-9h5l4 5l4 -5h5v9Z"
      />
      <path
        transform={`translate(${99 + 4 * drift} 0)`}
        d="M-5 24L0 17L5 24Z"
        fill={magenta}
        stroke="black"
      />
      <path d="M72 0h54v18h-22l-5 5l-5 -5H72Z" fill="black" stroke="#ccc" />
      <text x="99" y="15" fontSize="18">
        {heading(f.headingDeg)}
      </text>
    </svg>
  );
}

function Horizon({ f }: { f: Update }) {
  const angle = pitch(f);
  return (
    <g transform="translate(160 125)">
      <g transform={`${rotate(-f.bankDeg)} translate(0 ${angle * 4})`}>
        <rect x="-360" y="-360" width="720" height="360" fill="url(#sky)" />
        <rect x="-360" width="720" height="360" fill="url(#earth)" />
        <path stroke="white" strokeWidth="2" d="M-360 0H360" />
        {ticks(33).map((i) => {
          const a = (i - 16) * 2.5;
          // Leave room inside the bank arc for an entire graduation, including its digits.
          if (a === 0 || Math.abs(a + angle) > 14) return null;
          const w = a % 5 ? 8 : a % 10 ? 16 : 26;
          return (
            <g key={i} transform={`translate(0 ${a * 4})`}>
              <path d={`M-${w} 0H${w}`} stroke="white" strokeWidth={a % 5 ? 1 : 2} />
              {a % 10 === 0 &&
                Math.abs(a + angle) <= 11 &&
                [-38, 38].map((x) => (
                  <text key={x} x={x} y="4" fontSize="13">
                    {Math.abs(a)}
                  </text>
                ))}
            </g>
          );
        })}
      </g>
      <path d={arc(71, -60, 60)} fill="none" stroke="white" strokeWidth="2" />
      {[-60, -45, -30, -20, -10, 10, 20, 30, 45, 60].map((a) => (
        <path
          key={a}
          transform={rotate(a)}
          d={a % 30 ? 'M0 -71v-6' : 'M0 -71v-10'}
          stroke="white"
          strokeWidth="2"
        />
      ))}
      <path d="M0 -71L-6 -82H6Z" />
      {[-1, 1].map((side) => (
        <path
          key={side}
          transform={rotate(side * standardRateBank(f.tasKt))}
          d="M0 -71L-5 -79H5Z"
          fill={green}
          stroke="#18373c"
        />
      ))}
      <path transform={rotate(-f.bankDeg)} d="M0 -71L-6 -60H6Z" />
      {[-1, 1].map((s) => (
        <g key={s} transform={`scale(${s} 1)`} stroke="#19130a" strokeWidth="1.7">
          <path d="M0 0L54 23H35Z" fill="#ffe538" />
          <path d="M0 0L35 23H23Z" fill="#928119" />
          <path d="M49 -3H65V3H49L46 0Z" fill="#ffeb31" />
        </g>
      ))}
    </g>
  );
}

function Tape({
  altitude,
  value,
  selected
}: {
  altitude: boolean;
  value: number;
  selected: number;
}) {
  const step = altitude ? 100 : 10;
  const scale = altitude ? 0.6 : 3.8;
  const base = Math.floor(value / step) * step;
  const y = (mark: number) => (value - mark) * scale;
  // Match the drum increments. The adjacent panel readout retains single-foot precision.
  const increment = altitude ? 20 : 1;
  const rounded = Math.round(value / increment) * increment;
  const digit = (n: number) =>
    String(Math.abs(n) % (altitude ? 100 : 10)).padStart(altitude ? 2 : 1, '0');
  const bugY = 84 * clamp(y(selected) / 84);
  return (
    <g transform="translate(0 125)">
      <rect
        x={altitude ? 233 : 0}
        y="-125"
        width={altitude ? 87 : 66}
        height="240"
        fill="#04132a55"
      />
      {!altitude && (
        <>
          <rect
            x="58"
            y={y(speeds.vne)}
            width="8"
            height={(speeds.vne - speeds.vno) * scale}
            fill="#ffe000"
          />
          <rect
            x="58"
            y={y(speeds.vno)}
            width="8"
            height={(speeds.vno - speeds.vs1) * scale}
            fill="#36c357"
          />
          <rect
            x="58"
            y={y(speeds.vfe)}
            width="4"
            fill="white"
            height={(speeds.vfe - speeds.vso) * scale}
          />
          <path stroke="red" strokeWidth="4" d={`M55 ${y(speeds.vne)}h11`} />
        </>
      )}
      {ticks(9).map((i) => {
        const mark = base + (i - 4) * step;
        if (!altitude && mark < 30) return null;
        return (
          <g key={i} transform={`translate(${altitude ? 233 : 58} ${y(mark)})`}>
            <path
              stroke="white"
              strokeWidth="2"
              d={altitude ? 'M0 0h10M0 12h5M0 24h5M0 36h5M0 48h5' : 'M0 0h-9M0 19h-4'}
            />
            <text
              x={altitude ? 12 : -11}
              textAnchor={altitude ? 'start' : 'end'}
              y="6"
              visibility={y(mark) < -79 || y(mark) > 79 ? 'hidden' : 'visible'}
              fontSize={altitude ? 15 : 19}
            >
              {mark}
            </text>
          </g>
        );
      })}
      <path
        transform={`translate(${altitude ? 233 : 65} ${bugY}) scale(${altitude ? 1 : -1} 1)`}
        d="M0 -10H10V-5L4 0L10 5V10H0Z"
        stroke="black"
        fill={cyan}
      />
      <path
        d={
          altitude
            ? 'M234 0l9 -12h39v-13h27v50h-27v-13h-39Z'
            : 'M0 -12H36V-25H54V-10L64 0L54 10V25H36V12H0Z'
        }
        fill="black"
        stroke="#eee"
      />
      <text
        x={altitude ? 306 : 53}
        y="8"
        textAnchor="end"
        fontSize={altitude && String(rounded).length > 4 ? 19 : 23}
      >
        {rounded}
      </text>
      {[-1, 1].map((s) => (
        <text key={s} x={altitude ? 296 : 45} y={s * 18 + 4} fontSize="13">
          {digit(rounded - s * increment)}
        </text>
      ))}
      <g transform={`translate(${altitude ? 233 : 0} -107)`}>
        <rect width={altitude ? 87 : 66} height="20" fill="black" stroke="#aaa" />
        <path d="M3 3H10V6L6 10L10 14V17H3Z" fill={cyan} />
        <text x={altitude ? 81 : 60} y="16" fill={cyan} fontSize="18" textAnchor="end">
          {Math.round(selected)}
        </text>
      </g>
    </g>
  );
}

function Vsi({ vs }: { vs: number }) {
  return (
    <g transform="translate(320 125)">
      <rect x="-17" y="-74" height="148" width="17" fill="#02051c55" />
      {ticks(21).map((i) => (
        <path key={i} d={`M0 ${(i - 10) * 7}h${i % 5 ? -3 : -7}`} stroke="white" />
      ))}
      {[-10, -5, 5, 10].map((i) => (
        <text key={i} x="-11" y={i * 7 + 3} fontSize="10">
          {Math.abs(i)}
        </text>
      ))}
      <path
        transform={`translate(0 ${-70 * clamp(vs / 1000)})`}
        d="M-10 0L-1 -8V8Z"
        stroke="black"
      />
      <rect x="-65" y="87" width="65" height="28" fill="black" stroke="#aaa" />
      <text x="-32" y="107" fontSize="16">
        {vs > 0 ? '+' : ''}
        {Math.round(vs)}
      </text>
    </g>
  );
}

function Pfd({ f, color }: { f: Update; color: string }) {
  const c = f.controls,
    g = f.guidance;
  const { speed, drift } = groundVector(f);
  return (
    <>
      <Horizon f={f} />
      <Tape
        altitude={false}
        value={f.speedKt}
        selected={c.vertical === 'IAS' && f.panel ? f.panel.ias : c.speedKt}
      />
      <Tape altitude value={f.altitudeFt} selected={c.altitudeFt} />
      <Vsi vs={f.vsFpm} />
      <HeadingTape f={f} drift={drift} />
      {f.deviationFt !== undefined && (
        <Deviation x={224} y={125} ft={f.deviationFt} color={color} />
      )}
      {g && (
        <g transform="translate(160 190)">
          <rect x="-53" y="-9" width="106" height="18" fill="#080402bb" stroke="#eee" />
          <Dots spacing={21} size={3.2} />
          <path
            transform={`translate(${42 * horizontalDeflection(g.xtkNm)} 0)`}
            d="M0 -7L7 7H-7Z"
            fill={color}
            stroke="black"
          />
        </g>
      )}
      <circle cx="160" cy="214" r="10" stroke="black" />
      <path
        d="M147 203v22M173 203v22M108 231H212M118 231v9M202 231v9"
        stroke="black"
        strokeWidth="3"
      />
      <path d={`M160 231h${(turnRate(f) / standardRate) * 42}`} stroke={magenta} strokeWidth="4" />
      <rect y="212" width="73" height="28" fill="black" stroke="#aaa" />
      <text x="15" y="231" fontSize="13">
        GS
      </text>
      <text x="49" y="232" fill={magenta} fontSize="17">
        {Math.round(speed)}
      </text>
      <rect width="320" height="18" fill="black" />
      <path d="M120 3v12M199 3v12" stroke="#666" />
      <g fill={green} fontSize="16">
        <text x="87" y="15">
          {c.lateral === 'NAV' ? 'GPS' : c.lateral}
        </text>
        <text x="160" y="15">
          AP
        </text>
        <text x="238" y="15">
          {c.vertical === 'VS' ? `VS ${c.vsFpm > 0 ? '+' : ''}${c.vsFpm}` : c.vertical}
        </text>
      </g>
    </>
  );
}

function Hsi({ f, color }: { f: Update; color: string }) {
  const g = f.guidance,
    c = f.controls;
  const { drift } = groundVector(f);
  return (
    <>
      <rect width="320" height="240" fill="#020307" />
      <g transform="translate(160 130)">
        <circle r="59" stroke="#bcbec2" strokeWidth="1.6" fill="none" />
        <g transform={rotate(-f.headingDeg)}>
          <Compass radius={104} />
          <path
            transform={rotate(c.headingDeg)}
            fill={cyan}
            stroke="black"
            d="M-11 -109H11V-99H5L0 -105L-5 -99H-11Z"
          />
        </g>
        <g transform={rotate(drift)}>
          <path stroke={magenta} strokeWidth="1.6" strokeDasharray="6 5" d="M0 -96V-17" />
          <path fill={magenta} d="M0 -106L-5 -96H5Z" />
        </g>
        {g && (
          <g transform={rotate(g.courseDeg - f.headingDeg)}>
            <Dots spacing={24} size={4} />
            <g fill={color} stroke="#060607">
              <path d="M0 -102L-12 -74L-3 -80V-53H3V-80L12 -74ZM-3 53H3V102H-3Z" />
              <path
                transform={`translate(${48 * horizontalDeflection(g.xtkNm)} 0)`}
                d="M-3 -51H3V51H-3Z"
              />
              <path d="M0 -37L-9 -19L0 -23L9 -19Z" />
            </g>
          </g>
        )}
        <path
          stroke="black"
          d="M0 -17Q4 -16 4 -6L17 2V6L3 2L2 12L9 16V19L0 17L-9 19V16L-2 12L-3 2L-17 6V2L-4 -6Q-4 -16 0 -17Z"
        />
        {g && (
          <text
            x={Math.sin((g.courseDeg - f.headingDeg) * radians) < -0.2 ? 30 : -30}
            y="-23"
            fontSize="15"
            fill={color}
            stroke="#010205"
            strokeWidth="3"
            paintOrder="stroke"
          >
            {c.lateral === 'LOC' ? 'LOC' : 'GPS'}
          </text>
        )}
      </g>
      <path d="M129 0H191V19H165L160 25L155 19H129Z" fill="black" stroke="#aaa" />
      <text x="160" y="16" fontSize="19">
        {heading(f.headingDeg)}
      </text>
      {g && (
        <>
          <text x="6" y="17" textAnchor="start" fontSize="16">
            {g.fix}
          </text>
          <text x="314" y="17" textAnchor="end" fill={magenta} fontSize="18">
            {g.distanceNm.toFixed(1)}
            <tspan fontSize="12"> NM</tspan>
          </text>
          <rect y="218" width="84" height="22" fill="black" stroke="#aaa" />
          <text x="17" y="234" fontSize="12">
            CRS
          </text>
          <text x="58" y="235" fontSize="18" fill={color}>
            {heading(g.courseDeg)}
          </text>
        </>
      )}
      {f.deviationFt !== undefined && (
        <Deviation x={301} y={130} ft={f.deviationFt} color={color} />
      )}
      <rect x="246" y="217" width="73" height="22" stroke={cyan} strokeWidth="2" fill="black" />
      <path d="M251 220h8v4l-4 4l4 4v4h-8Z" fill={cyan} />
      <text x="289" y="235" fill={cyan} fontSize="19">
        {heading(c.headingDeg)}
      </text>
    </>
  );
}

export function Glass({ f }: { f: Update }) {
  const color = f.controls.lateral === 'LOC' ? green : magenta;
  return (
    <svg
      viewBox="0 0 386 812"
      fill="white"
      textAnchor="middle"
      fontWeight="700"
      fontSize="18"
      aria-label="Primary flight display and horizontal situation indicator"
    >
      <Hardware />
      <defs>
        <linearGradient id="glass" x2=".38" y2="1">
          <stop stopColor="#27282a" />
          <stop offset=".3" stopColor="#0f1013" />
          <stop offset=".8" stopColor="#08080a" />
          <stop offset="1" stopColor="#19191d" />
        </linearGradient>
        <linearGradient id="sky" x2="0" y2="1">
          <stop offset=".62" stopColor="#0828aa" />
          <stop offset="1" stopColor="#3f9ae3" />
        </linearGradient>
        <linearGradient id="earth" x2="0" y2="1">
          <stop stopColor="#a45d22" />
          <stop offset=".4" stopColor="#583613" />
        </linearGradient>
      </defs>
      <Unit y={3}>
        <Pfd f={f} color={color} />
      </Unit>
      <Unit y={409}>
        <Hsi f={f} color={color} />
      </Unit>
    </svg>
  );
}
