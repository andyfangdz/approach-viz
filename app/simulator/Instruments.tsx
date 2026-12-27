import type { Session } from './session';
import type { Update } from './flight';
import { Glass } from './instruments/Glass';
import { SixPack } from './instruments/SixPack';
import { heading } from './instruments/scales';

export function elapsed(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export function Instruments({
  flight: f,
  glass,
  session
}: {
  flight: Update;
  glass: boolean;
  session: Session;
}) {
  const c = f.controls,
    g = f.guidance;
  return (
    <div className={glass ? 'instruments glass' : 'instruments'}>
      <div className="sim-row">
        <b>
          {c.lateral} {c.vertical}
        </b>
        <span>
          {f.cruisePower &&
            `${Math.round(f.cruisePower[0])} RPM · ${Math.round(f.cruisePower[1])}% BHP · `}
          {Math.round(f.speedKt)} KIAS · {heading(f.headingDeg)} · {Math.round(f.altitudeFt)} FT ·{' '}
          {Math.round(f.vsFpm)} FPM
        </span>
      </div>
      {glass ? <Glass f={f} session={session} /> : <SixPack f={f} />}
      {g && (
        <div className="sim-row">
          <b>
            {g.kind} {g.fix} · {g.distanceNm.toFixed(1)} NM {g.restriction}
          </b>
          <span>
            {f.deviationFt !== undefined && `GS ${Math.round(f.deviationFt)} ft · `}CRS{' '}
            {heading(g.courseDeg)} · XTK {(Math.abs(g.xtkNm) < 0.005 ? 0 : g.xtkNm).toFixed(2)} NM
          </span>
        </div>
      )}
    </div>
  );
}
