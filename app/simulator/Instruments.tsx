import type { ReactNode } from 'react';
import type { Update } from './flight';

const amber = '#ffca52',
  magenta = '#ff54eb';
const ticks = (n: number) => Array.from({ length: n }, (_, i) => i);
const clamp = (x: number) => Math.min(1, Math.max(-1, x));
const rotate = (a: number) => `rotate(${a})`;
const heading = (deg: number) => String(Math.round(deg) % 360).padStart(3, '0');
export function elapsed(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function Case({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-94" y="-94" width="188" height="188" rx="18" fill="#20242a" stroke="#464c52" />
      {[-82, 82].flatMap((i) =>
        [-82, 82].map((j) => (
          <g key={i + ',' + j}>
            <circle cx={i} cy={j} r="4" fill="#646970" />
            <path stroke="#121519" d={`M${i - 2} ${j - 2}l4 4`} />
          </g>
        ))
      )}
      <circle r="89" fill="url(#bezel)" stroke="black" />
      <circle r="81" fill="#0e1115" stroke="#000" strokeWidth="3" />
      {children}
    </g>
  );
}
function Dial({
  title,
  units,
  angle,
  labels,
  arc = 300,
  offset = -150,
  short
}: {
  title: string;
  units: string;
  angle: number;
  labels: number[];
  arc?: number;
  offset?: number;
  short?: number;
}) {
  const count = labels.length - (arc === 360 ? 0 : 1);
  return (
    <>
      {ticks(count * 5 + (arc === 360 ? 0 : 1)).map((i) => {
        const a = offset + (i * arc) / (count * 5);
        return (
          <g key={i} transform={rotate(a)}>
            <path
              d={i % 5 ? 'M0 -78v6' : 'M0 -78v12'}
              stroke="white"
              strokeWidth={i % 5 ? 1.35 : 2.5}
            />
            {i % 5 === 0 && (
              <g transform="translate(0 -54)">
                <text transform={rotate(-a)} y="5" fontSize="14">
                  {labels[i / 5]}
                </text>
              </g>
            )}
          </g>
        );
      })}
      <text y="-21" fontSize="10">
        {title}
      </text>
      <text y="27" fill="#b0bece" fontSize="10">
        {units}
      </text>
      {short !== undefined && (
        <path transform={rotate(short)} d="M-5 9V-31L0 -43L5 -31V9Z" fill="white" stroke="black" />
      )}
      <path
        d="M-4 14L-2 -59L0 -71L2 -59L4 14Z"
        stroke="black"
        fill="white"
        transform={rotate(angle)}
      />
      <circle r="6" fill="#333" stroke="#999" />
    </>
  );
}

function Horizon({ f, wide }: { f: Update; wide: boolean }) {
  const pitch = (Math.atan2(f.vsFpm, (f.speedKt * 6076.12) / 60) * 180) / Math.PI;
  return (
    <>
      <clipPath id="horizon">
        {wide ? <rect x="-166" y="-123" width="332" height="246" /> : <circle r="79" />}
      </clipPath>
      <g clipPath="url(#horizon)">
        <g transform={`rotate(${-f.bankDeg}) translate(0 ${pitch * 3})`}>
          <rect x="-260" y="-300" width="520" height="300" fill="url(#sky)" />
          <rect x="-260" width="520" height="300" fill="#925833" />
          <path d="M-260 0H260" stroke="white" strokeWidth="2" />
          {[-20, -15, -10, -5, 5, 10, 15, 20].map((i) => (
            <g key={i} transform={`translate(0 ${i * 3})`}>
              <path stroke="white" d={i % 10 ? 'M-11 0H11' : 'M-23 0H23'} />
              {i % 10 === 0 && (
                <text x="33" y="3" fontSize="10">
                  {Math.abs(i)}
                </text>
              )}
            </g>
          ))}
        </g>
        <g transform={wide ? 'translate(0 -40)' : undefined}>
          {[-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].map((a) => (
            <path
              key={a}
              transform={rotate(a)}
              stroke="white"
              strokeWidth="2"
              d={a % 30 ? 'M0 -77v5' : 'M0 -77v10'}
            />
          ))}
          <path transform={rotate(-f.bankDeg)} fill={amber} d="M0 -66l-6 10h12Z" />
        </g>
        <path stroke="black" strokeWidth="6" fill="none" d="M-57 0H-19V6M57 0H19V6M-3 0H3" />
        <path stroke={amber} strokeWidth="3" fill="none" d="M-57 0H-19V6M57 0H19V6M-3 0H3" />
      </g>
    </>
  );
}
function Hsi({ f }: { f: Update }) {
  const g = f.guidance;
  return (
    <>
      <circle r="80" fill="#09101bed" />
      <g transform={rotate(-f.headingDeg)}>
        {ticks(72).map((i) => (
          <g key={i} transform={rotate(i * 5)}>
            <path stroke="white" d={i % 2 ? 'M0 -78v4' : 'M0 -78v8'} />
            {i % 6 === 0 && (
              <text y="-56" fontSize="13">
                {i % 18 === 0 ? ['N', 'E', 'S', 'W'][i / 18] : i / 2}
              </text>
            )}
          </g>
        ))}
        <path
          transform={rotate(f.controls.headingDeg)}
          fill="#40dfff"
          d="M-8 -79H8V-73L0 -69L-8 -73Z"
        />
      </g>
      {g && (
        <g transform={rotate(g.courseDeg - f.headingDeg)}>
          {[-40, -20, 20, 40].map((x) => (
            <circle key={x} cx={x} r="2.5" stroke="white" fill="none" />
          ))}
          <path stroke={magenta} strokeWidth="3" d="M0 -53V-32M0 32V53M-6 -40L0 -51L6 -40" />
          <path stroke={magenta} strokeWidth="4" d={`M${-40 * clamp(g.xtkNm)} -30v60`} />
        </g>
      )}
      <path stroke={amber} strokeWidth="3" d="M0 -18V18M-17 -3H17M-7 12H7" />
      <path fill={amber} d="M-5 -81H5L0 -74Z" />
    </>
  );
}
function Tape({ value, step, bug, x }: { value: number; step: number; bug: number; x: number }) {
  const left = x < 0;
  const base = Math.floor(value / step);
  return (
    <g transform={`translate(${x} 0)`}>
      <rect x="-41" y="-123" width="82" height="246" fill="#233344" />
      {ticks(11).map((i) => {
        const n = base + i - 5,
          y = (value / step - n) * 30;
        if (Math.abs(y) > 117 || (left && n < 0)) return null;
        return (
          <g key={i} transform={`translate(0 ${y})`}>
            <path stroke="white" d={left ? 'M30 0h11' : 'M-41 0h11'} />
            <text y="5" fontSize="16">
              {n * step}
            </text>
          </g>
        );
      })}
      <path
        fill="#40dfff"
        transform={`translate(${left ? 40 : -40} ${clamp((value - bug) / step / 3.8) * 114}) scale(${left ? -1 : 1} 1)`}
        d="M0 0L10 -6V6Z"
      />
      <rect x="-40" y="-15" width="80" height="30" stroke="white" fill="black" />
      <text y="7" fontSize="22">
        {Math.round(value)}
      </text>
      <text y="-132" fill="#40dfff" fontSize="16">
        {bug}
      </text>
    </g>
  );
}

export function Instruments({ flight: f, glass }: { flight: Update; glass: boolean }) {
  const c = f.controls,
    g = f.guidance;
  return (
    <div className="instruments">
      <div className="sim-row">
        <b>
          {c.lateral} {c.vertical}
        </b>
        <span>
          {Math.round(f.speedKt)} KT · {heading(f.headingDeg)}° · {Math.round(f.altitudeFt)} FT ·{' '}
          {Math.round(f.vsFpm)} FPM
        </span>
      </div>
      <svg
        viewBox="0 0 600 400"
        fill="white"
        fontWeight="600"
        textAnchor="middle"
        aria-label={glass ? 'Primary flight display' : 'Six-pack flight instruments'}
      >
        <defs>
          <linearGradient id="bezel" x2="0" y2="1">
            <stop stopColor="#5b626b" />
            <stop offset=".55" stopColor="#12161d" />
            <stop offset="1" stopColor="#383e44" />
          </linearGradient>
          <linearGradient id="sky" x2="0" y2="1">
            <stop stopColor="#004693" />
            <stop offset="1" stopColor="#409be1" />
          </linearGradient>
        </defs>
        {glass ? (
          <g transform="translate(282 154)">
            <Horizon f={f} wide />
            <Tape value={f.speedKt} step={10} bug={c.speedKt} x={-210} />
            <Tape value={f.altitudeFt} step={100} bug={c.altitudeFt} x={210} />
            <g transform="translate(272 0)">
              {[-2, -1, 0, 1, 2].map((i) => (
                <text key={i} y={-i * 50 + 5}>
                  {i}
                </text>
              ))}
              <path
                fill="white"
                transform={`translate(10 ${-100 * clamp(f.vsFpm / 2000)})`}
                d="M0 0L15 -6V6Z"
              />
            </g>
            <g transform="translate(0 146) scale(1.16)">
              <Hsi f={f} />
            </g>
            <text x="-178" y="180" fill="#40dfff">
              HDG {heading(f.headingDeg)}°
            </text>
            <text x="182" y="180" fill={magenta}>
              CRS {g && heading(g.courseDeg)}°
            </text>
          </g>
        ) : (
          <>
            <Case x={100} y={100}>
              <Dial
                title="AIRSPEED"
                units="KNOTS"
                angle={-150 + f.speedKt}
                labels={ticks(11).map((i) => i * 30)}
              />
            </Case>
            <Case x={300} y={100}>
              <Horizon f={f} wide={false} />
            </Case>
            <Case x={500} y={100}>
              <Dial
                title="ALT"
                units="FEET"
                angle={f.altitudeFt * 0.36}
                short={f.altitudeFt * 0.036}
                arc={360}
                offset={0}
                labels={ticks(10)}
              />
            </Case>
            <Case x={100} y={300}>
              <text y="-46" fontSize="10">
                TURN COORD.
              </text>
              <text x="-60" y="39">
                L
              </text>
              <text x="60" y="39">
                R
              </text>
              <path
                stroke="white"
                strokeWidth="3"
                d="M-77 0H-65M65 0H77M-73 25l11 -4M73 25l-11 -4"
              />
              <path
                transform={rotate(f.bankDeg)}
                fill="white"
                d="M-58 0L-7 -4L-2 -16H2L7 -4L58 0V3L5 4L0 8L-5 4L-58 3Z"
              />
              <path d="M-36 30Q0 42 36 30" stroke="#dbdce0" strokeWidth="14" fill="none" />
              <circle cy="36" r="6" fill="black" />
              <text y="62" fontSize="11">
                2 MIN
              </text>
            </Case>
            <Case x={300} y={300}>
              <Hsi f={f} />
            </Case>
            <Case x={500} y={300}>
              <Dial
                title="VERT SPEED"
                units="× 100 FPM"
                offset={-240}
                angle={-90 + 150 * clamp(f.vsFpm / 3000)}
                labels={ticks(13).map((i) => (i - 6) * 5)}
              />
            </Case>
          </>
        )}
        {f.deviationFt !== undefined && (
          <g transform={glass ? 'translate(425 154)' : 'translate(361 100)'}>
            <rect x="-9" y="-52" width="18" height="104" fill="#080e1dbc" rx="6" />
            {[-40, -20, 0, 20, 40].map((y) => (
              <circle key={y} cy={y} r="2" fill="white" />
            ))}
            <path d="M-8 0h16" stroke="white" strokeWidth="2" />
            <path
              transform={`translate(0 ${clamp(f.deviationFt / 150) * 40})`}
              fill={magenta}
              stroke="black"
              d="M0 -7L7 0L0 7L-7 0Z"
            />
          </g>
        )}
      </svg>
      {g && (
        <div className="sim-row">
          <b>
            {g.kind} {g.fix} · {g.distanceNm.toFixed(1)} NM {g.restriction}
          </b>
          <span>
            {f.deviationFt !== undefined && `GS ${Math.round(f.deviationFt)} ft · `}CRS{' '}
            {heading(g.courseDeg)}° · XTK {g.xtkNm.toFixed(2)} NM
          </span>
        </div>
      )}
    </div>
  );
}
