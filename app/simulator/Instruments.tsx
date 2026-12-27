import type { Instruments as Readings } from './flight';

export function elapsed(seconds: number) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}

function degrees(n: number) {
  return String(Math.round(n) % 360).padStart(3, '0') + '°';
}

export function Instruments({ flight }: { flight: Readings }) {
  const { controls: c, guidance: g } = flight;
  const offset = ((c.headingDeg - flight.headingDeg + 540) % 360) - 180;
  const center = Math.round(flight.headingDeg / 10) * 10;
  return (
    <div className="sim-instruments">
      <div className="sim-readings">
        <span>
          SPD · KT<strong>{Math.round(flight.speedKt)}</strong>
          <b>{c.speedKt}</b>
        </span>
        <span>
          HDG · MAG<strong>{degrees(flight.headingDeg)}</strong>
          <b>
            {c.lateral} {degrees(c.headingDeg)}
          </b>
        </span>
        <span>
          ALT · FT<strong>{Math.round(flight.altitudeFt)}</strong>
          <b>
            {c.vertical} {c.altitudeFt}
          </b>
        </span>
        <span>
          VS · FPM<strong>{Math.round(flight.vsFpm)}</strong>
          <b>{c.vsFpm}</b>
        </span>
      </div>
      <svg viewBox="0 0 320 30" aria-label="Magnetic heading and selected bug" role="img">
        {Array.from({ length: 11 }, (_, i) => {
          const angle = center + (i - 5) * 10;
          const x = 160 + (angle - flight.headingDeg) * 4;
          return (
            <g key={i} transform={`translate(${x},0)`}>
              <path d="M0 0v6 M20 0v3" stroke="#8792af" />
              <text y="19" textAnchor="middle" fill="#bec9e2" fontSize="10">
                {degrees(angle + 360).slice(0, 3)}
              </text>
            </g>
          );
        })}
        <path
          transform={`translate(${160 + Math.max(-153, Math.min(153, offset * 4))},0)`}
          d="M-6 0v8L0 5l6 3V0"
          fill="#5ad6ff"
        />
        <path d="M154 30l6 -8 6 8" fill="#ffda70" />
      </svg>
      {g ? (
        <>
          <div className="sim-row">
            <strong>TO {g.fix}</strong>
            <span>{g.distanceNm.toFixed(2)} NM</span>
            <span>{g.restriction}</span>
            <span>CRS {degrees(g.courseDeg)}</span>
          </div>
          <div className="sim-row">
            <svg
              viewBox="0 0 180 24"
              role="img"
              aria-label="Course deviation, one nautical mile full scale"
            >
              <path stroke="#67728a" d="M10 12h160" />
              {[10, 50, 130, 170].map((x) => (
                <circle key={x} cx={x} cy="12" r="2.5" fill="#b3bbd1" />
              ))}
              <path stroke="#ffda70" strokeWidth="2" d="M90 4v16M80 12h20" />
              <path
                transform={`translate(${90 - 80 * Math.max(-1, Math.min(1, g.xtkNm))},0)`}
                stroke="#e798ff"
                strokeWidth="4"
                d="M0 1v22"
              />
            </svg>
            <span>
              XTK {Math.abs(g.xtkNm).toFixed(2)} NM{' '}
              {Math.abs(g.xtkNm) < 0.005 ? '·' : g.xtkNm > 0 ? 'R' : 'L'}
            </span>
          </div>
        </>
      ) : (
        <strong>Complete · {flight.passed.at(-1)} reached</strong>
      )}
    </div>
  );
}
