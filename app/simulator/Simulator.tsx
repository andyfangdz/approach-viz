import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Airport, Waypoint } from '@/lib/cifp/parser';
import type { SerializedApproach } from '@/lib/types';
import { RATES, type Controls, type Start, type Update } from './flight';
import { elapsed, Instruments } from './Instruments';
import type { Session } from './session';
import './simulator.css';

interface Props {
  session: Session;
  onOpen: () => void;
  airport: Airport;
  approach: SerializedApproach;
  waypoints: Waypoint[];
}

function Field({
  label,
  name,
  value,
  min,
  max
}: {
  label: string;
  name: string;
  value: number;
  min: number;
  max: number;
}) {
  return (
    <label>
      {label}
      <input type="number" name={name} min={min} max={max} defaultValue={value} required />
    </label>
  );
}

function Autopilot({ session, flight }: { session: Session; flight: Update }) {
  const c = flight.controls;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const lateral = form.get('lateral');
        const vertical = form.get('vertical');
        if (
          (lateral !== 'HDG' && lateral !== 'NAV' && lateral !== 'LOC') ||
          (vertical !== 'ALT' && vertical !== 'VS')
        )
          throw new Error('Invalid autopilot mode');
        const number = (key: keyof Controls) => {
          const raw = form.get(key);
          if (raw === null || raw === '') throw new Error(`Missing ${key}`);
          return Number(raw);
        };
        session.send({
          type: 'apply',
          controls: {
            lateral,
            vertical,
            headingDeg: number('headingDeg'),
            altitudeFt: number('altitudeFt'),
            vsFpm: number('vsFpm'),
            speedKt: number('speedKt'),
            windFromDeg: number('windFromDeg'),
            windKt: number('windKt'),
            assignedFt: number('assignedFt')
          }
        });
      }}
    >
      <div className="sim-row">
        <div className="sim-modes" role="group" aria-label="Lateral mode">
          {['HDG', 'NAV', 'LOC'].map((mode) => (
            <label key={mode}>
              <input type="radio" name="lateral" value={mode} defaultChecked={c.lateral === mode} />
              {mode}
            </label>
          ))}
        </div>
        <div className="sim-modes" key={c.vertical} role="group" aria-label="Vertical mode">
          {['ALT', 'VS'].map((mode) => (
            <label key={mode}>
              <input
                type="radio"
                name="vertical"
                value={mode}
                defaultChecked={c.vertical === mode}
              />
              {mode}
            </label>
          ))}
          <button type="button" disabled title="Glideslope is unavailable">
            GS
          </button>
        </div>
      </div>
      <div className="sim-fields">
        <Field label="SPD kt" name="speedKt" value={c.speedKt} min={60} max={300} />
        <Field label="HDG °M" name="headingDeg" value={c.headingDeg} min={0} max={360} />
        <Field label="ALT ft" name="altitudeFt" value={c.altitudeFt} min={-1000} max={40000} />
        <Field label="VS fpm" name="vsFpm" value={c.vsFpm} min={-3000} max={3000} />
      </div>
      <div className="sim-fields">
        <Field label="Wind from °M" name="windFromDeg" value={c.windFromDeg} min={0} max={360} />
        <Field label="Wind kt" name="windKt" value={c.windKt} min={0} max={50} />
        <Field label="Assigned ft" name="assignedFt" value={c.assignedFt} min={-1000} max={40000} />
      </div>
      {flight.inputError && <p role="alert">{flight.inputError}</p>}
      <button className="sim-apply">Apply autopilot</button>
      <small>
        Wind {c.windKt ? `${c.windFromDeg}°M / ${c.windKt} kt` : 'calm'} · Assigned {c.assignedFt}{' '}
        ft MSL
      </small>
    </form>
  );
}

function Debrief({ flight }: { flight: Update }) {
  return (
    <div className="sim-debrief">
      <strong>Debrief · {flight.findings.length} findings</strong>
      <p>{flight.passed.length ? 'Passed ' + flight.passed.join(' → ') : 'No fixes passed yet.'}</p>
      {flight.findings.map((finding, index) => (
        <p key={index}>
          <b>
            {elapsed(finding.timeS)} · {finding.fix}
          </b>{' '}
          {finding.message}
        </p>
      ))}
    </div>
  );
}

export function Simulator({ session, onOpen, airport, approach, waypoints }: Props) {
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const [start, setStart] = useState<Start>();
  const [transition, setTransition] = useState('');
  const { loading, update, ended, error } = useSyncExternalStore(
    session.subscribe,
    session.read,
    session.read
  );
  useEffect(() => {
    function onVisibility() {
      if (document.hidden) session.send({ type: 'pause' });
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      session.clear();
    };
  }, [session]);
  if (!open)
    return (
      <button
        className="sim-launch"
        onClick={() => {
          onOpen();
          setOpen(true);
        }}
      >
        Fly procedure
      </button>
    );

  const selected = approach.transitions.find(([name]) => name === transition)?.[1];
  const active = Boolean(update && !ended && update.guidance);
  const minimized = compact && active;
  const reset = () => {
    if (start) session.start(start);
  };
  return (
    <section className="sim-panel" data-compact={minimized} aria-label="Procedure simulator">
      <div className="sim-row">
        <strong>
          {airport.id} · {approach.procedureId}
        </strong>
        {update && (
          <span>
            {ended ? 'Ended' : update.running ? 'Running' : update.guidance ? 'Paused' : 'Complete'}{' '}
            {elapsed(update.timeS)}
          </span>
        )}
        {active ? (
          <button onClick={() => setCompact(!compact)}>{compact ? 'Expand' : 'Minimize'}</button>
        ) : (
          <button
            onClick={() => {
              session.clear();
              setOpen(false);
              setCompact(false);
            }}
          >
            Close
          </button>
        )}
      </div>
      {loading && <p role="status">Loading flight…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !update && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            if (transition && !selected) throw new Error('Transition unavailable');
            const input = {
              refLat: airport.lat,
              refLon: airport.lon,
              magVar: airport.magVar,
              waypoints,
              transition: selected,
              finalLegs: approach.finalLegs,
              altitudeFt: Number(form.get('altitude')),
              speedKt: Number(form.get('speed'))
            };
            setCompact(false);
            setStart(input);
            session.start(input);
          }}
        >
          <p>
            Practice with the autopilot. Start paused at the first fix and select NAV to follow the
            course. VS captures the selected altitude.
          </p>
          <label>
            Route
            <select value={transition} onChange={(event) => setTransition(event.target.value)}>
              <option value="">Final segment only</option>
              {approach.transitions.map(([name]) => (
                <option key={name} value={name}>
                  Via {name} + final
                </option>
              ))}
            </select>
          </label>
          <p className="sim-route">
            {[...(selected ?? []), ...approach.finalLegs]
              .map((leg) => leg.waypointName || leg.pathTerminator)
              .filter((fix, i, all) => all[i - 1] !== fix)
              .join(' → ')}
          </p>
          <div className="sim-fields">
            <Field
              label="Start / assigned ft MSL"
              name="altitude"
              value={start?.altitudeFt ?? 3000}
              min={-1000}
              max={40000}
            />
            <Field
              label="Start speed kt"
              name="speed"
              value={start?.speedKt ?? 110}
              min={60}
              max={300}
            />
          </div>
          <p>
            Training only. Starting values are synthetic. Monitor assigned altitude and course. Fix
            altitudes are for reference only. A deviation over 200 ft or 0.5 NM for five seconds
            appears in the debrief.
          </p>
          <p>
            Straight IF, TF and CF legs only. No arcs, holds, reversals, glideslope, missed approach
            or landing. LOC tightens tracking without radio simulation. Flight ends at the last
            available fix.
          </p>
          <button className="sim-apply">Start paused</button>
        </form>
      )}
      {update && (
        <>
          <Instruments flight={update} />
          {active && (
            <div className="sim-row">
              <button
                className="sim-primary"
                onClick={() => session.send({ type: update.running ? 'pause' : 'run' })}
              >
                {update.running ? 'Pause' : 'Run'}
              </button>
              <select
                aria-label="Playback speed"
                value={update.rate}
                onChange={(event) =>
                  session.send({ type: 'rate', rate: Number(event.target.value) })
                }
              >
                {RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}×
                  </option>
                ))}
              </select>
              <button onClick={reset}>Reset</button>
              <button onClick={() => session.send({ type: 'end' })}>End session</button>
            </div>
          )}
          <div hidden={minimized}>
            {active && <Autopilot session={session} flight={update} />}
            <Debrief flight={update} />
            {!active && (
              <div className="sim-row">
                <button onClick={reset}>Reset</button>
                <button onClick={session.clear}>New flight</button>
                {!ended && !update.guidance && (
                  <button onClick={() => session.send({ type: 'end' })}>End session</button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
