import { useState } from 'react';
import type { Update } from '../flight';
import { clamp, speeds, ticks } from './scales';
import {
  cyan,
  type DisplayProps,
  Failure,
  green,
  GroundSpeed,
  magenta,
  signed,
  yellow
} from './G5Display';

// Keep the history in simulation time. Pausing, repeated reads and playback
// speed changes must not introduce a spurious trend or advance an alert.
function sample(f: Update, previous: ReturnType<typeof initialSample>) {
  const current = initialSample(f);
  if (f.timeS < previous.time) return current;
  const elapsed = f.timeS - previous.time;
  if (elapsed > 0) current.trend = (6 * (f.speedKt - previous.speed)) / elapsed;
  if (previous.selected !== current.selected) return current;
  current.reached ||= previous.reached;
  current.warning = current.reached && current.error > 200;
  const crossing = [1000, 200].some((limit) => previous.error > limit && current.error <= limit);
  current.flashUntil =
    crossing || (current.warning && !previous.warning) ? f.timeS + 5 : previous.flashUntil;
  return current;
}

function initialSample(f: Update) {
  const error = Math.abs(f.controls.altitudeFt - f.altitudeFt);
  return {
    time: f.timeS,
    speed: f.speedKt,
    selected: f.controls.altitudeFt,
    error,
    reached: error < 1,
    flashUntil: 0,
    warning: false,
    trend: 0
  };
}

// Roll the units continuously and carry the higher digits at a drum rollover.
function Drum({
  value,
  altitude = false,
  trend = 0
}: {
  value: number;
  altitude?: boolean;
  trend?: number;
}) {
  const step = altitude ? 20 : 1;
  const count = altitude ? 5 : 10;
  const index = Math.abs(value) / step;
  const base = Math.floor(index);
  const fraction = index - base;
  const sign = value < 0 ? -1 : 1;
  const high = Math.floor(base / count);
  const carry = base % count === count - 1 ? fraction : 0;
  const height = altitude ? 17 : 20;
  const danger = !altitude && value >= speeds.vne;
  return (
    <g transform="translate(0 127)">
      <path
        d={
          altitude
            ? 'M239 0L246 -14H285V-24H312V24H285V14H246Z'
            : 'M4 -14H37V-29H55V-7L62 0L55 7V29H37V14H4Z'
        }
        fill={danger ? '#df1823' : 'black'}
        stroke="#888"
      />
      <g fill={!altitude && !danger && value + trend >= speeds.vne ? yellow : 'white'}>
        <svg
          x={altitude ? 246 : 5}
          y="-13"
          width={altitude ? 40 : 32}
          height="26"
          overflow="hidden"
        >
          {[0, 1].map((i) => (
            <text
              key={i}
              x={altitude ? 39 : 32}
              y={20 + sign * (carry - i) * 26}
              textAnchor="end"
              fontSize={altitude ? (high + i >= 100 ? 18 : 20) : 21}
            >
              {value < 0 ? '-' : ''}
              {high + i || ''}
            </text>
          ))}
        </svg>
        <svg
          x={altitude ? 285 : 38}
          y={altitude ? -23 : -28}
          width={altitude ? 26 : 16}
          height={altitude ? 46 : 56}
          overflow="hidden"
        >
          {[-1, 0, 1, 2].map((i) => {
            const digit = Math.abs((base + i) % count) * step;
            return (
              <text
                key={i}
                x={altitude ? 13 : 8}
                y={(altitude ? 29 : 35) + sign * (fraction - i) * height}
                fontSize={altitude ? 17 : 21}
              >
                {altitude ? String(digit).padStart(2, '0') : digit}
              </text>
            );
          })}
        </svg>
      </g>
    </g>
  );
}

// Keep whole labels between the fixed boxes and clear of the rolling drums.
function visibleLabel(y: number, bottom: number) {
  return y >= 44 && y <= bottom - 9 && Math.abs(y - 127) >= 23;
}

function SpeedTape({ f, trend }: { f: Update; trend: number }) {
  const y = (kt: number) => 127 + (f.speedKt - kt) * 4;
  const selected = f.controls.vertical === 'IAS' && f.panel ? f.panel.ias : f.controls.speedKt;
  const base = Math.floor(f.speedKt / 10) * 10;
  if (!Number.isFinite(f.speedKt)) return <Failure label="AIRSPEED FAIL" width={66} height={220} />;
  return (
    <>
      <rect width="66" height="240" fill="url(#g5-shade)" />
      <rect
        x="59"
        y={y(speeds.vne)}
        width="7"
        height={(speeds.vne - speeds.vno) * 4}
        fill={yellow}
      />
      <rect
        x="59"
        y={y(speeds.vno)}
        width="7"
        height={(speeds.vno - speeds.vs1) * 4}
        fill={green}
      />
      <rect x="59" y={y(speeds.vfe)} width="3" height={(speeds.vfe - speeds.vso) * 4} />
      <rect x="59" y={y(speeds.vne) - 240} width="7" height="240" fill="url(#g5-limit)" />
      <path stroke="red" strokeWidth="3" d={`M56 ${y(speeds.vne)}h10`} />
      {ticks(7).map((i) => {
        const kt = base + (i - 3) * 10;
        return (
          kt >= 30 && (
            <g key={i} transform={`translate(0 ${y(kt)})`} fill="#eee">
              <path d="M50 -1h9v2H50ZM54 19h5v2H54Z" />
              {visibleLabel(y(kt), 220) && (
                <text x="46" y="6" textAnchor="end" fontSize="17">
                  {kt}
                </text>
              )}
            </g>
          )
        );
      })}
      {Number.isFinite(trend) && trend !== 0 && (
        <path d={`M68 127V${y(f.speedKt + trend)}`} stroke={magenta} strokeWidth="4" />
      )}
      <path
        transform={`translate(66 ${127 + 78 * clamp((y(selected) - 127) / 78)}) scale(-1 1)`}
        d="M0 -13H10V-6L4 0L10 6V13H0Z"
        stroke="black"
        fill={cyan}
      />
      <Drum value={f.speedKt} trend={trend} />
      <rect y="14" width="66" height="21" fill="black" stroke="#aaa" />
      <text x="27" y="30" fontSize="17" fill={cyan}>
        {Math.round(selected)}
      </text>
      <path d="M61 18H55V21L58 24L55 27V30H61Z" fill={cyan} />
      <text x="5" y="206" fontSize="10">
        K
        <tspan x="5" dy="10">
          T
        </tspan>
      </text>
    </>
  );
}

function AltitudeTape({ f, history }: { f: Update; history: ReturnType<typeof sample> }) {
  const altitude = f.altitudeFt,
    selected = f.controls.altitudeFt;
  const y = (ft: number) => 127 + (altitude - ft) * 0.6;
  const base = Math.floor(altitude / 100) * 100;
  const flash = f.running && f.timeS < history.flashUntil && f.timeS % 1 > 0.5;
  const alertColor = history.warning ? yellow : cyan;
  const bottom = f.controls.vertical === 'VS' ? 200 : 220;
  if (!Number.isFinite(altitude))
    return (
      <g transform="translate(234 0)">
        <Failure label="ALTITUDE FAIL" width={86} height={220} />
      </g>
    );
  return (
    <>
      <rect x="234" width="86" height="240" fill="url(#g5-shade)" />
      {ticks(6).map((i) => {
        const mark = base + (i - 2) * 100;
        return (
          <g key={i} transform={`translate(234 ${y(mark)})`} fill="#eee">
            <path stroke="#ddd" strokeWidth="2" d="M0 0h10M0 12h6M0 24h6M0 36h6M0 48h6" />
            {visibleLabel(y(mark), bottom) && Math.abs(mark - selected) > 28 && (
              <text x="15" y="6" fontSize={mark >= 10000 ? 14 : 16} textAnchor="start">
                {mark}
              </text>
            )}
          </g>
        );
      })}
      {Number.isFinite(f.vsFpm) && f.vsFpm !== 0 && (
        <path
          d={`M236 127V${Math.max(34, Math.min(bottom, y(altitude + f.vsFpm / 10)))}`}
          stroke={magenta}
          strokeWidth="3"
        />
      )}
      <g
        transform={`translate(234 ${Math.max(48, Math.min(bottom - 14, y(selected)))})`}
        fill={cyan}
      >
        <path d="M0 -13H10V-6L4 0L10 6V13H0Z" stroke="black" />
        {visibleLabel(y(selected), bottom) && (
          <text x="15" y="6" textAnchor="start" fontSize={selected >= 10000 ? 14 : 16}>
            {Math.round(selected)}
          </text>
        )}
      </g>
      <rect x="234" y="14" width="86" height="20" fill="black" stroke="#aaa" />
      <g fill={alertColor} opacity={flash ? 0.25 : 1}>
        <path d="M239 18H245V21L242 24L245 27V30H239Z" />
        <text x="282" y="30" fontSize="17">
          {Math.round(selected)}
        </text>
      </g>
      <Drum value={altitude} altitude />
    </>
  );
}

function VerticalSpeed({ f }: { f: Update }) {
  const c = f.controls;
  const y = (vs: number) => Math.min(c.vertical === 'VS' ? 191 : 212, 127 - 85 * clamp(vs / 1000));
  return (
    <>
      <rect x="298" y="35" width="22" height="185" fill="#0001" />
      {ticks(21).map((i) => (
        <g key={i} transform={`translate(320 ${42 + i * 8.5})`}>
          <path stroke="#ddd" strokeWidth="1.5" d={i % 5 ? 'M0 0h-4' : 'M0 0h-7'} />
          {i % 5 === 0 && i !== 10 && (
            <text x="-8" textAnchor="end" y="3" fill="#ddd" fontSize="10">
              {Math.abs(i - 10)}
            </text>
          )}
        </g>
      ))}
      {c.vertical === 'VS' && (
        <>
          <path
            transform={`translate(320 ${y(c.vsFpm)})`}
            d="M0 -10H-8V-5L-3 0L-8 5V10H0Z"
            fill={cyan}
            stroke="black"
          />
          <rect x="234" y="200" width="86" height="20" fill="black" stroke="#aaa" />
          <text x="272" y="216" fill={cyan} fontSize="17">
            {signed(c.vsFpm)}
          </text>
          <path d="M316 204H310V207L313 210L310 213V216H316Z" fill={cyan} />
        </>
      )}
      {Number.isFinite(f.vsFpm) && (
        <>
          <path d={`M316 127V${y(f.vsFpm)}`} stroke={magenta} strokeWidth="5" opacity=".8" />
          <path transform={`translate(320 ${y(f.vsFpm)})`} d="M0 0L-8 -8V8Z" stroke="black" />
        </>
      )}
    </>
  );
}

export function G5Tapes({ f, data }: DisplayProps) {
  const [last, setLast] = useState(() => initialSample(f));
  let history = last;
  if (!Object.is(last.time, f.timeS) || !Object.is(last.selected, f.controls.altitudeFt)) {
    history = sample(f, last);
    setLast(history);
  }
  return (
    <>
      <SpeedTape f={f} trend={history.trend} />
      <AltitudeTape f={f} history={history} />
      {Number.isFinite(f.altitudeFt) && <VerticalSpeed f={f} />}
      <g transform="translate(0 220)">
        <GroundSpeed gs={data.gs} />
      </g>
      <rect x="235" y="221" width="84" height="18" stroke={cyan} strokeWidth="2" fill="black" />
      <text x="275" y="237" fontSize="18" fill={cyan}>
        {f.altimeter.toFixed(2)}
      </text>
      <text x="307" y="229" fontSize="9" fill={cyan}>
        i
        <tspan x="307" dy="8">
          n
        </tspan>
      </text>
    </>
  );
}
