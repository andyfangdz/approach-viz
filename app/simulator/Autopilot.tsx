import { useEffect, useRef } from 'react';
import aircraft from '@/crates/approach-viz-core/src/simulator/aircraft.json';
import { annunciations } from './annunciations';
import type { Action, Controls, Panel, PanelKey, Update } from './flight';
import type { Session } from './session';

type Send = (action: Action) => void;
interface FaceProps {
  c: Controls;
  p: Panel;
  send: Send;
}

function useWheel(turn: (n: number) => void) {
  const dial = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = dial.current;
    function scroll(event: WheelEvent) {
      event.preventDefault();
      if (event.deltaY) turn(-Math.sign(event.deltaY) * (event.shiftKey ? 10 : 1));
    }
    node?.addEventListener('wheel', scroll, { passive: false });
    return () => node?.removeEventListener('wheel', scroll);
  });
  return dial;
}

function Dial({ heading, kap, send }: { heading?: boolean; kap?: boolean; send: Send }) {
  const name = heading ? 'Heading' : 'Altitude';
  const turn = (n: number) => send(heading ? { TurnHeading: n } : { TurnAltitude: n });
  const dial = useWheel(turn);
  return (
    <div
      ref={dial}
      className="ap-dial"
      title={
        kap
          ? 'Turn left or right. Outer ring ×10. Scroll for fine adjustment.'
          : 'Turn left or right, scroll, or push to sync. Shift for ×10.'
      }
    >
      {[-1, 1].map((n) => (
        <button
          key={n}
          aria-label={name + (n < 0 ? ' decrease' : ' increase')}
          onClick={(e) => turn(n * (e.shiftKey ? 10 : 1))}
        />
      ))}
      {kap ? (
        <div className="ap-outer">
          <button aria-label="Altitude decrease coarse" onClick={() => turn(-10)} />
          <button aria-label="Altitude increase coarse" onClick={() => turn(10)} />
        </div>
      ) : (
        <button
          className="ap-sync"
          aria-label={'Sync ' + name}
          onClick={() => send(heading ? 'SyncHeading' : 'SyncAltitude')}
        />
      )}
    </div>
  );
}

function Key({
  action,
  send,
  caption,
  kapTrim,
  lit,
  tip
}: {
  action: PanelKey;
  send: Send;
  caption?: string;
  kapTrim?: boolean;
  lit?: boolean;
  tip?: string;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(false);
  function stop() {
    clearTimeout(timer.current);
  }
  function release() {
    stop();
    if (held.current && kapTrim) send('Release');
  }
  useEffect(() => stop, []);
  return (
    <button
      className={'ap-key k-' + action}
      title={tip}
      data-lit={lit}
      onPointerDown={(e) => {
        held.current = false;
        if (action !== 'BARO' && action !== 'Up' && action !== 'Down') return;
        e.currentTarget.setPointerCapture(e.pointerId);
        function repeat() {
          held.current = true;
          if (action === 'BARO') send('Units');
          else {
            send(kapTrim ? (action === 'Up' ? 'HoldUp' : 'HoldDown') : action);
            timer.current = setTimeout(repeat, 330);
          }
        }
        timer.current = setTimeout(repeat, action === 'BARO' ? 2000 : 400);
      }}
      onLostPointerCapture={release}
      onClick={(e) => {
        if (!held.current || e.detail === 0) send(action);
      }}
    >
      <span>{caption ?? action}</span>
    </button>
  );
}

// The glass has separate slanted mode and numeric cells. The mode mask adds
// diagonals and a split center stem to the seven bars shared with the digits.
const bars = new Map(
  Object.entries({
    a: 'M1 0H13',
    b: 'M14 1V12',
    c: 'M14 14V25',
    d: 'M1 26H13',
    e: 'M0 14V25',
    f: 'M0 1V12',
    g: 'M1 13H13',
    h: 'M2 1L6 12',
    i: 'M7 1V12',
    j: 'M12 1L8 12',
    k: 'M8 14L12 25',
    l: 'M7 14V25',
    m: 'M6 14L2 25'
  })
);

function segments(mask: string) {
  return [...mask].map((bar) => bars.get(bar)).join('');
}

const numericMask = segments('abcdefg');
const modeMask = segments('abcdefghijklm');
const glyphs = new Map(
  Object.entries({
    0: 'abcdef',
    1: 'bc',
    2: 'abdeg',
    3: 'abcdg',
    4: 'bcfg',
    5: 'acdfg',
    6: 'acdefg',
    7: 'abc',
    8: 'abcdefg',
    9: 'abcdfg',
    '-': 'g',
    '+': 'gil',
    A: 'abcefg',
    E: 'adefg',
    H: 'bcefg',
    C: 'adef',
    I: 'il',
    L: 'def',
    N: 'bcefhk',
    O: 'abcdef',
    P: 'abefg',
    R: 'abefgk',
    S: 'acdfg',
    T: 'ail',
    ' ': ''
  }).map(([ch, mask]) => [ch, segments(mask)])
);
// The D and V have shaped sides, and G has a half-width crossbar.
glyphs.set('D', 'M0 1V12M0 14V25M2 0L13 11M13 15L2 26');
glyphs.set('V', 'M0 0L3 12M4 14L7 26L10 14M11 12L14 0');
glyphs.set('G', segments('acdef') + 'M8 13H13');

function glyph(ch: string) {
  const path = glyphs.get(ch);
  if (path === undefined) throw new Error(`Unknown KAP display character: ${ch}`);
  return path;
}

function Cells({
  value,
  x,
  y,
  count = 3
}: {
  value: string;
  x: number;
  y: number;
  count?: number;
}) {
  const mask = count === 5 ? numericMask : modeMask;
  return (
    <g
      transform={`translate(${x} ${y}) skewX(-8)`}
      stroke="currentColor"
      strokeWidth="2.35"
      fill="none"
    >
      {[...value.padStart(count)].map((ch, i) => (
        <g key={i} transform={`translate(${i * 25} 0)`}>
          <path className="kap-dark" d={mask} />
          <path d={glyph(ch)} />
        </g>
      ))}
    </g>
  );
}

function Annunciator({ c, p }: Pick<FaceProps, 'c' | 'p'>) {
  const value = p.baroTicks
    ? p.hpa
      ? String(Math.round(p.baro * 33.86389))
      : p.baro.toFixed(2)
    : p.vsTicks
      ? (c.vsFpm > 0 ? '+' : '') + Math.round(c.vsFpm)
      : String(Math.round(c.altitudeFt));
  const units = p.baroTicks ? (p.hpa ? 'HPA' : 'IN HG') : p.vsTicks ? 'FPM' : 'FT';
  const { lateral: roll, vertical: pitch } = annunciations(c, p);
  const armed = [p.glideArmed && 'GS', p.altArmed && 'ALT'].filter(Boolean).join('');
  const ap = p.ap || p.disconnectTicks > 0;
  const label = [
    roll,
    ap && 'AP',
    pitch,
    p.armed && p.armed + ' ARM',
    p.glideArmed && 'GS ARM',
    p.altArmed && 'ALT ARM',
    value,
    units,
    p.alert && 'ALERT'
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="kap-lcd" aria-label="KAP annunciator">
      <svg viewBox="0 0 400 80" role="img" aria-label={label} fill="currentColor">
        <Cells x={15} y={10} value={roll} />
        <Cells x={15} y={48} value={p.armed ?? ''} />
        <Cells x={141} y={10} value={pitch} />
        {/* Both arms can coexist in the trainer. Share the lower pitch field. */}
        <g transform={armed.length > 3 ? 'translate(59 0) scale(.58 1)' : undefined}>
          <Cells x={141} y={48} value={armed} />
        </g>
        <g className={!ap ? 'kap-dark' : !p.ap ? 'ap-flash' : undefined}>
          <rect
            x="99"
            y="10"
            width="25"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <text x="112" y="25" fontSize="15">
            AP
          </text>
        </g>
        <g fontSize="12">
          {[88, 215].map((x, i) => (
            <text key={x} className={(i ? armed : p.armed) ? undefined : 'kap-dark'}>
              <tspan x={x} y="49">
                A
              </tspan>
              <tspan x={x} y="62">
                R
              </tspan>
              <tspan x={x} y="75">
                M
              </tspan>
            </text>
          ))}
          {/* The simulator has no pitch trim warning or KAP yaw damper. */}
          <g className="kap-dark">
            <text x="112" y="58" fontSize="14">
              YD
            </text>
            <path d="M100 42h24v2h-24zM100 62h24v2h-24zM230 23l5-12 5 12zM230 63l5 12 5-12z" />
            <text x="235" y="42">
              P
            </text>
            <text x="235" y="56">
              T
            </text>
          </g>
          <Cells x={271} y={10} value={value.replace('.', '')} count={5} />
          <path
            className={units === 'FT' && c.altitudeFt >= 1000 ? undefined : 'kap-dark'}
            d="M309 34h3v3l-3 4h-1l1-4z"
          />
          <circle className={units === 'IN HG' ? undefined : 'kap-dark'} cx="335" cy="36" r="2" />
          <text
            x="281"
            y="57"
            className={!p.alert ? 'kap-dark' : p.reached ? 'ap-flash' : undefined}
          >
            ALERT
          </text>
          <text x="346" y="57" className={units === 'FPM' ? undefined : 'kap-dark'}>
            FPM
          </text>
          <text x="381" y="57" className={units === 'FT' ? undefined : 'kap-dark'}>
            FT
          </text>
          <text x="295" y="74" className={units === 'HPA' ? undefined : 'kap-dark'}>
            HPA
          </text>
          <text x="367" y="74" className={units === 'IN HG' ? undefined : 'kap-dark'}>
            IN HG
          </text>
        </g>
      </svg>
    </div>
  );
}

function Kap140({ c, p, send }: FaceProps) {
  return (
    <div className="ap-face kap" role="group" aria-label="KAP 140">
      <Annunciator c={c} p={p} />
      <Key send={send} action="AP" />
      <div className="kap-modes">
        {(['HDG', 'NAV', 'APR', 'REV', 'ALT'] as const).map((action) => (
          <Key key={action} action={action} send={send} />
        ))}
      </div>
      <div className="kap-trim">
        <Key kapTrim action="Up" caption="UP" send={send} />
        <Key kapTrim action="Down" caption="DN" send={send} />
      </div>
      <Key action="ARM" send={send} />
      <Key action="BARO" send={send} tip="Hold 2 seconds for hPa / inHg" />
      <Dial kap send={send} />
    </div>
  );
}

function Gfc500({ c, p, send }: FaceProps) {
  const wheel = useWheel((n) => send(n > 0 ? 'Down' : 'Up'));
  const lamps = new Set([
    p.ap ? 'AP' : undefined,
    p.fd ? 'FD' : undefined,
    p.yd ? 'YD' : undefined,
    p.armed,
    p.vnavArmed ? 'VNAV' : undefined,
    p.fd ? (p.coupled ?? c.lateral) : undefined,
    p.fd ? (c.vertical === 'ALTS' ? 'ALT' : c.vertical) : undefined
  ]);
  const modes = annunciations(c, p);
  return (
    <>
      <div className="gfc-status" aria-label="Flight director modes">
        <span>{modes.lateralArmed}</span>
        <b>{modes.lateral}</b>
        <b>
          {p.ap ? 'AP' : p.disconnectTicks ? <em className="ap-flash">AP</em> : p.fd ? 'FD' : ''}{' '}
          {p.yd && 'YD'}
        </b>
        <b className={p.captureTicks ? 'ap-capture' : ''}>
          {modes.vertical} {modes.reference}
        </b>
        <span>{modes.verticalArmed}</span>
      </div>
      <div className="ap-face gfc" role="group" aria-label="GFC 500">
        <div className="gfc-knob">
          HDG/TRK
          <Dial heading send={send} />
          <span>PUSH SYNC</span>
        </div>
        <div className="gfc-knob alt">
          ALT SEL
          <Dial send={send} />
          <span>PUSH SYNC</span>
        </div>
        {(
          ['APR', 'NAV', 'HDG', 'TRK', 'AP', 'LVL', 'FD', 'YD', 'IAS', 'VNAV', 'VS', 'ALT'] as const
        ).map((action) => (
          <Key
            action={action}
            key={action}
            lit={lamps.has(action)}
            send={send}
            tip={action === 'IAS' ? 'Flight level change (FLC) · adjust pilot power' : undefined}
          />
        ))}
        <div ref={wheel} className="gfc-wheel" title="Nose down / nose up">
          <Key action="Down" caption="DN" send={send} />
          <Key action="Up" caption="UP" send={send} />
        </div>
      </div>
    </>
  );
}

function Setting({
  label,
  value,
  min,
  max,
  change
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  change: (value: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        key={value}
        min={min}
        max={max}
        defaultValue={Math.round(value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber;
          e.currentTarget.value = String(Math.round(value));
          if (next !== Math.round(value)) change(next);
        }}
      />
    </label>
  );
}

export function Autopilot({ flight, session }: { flight: Update; session: Session }) {
  const p = flight.panel,
    c = flight.controls;
  if (!flight.guidance) throw new Error('Missing active leg');
  if (!p) throw new Error('Missing autopilot snapshot');
  const send: Send = (action) => session.send({ type: 'control', action });
  const kap = p.unit === 'Kap140';
  return (
    <section className="autopilot">
      <div className="ap-title">
        <strong>{kap ? 'KAP 140' : 'GFC 500'}</strong>
        <span>
          {p.radio !== 'GPS' && !flight.missed ? (
            <button aria-label="Switch CDI source" onClick={() => send('ToggleSource')}>
              CDI · {p.source}
              {p.source !== 'GPS' && ' ' + flight.station} ⇄
            </button>
          ) : (
            p.source
          )}{' '}
          · {flight.missed ? `Assigned ${c.assignedFt} ft` : (p.glide ?? 'Lateral only')}
        </span>
        <span>{kap ? 'UP/DN · VS or ALT trim' : 'IAS · Flight level change'}</span>
      </div>
      {kap ? <Kap140 p={p} c={c} send={send} /> : <Gfc500 p={p} c={c} send={send} />}
      <div className="sim-fields">
        <Setting
          label={c.lateral === 'TRK' ? 'TRK °M' : 'HDG °M'}
          value={c.headingDeg}
          change={(Heading) => send({ Heading })}
        />
        {p.source !== 'GPS' && (
          <>
            <Setting
              label="CRS °M"
              value={flight.needle!.courseDeg}
              change={(Course) => send({ Course })}
            />
            <button
              className="crs-auto"
              aria-pressed={p.course === undefined}
              onClick={() => send('AutoCourse')}
            >
              Auto
            </button>
          </>
        )}
        <Setting
          label="ALT SEL ft"
          value={c.altitudeFt}
          change={(Altitude) => send({ Altitude })}
        />
        <Setting
          label="Power · KIAS"
          min={aircraft.minKias}
          max={flight.maxKias}
          value={c.speedKt}
          change={(Power) => send({ Power })}
        />
      </div>
      {flight.director && (
        <p className="fd-cue">
          FD command · {Math.round(flight.director[0])}°M · {Math.round(flight.director[1])} ft/min
          · AP off
        </p>
      )}
      {flight.inputError && <p role="alert">{flight.inputError}</p>}
      <details>
        <summary>
          Wind {c.windKt ? c.windFromDeg + '°M / ' + c.windKt + ' kt' : 'calm'} · Control help
        </summary>
        <div className="sim-fields">
          <Setting
            label="Wind from °M"
            value={c.windFromDeg}
            change={(WindFrom) => send({ WindFrom })}
          />
          <Setting label="Wind kt" value={c.windKt} change={(Wind) => send({ Wind })} />
        </div>
        <p>
          Press Enter or leave a field to set it. Scroll a knob or click its sides. Shift for ×10.
          Auto sets the radio course. GPS follows the flight plan. Power sets level-flight speed
          from {aircraft.minKias} to {flight.maxKias} KIAS.
        </p>
        <p>
          {kap
            ? 'Select altitude, toggle ALT to VS, then use UP/DN. First tap recalls a hidden rate. Hold BARO to change units.'
            : 'Press a knob center to sync. IAS holds airspeed using pitch. Add power to climb or reduce it to descend. Green modes are active, white modes armed.'}
        </p>
      </details>
    </section>
  );
}
