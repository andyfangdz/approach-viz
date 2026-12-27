import { useState } from 'react';
import { STEP_MS, type Update } from '../flight';
import { annunciations } from '../annunciations';
import {
  arc,
  bankForRate,
  standardRate,
  clamp,
  horizontalDeflection,
  pitch,
  rotate,
  standardRateBank,
  ticks,
  turnRate
} from './scales';
import {
  angle,
  cyan,
  Direction,
  type DisplayProps,
  Failure,
  green,
  magenta,
  relative,
  VerticalScale,
  yellow
} from './G5Display';
import { G5Tapes } from './G5Tapes';

function ModeBar({ f }: { f: Update }) {
  const p = f.panel;
  if (!p) return null;
  const modes = annunciations(f.controls, p);
  const flash = f.running && f.timeS % 1 > 0.5;
  const disconnect = !p.ap && p.disconnectTicks > 0;
  const reference = modes.reference.split(' ')[0];
  const crowded = modes.verticalArmed.length > 7;
  return (
    <g fontSize="13" fill={green} aria-label="Autopilot modes">
      <rect width="320" height="13" fill="black" />
      <path d="M103 1v10M160 1v10M0 13H320" stroke="#aaa" />
      <text x="25" y="11" fill="white">
        {modes.lateralArmed}
      </text>
      <LateralMode name={modes.lateral} armed={modes.lateralArmed} f={f} />
      <text
        x={p.yd ? 119 : 132}
        y="11"
        fill={disconnect ? yellow : green}
        opacity={disconnect && flash ? 0.25 : 1}
      >
        {p.ap || disconnect ? 'AP' : p.fd ? 'FD' : ''}
      </text>
      {p.yd && (
        <text x="145" y="11">
          YD
        </text>
      )}
      <text
        x="165"
        y="11"
        textAnchor="start"
        fontSize={crowded ? 11 : 13}
        opacity={p.captureTicks && flash ? 0.25 : 1}
      >
        {modes.vertical}
        {reference && ' ' + reference}
      </text>
      <text x="317" y="11" textAnchor="end" fontSize={crowded ? 10 : 13} fill="white">
        {modes.verticalArmed}
      </text>
    </g>
  );
}

// The worker times vertical captures. Flash a lateral transfer only on an
// actual armed-to-coupled transition, independent of CDI deflection.
function LateralMode({ name, armed, f }: { name: string; armed: string; f: Update }) {
  const [last, setLast] = useState({ name, armed, until: 0 });
  if (last.name !== name || last.armed !== armed) {
    setLast({ name, armed, until: name && last.armed === name ? f.timeS + 10 : 0 });
  }
  const flash = f.running && f.timeS < last.until && f.timeS % 1 > 0.5;
  return (
    <text x="73" y="11" opacity={flash ? 0.25 : 1}>
      {name}
    </text>
  );
}

function HeadingTape({ f, data }: DisplayProps) {
  const { direction, validHeading, trackOnly, drift, course, color } = data;
  const base = Math.floor(direction / 10) * 10;
  const x = (deg: number) => 94 + 5 * relative(deg - direction);
  return (
    <svg x="66" y="13" width="168" height="25" overflow="hidden">
      <rect width="168" height="25" fill="#11277a66" />
      {(validHeading || trackOnly) &&
        ticks(5).map((i) => {
          const mark = base + (i - 2) * 10;
          return (
            <g key={i} transform={`translate(${x(mark)} 0)`}>
              {x(mark) >= 10 && x(mark) <= 158 && Math.abs(x(mark) - 94) > 29 && (
                <text y="13" fontSize="10" fill="#eee">
                  {angle(mark).slice(0, 3)}
                </text>
              )}
              <path
                d="M0 25v-7M5 25v-2M10 25v-2M15 25v-2M20 25v-2M25 25v-5M30 25v-2M35 25v-2M40 25v-2M45 25v-2"
                stroke="white"
                strokeWidth="1.7"
              />
            </g>
          );
        })}
      {validHeading && (
        <>
          {course !== undefined && (
            <path
              transform={`translate(${x(course)} 0)`}
              fill={color}
              stroke="black"
              d="M-5 25L0 16L5 25Z"
            />
          )}
          <path
            transform={`translate(${Math.min(158, Math.max(10, x(f.controls.headingDeg)))} 0)`}
            d="M-9 25V17H-4L0 21L4 17H9V25Z"
            fill={cyan}
            stroke="black"
          />
          {Number.isFinite(drift) && (
            <path
              transform={`translate(${94 + drift * 5} 0)`}
              fill={magenta}
              stroke="black"
              d="M-5 25L0 19L5 25Z"
            />
          )}
        </>
      )}
    </svg>
  );
}

function Horizon({ f }: Pick<DisplayProps, 'f'>) {
  const attitude = pitch(f);
  const valid = Number.isFinite(attitude) && Number.isFinite(f.bankDeg);
  const director = f.panel?.unit === 'Gfc500' && f.panel.fd;
  const coupled = f.panel?.ap;
  // The coupled point mass has no servo lag. For hand flight convert the
  // worker's next heading and VS into the equivalent coordinated attitude.
  const rate = f.director ? (relative(f.director[0] - f.headingDeg) * 1000) / STEP_MS : 0;
  const commandBank = coupled
    ? f.bankDeg
    : bankForRate(f.tasKt, standardRate * clamp(rate / standardRate));
  const commandPitch = Math.min(20, Math.max(-15, pitch(f, f.director?.[1])));
  return (
    <g transform="translate(160 127)">
      {valid ? (
        <>
          {/* Ground pointer configuration. Only the ladder translates in pitch. */}
          <g transform={rotate(-f.bankDeg)}>
            <g transform={`translate(0 ${attitude * 3.7})`}>
              <rect x="-400" y="-400" width="800" height="400" fill="url(#g5-sky)" />
              <rect x="-400" width="800" height="400" fill="url(#g5-ground)" />
              <path d="M-400 0H400" stroke="white" strokeWidth="2" />
              {ticks(41).map((i) => {
                const a = (i - 20) * 2.5;
                const offset = a + attitude;
                const distance = Math.abs(offset);
                if (!a || distance > 16) return null;
                const w = a % 5 ? 8 : a % 10 ? 16 : 24;
                return (
                  <g
                    key={i}
                    transform={`translate(0 ${a * 3.7})`}
                    opacity={clamp((17 - distance) / 5)}
                  >
                    <path d={`M-${w} 0H${w}`} stroke="white" strokeWidth={a % 5 ? 1 : 1.5} />
                    {/* Leave the ladder line, but keep its numbers clear of the fixed chevrons. */}
                    {a % 10 === 0 &&
                      (offset < -2 || offset > 9) &&
                      [-36, 36].map((x) => (
                        <text key={x} x={x} y="4" fontSize="12">
                          {Math.abs(a)}
                        </text>
                      ))}
                  </g>
                );
              })}
            </g>
            <path d={arc(78, -60, 60)} stroke="white" strokeWidth="2" fill="none" />
            {[-60, -45, -30, -20, -10, 10, 20, 30, 45, 60].map((a) => (
              <path
                key={a}
                transform={rotate(a)}
                d={a % 30 ? 'M0 -78v-5' : 'M0 -78v-10'}
                stroke="white"
                strokeWidth={a % 30 ? 1.3 : 2}
              />
            ))}
            <path d="M0 -78L-6 -89H6Z" />
            {[-1, 1].map((side) => (
              <path
                key={side}
                transform={rotate(side * standardRateBank(f.tasKt))}
                d={side === 1 ? 'M-5 -88L5 -86L-4 -80Z' : 'M5 -88L-5 -86L4 -80Z'}
                stroke="#385275"
                fill={green}
              />
            ))}
          </g>
          <path d="M0 -77L-6 -67H6Z" />
        </>
      ) : (
        <g transform="translate(-73 -80)">
          <Failure label="" width={146} height={146} />
          <text x="73" y="26" fontSize="18" fill={yellow}>
            ATTITUDE
            <tspan x="73" dy="22">
              FAIL
            </tspan>
          </text>
        </g>
      )}
      {valid && director && (coupled || f.director) && Number.isFinite(commandBank) && (
        <g
          transform={`translate(0 ${(attitude - commandPitch) * 3.7}) ${rotate(commandBank - f.bankDeg)}`}
          aria-label={coupled ? 'Coupled flight director' : 'Hand flight director'}
          stroke={coupled ? 'black' : magenta}
          strokeWidth={coupled ? 1.4 : 2}
          strokeLinejoin="round"
        >
          {[-1, 1].map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              <path fill={coupled ? magenta : 'none'} d="M0 0L57 11V21H49Z" />
              {coupled && <path fill="#883b78" d="M57 11L50 21H57Z" />}
            </g>
          ))}
        </g>
      )}
      {[-1, 1].map((side) => (
        <g
          key={side}
          transform={`scale(${side} 1)`}
          stroke="black"
          strokeWidth="1.4"
          strokeLinejoin="round"
        >
          <path fill={yellow} d="M42 0L44 -3H57V3H44Z" />
          <path fill="#82772d" stroke="none" d="M43 0H56V2H44Z" />
          <path fill={yellow} d="M0 0L50 25H34Z" />
          <path fill="#80792e" d="M0 0L34 25H22Z" />
        </g>
      ))}
    </g>
  );
}

function LowerPanel({ f, data }: DisplayProps) {
  const rate = turnRate(f);
  return (
    <>
      {data.cdi !== undefined && (
        <g transform="translate(160 194)">
          <rect x="-56" y="-7" width="112" height="14" fill="#0008" stroke="#aaa" />
          {[-2, -1, 1, 2].map((i) => (
            <circle key={i} cx={i * 21.5} r="3" fill="none" stroke="white" />
          ))}
          <path
            transform={`translate(${43 * horizontalDeflection(data.cdi)} 0)`}
            d={data.source === 'LOC' ? 'M0 -6L6 0L0 6L-6 0Z' : 'M0 -6L6 6H-6Z'}
            stroke="black"
            fill={data.color}
          />
        </g>
      )}
      <path d="M146 205h4v22h-4ZM170 205h4v22h-4Z" stroke="black" />
      <circle cx="160" cy="216" r="10" fill="url(#g5-ball)" stroke="black" />
      <path d="M94 231H226M160 231v9M118 232v8M202 232v8" stroke="#321d0d" strokeWidth="2" />
      <path d="M118 232v8M202 232v8" stroke="#eee" />
      {Number.isFinite(rate) && (
        <path d={`M160 236h${64 * clamp((rate * 14) / 64)}`} stroke={magenta} strokeWidth="8" />
      )}
    </>
  );
}

export function G5Pfd({ f, data }: DisplayProps) {
  return (
    <>
      <Horizon f={f} />
      <G5Tapes f={f} data={data} />
      <HeadingTape f={f} data={data} />
      <Direction data={data} />
      {Number.isFinite(f.bankDeg) && Number.isFinite(pitch(f)) && <ModeBar f={f} />}
      <VerticalScale data={data} />
      {Number.isFinite(f.bankDeg) && <LowerPanel f={f} data={data} />}
    </>
  );
}
