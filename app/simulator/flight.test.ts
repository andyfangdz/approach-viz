import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseCIFP } from '@/lib/cifp/parser';
import {
  initSync,
  ProcedureFlight
} from '../../packages/approach-viz-core-wasm/approach_viz_core.js';
import aircraft from '@/crates/approach-viz-core/src/simulator/aircraft.json';
import { airAngle, speeds } from './instruments/scales';
import { Playback, type Start, type Update, type Instruments, type Report } from './flight';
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
  const flight = new ProcedureFlight({ ...procedure(), lesson: true }, 3000, 110);
  try {
    flight.acknowledge(0);
    for (let i = 0; i < 250; i++) flight.step();
    const turn: Instruments = flight.snapshot();
    assert.match(turn.transmission?.message ?? '', /080/);
    assert.equal(turn.controls.headingDeg, 60);
    flight.acknowledge(1);
    flight.apply({ ...turn.controls, headingDeg: 80 });
    for (let i = 0; i < 250; i++) flight.step();
    flight.acknowledge(2);
    flight.apply({ ...turn.controls, lateral: 'NAV' });
    for (let i = 0; i < 6000 && !flight.step(); i++) {}
    const report = flight.report();
    assert.equal(report.complete, true);
    assert.equal(report.score, 98); // DANDY crossing at 3000 ft.
    assert.equal(report.procedure.length, 4);
    assert.ok(report.track.length > 100);
    assert.equal(report.log.length, 3);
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
    assert.throws(() => missing.apply({ ...missing.snapshot().controls, vertical: 'GS' }), /TCH/);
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
    for (let i = 0; i < 250; i++) flight.step();
    flight.acknowledge(1);
    flight.apply({ ...initial, headingDeg: 80 });
    for (let i = 0; i < 250; i++) flight.step();
    flight.acknowledge(2);
    flight.apply({ ...initial, lateral: 'NAV', vertical: 'GS' });
    let entered = false;
    for (let i = 0; i < 30000; i++) {
      if (flight.step()) break;
      if (i % 10 !== 0) continue;
      const state: Instruments = flight.snapshot();
      if (state.waitingToga) {
        assert.equal(state.passed.at(-1), 'RW06');
        assert.ok(Math.abs(state.altitudeFt - 58) < 20);
        flight.acknowledge(3);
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

test('KTEB I06-Z flies and grades the TEBLE ceiling before climbing to UBUCK', () => {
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
  const input = { ...procedure(), finalLegs, missedLegs, flyMissed: true, lesson: true, tchFt: 53 };
  for (const bust of [false, true]) {
    const flight = new ProcedureFlight(input, 2000, aircraft.approachKias);
    try {
      const initial = flight.snapshot().controls;
      flight.acknowledge(0);
      for (let i = 0; i < 250; i++) flight.step();
      flight.acknowledge(1);
      flight.apply({ ...initial, headingDeg: 80 });
      for (let i = 0; i < 250; i++) flight.step();
      flight.acknowledge(2);
      flight.apply({ ...initial, lateral: 'LOC', vertical: 'GS' });
      const targets = new Map();
      for (let i = 0; i < 30000 && !flight.step(); i++) {
        if (i % 10 !== 0) continue;
        const state: Instruments = flight.snapshot();
        if (state.waitingToga) {
          assert.match(
            state.transmission?.message ?? '',
            /1000 ft.*TEBLE ≤2000 ft.*UBUCK ≥3000 ft/
          );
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
