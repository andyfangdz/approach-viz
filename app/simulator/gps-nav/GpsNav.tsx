import type { GpsReadout, Update } from '../flight';
import type { Session } from '../session';
import { elapsed } from '../Instruments';
import { heading } from '../instruments/scales';

export function GpsNav({
  flight,
  gps,
  session
}: {
  flight: Update;
  gps: GpsReadout;
  session: Session;
}) {
  const selected = flight.panel?.source === 'GPS';
  const n = gps.needle;
  return (
    <section className="gps-nav" aria-label="GPS navigation">
      <button
        aria-label="Switch CDI source"
        title="Switch NAV 1 between radio and GPS"
        disabled={gps.suspended || gps.obs || flight.missed}
        onClick={() => session.send({ type: 'control', action: 'ToggleSource' })}
        data-gps={selected}
      >
        <span>NAV 1 ⇄</span>
        {selected ? 'GPS' : 'NAV'}
      </button>
      <div className="gps-leg">
        <span>{gps.obs ? (n.from ? 'FROM' : 'TO') : gps.fromFix + ' →'}</span>
        {gps.fix}
      </div>
      <div>
        <span>{gps.obs ? 'OBS' : 'DTK'}</span>
        {heading(n.courseDeg)}
      </div>
      <div>
        <span>BRG</span>
        {gps.bearingDeg === undefined ? '—' : heading(gps.bearingDeg)}
      </div>
      <div>
        <span>DIS NM</span>
        {gps.distanceNm?.toFixed(1) ?? '—'}
      </div>
      <div>
        <span>ETE</span>
        {gps.eteS === undefined ? '—' : elapsed(gps.eteS)}
      </div>
      <div className="gps-phase">
        <span>
          {gps.approach ? gps.mode + ' ' : ''}±{n.scale.toFixed(2)} NM
        </span>
        {gps.approach ?? gps.mode}
        {gps.advisory && gps.approach && <span>Advisory</span>}
      </div>
      {gps.suspended ? (
        <button
          className="gps-susp"
          aria-label="Release SUSP and fly missed"
          onClick={() => session.send({ type: 'control', action: 'Unsuspend' })}
        >
          <span>SUSP · TOGA</span>Release
        </button>
      ) : (
        <button
          disabled={!gps.canObs}
          aria-pressed={gps.obs}
          title="Hold the active waypoint and select OBS course"
          onClick={() => session.send({ type: 'control', action: 'OBS' })}
        >
          OBS
        </button>
      )}
    </section>
  );
}
