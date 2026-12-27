import { useRef, useState, type ReactNode } from 'react';
import { angle, cyan, displayData, type DisplayProps } from './G5Display';
import { G5Pfd } from './G5Pfd';
import { G5Hsi } from './G5Hsi';
import type { Update } from '../flight';

function Definitions() {
  return (
    <defs>
      <linearGradient id="g5-menu" x2="0" y2="1">
        <stop stopColor="#666" />
        <stop offset="1" stopColor="black" />
      </linearGradient>
      <linearGradient id="g5-case" x2=".06" y2="1">
        <stop stopColor="#454547" />
        <stop offset=".08" stopColor="#222225" />
        <stop offset=".84" stopColor="#171719" />
        <stop offset=".86" stopColor="#303032" />
        <stop offset=".98" stopColor="#232325" />
        <stop offset="1" stopColor="#09090a" />
      </linearGradient>
      <linearGradient id="g5-rim" x2=".05" y2="1">
        <stop stopColor="#060607" />
        <stop offset=".65" stopColor="#171718" />
        <stop offset="1" stopColor="#49494a" />
      </linearGradient>
      <radialGradient id="g5-knob" cx=".45" cy=".15" r=".88">
        <stop stopColor="#454548" />
        <stop offset=".9" stopColor="#19191a" />
        <stop offset="1" stopColor="#050507" />
      </radialGradient>
      <linearGradient id="g5-shade" x2="0" y2="1">
        <stop stopColor="#002480" stopOpacity=".46" />
        <stop offset=".49" stopColor="#142680" stopOpacity=".37" />
        <stop offset=".56" stopColor="#251412" stopOpacity=".36" />
        <stop offset="1" stopColor="#1d1008" stopOpacity=".34" />
      </linearGradient>
      <linearGradient id="g5-sky" x2="0" y2="1">
        <stop offset=".7" stopColor="#405ba9" />
        <stop offset="1" stopColor="#687fbf" />
      </linearGradient>
      <linearGradient id="g5-ground" x2="0" y2="1">
        <stop stopColor="#a16326" />
        <stop offset=".27" stopColor="#71481c" />
      </linearGradient>
      <radialGradient id="g5-ball">
        <stop offset=".63" stopColor="white" />
        <stop offset="1" stopColor="#999" />
      </radialGradient>
      <pattern
        id="g5-limit"
        patternUnits="userSpaceOnUse"
        width="10"
        height="12"
        patternTransform="rotate(-35)"
      >
        <rect width="10" height="12" fill="white" />
        <rect width="10" height="6" fill="#df1823" />
      </pattern>
    </defs>
  );
}

function Menu({ f, choice }: { f: Update; choice: number }) {
  const values = ['', angle(f.controls.headingDeg), Math.round(f.controls.altitudeFt)];
  return (
    <g transform="translate(0 178)">
      <rect width="320" height="61" rx="4" fill="black" stroke="#aaa" strokeWidth="2" />
      {['Back', 'Heading', 'Altitude'].map((name, index) => (
        <g key={name} transform={`translate(${56 + 104 * index} 7)`}>
          <rect
            x="-48"
            width="96"
            height="47"
            fill="url(#g5-menu)"
            stroke={index === choice ? cyan : '#aaa'}
            strokeWidth="2"
          />
          <text y="15" fontSize="13">
            {name}
          </text>
          <text y="37" fontSize="17" fill={cyan}>
            {values[index]}
          </text>
        </g>
      ))}
      <path fill={cyan} d="M41 34l12 -8v5q17 -1 17 7t-16 5q16 -3-1 -6v5Z" />
    </g>
  );
}

// Both knobs edit the same pending fields as the adjacent uncontrolled form.
// Only Apply autopilot sends a command. Never submit other pending edits here.
function Unit({
  f,
  hsi = false,
  children
}: Pick<DisplayProps, 'f'> & { hsi?: boolean; children: ReactNode }) {
  const [edit, setEdit] = useState<number>();
  const [menu, setMenu] = useState(false);
  const [choice, setChoice] = useState(hsi ? 1 : 2);
  const knob = useRef<SVGGElement>(null);
  const gesture = useRef<{ y: number; start: number; moved: boolean } | null>(null);
  const setting = choice === 1 ? 'headingDeg' : 'altitudeFt';
  const altitude = setting === 'altitudeFt';
  const enabled = !f.waitingToga;
  function close() {
    setMenu(false);
    setEdit(undefined);
    setChoice(hsi ? 1 : 2);
  }
  function turn(steps: number) {
    if (menu) setChoice((index) => Math.min(2, Math.max(0, index + Math.sign(steps))));
    else change(steps);
  }
  function change(steps: number, sync = false) {
    if (!choice) return;
    const field = knob.current
      ?.closest('.deck')
      ?.querySelector<HTMLInputElement>(`input[name="${setting}"]`);
    if (!field) return;
    const current = Number.isFinite(field.valueAsNumber)
      ? field.valueAsNumber
      : f.controls[setting];
    const next = sync ? Math.round(f[setting]) : current + steps * (altitude ? 100 : 1);
    if (!Number.isFinite(next)) return;
    const value = altitude
      ? Math.min(Number(field.max), Math.max(Number(field.min), next))
      : ((next % 360) + 360) % 360;
    if (sync || steps) field.valueAsNumber = value;
    setMenu(false);
    setEdit(value);
  }
  function press() {
    if (edit !== undefined || choice === 0) close();
    else if (menu) change(0);
    else setMenu(true);
  }
  return (
    <g transform={`translate(2 ${hsi ? 400 : 2})`}>
      <rect
        width="372"
        height="393"
        rx="13"
        fill="url(#g5-case)"
        stroke="#08080a"
        strokeWidth="3"
      />
      <rect x="2" y="2" width="368" height="389" rx="11" fill="none" stroke="#515155" />
      <rect
        x="9"
        y="8"
        width="354"
        height="311"
        rx="5"
        fill="#040405"
        stroke="#0c0c0d"
        strokeWidth="3"
      />
      <path d="M158 320h56l-6 7h-44Z" fill="black" stroke="#353536" />
      <circle cx="50" cy="354" r="19" fill="url(#g5-rim)" />
      <circle cx="50" cy="354" r="15" fill="url(#g5-knob)" stroke="black" />
      <path d="M50 345v10M46 349a7 7 0 1 0 8 0" stroke="white" fill="none" strokeWidth="2.8" />
      <circle cx="106" cy="354" r="11" fill="#131315" stroke="#09090a" />
      <circle cx="186" cy="354" r="13" fill="url(#g5-rim)" />
      <circle cx="186" cy="354" r="8" fill="#050505" />
      <svg x="22" y="46" width="328" height="247" viewBox="0 0 320 240" overflow="hidden">
        {children}
        {enabled && menu && <Menu f={f} choice={choice} />}
        {enabled && edit !== undefined && (
          <g transform="translate(160 204)">
            <rect
              x="-64"
              y="-32"
              width="128"
              height="67"
              rx="5"
              fill="black"
              stroke="#aaa"
              strokeWidth="2"
            />
            <text y="-15" fontSize="13">
              Select {altitude ? 'Altitude' : 'Heading'}
            </text>
            <text y="9" fontSize="19" fill={cyan}>
              {altitude ? edit : angle(edit)}
            </text>
            <text y="26" fontSize="10">
              Apply autopilot to set
            </text>
          </g>
        )}
      </svg>
      <g
        ref={knob}
        transform="translate(303 355)"
        role="button"
        tabIndex={enabled ? 0 : -1}
        aria-disabled={!enabled}
        aria-label={`${hsi ? 'Heading' : 'Altitude'} knob`}
        style={{ cursor: enabled ? 'ns-resize' : 'default', touchAction: 'none' }}
        onBlur={close}
        onKeyDown={(e) => {
          if (!enabled) return;
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown')
            turn((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
          else if (e.key === 'Home') change(0, true);
          else if (e.key === 'Escape') close();
          else if (e.key === 'Enter' || e.key === ' ') press();
          else return;
          e.preventDefault();
        }}
        onWheel={(e) => {
          if (!enabled || !e.deltaY) return;
          e.currentTarget.focus();
          turn(-Math.sign(e.deltaY));
        }}
        onPointerDown={(e) => {
          if (!enabled) return;
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
          gesture.current = { y: e.clientY, start: e.timeStamp, moved: false };
        }}
        onPointerMove={(e) => {
          const drag = gesture.current;
          if (!drag) return;
          const steps = Math.trunc((drag.y - e.clientY) / 4);
          if (steps) {
            drag.y -= 4 * steps;
            drag.moved = true;
            turn(steps);
          }
        }}
        onLostPointerCapture={() => {
          gesture.current = null;
        }}
        onPointerUp={(e) => {
          const drag = gesture.current;
          gesture.current = null;
          if (!drag || drag.moved) return;
          if (e.timeStamp - drag.start >= 650) change(0, true);
          else press();
        }}
      >
        <title>
          {enabled
            ? `${altitude ? 'Altitude' : 'Heading'} · Press for menu. Drag up/down, scroll or use arrow keys. Hold or press Home to sync. Apply autopilot to set.`
            : 'Awaiting TOGA'}
        </title>
        <circle r="28" fill="url(#g5-rim)" stroke="#151517" strokeWidth="2" />
        <circle r="25" fill="url(#g5-knob)" stroke="#050505" strokeWidth="2" />
        <path d="M-21 -12A24 24 0 0 1 21 -12" fill="none" stroke="#505052" />
      </g>
    </g>
  );
}

export function Glass({ f }: { f: Update }) {
  const data = displayData(f);
  return (
    <svg
      viewBox="0 0 376 795"
      fill="white"
      textAnchor="middle"
      fontWeight="700"
      fontSize="16"
      style={{ fontFamily: 'Verdana, DejaVu Sans, sans-serif' }}
      aria-label="Primary flight display and horizontal situation indicator"
    >
      <Definitions />
      <Unit f={f}>
        <G5Pfd f={f} data={data} />
      </Unit>
      <Unit f={f} hsi>
        <G5Hsi f={f} data={data} />
      </Unit>
    </svg>
  );
}
