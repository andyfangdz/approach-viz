import type { Update } from '../flight';
import type { Session } from '../session';
import { Encoder } from '../Encoder';
import { rotate, ticks, horizontalDeflection, verticalDeflection } from './scales';

type Props = { f: Update; session: Session };
function Card({ course, dg = false }: { course: number; dg?: boolean }) {
  return (
    <g transform={rotate(-course)} fontSize={dg ? 13 : 15} fill="#fffef7">
      {ticks(72).map((i) => (
        <g key={i} transform={rotate(i * 5)}>
          <path
            stroke="currentColor"
            strokeWidth={i % 2 ? 1.15 : 1.85}
            d={dg ? 'M0 -81v' + (i % 2 ? 8 : 13) : 'M0 -69v' + (i % 2 ? 3.5 : 7)}
          />
          {i % 6 === 0 && (
            <text y={dg ? -56 : -71} transform={dg ? undefined : 'scale(.82 1)'}>
              {!dg && i % 18 === 0 ? ['N', 'E', 'S', 'W'][i / 18] : i / 2}
            </text>
          )}
        </g>
      ))}
    </g>
  );
}

export function DirectionalGyro({ f, session }: Props) {
  return (
    <g aria-label="Directional gyro">
      <Card course={f.headingDeg} dg />
      <path
        transform={rotate(f.controls.headingDeg - f.headingDeg)}
        d="M-9 -84V-74L-4 -73L0 -81L4 -73L9 -74V-84Z"
        fill="#ffa424"
        stroke="#231509"
      />
      {ticks(8).map((i) => (
        <path key={i} transform={rotate(i * 45)} d="M-4 -89H4L0 -79Z" />
      ))}
      <path
        d="M0 -51Q7 -44 7 -24L39 2Q43 6 42 16L7 4V30L18 44V51L0 42L-18 51V44L-7 30V4L-42 16Q-43 6 -39 2L-7 -24Q-7 -44 0 -51Z"
        fill="#242629"
        stroke="#080809"
        strokeWidth="4"
      />
      <path
        d="M0 -51Q7 -44 7 -24L39 2Q43 6 42 16L7 4V30L18 44V51L0 42L-18 51V44L-7 30V4L-42 16Q-43 6 -39 2L-7 -24Q-7 -44 0 -51Z"
        fill="none"
        stroke="#fff9ee"
        strokeWidth="1.45"
      />
      <use href="#screw" transform="translate(-12 -9) scale(.56)" />
      <use href="#screw" transform="translate(12 -9) scale(.56)" />
      <use href="#knob" transform="translate(-76 75) scale(.85)" />
      <text x="-76" y="78" fontSize="7">
        PUSH
      </text>
      <foreignObject x="58" y="57" width="36" height="36">
        <Encoder
          label="Heading bug"
          turn={(n) => session.send({ type: 'control', action: { TurnHeading: n } })}
        >
          HDG
        </Encoder>
      </foreignObject>
    </g>
  );
}

export function Cdi({ f, session, index }: { index: number } & Props) {
  const primary = index === 0;
  const needle = primary ? f.needle : f.nav2;
  if (!needle) return null;
  const { courseDeg, from, deviation, scale } = needle;
  const vertical = f.deviationFt;
  const invalid = deviation === undefined;
  const dx = invalid ? 0 : horizontalDeflection(deviation / scale);
  const dy = vertical === undefined ? 0 : verticalDeflection(vertical);
  const pattern = 'flag' + index;
  return (
    <g aria-label={primary ? 'NAV 1 CDI and glideslope' : 'NAV 2 CDI'}>
      <defs>
        <pattern
          id={pattern}
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(36)"
        >
          <rect width="8" height="8" fill="#efeee6" />
          <rect width="5" height="8" fill="#ce391f" />
        </pattern>
      </defs>
      <path
        d="M-96 -66L-66 -96H66L96 -66V66L66 96H-66L-96 66Z"
        fill="url(#case)"
        stroke="#070809"
        strokeWidth="2"
      />
      {[-1, 1].flatMap((x) =>
        [-1, 1].map((y) => (
          <use
            key={x + ',' + y}
            href="#screw"
            transform={'translate(' + x * 73 + ' ' + y * 73 + ') scale(.85)'}
          />
        ))
      )}
      <circle r="93" fill="#080a0d" stroke="#a3a4a0" strokeWidth="2" />
      <circle r="89" fill="url(#dial)" stroke="black" strokeWidth="5" />
      <Card course={courseDeg} />
      <path fill="#ebed73" d="M0 -60L-6 -48H6ZM0 61L-4 54H4Z" />
      <g transform={primary ? undefined : 'translate(0 38)'}>
        {ticks(11).map(
          (i) =>
            i !== 5 && (
              <circle
                key={i}
                cx={(i - 5) * 7.65}
                cy={primary ? 0 : -(i - 5) * (i - 5) * 0.31}
                r="1.65"
              />
            )
        )}
      </g>
      <circle r="4" stroke="#fffefa" fill="none" strokeWidth="1.25" />
      {primary &&
        [-2, -1, 1, 2].map((i) => (
          <path key={i} d={'M36 ' + i * 16 + 'h4'} stroke="#fffefa" strokeWidth="1.4" />
        ))}
      <g fontSize="9">
        {invalid ? (
          <g transform={primary ? 'translate(0 37)' : 'translate(28 0)'}>
            <text x="-19" y="3">
              NAV
            </text>
            <rect x="-9" y="-3" width="19" height="6" fill={'url(#' + pattern + ')'} />
          </g>
        ) : (
          from !== undefined && (
            <path
              transform={
                'translate(' +
                (primary ? 0 : 29) +
                ' ' +
                (primary ? 37 : 0) +
                ') ' +
                rotate(from ? 180 : 0)
              }
              d="M-6 4L0 -5L6 4Z"
            />
          )
        )}
        {primary && vertical === undefined && (
          <g transform="translate(29 -8)">
            <text x="-14" y="3">
              GS
            </text>
            <rect x="-6" y="-3" width="18" height="6" fill={'url(#' + pattern + ')'} />
          </g>
        )}
      </g>
      <g stroke="#f9f8ed" strokeWidth="2.9">
        <path
          d={primary ? 'M0 -31V31' : 'M0 -48V44'}
          transform={'rotate(' + -dx * 15 + ' 0 -145)'}
        />
        {primary && <path d="M-40 0H40" transform={'rotate(' + dy * 12 + ' -152 0)'} />}
      </g>
      <circle r="89" fill="url(#lens)" pointerEvents="none" />
      <foreignObject x="-93" y="58" width="36" height="36">
        <Encoder
          label={'NAV ' + (index + 1) + ' OBS'}
          disabled={primary && f.panel?.source === 'GPS' && !f.gps?.obs}
          turn={(n) => session.send({ type: 'control', action: { Radio: [index, { Obs: n }] } })}
        >
          <span style={{ transform: 'rotate(' + courseDeg + 'deg)' }}>OBS</span>
        </Encoder>
      </foreignObject>
    </g>
  );
}
