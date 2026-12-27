'use client';
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import type { Airport, Waypoint } from '@/lib/cifp/parser';
import type { ApproachPlate, SerializedApproach } from '@/lib/types';
import aircraft from '@/crates/approach-viz-core/src/simulator/aircraft.json';
import { usePersistedOptions } from '@/app/app-client/hooks/use-persisted-options';
import type { RadioData } from '@/lib/cifp/radios';
import { Radios, mhz } from './Radios';
import { SecondCdi } from './instruments/SixPack';
import { RATES } from './flight';
import { elapsed, Instruments } from './Instruments';
import { GpsNav } from './gps-nav/GpsNav';
import { Autopilot } from './Autopilot';
import { Session } from './session';
import { Plate } from './Plate';
import './simulator.css';
import './autopilot.css';
import './gps-nav/gps-nav.css';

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
  value: number | undefined;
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

export function Simulator({
  airport,
  radioData,
  approach,
  waypoints,
  plate
}: {
  airport: Airport;
  radioData: RadioData;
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
  const { simulator, updateOption } = usePersistedOptions();
  const { glass, unit, dg, narrow, gpsInstalled } = simulator;
  const equipment = (patch: Partial<typeof simulator>) => {
    if (f && !f.waitingToga && ('glass' in patch || 'dg' in patch)) {
      session.send({
        type: 'control',
        action: { Dg: (patch.dg ?? dg) && !(patch.glass ?? glass) }
      });
    }
    updateOption('simulator', (current) => ({ ...current, ...patch }));
  };
  const [ownship, setOwnship] = useState(true),
    [replay, setReplay] = useState(false);

  const requiresGps = ['GPS', 'RNAV', 'RNAV/RNP'].includes(approach.type);
  const [flyMissed, setFlyMissed] = useState(true);
  const [transition, setTransition] = useState('');
  const selected = approach.transitions.find(([name]) => name === transition)?.[1];
  const entry = (selected ?? approach.finalLegs)[0];
  const entryAltitude = entry?.altitude ?? entry?.entryMinimumFt;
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
          {f && !report && (
            <div className="sim-row playback">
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
          )}
          {!report && (
            <div>
              {!glass && (
                <button title="Change six-pack indicators" onClick={() => equipment({ dg: !dg })}>
                  {dg ? 'DG + CDIs' : 'HSI'} ⇄
                </button>
              )}
              {['Six-pack', 'Glass'].map((name, i) => (
                <button
                  key={name}
                  aria-pressed={glass === Boolean(i)}
                  onClick={() => equipment({ glass: Boolean(i) })}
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
                radioData,
                narrow,
                dg: dg && !glass,
                approachType: approach.type,
                procedureId: approach.procedureId,
                minima: approach.minima ?? [],
                station: approach.station,
                controller: { unit, approach: approach.type },
                refLat: airport.lat,
                refLon: airport.lon,
                magVar: airport.magVar,
                waypoints,
                transition: selected,
                finalLegs: approach.finalLegs,
                missedLegs: approach.missedLegs,
                tchFt: approach.tchFt,
                gpsInstalled,
                flyMissed: gpsInstalled && flyMissed,
                altitudeFt: Number(data.get('altitude')),
                speedKt: Number(data.get('speed'))
              });
            }}
          >
            <small>
              {aircraft.name} · {aircraft.weightLb} lb
            </small>
            <div className="sim-row">
              <strong>Autopilot</strong>
              <div role="group" aria-label="Autopilot">
                <button
                  type="button"
                  aria-pressed={unit === 'Kap140'}
                  onClick={() => equipment({ unit: 'Kap140' })}
                >
                  KAP 140
                </button>
                <button
                  type="button"
                  aria-pressed={unit === 'Gfc500'}
                  onClick={() => equipment({ unit: 'Gfc500' })}
                >
                  GFC 500
                </button>
              </div>
            </div>
            <div className="sim-row">
              <strong>Avionics</strong>
              <select
                aria-label="Six-pack indicators"
                value={dg ? 'dg' : 'hsi'}
                onChange={(e) => equipment({ dg: e.target.value === 'dg' })}
              >
                <option value="dg">DG + dual CDIs</option>
                <option value="hsi">HSI + NAV 2 CDI</option>
              </select>
              <select
                aria-label="Radio stack"
                value={narrow ? '833' : '25'}
                onChange={(e) => equipment({ narrow: e.target.value === '833' })}
              >
                <option value="25">Dual KX 155A · 25 kHz</option>
                <option value="833">Dual KX 165A · 8.33 kHz</option>
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={gpsInstalled}
                  onChange={(e) => equipment({ gpsInstalled: e.target.checked })}
                />{' '}
                GPS NAV
              </label>
              {!gpsInstalled &&
                (requiresGps ? (
                  <strong role="alert">Enable GPS NAV to fly this RNAV approach.</strong>
                ) : (
                  <span>Radio only · automatic missed practice unavailable</span>
                ))}
            </div>
            <h2>
              {approach.chartName ?? approach.procedureId} ·{' '}
              {transition ? 'Via ' + transition : 'Final'}
            </h2>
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
                ...approach.missedLegs.slice(0, gpsInstalled && flyMissed ? undefined : 1)
              ]
                .map((l) => [l.waypointName, l.pathTerminator].join(' '))
                .join(' → ')}
            </p>
            <div className="sim-fields">
              <Field
                key={transition}
                label="Initial ft MSL"
                name="altitude"
                value={entryAltitude}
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
                checked={gpsInstalled && flyMissed}
                disabled={!gpsInstalled}
                onChange={(e) => setFlyMissed(e.target.checked)}
              />{' '}
              Fly missed approach and one hold circuit
            </label>
            <p>
              Read back each call within 15 simulation seconds. The instructor checks tracking and
              power after 20 seconds. Pause to review your controls.{' '}
              {entryAltitude === undefined &&
                'No entry altitude in CIFP. Set the training altitude using the plate.'}
            </p>
            <p>
              {!requiresGps &&
                dg &&
                !glass &&
                unit === 'Kap140' &&
                'DG vectors: fly the heading, press HDG for ROL, arm APR, then set the bug to the front course. '}
              Start in HDG and ALT. Follow the clearance and manage published step-downs.
              {gpsInstalled &&
                flyMissed &&
                ' At the MAP, read back the go-around and release SUSP for TOGA.'}
            </p>
            <button disabled={!gpsInstalled && requiresGps} className="sim-apply">
              Start paused
            </button>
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
                {report.altitude}/10 ·{' '}
                {report.log.length ? (
                  <>
                    Readbacks {report.readback}/15 · Compliance {report.compliance}/15
                  </>
                ) : (
                  'ATC unavailable · scaled from 70'
                )}{' '}
                · Completion {report.complete ? 20 : 0}/20
              </p>
              <p>
                Peak CDI {report.maxCdi === undefined ? '—' : Math.round(report.maxCdi * 100) + '%'}{' '}
                · Peak lateral error{' '}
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
                        <td data-met={step.performanceLimited ? undefined : step.met}>
                          {step.performanceLimited
                            ? 'beyond 172S climb performance'
                            : step.met
                              ? 'Met'
                              : 'Missed'}
                        </td>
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
                <p key={t.timeS + t.text}>
                  {elapsed(t.timeS)} · {mhz(t.khz)} · {t.text} ·{' '}
                  {t.acknowledgedS === undefined ? 'No reply' : elapsed(t.acknowledgedS)} ·{' '}
                  {t.complied && !t.violation ? 'Complied' : 'Unmet'}
                </p>
              ))}
            </div>
          </>
        )}
        {f && !report && (
          <>
            {f.gps && <GpsNav flight={f} gps={f.gps} session={session} />}
            {tx && (
              <div className="radio sim-row">
                <div>
                  <small>
                    ATC {mhz(tx.khz)} · Sent {elapsed(tx.timeS)}{' '}
                    {tx.late
                      ? tx.acknowledgedS === undefined
                        ? '· Readback overdue'
                        : '· Late reply at ' + elapsed(tx.acknowledgedS)
                      : ''}
                  </small>
                  <p>{tx.text}</p>
                  <div className="call-info">
                    <details>
                      <summary>Readback</summary>
                      {tx.readback.text}
                      {tx.checkIn && <p>{tx.checkIn.text}</p>}
                    </details>
                    <p className="hint">
                      <strong>Instructor</strong> · {tx.hint}
                    </p>
                  </div>
                </div>
                <button
                  disabled={tx.acknowledgedS !== undefined}
                  onClick={() => session.send({ type: 'ack', index: f.messageId })}
                >
                  {tx.acknowledgedS !== undefined ? 'Read back ✓' : 'Read back'}
                </button>
                {tx.checkIn && (
                  <button
                    title={tx.checkIn.text}
                    onClick={() => session.send({ type: 'control', action: 'CheckIn' })}
                  >
                    Check in
                  </button>
                )}
              </div>
            )}
            {!tx && (
              <div className="radio sim-row">
                {f.briefing ?? (
                  <>
                    No call received on selected COM
                    <button onClick={() => session.send({ type: 'control', action: 'Repeat' })}>
                      Say again
                    </button>
                  </>
                )}
              </div>
            )}
            <Instruments session={session} flight={f} glass={glass} dg={dg} />
            <div className="avionics">
              {glass && <SecondCdi f={f} session={session} />}
              <Radios f={f} session={session} />
            </div>
            <Autopilot session={session} flight={f} />
            {f.gsError && (
              <small>
                {f.service === 'GS' ? 'GS' : 'GP'} unavailable · {f.gsError.replace(/^GS /, '')}
              </small>
            )}
          </>
        )}
      </section>
      <section className="charts">
        <div className="sim-row">
          <strong>
            FAA d-TPP · {plate?.cycle} / {plate?.plateFile}
          </strong>
          {report ? (
            <span>
              <b style={{ color: '#ff60bc' }}>━ Procedure</b>　
              <b style={{ color: '#67aaff' }}>━ Flown</b>
            </span>
          ) : (
            gpsInstalled && (
              <label>
                <input
                  type="checkbox"
                  checked={ownship}
                  onChange={(e) => setOwnship(e.target.checked)}
                />{' '}
                GPS ownship
              </label>
            )
          )}
        </div>
        <Plate
          plate={plate}
          airport={airport}
          flight={(gpsInstalled && ownship) || report ? f : undefined}
        />
      </section>
    </div>
  );
}
