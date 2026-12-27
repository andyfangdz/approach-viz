import { useEffect, useRef } from 'react';
import aircraft from '@/crates/approach-viz-core/src/simulator/aircraft.json';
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
        >
          {n < 0 ? '−' : '+'}
        </button>
      ))}
      {kap ? (
        <div className="ap-outer">
          <button aria-label="Altitude decrease coarse" onClick={() => turn(-10)}>
            −
          </button>
          <button aria-label="Altitude increase coarse" onClick={() => turn(10)}>
            +
          </button>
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
  tip
}: {
  action: PanelKey;
  send: Send;
  caption?: string;
  kapTrim?: boolean;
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
      {caption ?? action}
    </button>
  );
}

// Seven segments, clockwise from the top, with the center bar last.
const segments = [
  'M2 1H10',
  'M11 2V10',
  'M11 12V20',
  'M2 21H10',
  'M1 12V20',
  'M1 2V10',
  'M2 11H10'
];
const digits = [
  'abcdef',
  'bc',
  'abdeg',
  'abcdg',
  'bcfg',
  'acdfg',
  'acdefg',
  'abc',
  'abcdefg',
  'abcdfg'
];

function Readout({ value }: { value: string }) {
  return (
    <strong aria-label={value}>
      {[...value].map((ch, index) => {
        const lit = digits[Number(ch)];
        return lit ? (
          <svg key={index} aria-hidden="true" viewBox="0 0 13 22">
            {segments.map((d, i) => (
              <path
                key={d}
                d={d}
                stroke="currentColor"
                strokeWidth="1.6"
                opacity={lit.includes('abcdefg'[i]) ? 1 : 0.07}
              />
            ))}
          </svg>
        ) : (
          ch
        );
      })}
    </strong>
  );
}

function Kap140({ c, p, send }: FaceProps) {
  const display = p.baroTicks
    ? p.hpa
      ? Math.round(p.baro * 33.86389)
      : p.baro.toFixed(2)
    : p.vsTicks
      ? (c.vsFpm > 0 ? '+' : '') + Math.round(c.vsFpm)
      : Math.round(c.altitudeFt);
  const units = p.baroTicks ? (p.hpa ? 'HPA' : 'IN HG') : p.vsTicks ? 'FPM' : 'FT';
  return (
    <div className="ap-face kap" role="group" aria-label="KAP 140">
      <div className="kap-lcd" aria-label="KAP annunciator">
        <div>
          <span>{p.ap && (p.coupled ?? c.lateral)}</span>
          <span className={!p.ap ? 'ap-flash' : ''}>{(p.ap || p.disconnectTicks > 0) && 'AP'}</span>
          <span>{p.ap && c.vertical}</span>
          <Readout value={String(display)} />
        </div>
        <div>
          <span>{p.armed && p.armed + ' ARM'}</span>
          <span>{p.glideArmed && 'GS ARM'}</span>
          <span>{p.altArmed && 'ALT ARM'}</span>
          <span className={p.reached ? 'ap-flash' : ''}>{p.alert && 'ALERT'}</span>
          <span>{units}</span>
        </div>
      </div>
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
  const ref =
    c.vertical === 'IAS'
      ? p.ias + ' KT'
      : c.vertical === 'VS'
        ? Math.round(c.vsFpm) + ' FPM'
        : c.vertical === 'PIT'
          ? p.pitch.toFixed(1) + '°'
          : ['ALT', 'ALTS'].includes(c.vertical)
            ? Math.round(p.holdFt + p.trimFt) + ' FT'
            : '';
  return (
    <>
      <div className="gfc-status" aria-label="Flight director modes">
        <span>{p.armed && p.source}</span>
        <b>{p.fd && (p.coupled ? p.source : c.lateral)}</b>
        <b>
          {p.ap ? 'AP' : p.disconnectTicks ? <em className="ap-flash">AP</em> : p.fd ? 'FD' : ''}{' '}
          {p.yd && 'YD'}
        </b>
        <b className={p.captureTicks ? 'ap-capture' : ''}>
          {p.fd && c.vertical} {p.fd && ref}
        </b>
        <span>
          {p.altArmed ? 'ALTS' : c.vertical === 'ALTS' ? 'ALT' : ''} {p.vnavArmed && 'VNAV'}{' '}
          {p.glideArmed && p.glide}
        </span>
      </div>
      <div className="ap-face gfc" role="group" aria-label="GFC 500">
        <div className="gfc-knob">
          HDG/TRK
          <Dial heading send={send} />
          PUSH SYNC
        </div>
        <div className="gfc-knob alt">
          ALT SEL
          <Dial send={send} />
          PUSH SYNC
        </div>
        {(
          ['APR', 'NAV', 'HDG', 'TRK', 'AP', 'LVL', 'FD', 'YD', 'IAS', 'VNAV', 'VS', 'ALT'] as const
        ).map((action) => (
          <Key
            action={action}
            key={action}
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
          {p.source} · {flight.missed ? `Assigned ${c.assignedFt} ft` : (p.glide ?? 'Lateral only')}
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
        <Setting
          label="CRS °M"
          value={p.course ?? Math.round(flight.guidance.courseDeg)}
          change={(Course) => send({ Course })}
        />
        <button
          className="crs-auto"
          aria-pressed={p.course === undefined}
          onClick={() => send('AutoCourse')}
        >
          Auto
        </button>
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
          Auto follows the route course. Power sets level-flight speed from {aircraft.minKias} to{' '}
          {flight.maxKias} KIAS.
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
