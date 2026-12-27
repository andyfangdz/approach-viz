import type { ApproachLeg, NavStation, Waypoint } from '@/lib/cifp/parser';

export interface Words {
  text: string;
  spoken: string;
}
export interface Memory {
  active?: number;
  standby?: number;
  volume: number;
}
export interface NavCom {
  com: Memory;
  nav: Memory;
  ident: boolean;
  fine: boolean;
}
export type Band = 'Com' | 'Nav';
export type RadioInput =
  | 'Mic'
  | 'Ident'
  | 'Fine'
  | { Obs: number }
  | { Swap: Band }
  | { Tune: [Band, number] }
  | { Inner: [Band, number] }
  | { Outer: [Band, number] }
  | { Volume: [Band, number] };
export interface Transmission extends Words {
  khz: number;
  heard: boolean;
  checkIn?: Words;
  timeS: number;
  readback: Words;
  hint: string;
  acknowledgedS?: number;
  late: boolean;
  violation: boolean;
  complied: boolean;
}
export interface Report {
  score: number;
  maxCdi?: number;
  maxXtkNm?: number;
  maxVerticalFt?: number;
  complete: boolean;
  lateral: number;
  vertical: number;
  altitude: number;
  readback: number;
  compliance: number;
  track: [number, number, number, number][];
  procedure: [number, number][];
  log: Transmission[];
  missedCrossings: {
    timeS: number;
    index: number;
    kind: string;
    restriction: string;
    assignedFt: number;
    selectedFt: number;
    altitudeFt: number;
    met: boolean;
    performanceLimited: boolean;
  }[];
}
export type Unit = 'Kap140' | 'Gfc500';
export type PanelKey =
  | 'AP'
  | 'FD'
  | 'YD'
  | 'LVL'
  | 'HDG'
  | 'TRK'
  | 'NAV'
  | 'APR'
  | 'REV'
  | 'ALT'
  | 'VS'
  | 'IAS'
  | 'VNAV'
  | 'ARM'
  | 'BARO'
  | 'Units'
  | 'HoldUp'
  | 'HoldDown'
  | 'Release'
  | 'Up'
  | 'Down'
  | 'SyncHeading'
  | 'SyncAltitude'
  | 'AutoCourse'
  | 'OBS'
  | 'Unsuspend'
  | 'ToggleSource';
export type Action =
  | PanelKey
  | 'Repeat'
  | 'CheckIn'
  | { Dg: boolean }
  | { Radio: [number, RadioInput] }
  | { Heading: number }
  | { Course: number }
  | { Altitude: number }
  | { TurnHeading: number }
  | { TurnAltitude: number }
  | { Power: number }
  | { WindFrom: number }
  | { Wind: number };
export interface Panel {
  unit: Unit;
  ap: boolean;
  fd: boolean;
  yd: boolean;
  radio: Panel['source'];
  source: 'LOC' | 'GPS' | 'VOR' | 'BC' | 'NAV';
  armed?: 'NAV' | 'APR' | 'REV';
  coupled?: 'NAV' | 'APR' | 'REV';
  glide?: 'GS' | 'GP';
  altArmed: boolean;
  glideArmed: boolean;
  vnavArmed: boolean;
  course?: number;
  baro: number;
  hpa: boolean;
  baroTicks: number;
  vsTicks: number;
  disconnectTicks: number;
  captureTicks: number;
  dg: boolean;
  resetTicks: number;
  reached: boolean;
  alert: boolean;
  pitch: number;
  ias: number;
  holdFt: number;
  trimFt: number;
}
export interface Start {
  radioData?: import('@/lib/cifp/radios').RadioData;
  narrow?: boolean;
  dg?: boolean;
  gpsInstalled?: boolean;
  station?: NavStation;
  procedureId?: string;
  approachType?: string;
  minima?: string[];
  controller?: { unit: Unit; approach: string };
  lesson?: boolean;
  missedLegs?: ApproachLeg[];
  tchFt?: number;
  flyMissed?: boolean;
  refLat: number;
  refLon: number;
  magVar: number;
  waypoints: Waypoint[];
  transition?: ApproachLeg[];
  finalLegs: ApproachLeg[];
  altitudeFt: number;
  speedKt: number;
}

export interface Controls {
  lateral: 'LVL' | 'ROL' | 'TRK' | 'HDG' | 'NAV' | 'LOC';
  vertical: 'PIT' | 'ALTS' | 'LVL' | 'IAS' | 'VNAV' | 'GP' | 'ALT' | 'VS' | 'GS' | 'PROFILE';
  headingDeg: number;
  altitudeFt: number;
  vsFpm: number;
  speedKt: number;
  windFromDeg: number;
  windKt: number;
  assignedFt: number;
}

export interface GpsReadout {
  fromFix: string;
  fix: string;
  bearingDeg?: number;
  distanceNm?: number;
  eteS?: number;
  needle: NonNullable<Instruments['needle']>;
  mode: 'ENR' | 'TERM' | 'APR' | 'MAPR';
  approach?: string;
  suspended: boolean;
  obs: boolean;
  canObs: boolean;
  advisory: boolean;
  gpDeviationFt?: number;
}

export interface Instruments {
  radios: { units: [NavCom, NavCom]; mic: number; obs2: number; narrow: boolean };
  idents: ({ name: string; morse: string; radial?: number } | undefined)[];
  nav2?: Instruments['needle'];
  briefing?: string;
  gps?: GpsReadout;
  station?: string;
  service?: string;
  altimeter: number;
  needle?: {
    courseDeg: number;
    deviation?: number;
    scale: number;
    from?: boolean;
    flag?: string;
    rangeNm?: number;
    phase: string;
  };
  panel?: Panel;
  director?: [number, number];
  deviationFt?: number;
  waitingToga: boolean;
  missed: boolean;
  gsError?: string;
  tasKt: number;
  maxKias: number;
  cruisePower?: [rpm: number, percentBhp: number];
  bankDeg: number;
  trackDeg: number;
  messageId: number;
  transmission?: Transmission;
  report?: Report;
  timeS: number;
  headingDeg: number;
  altitudeFt: number;
  vsFpm: number;
  speedKt: number;
  controls: Controls;
  guidance?: {
    kind: string;
    fix: string;
    courseDeg: number;
    distanceNm: number;
    restriction?: string;
    xtkNm: number;
  };
  passed: string[];
  findings: { timeS: number; fix: string; message: string }[];
}

export interface Update extends Instruments {
  pose: Float64Array;
  running: boolean;
  rate: number;
  inputError?: string;
}

export type Command =
  | { type: 'run' | 'pause' | 'read' | 'end' }
  | { type: 'toga' }
  | { type: 'rate'; rate: number }
  | { type: 'ack'; index: number }
  | { type: 'control'; action: Action };

export const RATES = [0.5, 1, 1.5, 2, 3, 5, 10, 30, 60];

export const STEP_MS = 100;

export class Playback {
  running = false;
  rate = 1;
  private complete = false;

  get completed() {
    return this.complete;
  }
  private previous = 0;
  private remainderMs = 0;

  constructor(private readonly step: () => boolean) {}

  advance(now: number) {
    if (!this.running) return;
    this.remainderMs += Math.min(now - this.previous, 250) * this.rate;
    this.previous = now;
    while (this.remainderMs >= STEP_MS) {
      this.remainderMs -= STEP_MS;
      if (this.step()) {
        this.complete = true;
        this.running = false;
        break;
      }
    }
  }

  // Settle elapsed time at the old rate and with the old controls first.
  command(command: Command, now: number) {
    this.advance(now);
    if (command.type === 'pause' || command.type === 'end') this.running = false;
    if (this.complete) return;
    if (command.type === 'rate') {
      if (!RATES.includes(command.rate)) throw new Error('Unsupported playback speed');
      this.rate = command.rate;
    }
    if (command.type === 'run') {
      this.previous = now;
      this.running = true;
    }
  }
}
