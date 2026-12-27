import { SixPack } from './instruments/SixPack';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Glass } from './instruments/Glass';
import { displayData } from './instruments/G5Display';
import { Autopilot } from './Autopilot';
import { parseCIFP } from '@/lib/cifp/parser';
import {
  initSync,
  ProcedureFlight
} from '../../packages/approach-viz-core-wasm/approach_viz_core.js';
import aircraft from '@/crates/approach-viz-core/src/simulator/aircraft.json';
import { airAngle, speeds } from './instruments/scales';
import { Playback, type Start, type Update, type Instruments, type Report } from './flight';
import { FlightWorker } from './flight.worker';
import { Session } from './session';
import { plateProjection } from './projection';
import { latLonToLocal } from '../scene/approach-path/coordinates';

const shipped = readFileSync(new URL('../../public/approach_viz_core_bg.wasm', import.meta.url));
initSync({ module: shipped });

function procedure(): Start {
  const parsed = parseCIFP(
    readFileSync(new URL('./__fixtures__/kteb-r06-y-261224.txt', import.meta.url), 'utf8')
  );
  const airport = parsed.airports.get('KTEB');
  const approach = parsed.approaches.get('KTEB')?.find((a) => a.procedureId === 'R06-Y');
  assert.ok(airport && approach);
  return {
    approachType: 'RNAV',
    procedureId: 'R06-Y',
    minima: ['LPV', 'LNAV'],
    refLat: airport.lat,
    refLon: airport.lon,
    magVar: airport.magVar,
    finalLegs: approach.finalLegs,
    waypoints: [...parsed.waypoints.values()],
    altitudeFt: 3000,
    speedKt: 110
  };
}

function initial(): Update {
  const flight = new ProcedureFlight(procedure(), 3000, 110);
  try {
    const raw: Instruments & { pose: number[] } = flight.snapshot();
    return { ...raw, pose: new Float64Array(raw.pose), running: false, rate: 1 };
  } finally {
    flight.free();
  }
}

test('172S ASI and shipped aircraft agree on units, limits and climb performance', () => {
  assert.deepEqual(speeds, { vso: 40, vs1: 48, vfe: 85, vfe10: 110, vno: 129, vne: 163 });
  assert.equal(airAngle(40), 30);
  assert.ok(Math.abs(airAngle(163) - 270) < 2);
  assert.equal(airAngle(200), 318);
  const input = procedure();
  assert.throws(() => new ProcedureFlight(input, 8000, 163), /Airspeed/);
  const flight = new ProcedureFlight(input, 8000, 72);
  try {
    const start: Instruments = flight.snapshot();
    assert.ok(start.tasKt > start.speedKt && start.maxKias < speeds.vno);
    const controls = { ...start.controls, vertical: 'VS', altitudeFt: 9000 };
    assert.throws(() => flight.apply({ ...controls, vsFpm: 411 }), /Climb limited/);
    flight.apply({ ...controls, vsFpm: 410 });
    flight.step();
    assert.equal(flight.snapshot().vsFpm, 410);
  } finally {
    flight.free();
  }
});

test('the public WASM sequences the KTEB final, removes guidance and completes exactly once', () => {
  assert.deepEqual(
    shipped,
    readFileSync(
      new URL('../../packages/approach-viz-core-wasm/approach_viz_core_bg.wasm', import.meta.url)
    )
  );
  const flight = new ProcedureFlight(procedure(), 3000, 110);
  try {
    const first: Instruments = flight.snapshot();
    assert.equal(first.controls.headingDeg, 60);
    assert.equal(first.guidance?.fix, 'LEESY');
    assert.equal(first.guidance.restriction, '≥1700 ft');
    flight.apply({ ...first.controls, lateral: 'NAV', windFromDeg: 160, windKt: 15 });
    let events = 0;
    for (let i = 0; i < 4000; i++) if (flight.step()) events++;
    const last: Instruments = flight.snapshot();
    assert.equal(events, 1);
    assert.equal(last.guidance, undefined);
    assert.deepEqual(last.passed, ['LEESY', 'DANDY', 'TORBY']);
    assert.equal(last.findings.length, 1);
    assert.equal(last.findings[0].fix, 'DANDY');
    assert.match(last.findings[0].message, /required 1300/);
    assert.equal(flight.step(), false);
    assert.deepEqual(flight.snapshot(), last);
  } finally {
    flight.free();
  }
});

test('the WASM boundary rejects missing input and invalid bugs without corrupting the flight', () => {
  const input = procedure();
  assert.throws(
    () => new ProcedureFlight({ ...input, waypoints: [] }, 3000, 110),
    /Missing waypoint/
  );
  assert.throws(
    () => new ProcedureFlight({ ...input, magVar: undefined }, 3000, 110),
    /Malformed procedure/
  );
  const flight = new ProcedureFlight(input, 3000, 110);
  try {
    const before: Instruments = flight.snapshot();
    assert.throws(() => flight.apply({ ...before.controls, headingDeg: NaN }), /Heading/);
    assert.deepEqual(flight.snapshot(), before);
  } finally {
    flight.free();
  }
});

test('fractional time survives pauses and rate changes, bounded after stalls', () => {
  let steps = 0;
  const playback = new Playback(() => {
    steps++;
    return false;
  });
  playback.command({ type: 'run' }, 0);
  playback.advance(33);
  playback.command({ type: 'pause' }, 75);
  playback.advance(1000);
  assert.equal(steps, 0);
  playback.command({ type: 'run' }, 2000);
  playback.command({ type: 'rate', rate: 0.5 }, 2015);
  playback.advance(2035);
  assert.equal(steps, 1);
  playback.command({ type: 'rate', rate: 2 }, 2035);
  playback.advance(7000);
  assert.equal(steps, 6);
  assert.throws(() => playback.command({ type: 'rate', rate: NaN }, 7000), /Unsupported/);
});

test('completion halts the current batch and later run commands', () => {
  let steps = 0;
  const playback = new Playback(() => ++steps === 3);
  playback.command({ type: 'rate', rate: 10 }, 0);
  playback.command({ type: 'run' }, 0);
  playback.advance(200);
  playback.command({ type: 'run' }, 400);
  playback.advance(600);
  assert.equal(steps, 3);
  assert.equal(playback.completed, true);
  assert.equal(playback.running, false);
});

test('reset discards superseded launches, and stale reads cannot undo pause or end', async () => {
  const update = initial();
  const old = Promise.withResolvers<Update>();
  const delayed = Promise.withResolvers<Update>();
  let created = 0;
  let disposed = 0;
  const session = new Session(() => ({
    start: () => (++created === 1 ? old.promise : Promise.resolve(update)),
    command: async (command) =>
      command.type === 'read' ? delayed.promise : { ...update, timeS: 2 },
    dispose: () => {
      disposed++;
    }
  }));
  session.start(procedure());
  session.start(procedure());
  await Promise.resolve();
  old.reject(new Error('late'));
  await Promise.resolve();
  assert.equal(session.read().update, update);
  session.send({ type: 'read' });
  session.send({ type: 'pause' });
  await Promise.resolve();
  delayed.resolve({ ...update, running: true });
  await delayed.promise;
  await Promise.resolve();
  assert.equal(session.read().update?.timeS, 2);
  assert.equal(session.read().update?.running, false);
  session.send({ type: 'end' });
  await Promise.resolve();
  assert.equal(disposed, 2);
  assert.equal(session.read().ended, true);
  assert.equal(session.read().update?.timeS, 2);
  session.clear();
  assert.deepEqual(session.read(), {});
});

test('worker crashes while paused and failed RPCs clear the aircraft and dispose the worker', async () => {
  const update = initial();
  let crash = () => {};
  let disposed = 0;
  const session = new Session((onError) => {
    crash = onError;
    return {
      start: async () => update,
      command: async () => {
        throw new Error('timeout');
      },
      dispose: () => {
        disposed++;
      }
    };
  });
  session.start(procedure());
  await Promise.resolve();
  crash();
  assert.equal(session.read().update, undefined);
  assert.match(session.read().error ?? '', /worker failed/);
  session.start(procedure());
  await Promise.resolve();
  session.send({ type: 'run' });
  await Promise.resolve();
  assert.equal(session.read().error, 'timeout');
  assert.equal(session.read().update, undefined);
  assert.equal(disposed, 2);
});

test('ATC deadlines, independent readbacks, vector compliance and recorded paths use simulation time', () => {
  const input = { ...procedure(), lesson: true };
  assert.throws(() => new ProcedureFlight(input, 3000, 110), /at or below 2000 ft.*VINGS/);
  const flight = new ProcedureFlight(input, 2000, 110);
  try {
    flight.acknowledge(0);
    const turn: Instruments = flight.snapshot();
    assert.match(turn.transmission?.message ?? '', /turn right heading zero eight zero/);
    assert.equal(turn.controls.headingDeg, 60);
    flight.apply({ ...turn.controls, headingDeg: 80 });
    for (let i = 0; i < 500; i++) flight.step();
    flight.apply({ ...turn.controls, lateral: 'NAV' });
    for (let i = 0; i < 6000 && !flight.step(); i++) {}
    const report = flight.report();
    assert.equal(report.complete, true);
    assert.equal(report.score, 98); // DANDY crossing at 2000 ft.
    assert.equal(report.procedure.length, 4);
    assert.ok(report.track.length > 100);
    assert.equal(report.log.length, 1);
  } finally {
    flight.free();
  }
});

test('sourced KTEB vertical guidance, missed clearance and terminating circuit through WASM', () => {
  const parsed = parseCIFP(
    readFileSync(new URL('./__fixtures__/kteb-r06-y-261224.txt', import.meta.url), 'utf8')
  );
  const missedLegs = parsed.approaches
    .get('KTEB')
    ?.find((a) => a.procedureId === 'R06-Y')?.missedLegs;
  assert.ok(missedLegs);
  assert.equal(missedLegs[0].thresholdElevationFt, 5);
  const input = { ...procedure(), missedLegs, flyMissed: true };
  const missing = new ProcedureFlight(input, 2000, aircraft.approachKias);
  try {
    assert.throws(() => missing.apply({ ...missing.snapshot().controls, vertical: 'GP' }), /TCH/);
  } finally {
    missing.free();
  }
  const flight = new ProcedureFlight(
    { ...input, tchFt: 53, lesson: true },
    2000,
    aircraft.approachKias
  );
  try {
    assert.throws(() => flight.toga(), /MAP/);
    const initial = flight.snapshot().controls;
    flight.acknowledge(0);
    flight.apply({ ...initial, headingDeg: 80 });
    for (let i = 0; i < 500; i++) flight.step();
    flight.apply({ ...initial, lateral: 'NAV', vertical: 'GP' });
    let entered = false;
    for (let i = 0; i < 30000; i++) {
      if (flight.step()) break;
      if (i % 10 !== 0) continue;
      const state: Instruments = flight.snapshot();
      if (state.waitingToga) {
        assert.equal(state.passed.at(-1), 'RW06');
        assert.ok(Math.abs(state.altitudeFt - 58) < 20);
        flight.acknowledge(state.messageId);
        flight.toga();
        assert.equal(flight.snapshot().controls.speedKt, 74);
      }
      if (state.guidance?.kind === 'HM') entered = true;
    }
    const report = flight.report();
    assert.ok(entered);
    assert.equal(report.complete, true);
    assert.equal(report.score, 100);
    assert.ok(report.procedure.length > 70);
    assert.deepEqual(flight.snapshot().passed.slice(-3), ['TEBLE', 'UBUCK', 'UBUCK']);
  } finally {
    flight.free();
  }
});

test('plate overlays invert a skewed plan viewport and reject singular georeferences', () => {
  const controlPoints = [
    { u: 0, v: 0, lat: 40, lon: -75 },
    { u: 1, v: 0, lat: 40, lon: -74 },
    { u: 1, v: 1, lat: 41.1, lon: -74.1 },
    { u: 0, v: 1, lat: 41, lon: -75 }
  ];
  const map = plateProjection(
    { mediaBox: [10, 20, 310, 520], bbox: [20, 120, 220, 420], controlPoints },
    40,
    -75
  );
  const { x, z } = latLonToLocal(40.525, -74.525, 40, -75);
  const [u, v] = map.project(x, z);
  assert.ok(Math.abs(u - 110) < 1e-6 && Math.abs(v - 250) < 1e-6);
  assert.throws(
    () =>
      plateProjection(
        {
          mediaBox: [0, 0, 300, 500],
          bbox: [10, 10, 200, 200],
          controlPoints: controlPoints.map((p) => ({ ...p, lat: 40 }))
        },
        40,
        -75
      ),
    /Degenerate/
  );
});

function ktebIls() {
  const raw = readFileSync(
    new URL('./__fixtures__/kteb-i06-z-261224.txt', import.meta.url),
    'utf8'
  );
  const approach = parseCIFP(raw)
    .approaches.get('KTEB')
    ?.find((a) => a.procedureId === 'I06-Z');
  assert.ok(approach);
  const { finalLegs, missedLegs } = approach;
  assert.deepEqual(
    missedLegs
      .slice(1)
      .map((l) => [l.pathTerminator, l.waypointName, l.altitudeConstraint, l.altitude]),
    [
      ['CA', '', '+', 1000],
      ['DF', 'TEBLE', '-', 2000],
      ['TF', 'UBUCK', '+', 3000],
      ['HM', 'UBUCK', '+', 3000]
    ]
  );
  // Same airport, fixes and runway as the R06-Y fixture for this cycle.
  return {
    ...procedure(),
    station: approach.station,
    approachType: 'ILS',
    procedureId: 'I06-Z',
    minima: ['S-ILS 6'],
    finalLegs,
    missedLegs,
    flyMissed: true,
    lesson: true,
    tchFt: 53
  };
}

test('KTEB I06-Z flies and grades the TEBLE ceiling before climbing to UBUCK', () => {
  const input = ktebIls();
  for (const bust of [false, true]) {
    const flight = new ProcedureFlight(input, 2000, aircraft.approachKias);
    try {
      const initial = flight.snapshot().controls;
      flight.acknowledge(0);
      flight.apply({ ...initial, headingDeg: 80 });
      for (let i = 0; i < 500; i++) flight.step();
      flight.apply({ ...initial, lateral: 'LOC', vertical: 'GS' });
      const targets = new Map();
      for (let i = 0; i < 30000 && !flight.step(); i++) {
        if (i % 10 !== 0) continue;
        const state: Instruments = flight.snapshot();
        if (state.waitingToga) {
          assert.match(state.transmission?.hint ?? '', /1000 ft.*TEBLE ≤2000 ft.*UBUCK ≥3000 ft/);
          flight.acknowledge(state.messageId);
          flight.toga();
        }
        const kind = state.guidance?.kind;
        if (!state.missed || !kind || targets.has(kind)) continue;
        targets.set(kind, [state.controls.assignedFt, state.controls.altitudeFt]);
        if (kind === 'DF' && bust) flight.apply({ ...state.controls, altitudeFt: 2200 });
      }
      assert.deepEqual(
        [...targets],
        [
          ['CA', [1000, 1000]],
          ['DF', [2000, 2000]],
          ['TF', [3000, 3000]],
          ['HM', [3000, 3000]]
        ]
      );
      const report: Report = flight.report();
      assert.ok(report.complete);
      assert.deepEqual(
        report.missedCrossings.map((c) => [c.kind, c.restriction, c.altitudeFt, c.met]),
        [
          ['CA', '≥1000 ft', 1000, true],
          ['DF', '≤2000 ft', bust ? 2200 : 2000, !bust],
          ['TF', '≥3000 ft', 3000, true],
          ['HM', '≥3000 ft', 3000, true]
        ]
      );
      assert.equal(report.altitude, bust ? 8 : 10);
      const end: Instruments = flight.snapshot();
      assert.equal(
        end.findings.some((f) => f.fix === 'TEBLE' && f.message.includes('required ≤2000 ft')),
        bust
      );
      if (!bust) assert.equal(report.score, 100);
    } finally {
      flight.free();
    }
  }
});

function cockpitUpdate(flight: ProcedureFlight): Update {
  const raw: Instruments & { pose: number[] } = flight.snapshot();
  return { ...raw, pose: new Float64Array(raw.pose), running: false, rate: 1 };
}

function face(flight: ProcedureFlight) {
  return renderToStaticMarkup(
    createElement(Autopilot, { flight: cockpitUpdate(flight), session: new Session() })
  );
}

function glass(flight: ProcedureFlight) {
  return renderToStaticMarkup(
    createElement(Glass, { f: cockpitUpdate(flight), session: new Session() })
  );
}

test('G5 follows the GFC director, IAS bug and true airspeed from the shipped worker model', () => {
  const flight = new ProcedureFlight(procedure(), 3000, 110);
  try {
    flight.install('Gfc500', 'RNAV');
    const f = cockpitUpdate(flight);
    assert.equal(displayData(f).gs, f.tasKt);
    assert.match(glass(flight), /Coupled flight director/);
    flight.control('IAS');
    flight.control('Up');
    const markup = glass(flight);
    assert.match(markup, />IAS 109</);
    assert.match(markup, />109</);
    assert.match(markup, />ALTS</);
    flight.control('AP');
    flight.control({ TurnHeading: 20 });
    assert.match(glass(flight), /rotate\([1-9][^)]*\)" aria-label="Hand flight director"/);
    flight.control({ TurnHeading: -40 });
    assert.match(glass(flight), /rotate\(-[1-9][^)]*\)" aria-label="Hand flight director"/);
    flight.control('FD');
    assert.doesNotMatch(glass(flight), /flight director|>IAS 109</);
  } finally {
    flight.free();
  }
});

test('KAP panel keys and rotary events cross the shipped WASM boundary', () => {
  const flight = new ProcedureFlight(procedure(), 3000, 110);
  try {
    flight.install('Kap140', 'RNAV');
    const g5 = glass(flight);
    assert.match(g5, />AP</);
    assert.doesNotMatch(g5, /flight director/);
    const markup = face(flight);
    for (const label of ['AP', 'HDG', 'NAV', 'APR', 'REV', 'ALT', 'UP', 'DN', 'ARM', 'BARO'])
      assert.ok(markup.includes('>' + label + '<'));
    assert.doesNotMatch(markup, />IAS<|>VS<|>VNAV</);
    assert.match(markup, /Power · KIAS/);
    flight.control('BARO');
    flight.control({ TurnAltitude: 1 });
    assert.match(face(flight), /29.93/);
    flight.control('Units');
    assert.match(face(flight), /HPA/);
    for (let i = 0; i < 31; i++) flight.step();
    flight.control({ TurnAltitude: -5 });
    flight.control('ALT');
    flight.control('Down');
    flight.control({ Power: 115 });
    const snapshot: Instruments = flight.snapshot();
    assert.equal(snapshot.controls.altitudeFt, 2500);
    assert.equal(snapshot.controls.speedKt, 115);
    assert.equal(snapshot.controls.vsFpm, -100);
    assert.match(face(flight), /ALT ARM/);
    assert.throws(() => flight.control('IAS'), /Unsupported/);
    assert.throws(() => flight.control({ Power: snapshot.maxKias + 1 }), /Airspeed/);
    assert.throws(() => flight.control({ Power: aircraft.minKias - 1 }), /Airspeed/);
    assert.deepEqual(flight.snapshot(), snapshot);
  } finally {
    flight.free();
  }
});

test('GFC controller has two sync knobs, independent FD, IAS, wheel and level recovery', () => {
  const flight = new ProcedureFlight(procedure(), 3000, 110);
  try {
    flight.install('Gfc500', 'RNAV');
    const markup = face(flight);
    for (const label of [
      'AP',
      'FD',
      'YD',
      'HDG',
      'TRK',
      'NAV',
      'APR',
      'ALT',
      'VS',
      'IAS',
      'VNAV',
      'LVL',
      'DN',
      'UP'
    ])
      assert.ok(markup.includes('>' + label + '<'));
    assert.doesNotMatch(markup, />REV<|>BARO</);
    flight.control({ TurnHeading: 20 });
    flight.control({ TurnAltitude: 5 });
    flight.control('IAS');
    flight.control('Up');
    assert.match(face(flight), /109 KT/);
    flight.control('SyncHeading');
    flight.control('SyncAltitude');
    flight.control('AP');
    flight.control('YD');
    const snapshot: Instruments = flight.snapshot();
    assert.equal(snapshot.controls.headingDeg, 60);
    assert.equal(snapshot.controls.altitudeFt, 3000);
    assert.equal(snapshot.panel?.fd, true);
    assert.equal(snapshot.panel?.ap, false);
    assert.equal(snapshot.panel?.yd, true);
    assert.ok(snapshot.director);
    flight.control('LVL');
    const level: Instruments = flight.snapshot();
    assert.equal(level.controls.vertical, 'LVL');
    assert.equal(level.controls.lateral, 'LVL');
    assert.equal(level.panel?.ap, true);
    assert.equal(level.panel?.altArmed, false);
  } finally {
    flight.free();
  }
});

for (const unit of ['Kap140', 'Gfc500'] as const) {
  test(`${unit} captures each KTEB missed preselect and grades a pilot override at TEBLE`, () => {
    for (const bust of [false, true]) {
      const flight = new ProcedureFlight(ktebIls(), 2000, aircraft.approachKias);
      try {
        flight.install(unit, 'ILS');
        const modes = new Map<string, Set<string>>();
        let descendedAtLeesy = false;
        for (let i = 0; i < 30000; i++) {
          if (i % 10 === 0) {
            const s: Instruments = flight.snapshot();
            if (s.transmission?.acknowledgedS === undefined) flight.acknowledge(s.messageId);
            if (i === 0) flight.control({ Heading: 80 });
            if (i === 100) {
              flight.control('APR');
              if (unit === 'Gfc500') {
                flight.control({ Altitude: 1300 });
                flight.control('VNAV');
              }
            }
            if (unit === 'Kap140') {
              if (i === 800) {
                for (const event of [{ Altitude: 1700 }, 'ALT', 'Down', 'Down'])
                  flight.control(event);
              }
              if (!descendedAtLeesy && s.passed.includes('LEESY')) {
                descendedAtLeesy = true;
                for (const event of [{ Altitude: 1300 }, 'ALT', 'Down', 'Down'])
                  flight.control(event);
              }
            }
            if (s.waitingToga) flight.toga();
            if (s.missed) {
              const kind = s.guidance!.kind;
              const c = s.controls;
              assert.equal(s.panel?.coupled, 'NAV');
              if (!modes.has(kind)) {
                modes.set(kind, new Set());
                assert.equal(c.altitudeFt, c.assignedFt);
                if (kind === 'DF' && bust) flight.control({ Altitude: 2200 });
              }
              modes.get(kind)!.add(c.vertical);
              assert.equal(s.panel?.altArmed, c.vertical === 'VS' || c.vertical === 'IAS');
              if (c.vertical === 'IAS') {
                assert.equal(s.panel?.ias, s.altitudeFt <= 500 ? 74 : 73);
                assert.equal(c.speedKt, s.maxKias);
              }
            }
          }
          if (flight.step()) break;
        }
        const capture = unit === 'Kap140' ? ['VS', 'ALT'] : ['IAS', 'ALTS', 'ALT'];
        for (const kind of ['CA', 'DF', 'TF']) assert.deepEqual([...modes.get(kind)!], capture);
        assert.deepEqual([...modes.get('HM')!], ['ALT']);
        const report: Report = flight.report();
        assert.ok(report.complete);
        const teble = bust ? 2200 : 2000;
        assert.deepEqual(
          report.missedCrossings.map((c) => [
            c.kind,
            c.assignedFt,
            c.selectedFt,
            c.altitudeFt,
            c.met
          ]),
          [
            ['CA', 1000, 1000, 1000, true],
            ['DF', 2000, teble, teble, !bust],
            ['TF', 3000, 3000, 3000, true],
            ['HM', 3000, 3000, 3000, true]
          ]
        );
        assert.equal(report.altitude, bust ? 8 : 10);
        assert.ok(report.missedCrossings.every((c) => c.performanceLimited === false));
        assert.equal(report.log.at(-1)?.violation, bust);
        const end: Instruments = flight.snapshot();
        assert.equal(
          end.findings.some((f) => f.fix === 'TEBLE' && f.message.includes('required ≤2000 ft')),
          bust
        );
        if (!bust) assert.deepEqual(end.findings, []);
      } finally {
        flight.free();
      }
    }
  });
}

test('KCDW LOC 22 from CIFP through both HSIs and Kollsman window', () => {
  const raw = readFileSync(new URL('./__fixtures__/kcdw-l22-261224.txt', import.meta.url), 'utf8');
  const parsed = parseCIFP(raw);
  const airport = parsed.airports.get('KCDW')!;
  const a = parsed.approaches.get('KCDW')![0];
  assert.equal(a.station?.ident, 'ICDW');
  assert.equal(a.station.course, 222.6);
  assert.equal(a.station.widthDeg, 6);
  assert.equal(a.missedLegs[0].thresholdElevationFt, 172);
  assert.equal(a.missedLegs[0].verticalAngleDeg, 3.1);
  assert.throws(() => parseCIFP(raw.replace('0600   W0130', '0X00   W0130')), /localizer/);
  const input = {
    ...a,
    approachType: a.type,
    lesson: true,
    transition: a.transitions.get('APART'),
    refLat: airport.lat,
    refLon: airport.lon,
    magVar: airport.magVar,
    waypoints: [...parsed.waypoints.values()]
  };
  assert.equal(input.transition?.[0].entryMinimumFt, 3000);
  assert.throws(() => new ProcedureFlight(input, 2400, 100), /Start at or above 3000/);
  const f = new ProcedureFlight(input, 3000, 100);
  try {
    f.install('Kap140', 'LOC');
    f.acknowledge(0);
    f.control({ Course: 223 });
    f.control({ Altitude: 2400 });
    for (let i = 0; i < 1110; i++) {
      if (i === 640) f.control({ Heading: 176 });
      f.step();
    }
    const u = cockpitUpdate(f);
    assert.equal(u.guidance?.fix, 'DOWDY');
    assert.equal(u.needle?.flag, 'Outside LOC coverage');
    assert.equal(u.needle?.rangeNm?.toFixed(1), '12.6');
    assert.equal(displayData(u).cdi, undefined);
    assert.equal(u.gsError, undefined);
    assert.equal(u.deviationFt, undefined);
    assert.match(glass(f), />FLAG</);
    assert.doesNotMatch(glass(f), /NO GS|NO GP/);
    const markup = renderToStaticMarkup(createElement(SixPack, { f: u }));
    assert.match(markup, />NAV</);
    assert.match(markup, />29.92</);
    assert.doesNotMatch(markup, /STD/);
    assert.ok(markup.indexOf('Altimeter setting') > markup.indexOf('>FEET<'));
    f.control('ToggleSource');
    const gps = cockpitUpdate(f);
    assert.equal(displayData(gps).cdi, gps.guidance?.xtkNm);
    assert.equal(gps.needle?.phase, 'TERM');
    assert.equal(gps.needle?.scale, 1);
  } finally {
    f.free();
  }
});

test('missing radio metadata cannot arm a synthetic localizer', () => {
  const f = new ProcedureFlight({ ...ktebIls(), station: undefined }, 2000, 70);
  try {
    assert.throws(() => f.install('Kap140', 'ILS'), /station data/);
  } finally {
    f.free();
  }
});

test('worker keeps the loaded route behind VLOC, applies OBS course and rejects unavailable GPS', async () => {
  const input = procedure();
  const worker = new FlightWorker();
  const controller = { unit: 'Kap140', approach: 'RNAV' } as const;
  await assert.rejects(
    worker.start({ ...input, controller, gpsInstalled: false }),
    /GPS NAV is required/
  );
  const first = await worker.start({ ...input, controller });
  assert.equal(first.gps?.fix, 'LEESY');
  assert.equal(first.gps?.fromFix, 'VINGS');
  assert.deepEqual(first.gps?.needle, first.needle);
  assert.ok(Math.abs((first.gps.distanceNm! * 3600) / first.tasKt - first.gps.eteS!) < 0.001);
  assert.equal(worker.command({ type: 'control', action: 'NAV' }).panel?.coupled, 'NAV');
  const vloc = worker.command({ type: 'control', action: 'ToggleSource' });
  assert.equal(vloc.panel?.coupled, undefined);
  assert.equal(vloc.needle?.flag, 'Station unavailable');
  assert.deepEqual(vloc.gps?.needle, first.gps.needle);
  assert.match(worker.command({ type: 'control', action: 'OBS' }).inputError!, /requires GPS/);
  worker.command({ type: 'control', action: 'ToggleSource' });
  assert.equal(worker.command({ type: 'control', action: 'OBS' }).gps?.obs, true);
  const obs = worker.command({ type: 'control', action: { Course: 85 } });
  assert.equal(obs.needle?.courseDeg, 85);
  assert.equal(obs.gps?.fix, first.gps.fix);
  assert.equal(obs.inputError, undefined);
  assert.deepEqual(worker.command({ type: 'control', action: 'OBS' }).needle, first.needle);
  worker.command({ type: 'end' });
  const conventional = new FlightWorker();
  const radio = await conventional.start({
    ...ktebIls(),
    altitudeFt: 2000,
    controller: { ...controller, approach: 'ILS' },
    gpsInstalled: false,
    flyMissed: false
  });
  assert.equal(radio.gps, undefined);
  assert.equal(radio.panel?.source, 'LOC');
  assert.match(
    conventional.command({ type: 'control', action: 'ToggleSource' }).inputError!,
    /not installed/
  );
  conventional.command({ type: 'end' });
});

test('KTEB worker tracks the extended FAF course, captures GP and requires SUSP release', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const worker = new FlightWorker();
  const parsed = parseCIFP(
    readFileSync(new URL('./__fixtures__/kteb-r06-y-261224.txt', import.meta.url), 'utf8')
  );
  const missedLegs = parsed.approaches
    .get('KTEB')!
    .find((a) => a.procedureId === 'R06-Y')!.missedLegs;
  const start = await worker.start({
    ...procedure(),
    missedLegs,
    lesson: true,
    flyMissed: true,
    tchFt: 53,
    altitudeFt: 2000,
    speedKt: 70,
    controller: { unit: 'Gfc500', approach: 'RNAV' }
  });
  assert.equal(start.gps?.fromFix, 'VTF');
  assert.equal(start.gps?.fix, 'TORBY');
  assert.equal(start.gps?.canObs, false);
  assert.match(worker.command({ type: 'control', action: 'Unsuspend' }).inputError!, /MAP/);
  worker.command({ type: 'ack', index: 0 });
  for (const action of [{ Heading: 80 }, { Altitude: 1300 }, 'APR', 'VNAV'] as const)
    worker.command({ type: 'control', action });
  worker.command({ type: 'rate', rate: 60 });
  worker.command({ type: 'run' });
  try {
    let captured = false;
    for (let i = 0; i < 60; i++) {
      now += 250;
      const state = worker.command({ type: 'read' });
      if (state.gps?.suspended) break;
      if (state.gps?.fix === 'RW06' && state.controls.vertical === 'GP') {
        captured = true;
        assert.equal(state.gps.approach, 'LPV');
        assert.equal(state.gps.mode, 'APR');
        assert.ok(Math.abs(state.deviationFt!) < 1);
        assert.equal(state.gps.gpDeviationFt, state.deviationFt);
      }
    }
    assert.ok(captured);
    const map = worker.command({ type: 'pause' });
    assert.equal(map.gps?.suspended, true);
    assert.equal(map.gps?.fix, 'RW06');
    assert.equal(map.needle?.from, true);
    assert.equal(map.deviationFt, undefined);
    const climb = worker.command({ type: 'control', action: 'Unsuspend' });
    assert.equal(climb.gps?.suspended, false);
    assert.equal(climb.gps?.mode, 'MAPR');
    assert.equal(climb.guidance?.kind, 'CA');
    assert.equal(climb.panel?.coupled, 'NAV');
    assert.equal(climb.controls.assignedFt, 1000);
  } finally {
    worker.command({ type: 'end' });
  }
});
