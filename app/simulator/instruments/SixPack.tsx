import type { Session } from '../session';
import { Cdi, DirectionalGyro } from './RadioIndicators';
import type { ReactNode } from 'react';
import type { Update } from '../flight';
import { Hardware } from './Hardware';
import {
  horizontalDeflection,
  verticalDeflection,
  airAngle,
  dialDegrees,
  standardRate,
  arc,
  clamp,
  Compass,
  Dots,
  pitch,
  rotate,
  speeds,
  ticks,
  turnRate
} from './scales';

const ivory = '#fff9e9';
const orange = '#ffa536';

function Gauge({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        x="-98"
        y="-98"
        width="196"
        height="196"
        rx="21"
        fill="url(#case)"
        stroke="#050608"
        strokeWidth="2"
      />
      {[-82, 82].flatMap((i) =>
        [-82, 82].map((j) => (
          <use
            href="#screw"
            key={i + ',' + j}
            transform={`translate(${i} ${j}) rotate(${i + j / 3})`}
          />
        ))
      )}
      <circle r="94" fill="url(#lip)" stroke="#080808" strokeWidth="2" />
      <circle r="89" fill="#111215" stroke="#030405" strokeWidth="4" />
      <circle r="84" fill="url(#dial)" stroke="#4b4d4c" />
      {children}
      <circle r="84" fill="url(#lens)" pointerEvents="none" />
    </g>
  );
}

function Needle({ angle }: { angle: number }) {
  return (
    <g transform={rotate(angle)}>
      <path d="M-4 19V-13L-2.2 -66L0 -77L2.2 -66L4 -13V19Z" stroke="#050505" fill={ivory} />
      <path d="M-4 19V-8H4V19Z" fill="#27282a" />
      <circle r="6.8" fill="url(#rubber)" stroke="#08090a" />
      <circle r="2.5" fill="url(#metal)" />
    </g>
  );
}

function Graduation({
  angle,
  label,
  radius = 57
}: {
  angle: number;
  label?: number;
  radius?: number;
}) {
  return (
    <g transform={rotate(angle)}>
      <path
        d={label === undefined ? 'M0 -81v6' : 'M0 -81v13'}
        stroke={ivory}
        strokeWidth={label === undefined ? 1.3 : 2.6}
      />
      {label !== undefined && (
        <g transform={`translate(0 -${radius})`}>
          <text y="5" transform={`${rotate(-angle)} scale(.83 1)`}>
            {label}
          </text>
        </g>
      )}
    </g>
  );
}

function Airspeed({ speed }: { speed: number }) {
  return (
    <>
      <g fill="none" strokeWidth="5">
        <path stroke="#22b66a" d={arc(69, airAngle(speeds.vs1), airAngle(speeds.vno))} />
        <path stroke="#ffcd32" d={arc(69, airAngle(speeds.vno), airAngle(speeds.vne))} />
        <path stroke={ivory} d={arc(75, airAngle(speeds.vso), airAngle(speeds.vfe))} />
      </g>
      <g fontSize="13">
        {ticks((dialDegrees.length - 1) * 4 + 1).map((i) => {
          const kt = 40 + i * 5;
          return (
            <Graduation key={kt} angle={airAngle(kt)} label={i % 4 ? undefined : kt} radius={55} />
          );
        })}
      </g>
      <path
        transform={rotate(airAngle(speeds.vne))}
        d="M0 -83v17"
        stroke="#ff392c"
        strokeWidth="4"
      />
      <text y="-21" fontSize="10">
        AIRSPEED
      </text>
      <text y="29" fontSize="11" letterSpacing="1">
        KNOTS
      </text>
      <Needle angle={airAngle(speed)} />
    </>
  );
}

function Altimeter({ ft, setting }: { ft: number; setting: number }) {
  return (
    <>
      {ticks(50).map((i) => (
        <Graduation
          key={i}
          angle={i * 7.2}
          label={i % 5 ? undefined : i / 5}
          radius={i === 15 ? 61 : 55}
        />
      ))}
      <g fontSize="10">
        <text x="-21" y="-18">
          ALT
        </text>
        <text x="20" y="-18">
          FEET
        </text>
      </g>
      <path
        d="M-12 22l-8 13m14-13l-8 13m14-13l-8 13m14-13l-8 13m14-13L4 35m14-13l-8 13"
        stroke={ivory}
        strokeWidth="3"
      />
      <g transform={rotate(ft * 0.0036)}>
        <path d="M0 0V-70" stroke={ivory} strokeWidth="1.5" />
        <path d="M-8 -82H8L0 -69Z" fill={ivory} stroke="#111" />
      </g>
      <path
        transform={rotate(ft * 0.036)}
        d="M-5 8L-6 -30L0 -45L6 -30L5 8Z"
        fill={ivory}
        stroke="#050505"
      />
      <Needle angle={ft * 0.36} />
      <g aria-label="Altimeter setting inHg">
        <rect x="21" y="-9" width="36" height="18" rx="2" fill="#060607" stroke="#98968f" />
        <text x="39" y="4" fontSize="12">
          {setting.toFixed(2)}
        </text>
      </g>
      <use href="#knob" transform="translate(-77 76) scale(.81)" />
    </>
  );
}

function Attitude({ f }: { f: Update }) {
  const angle = pitch(f);
  return (
    <>
      <clipPath id="bowl">
        <circle r="82" />
      </clipPath>
      <g clipPath="url(#bowl)">
        <g transform={rotate(-f.bankDeg)}>
          <g transform={`translate(0 ${angle * 2.25})`}>
            <rect x="-90" y="-180" width="180" height="180" fill="#548fba" />
            <rect x="-90" width="180" height="180" fill="#835036" />
            <path d="M-90 0H90" stroke="white" strokeWidth="2.4" />
            {[-30, -25, -20, -15, -10, -5, 5, 10, 15, 20, 25, 30]
              .filter((a) => Math.abs(a + angle) <= 21)
              .map((a) => (
                <g key={a} transform={`translate(0 ${a * 2.25})`}>
                  <path d={a % 10 ? 'M-11 0H11' : 'M-23 0H23'} stroke="white" strokeWidth="1.6" />
                  {a % 10 === 0 &&
                    [-32, 32].map((x) => (
                      <text key={x} x={x} y="3" fontSize="10">
                        {Math.abs(a)}
                      </text>
                    ))}
                </g>
              ))}
          </g>
          <circle r="72" stroke="#10151999" strokeWidth="21" fill="none" />
          {[-60, -45, -30, -20, -10, 10, 20, 30, 45, 60].map((a) => (
            <path
              key={a}
              transform={rotate(a)}
              d={a % 30 ? 'M0 -80v8' : 'M0 -80v16'}
              stroke={ivory}
              strokeWidth="2.8"
            />
          ))}
          <path d="M0 -63L-6 -80H6Z" fill={ivory} />
        </g>
        <path d="M0 -63L-6 -52H6Z" fill={orange} stroke="#231b14" />
        <path d="M-84 -5H-51V5H-84M84 -5H51V5H84" fill="#202125" />
        <path
          d="M-64 -2H-19V7H-25V2H-64ZM64 -2H19V7H25V2H64Z"
          fill={orange}
          stroke="#151515"
          strokeWidth="1.3"
        />
        <circle r="3.5" fill={orange} stroke="black" />
      </g>
      <use href="#knob" transform="translate(0 79) scale(.82)" />
    </>
  );
}

function Coordinator({ f }: { f: Update }) {
  return (
    <>
      <path d="M-82 0H-68M68 0H82M-77 28l13 -5M77 28l-13 -5" stroke={ivory} strokeWidth="5" />
      <g fontSize="10">
        <text y="-43">TURN</text>
        <text y="-31">COORDINATOR</text>
      </g>
      {/* A 3°/s turn puts the wing on the 20° mark. Stops keep it clear of the ball. */}
      <path
        transform={rotate(25 * clamp((turnRate(f) / standardRate) * 0.8))}
        fill={ivory}
        stroke="#040505"
        d="M-65 -2L-8 -4L-4 -11H-21V-15H-3L-2 -24H2L3 -15H21V-11H4L8 -4L65 -2V2L8 4Q0 16 -8 4L-65 2Z"
      />
      <text x="-59" y="44">
        L
      </text>
      <text x="59" y="44">
        R
      </text>
      <path d="M-44 24Q0 36 44 24" stroke="url(#tube)" strokeWidth="18" fill="none" />
      <circle cy="30" r="8.5" fill="url(#rubber)" />
      <path d="M-11 20V39M11 20V39" stroke="black" strokeWidth="2.5" />
      <text y="54" fontSize="11">
        2 MIN
      </text>
      <text y="67" fontSize="7">
        NO PITCH INFO
      </text>
    </>
  );
}

function VerticalSpeed({ vs }: { vs: number }) {
  // Keep the 100 fpm divisions open near zero, compress the outer range.
  const angle = (fpm: number) =>
    -90 +
    Math.sign(fpm) *
      (Math.min(Math.abs(fpm), 1000) * 0.08 + Math.max(0, Math.abs(fpm) - 1000) * 0.04);
  return (
    <>
      <g fontSize="13">
        {ticks(61).map((i) => {
          const v = (i - 30) * 100;
          return (
            <Graduation
              key={i}
              angle={angle(v)}
              label={v && v % 500 === 0 ? Math.abs(v) / 100 : undefined}
            />
          );
        })}
        <path d="M-81 0h14" stroke={ivory} strokeWidth="2.6" />
        <text x="-60" y="-5">
          0
        </text>
      </g>
      <g fontSize="9">
        <text x="-45" y="-15">
          UP
        </text>
        <text x="-45" y="22">
          DN
        </text>
        <text y="-25">VERTICAL</text>
        <text y="-13">SPEED</text>
        <text y="23">100 FEET</text>
        <text y="35">PER MIN</text>
      </g>
      <Needle angle={angle(vs)} />
    </>
  );
}

function MechanicalHsi({ f }: { f: Update }) {
  const { needle: g, deviationFt } = f;
  return (
    <>
      <g transform={rotate(-f.headingDeg)} fontSize="14">
        <Compass radius={80} />
        <path
          transform={rotate(f.controls.headingDeg)}
          d="M-10 -83V-74H-5L0 -80L5 -74H10V-83Z"
          fill={orange}
          stroke="black"
        />
      </g>
      {ticks(8).map((i) => (
        <path key={i} transform={rotate(i * 45)} d="M-4 -89H4L0 -80Z" fill={ivory} />
      ))}
      {g && (
        <g transform={rotate(g.courseDeg - f.headingDeg)}>
          <Dots spacing={15} size={2.6} />
          <path d="M0 -55L-8 -40H-2V-24H2V-40H8ZM-2 24H2V51H-2Z" fill="#ffda42" stroke="#251a01" />
          {g.deviation !== undefined && (
            <path
              transform={`translate(${30 * horizontalDeflection(g.deviation / g.scale)} 0)`}
              d="M0 -22V22"
              stroke="#ffda42"
              strokeWidth="4"
            />
          )}
          {g.from !== undefined && (
            <path
              transform={g.from ? 'rotate(180)' : undefined}
              d="M-6 -30L0 -37L6 -30Z"
              fill={ivory}
            />
          )}
        </g>
      )}
      {g?.flag && (
        <g transform="translate(27 -29)">
          <rect x="-13" y="-8" width="26" height="15" fill="#ae281e" />
          <text y="3" fontSize="10">
            NAV
          </text>
        </g>
      )}
      {deviationFt !== undefined &&
        [-1, 1].map((side) => (
          <g key={side} transform={`scale(${side} 1) translate(42 0)`}>
            <rect x="-5" y="-34" width="10" height="68" fill="#151616" stroke="#737475" />
            <g transform="rotate(90)">
              <Dots spacing={14} size={1.7} />
            </g>
            <path d="M-5 0H5" stroke={ivory} strokeWidth="2" />
            <path
              transform={`translate(0 ${28 * verticalDeflection(deviationFt)})`}
              d="M-6 0L6 -6V6Z"
              stroke="#181818"
              fill="#ffda42"
            />
          </g>
        ))}
      <path
        d="M0 -20Q3 -19 3 -6L22 0V4L3 1L2 13L9 17V19L0 18L-9 19V17L-2 13L-3 1L-22 4V0L-3 -6Q-3 -19 0 -20Z"
        fill={ivory}
        stroke="#111"
      />
      {[-77, 77].map((x) => (
        <use key={x} href="#knob" transform={`translate(${x} 76) scale(.81)`} />
      ))}
    </>
  );
}

export function SixPack({
  f,
  session,
  dg = false
}: {
  f: Update;
  session?: Session;
  dg?: boolean;
}) {
  return (
    <svg
      viewBox={session ? '0 0 814 406' : '0 0 610 406'}
      textAnchor="middle"
      fill={ivory}
      fontSize="16"
      fontWeight="600"
      aria-label="Six-pack flight instruments"
    >
      <Hardware />
      <defs>
        <radialGradient id="dial">
          <stop stopColor="#202225" />
          <stop offset=".85" stopColor="#121416" />
          <stop offset="1" stopColor="#070809" />
        </radialGradient>
        <linearGradient id="lens" x2=".4" y2="1">
          <stop stopColor="#c7e3ff" stopOpacity=".13" />
          <stop offset=".56" stopColor="#e0f0ff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="tube" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="16" y2="41">
          <stop stopColor="#615f56" />
          <stop offset=".44" stopColor={ivory} />
          <stop offset="1" stopColor="#878781" />
        </linearGradient>
      </defs>
      <Gauge x={102} y={102}>
        <Airspeed speed={f.speedKt} />
      </Gauge>
      <Gauge x={305} y={102}>
        <Attitude f={f} />
      </Gauge>
      <Gauge x={508} y={102}>
        <Altimeter setting={f.altimeter} ft={f.altitudeFt} />
      </Gauge>
      <Gauge x={102} y={304}>
        <Coordinator f={f} />
      </Gauge>
      <Gauge x={305} y={304}>
        {dg && session ? <DirectionalGyro f={f} session={session} /> : <MechanicalHsi f={f} />}
      </Gauge>
      <Gauge x={508} y={304}>
        <VerticalSpeed vs={f.vsFpm} />
      </Gauge>
      {session && (
        <>
          {dg && (
            <g transform="translate(711 102)">
              <Cdi index={0} f={f} session={session} />
            </g>
          )}
          <g transform={dg ? 'translate(711 304)' : 'translate(711 203)'}>
            <Cdi index={1} f={f} session={session} />
          </g>
        </>
      )}
    </svg>
  );
}
export function SecondCdi({ f, session }: { f: Update; session: Session }) {
  return (
    <svg
      className="second-cdi"
      viewBox="-102 -102 204 204"
      textAnchor="middle"
      color="white"
      fill={ivory}
      fontFamily="Arial,sans-serif"
      fontWeight="600"
    >
      <Hardware />
      <defs>
        <radialGradient id="dial">
          <stop stopColor="#202225" />
          <stop offset="1" stopColor="#070809" />
        </radialGradient>
        <linearGradient id="lens">
          <stop stopColor="#c7e3ff" stopOpacity=".09" />
          <stop offset="1" stopOpacity="0" />
        </linearGradient>
      </defs>
      <Cdi index={1} f={f} session={session} />
    </svg>
  );
}
