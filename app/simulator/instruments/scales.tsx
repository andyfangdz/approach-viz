import type { Update } from '../flight';

export const ticks = (n: number) => Array.from({ length: n }, (_, i) => i);
export const rotate = (angle: number) => `rotate(${angle})`;
export const clamp = (x: number) => Math.min(1, Math.max(-1, x));
export const heading = (deg: number) =>
  String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0') + '°';

export const radians = Math.PI / 180;
export const pitch = (f: Update) => Math.atan2(f.vsFpm, (f.speedKt * 6076.12) / 60) / radians;
// Flight::move_aircraft relates coordinated bank to heading rate in degrees/second.
const turnFactor = (kt: number) => (kt * 0.514444 * radians) / 9.80665;
export const turnRate = (f: Update) => Math.tan(f.bankDeg * radians) / turnFactor(f.speedKt);
export const standardRateBank = (kt: number) => Math.atan(3 * turnFactor(kt)) / radians;

export const horizontalDeflection = (xtkNm: number) => -clamp(xtkNm);
export const verticalDeflection = (deviationFt: number) => clamp(deviationFt / 150);

// Training references only. The point mass has no aerodynamic V-speeds.
export const speeds = { min: 60, lesson: 110, lowHold: 200, max: 300 };

export function arc(radius: number, from: number, to: number) {
  const point = (angle: number) =>
    `${radius * Math.sin(angle * radians)} ${-radius * Math.cos(angle * radians)}`;
  return `M${point(from)} A${radius} ${radius} 0 ${to - from > 180 ? 1 : 0} 1 ${point(to)}`;
}

export function Compass({ radius }: { radius: number }) {
  return ticks(72).map((i) => (
    <g key={i} transform={rotate(i * 5)}>
      <path
        stroke="currentColor"
        strokeWidth={i % 2 ? 1.2 : 2.2}
        d={`M0 -${radius}v${i % 2 ? 5 : 10}`}
      />
      {i % 6 === 0 && (
        <text y={-radius + 25}>{i % 18 === 0 ? ['N', 'E', 'S', 'W'][i / 18] : i / 2}</text>
      )}
    </g>
  ));
}

export function Dots({ spacing, size }: { spacing: number; size: number }) {
  return [-2, -1, 1, 2].map((i) => (
    <circle key={i} cx={spacing * i} r={size} fill="none" stroke="white" strokeWidth="1.4" />
  ));
}
