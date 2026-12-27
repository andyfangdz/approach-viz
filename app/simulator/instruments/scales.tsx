import aircraft from '@/crates/approach-viz-core/src/simulator/aircraft.json';
import type { Update } from '../flight';

export const ticks = (n: number) => Array.from({ length: n }, (_, i) => i);
export const rotate = (angle: number) => `rotate(${angle})`;
export const clamp = (x: number) => Math.min(1, Math.max(-1, x));
export const heading = (deg: number) =>
  String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0') + '°';

export const radians = Math.PI / 180;
export const pitch = (f: Update, vs = f.vsFpm) =>
  Math.atan2(vs, (f.tasKt * 6076.12) / 60) / radians;
// Flight::move_aircraft relates coordinated bank to heading rate in degrees/second.
const turnFactor = (kt: number) => (kt * 0.514444 * radians) / 9.80665;
export const turnRate = (f: Update) => Math.tan(f.bankDeg * radians) / turnFactor(f.tasKt);
export const bankForRate = (kt: number, rate: number) => Math.atan(rate * turnFactor(kt)) / radians;
export const standardRateBank = (kt: number) => bankForRate(kt, aircraft.standardRate);

export const horizontalDeflection = (fraction: number) => -clamp(fraction);
export const verticalDeflection = (deviationFt: number) => clamp(deviationFt / 150);

export const { speeds, dialDegrees, standardRate } = aircraft;
// The photographed ASI compresses the upper end. Interpolate both needle
// and markings between the 20-knot labels, starting at 40 KIAS.
export function airAngle(kias: number) {
  const position = (kias - 40) / 20;
  const index = Math.min(Math.floor(position), dialDegrees.length - 2);
  return dialDegrees[index] + (position - index) * (dialDegrees[index + 1] - dialDegrees[index]);
}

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
