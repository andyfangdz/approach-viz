'use client';
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import type { Airport, Waypoint } from '@/lib/cifp/parser';
import type { ApproachPlate, SerializedApproach } from '@/lib/types';
import aircraft from '@/crates/approach-viz-core/src/simulator/aircraft.json';
import { RATES, type Controls, type Update } from './flight';
import { elapsed, Instruments } from './Instruments';
import { Session } from './session';
import { Plate } from './Plate';
import './simulator.css';

const maxAltitude = (aircraft.climb.length - 1) * 1000;
const Replay = lazy(() => import('./Replay'));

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
          (vertical !== 'ALT' && vertical !== 'VS' && vertical !== 'GS')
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
            assignedFt: c.assignedFt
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
          {['ALT', 'VS', 'GS'].map((mode) => (
            <label key={mode}>
              <input
                type="radio"
                name="vertical"
                disabled={
                  mode === 'GS' && Boolean(flight.gsError || flight.missed || flight.waitingToga)
                }
                value={mode}
                defaultChecked={c.vertical === mode}
              />
              {mode}
            </label>
          ))}
        </div>
      </div>
      <div className="sim-fields">
        <Field
          key={c.speedKt}
          label="KIAS"
          name="speedKt"
          value={c.speedKt}
          min={aircraft.minKias}
          max={flight.maxKias}
        />
        <Field label="HDG °M" name="headingDeg" value={c.headingDeg} min={0} max={360} />
        <Field
          label="ALT ft"
          name="altitudeFt"
          value={c.altitudeFt}
          min={-1000}
          max={maxAltitude}
        />
        <Field
          label="VS fpm"
          name="vsFpm"
          value={c.vsFpm}
          min={-aircraft.maxDescentFpm}
          max={aircraft.climb[0][1]}
        />
      </div>
      <div className="sim-fields">
        <Field label="Wind from °M" name="windFromDeg" value={c.windFromDeg} min={0} max={360} />
        <Field label="Wind kt" name="windKt" value={c.windKt} min={0} max={50} />
      </div>
      {flight.inputError && <p role="alert">{flight.inputError}</p>}
      <button className="sim-apply">Apply autopilot</button>
      <small>
        Wind {c.windKt ? `${c.windFromDeg}°M / ${c.windKt} kt` : 'calm'} ·{' '}
        {flight.messageId === 2
          ? flight.gsError
            ? 'Published crossings'
            : 'Vertical profile'
          : `Assigned ${c.assignedFt} ft MSL`}
      </small>
    </form>
  );
}

export function Simulator({
  airport,
  approach,
  waypoints,
  plate
}: {
  airport: Airport;
  approach: SerializedApproach;
  waypoints: Waypoint[];
  plate: ApproachPlate | null;
}) {
  const [session] = useState(() => new Session());
  const {
    loading,
    update: f,
    error
  } = useSyncExternalStore(session.subscribe, session.read, session.read);
  const [glass, setGlass] = useState(false),
    [gps, setGps] = useState(true),
    [replay, setReplay] = useState(false);
  const [flyMissed, setFlyMissed] = useState(true);
  const [transition, setTransition] = useState('');
  const selected = approach.transitions.find(([name]) => name === transition)?.[1];
  const report = f?.report,
    tx = f?.transmission;
  useEffect(() => {
    function pause() {
      if (document.hidden) session.send({ type: 'pause' });
    }
    document.addEventListener('visibilitychange', pause);
    return () => {
      session.clear();
      document.removeEventListener('visibilitychange', pause);
    };
  }, [session]);
  return (
    <div className="station">
      <section className="deck">
        <div className="sim-row">
          <strong>
            {airport.id} / {approach.procedureId}
          </strong>
          {f && (
            <span>
              {f.running ? 'Running' : report ? 'Ended' : 'Paused'} · {elapsed(f.timeS)}
            </span>
          )}
          {!report && (
            <div>
              {['Six-pack', 'Glass'].map((name, i) => (
                <button
                  key={name}
                  aria-pressed={glass === Boolean(i)}
                  onClick={() => setGlass(Boolean(i))}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {loading && <p>Loading flight…</p>}
        {!f && !loading && (
          <form
            className="brief"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              session.start({
                lesson: true,
                refLat: airport.lat,
                refLon: airport.lon,
                magVar: airport.magVar,
                waypoints,
                transition: selected,
                finalLegs: approach.finalLegs,
                missedLegs: approach.missedLegs,
                tchFt: approach.tchFt,
                flyMissed,
                altitudeFt: Number(data.get('altitude')),
                speedKt: Number(data.get('speed'))
              });
            }}
          >
            <small>
              {aircraft.name} · {aircraft.weightLb} lb
            </small>
            <h2>Vectors to the {approach.type} approach</h2>
            <select
              aria-label="Route"
              value={transition}
              onChange={(e) => setTransition(e.target.value)}
            >
              <option value="">Final approach</option>
              {approach.transitions.map(([name]) => (
                <option key={name} value={name}>
                  Via {name} + final
                </option>
              ))}
            </select>
            <p>
              {[
                ...(selected ?? []),
                ...approach.finalLegs,
                ...approach.missedLegs.slice(0, flyMissed ? undefined : 1)
              ]
                .map((l) => [l.waypointName, l.pathTerminator].join(' '))
                .join(' → ')}
            </p>
            <div className="sim-fields">
              <Field
                key={transition}
                label="Initial ft MSL"
                name="altitude"
                value={(selected ?? approach.finalLegs)[0]?.altitude ?? 3000}
                min={-1000}
                max={maxAltitude}
              />
              <Field
                label="Speed KIAS"
                name="speed"
                value={aircraft.approachKias}
                min={aircraft.minKias}
                max={aircraft.speeds.vno}
              />
            </div>
            <label>
              <input
                type="checkbox"
                checked={flyMissed}
                onChange={(e) => setFlyMissed(e.target.checked)}
              />{' '}
              Fly missed approach and one hold circuit
            </label>
            <p>
              Acknowledge each simulated ATC call within 15 seconds. Set the autopilot separately
              within 20 seconds. Pause to review or adjust your controls.
            </p>
            <p>
              Training vectors begin before the first fix. Use GS when cleared and available. At the
              MAP, acknowledge the missed clearance and select TOGA. Use a slower rate near calls.
              Your score covers tracking, altitude, readbacks, compliance and completion.
            </p>
            <button className="sim-apply">Start paused</button>
          </form>
        )}
        {f && report && (
          <>
            <div className="brief">
              <small>FLIGHT DEBRIEF</small>
              <h2>
                {report.score} / 100 · {report.complete ? 'Complete' : 'Ended early'}
              </h2>
              <p>
                Lateral {report.lateral}/20 · Vertical {report.vertical}/20 · Altitude{' '}
                {report.altitude}/10 · Readbacks {report.readback}/15 · Compliance{' '}
                {report.compliance}/15 · Completion {report.complete ? 20 : 0}/20
              </p>
              <p>
                Peak lateral error{' '}
                {report.maxXtkNm === undefined ? '—' : report.maxXtkNm.toFixed(2) + ' NM'} · Peak
                vertical error{' '}
                {report.maxVerticalFt === undefined
                  ? '—'
                  : Math.round(report.maxVerticalFt) + ' ft'}
              </p>
              <p>
                {f.passed
                  .map((fix, index) => {
                    const step = report.missedCrossings.find((c) => c.index === index);
                    return step ? `${step.kind} ${fix} ${step.restriction}` : fix;
                  })
                  .join(' → ') || 'No fixes passed'}
              </p>
              {report.missedCrossings.length > 0 && (
                <table className="sim-crossings">
                  <thead>
                    <tr>
                      <th>Missed approach</th>
                      <th>Assigned</th>
                      <th>Crossed</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.missedCrossings.map((step) => (
                      <tr key={step.index}>
                        <td>
                          {step.kind} {f.passed[step.index]}
                        </td>
                        <td>{step.assignedFt} ft</td>
                        <td>{Math.round(step.altitudeFt)} ft</td>
                        <td data-met={step.met}>{step.met ? 'Met' : 'Missed'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div className="sim-row">
                <button
                  onClick={() => {
                    setReplay(false);
                    session.clear();
                  }}
                >
                  New flight
                </button>
                {plate && (
                  <button onClick={() => setReplay(!replay)}>
                    {replay ? 'Hide' : 'Show'} 3D replay
                  </button>
                )}
              </div>
              {replay && plate && (
                <Suspense fallback="Loading scene…">
                  <Replay airport={airport} plate={plate} report={report} />
                </Suspense>
              )}
              <strong>Findings · {f.findings.length}</strong>
              {f.findings.map((item, i) => (
                <p key={i}>
                  {elapsed(item.timeS)} · {item.fix} · {item.message}
                </p>
              ))}
              <strong>Controller log</strong>
              {report.log.map((t) => (
                <p key={t.timeS}>
                  {elapsed(t.timeS)} · {t.message} ·{' '}
                  {t.acknowledgedS === undefined ? 'No reply' : elapsed(t.acknowledgedS)} ·{' '}
                  {t.complied && !t.violation ? 'Complied' : 'Unmet'}
                </p>
              ))}
            </div>
          </>
        )}
        {f && !report && (
          <>
            {tx && (
              <div className="radio sim-row">
                <div>
                  <small>
                    ATC · {elapsed(tx.timeS)} {tx.late ? '· LATE' : ''}
                  </small>
                  <p>{tx.message}</p>
                </div>
                <button
                  disabled={tx.acknowledgedS !== undefined}
                  onClick={() => session.send({ type: 'ack', index: f.messageId })}
                >
                  {tx.acknowledgedS !== undefined ? 'Read back' : 'Acknowledge'}
                </button>
              </div>
            )}
            <Instruments flight={f} glass={glass} />
            {f.waitingToga ? (
              <button className="sim-apply" onClick={() => session.send({ type: 'toga' })}>
                TOGA · Fly missed
              </button>
            ) : (
              <Autopilot
                key={f.missed ? f.controls.assignedFt : 'final'}
                session={session}
                flight={f}
              />
            )}
            {f.gsError && <small>GS unavailable · {f.gsError}</small>}
            <div className="sim-row">
              <button
                className="run"
                onClick={() => session.send({ type: f.running ? 'pause' : 'run' })}
              >
                {f.running ? 'Pause' : 'Run'}
              </button>
              <select
                aria-label="Playback speed"
                value={f.rate}
                onChange={(e) => session.send({ type: 'rate', rate: Number(e.target.value) })}
              >
                {RATES.map((r) => (
                  <option key={r} value={r}>
                    {r}×
                  </option>
                ))}
              </select>
              <button onClick={() => session.send({ type: 'end' })}>End flight</button>
            </div>
          </>
        )}
      </section>
      <section className="charts">
        <div className="sim-row">
          <strong>
            FAA · {plate?.cycle} / {plate?.plateFile}
          </strong>
          {report ? (
            <span>
              <b style={{ color: '#ff60bc' }}>━ Procedure</b>　
              <b style={{ color: '#67aaff' }}>━ Flown</b>
            </span>
          ) : (
            <label>
              <input type="checkbox" checked={gps} onChange={(e) => setGps(e.target.checked)} /> GPS
              ownship
            </label>
          )}
        </div>
        <Plate plate={plate} airport={airport} flight={gps || report ? f : undefined} />
      </section>
    </div>
  );
}
