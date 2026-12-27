import type { Update } from '../flight';
import { heading, radians, verticalDeflection } from './scales';

// Sampled from the embedded 320 × 240 displays in 190-01112-12 Rev. L.
export const cyan = '#6fccdd',
  green = '#42b649',
  magenta = '#b9529f',
  yellow = '#f7ec12';
export const angle = (degrees: number) => heading(degrees).replace('000°', '360°');
export const relative = (degrees: number) => ((degrees + 540) % 360) - 180;
export const signed = (n: number) => (n > 0 ? '+' : '') + Math.round(n);

// Table 2-1. A phase belongs to a GPS source, never a green needle.
export function navAnnunciation(source: 'GPS' | 'LOC' | 'VOR', phase = '') {
  return {
    source,
    phase: source === 'GPS' ? phase : '',
    color: source === 'GPS' ? magenta : green
  };
}

export function displayData(f: Update) {
  const c = f.controls;
  // Track in the snapshot is true. Keep the wind triangle and both bugs magnetic.
  const wind = (c.windFromDeg - f.headingDeg) * radians;
  const across = -c.windKt * Math.sin(wind);
  const along = f.speedKt - c.windKt * Math.cos(wind);
  const validHeading = Number.isFinite(f.headingDeg);
  const trackOnly = !validHeading && Number.isFinite(f.trackDeg);
  const loc = c.lateral === 'LOC';
  const approach =
    !f.waitingToga &&
    !f.missed &&
    (f.messageId === 2 || c.lateral !== 'HDG' || c.vertical === 'GS');
  const guidance = f.guidance;
  const course = guidance && Number.isFinite(guidance.courseDeg) ? guidance.courseDeg : undefined;
  const cdi =
    guidance && Number.isFinite(guidance.xtkNm) && course !== undefined
      ? guidance.xtkNm
      : undefined;
  const deviation =
    !f.missed && !f.waitingToga && !f.gsError && (loc || approach) && Number.isFinite(f.deviationFt)
      ? f.deviationFt
      : undefined;
  // Applied modes drive the point mass immediately. Indicate acquisition separately
  // from tracking, using the guide's half-scale and localizer intercept limits.
  const lateralArmed =
    c.lateral !== 'HDG' &&
    (cdi === undefined ||
      Math.abs(cdi) >= 0.5 ||
      (loc && course !== undefined && Math.abs(relative(course - f.headingDeg)) > 105));
  const verticalArmed =
    c.vertical === 'GS' && (lateralArmed || deviation === undefined || Math.abs(deviation) > 1);
  return {
    cdi,
    course,
    deviation,
    lateralArmed,
    verticalArmed,
    validHeading,
    trackOnly,
    direction: validHeading ? f.headingDeg : trackOnly ? f.trackDeg : 0,
    drift: Math.atan2(across, along) / radians,
    gs: Math.hypot(across, along),
    ...navAnnunciation(loc ? 'LOC' : 'GPS', approach ? 'APR' : 'TERM'),
    glide: loc ? 'GS' : 'GP',
    noSignal:
      !f.missed &&
      !f.waitingToga &&
      (loc || (approach && Boolean(f.gsError))) &&
      deviation === undefined
  };
}

export interface DisplayProps {
  f: Update;
  data: ReturnType<typeof displayData>;
}

export function Failure({
  label,
  width,
  height
}: {
  label: string;
  width: number;
  height: number;
}) {
  const vertical = height > width * 2;
  return (
    <g>
      <rect width={width} height={height} fill="#351416" />
      <path
        d={`M3 2L${width - 3} ${height - 2}M3 ${height - 2}L${width - 3} 2`}
        stroke="#eb1d25"
        strokeWidth={height > 40 ? 8 : 3}
      />
      {vertical ? (
        label.split(' ').map((word, i) => (
          <text key={word} fill={yellow} fontSize="18">
            {Array.from(word, (letter, j) => (
              <tspan
                key={j}
                x={width / 2 + (i ? 13 : -13)}
                y={height / 2 + (j - word.length / 2) * 21 + 17}
              >
                {letter}
              </tspan>
            ))}
          </text>
        ))
      ) : (
        <text x={width / 2} y={height / 2 + 5} fill={yellow} fontSize={width < 70 ? 12 : 15}>
          {label}
        </text>
      )}
    </g>
  );
}

export function Direction({ data, hsi = false }: Pick<DisplayProps, 'data'> & { hsi?: boolean }) {
  return (
    <g transform={`translate(160 ${hsi ? 0 : 13})`}>
      {!data.validHeading && !data.trackOnly ? (
        <g transform={hsi ? 'translate(-18 0)' : 'translate(-78 0)'}>
          <Failure width={hsi ? 36 : 156} height={19} label={hsi ? 'HDG' : 'HEADING FAIL'} />
        </g>
      ) : (
        <>
          <path
            d={hsi ? 'M-22 0H22V17H5L0 23L-5 17H-22Z' : 'M-20 0H20V17H4L0 21L-4 17H-20Z'}
            fill="black"
            stroke="#aaa"
          />
          <text y="14" fontSize={hsi ? 15 : 14} fill={data.trackOnly ? magenta : 'white'}>
            {angle(data.direction)}
          </text>
          {data.trackOnly && (
            <>
              <rect x="-50" width="29" height="17" fill="black" />
              <text x="-35" y="13" fontSize="10">
                TRK
              </text>
              <g transform="translate(22 0)">
                <Failure label="HDG" width={32} height={17} />
              </g>
            </>
          )}
        </>
      )}
    </g>
  );
}

export function GroundSpeed({ gs }: { gs: number }) {
  return Number.isFinite(gs) ? (
    <g>
      <rect width="66" height="20" fill="black" stroke="#aaa" />
      <text x="11" y="14" fontSize="10">
        GS
      </text>
      <text x="57" y="16" textAnchor="end" fontSize="17" fill={magenta}>
        {Math.round(gs)}
      </text>
      <text x="61" y="9" fontSize="9" fill={magenta}>
        k
        <tspan x="61" dy="8">
          t
        </tspan>
      </text>
    </g>
  ) : (
    <Failure label="GS" width={66} height={20} />
  );
}

export function VerticalScale({
  data,
  hsi = false
}: Pick<DisplayProps, 'data'> & { hsi?: boolean }) {
  const { deviation, color } = data;
  const spacing = hsi ? 22 : 19;
  const edge = 2 * spacing + 11;
  if (data.noSignal)
    return (
      <text
        x={hsi ? 293 : 205}
        y="79"
        fontSize="12"
        fill={yellow}
        stroke="black"
        strokeWidth="3"
        paintOrder="stroke"
      >
        NO {data.glide}
      </text>
    );
  if (deviation === undefined) return null;
  return (
    <g transform={hsi ? 'translate(297 130)' : 'translate(226 127)'}>
      <rect x="-7" y={-edge} width="14" height={edge * 2} fill="#0008" stroke="#aaa" />
      <path stroke="white" strokeWidth="2" d="M-7 0H7" />
      {[-2, -1, 1, 2].map((i) => (
        <circle key={i} cy={i * spacing} r="3" stroke="#ddd" fill="none" />
      ))}
      {data.glide === 'GP' && (
        <>
          <rect x="-7" y={-edge - 15} width="14" height="15" fill="black" stroke="#aaa" />
          <text y={-edge - 3} fontSize="12" fill={color}>
            G
          </text>
        </>
      )}
      <path
        transform={`translate(0 ${2 * spacing * verticalDeflection(deviation)})`}
        d="M0 -6L6 0L0 6L-6 0Z"
        stroke="#171717"
        fill={color}
      />
    </g>
  );
}
