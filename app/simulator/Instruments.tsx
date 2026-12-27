import type { Session } from './session';
import type { Update } from './flight';
import { annunciations } from './annunciations';
import { Glass } from './instruments/Glass';
import { SixPack } from './instruments/SixPack';
import { heading } from './instruments/scales';

export function elapsed(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function receiverText(n: NonNullable<Update['needle']>) {
  if (n.flag || n.deviation === undefined) return n.flag;
  if (n.rangeNm === undefined)
    return 'XTK ' + (Math.abs(n.deviation) < 0.005 ? 0 : n.deviation).toFixed(2) + ' NM';
  return (Math.abs(n.deviation) < 0.05 ? 0 : n.deviation).toFixed(1) + '°';
}

export function Instruments({
  flight: f,
  glass,
  dg,
  session
}: {
  flight: Update;
  glass: boolean;
  dg: boolean;
  session: Session;
}) {
  const c = f.controls,
    g = f.guidance,
    n = f.needle;
  const modes = f.panel ? annunciations(c, f.panel) : c;
  return (
    <div className={glass ? 'instruments glass' : 'instruments'}>
      <div className="sim-row">
        <b>
          {modes.lateral} {modes.vertical}
        </b>
        <span>
          {f.cruisePower &&
            `${Math.round(f.cruisePower[0])} RPM · ${Math.round(f.cruisePower[1])}% BHP · `}
          {Math.round(f.speedKt)} KIAS · {heading(f.headingDeg)} · {Math.round(f.altitudeFt)} FT ·{' '}
          {Math.round(f.vsFpm)} FPM
        </span>
      </div>
      {glass ? <Glass f={f} session={session} /> : <SixPack f={f} session={session} dg={dg} />}
      {g && (
        <div className="sim-row">
          <b>
            {f.gps && f.gps.fix !== g.fix && 'Next · '}
            {g.kind} {g.fix} · {g.distanceNm.toFixed(1)} NM {g.restriction}
          </b>
          <span>
            {f.deviationFt !== undefined &&
              `${f.service === 'GS' ? 'GS' : 'GP'} ${Math.round(f.deviationFt)} ft · `}
            {n && (
              <>
                {f.panel?.source} {heading(n.courseDeg)} · {receiverText(n)}
              </>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
