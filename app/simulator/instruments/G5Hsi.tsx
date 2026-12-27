import { horizontalDeflection, rotate, ticks } from './scales';
import {
  angle,
  cyan,
  Direction,
  type DisplayProps,
  GroundSpeed,
  magenta,
  relative,
  VerticalScale
} from './G5Display';

function clearOfCourse(bearing: number, course?: number) {
  if (course === undefined) return true;
  const separation = Math.abs(relative(bearing - course));
  return separation > 12 && separation < 168;
}

function Rose({ course }: { course?: number }) {
  return ticks(72).map((i) => (
    <g key={i} transform={rotate(i * 5)}>
      <path
        stroke="white"
        strokeWidth={i % 2 ? 1.2 : 2}
        d={i % 2 ? 'M0 -103v7' : i % 6 ? 'M0 -103v11' : 'M0 -103v15'}
      />
      {/* Suppress a numeral under the course arrow or its reciprocal. */}
      {i % 6 === 0 && clearOfCourse(i * 5, course) && (
        <text y="-70" fontSize={i % 18 ? 16 : 18}>
          {i % 18 ? i / 2 : ['N', 'E', 'S', 'W'][i / 18]}
        </text>
      )}
    </g>
  ));
}

function Course({ f, data }: DisplayProps) {
  const { course, direction, cdi, color } = data;
  if (course === undefined) return null;
  return (
    <g transform={rotate(course - direction)}>
      {cdi !== undefined &&
        [-2, -1, 1, 2].map((i) => (
          <circle key={i} cx={i * 25} r="4" fill="black" stroke="white" strokeWidth="1.5" />
        ))}
      <g fill={color} stroke="black" strokeWidth="1.4">
        <path d="M0 -99L-15 -74L-3 -80V-53H3V-80L15 -74ZM-3 52H3V101H-3Z" />
        {cdi !== undefined && (
          <path transform={`translate(${50 * horizontalDeflection(cdi)} 0)`} d="M-3 -52H3V51H-3Z" />
        )}
        {/* FA starts at its fix. A vector or an intercept has no station to flag. */}
        {cdi !== undefined && !['VA', 'CA', 'VI', 'CI'].includes(f.guidance?.kind ?? '') && (
          <path
            transform={f.guidance?.kind === 'FA' ? 'rotate(180)' : undefined}
            d="M0 -36L-11 -16L0 -21L11 -16Z"
          />
        )}
      </g>
    </g>
  );
}

export function G5Hsi({ f, data }: DisplayProps) {
  const c = f.controls,
    g = f.guidance;
  const { direction, validHeading, trackOnly, color, course } = data;
  return (
    <>
      <rect width="320" height="240" fill="black" />
      <g transform="translate(160 130)">
        {[-90, -45, 45, 90, 135, 225].map((a) => (
          <path key={a} transform={rotate(a)} d="M0 -112v-11" stroke="#ddd" strokeWidth="2" />
        ))}
        {(validHeading || trackOnly) && (
          <>
            <g transform={rotate(-direction)}>
              <Rose course={validHeading ? course : undefined} />
              {validHeading && (
                <path
                  transform={rotate(c.headingDeg)}
                  d="M-12 -111H-5L0 -105L5 -111H12V-103H-12Z"
                  fill={cyan}
                  stroke="black"
                />
              )}
            </g>
            {Number.isFinite(data.drift) && (
              <g transform={rotate(data.drift)}>
                <path d="M0 -102V-17" stroke="#aaa" strokeWidth="1.6" strokeDasharray="5 4" />
                <path fill={magenta} d="M-5 -98L0 -108L5 -98Z" />
              </g>
            )}
            <circle r="60.5" fill="none" stroke="#aaa" strokeWidth="1.8" />
            {validHeading && <Course f={f} data={data} />}
          </>
        )}
        <path d="M0 -106V-83" stroke="#ee8a39" strokeWidth="2" />
        <path
          stroke="black"
          strokeWidth="1.5"
          d="M0 -17Q4 -16 4 -6L16 3V8L3 3V11L8 16V19L0 17L-8 19V16L-3 11V3L-16 8V3L-4 -6Q-4 -16 0 -17Z"
        />
        {g && (
          <g fill={color} fontSize="13" stroke="black" strokeWidth="3" paintOrder="stroke">
            <text x="-32" y="-22">
              {data.source}
            </text>
            <text x="32" y="-22" fontSize={data.phase.length > 4 ? 9 : 13}>
              {data.phase}
            </text>
          </g>
        )}
      </g>
      <Direction data={data} hsi />
      <VerticalScale data={data} hsi />
      {Number.isFinite(c.windKt) && Number.isFinite(c.windFromDeg) && (
        <>
          <rect width="70" height="31" fill="black" stroke="#aaa" />
          {validHeading && (
            <path
              transform={`translate(16 16) ${rotate(c.windFromDeg - direction)}`}
              d="M-2 -7H2V0H7L0 8L-7 0H-2Z"
            />
          )}
          <text x="47" y="13" fontSize="10">
            {c.windKt} KT
            <tspan x="47" dy="13">
              {angle(c.windFromDeg)}
            </tspan>
          </text>
        </>
      )}
      {g && Number.isFinite(g.distanceNm) && (
        <>
          <rect x="221" width="99" height="21" fill="black" stroke="#aaa" />
          <text x="238" y="15" fontSize="10">
            DIST
          </text>
          <text x="309" y="17" fontSize="17" fill={magenta} textAnchor="end">
            {g.distanceNm.toFixed(g.distanceNm >= 100 ? 0 : 1)}
          </text>
          <text x="314" y="9" fontSize="9" fill={magenta}>
            n
            <tspan x="314" dy="8">
              m
            </tspan>
          </text>
          <text x="317" textAnchor="end" y="35" fontSize="12">
            {g.fix.replace(/^Intercept /, 'INT ')}
          </text>
        </>
      )}
      <g transform="translate(0 199)">
        <GroundSpeed gs={data.gs} />
      </g>
      {course !== undefined && (
        <>
          <rect y="219" width="70" height="21" fill="black" stroke="#aaa" />
          <text x="14" y="234" fontSize="10">
            {data.source === 'GPS' ? 'DTK' : 'CRS'}
          </text>
          <text x="48" y="236" fill={color} fontSize="15">
            {angle(course)}
          </text>
        </>
      )}
      <rect x="250" y="219" width="69" height="20" fill="black" stroke={cyan} strokeWidth="2" />
      <path d="M254 223H260V226L257 229L260 232V235H254Z" fill={cyan} />
      <text x="290" y="236" fill={cyan} fontSize="17">
        {angle(c.headingDeg)}
      </text>
    </>
  );
}
