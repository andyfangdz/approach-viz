// Exercise actual shipped guidance, including the MAP gate, through a full circuit.
import { ProcedureFlight, initSync } from '../packages/approach-viz-core-wasm/approach_viz_core.js';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
initSync({ module: readFileSync('public/approach_viz_core_bg.wasm') });
const db = new Database('data/approach-viz.sqlite', { readonly: true });
const points = new Map(
  db
    .prepare('select * from waypoints')
    .all()
    .map((x) => [x.id, x])
);
const rejected = {},
  unavailable = {};
const filters = process.argv.slice(2);
const increment = (obj, key) => {
  obj[key] = (obj[key] ?? 0) + 1;
};
const stepped = {
  total: 0,
  verticalVerified: 0,
  verticalSteps: 0,
  invalid: [],
  completed: 0,
  crossingsGraded: 0,
  allMet: 0,
  violations: 0,
  rejected: {}
};

// Independent check against the SQLite fields, including repeated hold fixes.
// A correct grade can be a failure if a short leg runs out of climb time.
function verifyCrossings(id, expected, crossings, end, toga) {
  let previous = toga;
  assert.equal(crossings.length, expected.length, id);
  let misses = 0;
  for (const [i, leg] of expected.entries()) {
    const c = crossings[i];
    const where = id + ' sequence ' + leg.sequence;
    assert.equal(c.kind, leg.pathTerminator, where);
    assert.equal(c.index, end.passed.length - leg.fromEnd, where);
    assert.equal(c.assignedFt, leg.target, where);
    assert.equal(c.selectedFt, leg.target, where);
    // Check motion as well as the bug. At 1,200 ft/min a short leg may
    // legitimately end before capture, but the aircraft must still climb.
    const travel = (c.timeS - previous.timeS) * (1200 / 60);
    assert.ok(travel > 0, where);
    const delta = leg.target - previous.altitudeFt;
    const altitude = previous.altitudeFt + Math.sign(delta) * Math.min(Math.abs(delta), travel);
    assert.ok(Math.abs(c.altitudeFt - altitude) < 0.01, where);
    previous = c;
    const low = leg.altitudeConstraint === '-' ? -Infinity : (leg.altitudeLower ?? leg.altitude);
    const high = leg.altitudeConstraint === '+' ? Infinity : leg.altitude;
    assert.equal(c.met, c.altitudeFt >= low - 100 && c.altitudeFt <= high + 100, where);
    if (!c.met) misses++;
  }
  const findings = end.findings.filter(
    (f) => f.timeS > toga.timeS && f.message.startsWith('Crossed at ')
  );
  assert.equal(findings.length, misses, id);
  if (filters.length) console.table(crossings);
  if (!misses) stepped.allMet++;
  stepped.violations += misses;
  stepped.crossingsGraded += crossings.length;
  stepped.completed++;
}

let total = 0,
  completed = 0,
  guided = 0;
for (const r of db
  .prepare(
    "select airport_id,procedure_id,data_json,lat,lon,mag_var from approaches join airports on airports.id=airport_id where source='cifp'"
  )
  .iterate()) {
  const id = r.airport_id + '/' + r.procedure_id;
  if (filters.length && !filters.includes(id)) continue;
  total++;
  const { finalLegs, missedLegs, tchFt } = JSON.parse(r.data_json);
  const ids = new Set(
    [...finalLegs, ...missedLegs]
      .flatMap((l) => [l.waypointId, l.rfCenterWaypointId])
      .filter(Boolean)
      .flatMap((key) => [key, key.split('_').at(-1)])
  );
  const input = {
    refLat: r.lat,
    refLon: r.lon,
    magVar: r.mag_var,
    finalLegs,
    missedLegs,
    tchFt,
    flyMissed: true,
    waypoints: [...ids].map((key) => points.get(key)).filter(Boolean)
  };
  // The first missed record is the final crossing (MAP), not a climb step.
  const restrictions = missedLegs.flatMap((leg, index) =>
    !leg.isMap && leg.altitude != null ? [{ ...leg, fromEnd: missedLegs.length - index }] : []
  );
  const isStepped =
    new Set(
      restrictions.map((l) => JSON.stringify([l.altitudeConstraint, l.altitude, l.altitudeLower]))
    ).size > 1;
  let invalid = false;
  if (isStepped) {
    stepped.total++;
    // Exercise the same Rust vertical model even when lateral conversion
    // will reject the route. No fake waypoints or replacement holds.
    try {
      const profile = ProcedureFlight.missedClimb(input);
      assert.equal(profile.length, restrictions.length, id);
      let prior = missedLegs[0].altitude;
      for (const [i, leg] of restrictions.entries()) {
        const step = profile[i];
        leg.target = leg.altitudeConstraint === '+' ? Math.max(prior, leg.altitude) : leg.altitude;
        assert.equal(step.sequence, leg.sequence, id);
        assert.equal(step.altitudeFt, leg.target, id);
        assert.equal(step.met, true, id);
        prior = leg.target;
      }
      stepped.verticalVerified++;
      stepped.verticalSteps += profile.length;
    } catch (error) {
      if (!String(error).startsWith('Cannot fly missed climb:')) throw error;
      stepped.invalid.push(id + ' ' + String(error));
      invalid = true;
    }
  }
  let flight;
  try {
    flight = new ProcedureFlight(input, finalLegs[0]?.altitude ?? 3000, 110);
  } catch (error) {
    const reason = String(error)
      .replace(/^Cannot fly procedure: /, '')
      .split(' at ')[0]
      .replace(/^Missing waypoint .*/, 'Missing waypoint');
    if (!String(error).startsWith('Cannot fly procedure:')) throw error;
    increment(rejected, reason);
    if (isStepped) increment(stepped.rejected, reason);
    if (filters.length) console.log(id, String(error));
    continue;
  }
  try {
    assert.ok(!invalid, id + ' accepted an invalid missed climb');
    const { controls, gsError } = flight.snapshot();
    if (filters.length) console.log(id, gsError ?? 'GS');
    flight.apply({
      ...controls,
      lateral: 'NAV',
      vertical: gsError ? 'ALT' : 'GS',
      altitudeFt: gsError ? (missedLegs[0].altitude ?? controls.altitudeFt) : controls.altitudeFt
    });
    let done = false;
    let toga;
    for (let i = 0; i < 72000; i++) {
      if (flight.step()) {
        done = true;
        break;
      }
      if (i % 50 === 0 && flight.waitingToga) {
        toga = flight.snapshot();
        flight.toga();
      }
    }
    const end = flight.snapshot();
    if (filters.length)
      console.log(id, end.timeS, end.passed, end.guidance, end.findings.slice(0, 6));
    if (!done) {
      console.warn('Timed out', id, end.guidance.kind);
      increment(rejected, 'Timeout on ' + end.guidance.kind);
      if (isStepped) increment(stepped.rejected, 'Timeout on ' + end.guidance.kind);
      process.exitCode = 1;
      continue;
    }
    if (isStepped) {
      assert.ok(toga !== undefined && end.missed, id);
      verifyCrossings(id, restrictions, flight.report().missedCrossings, end, toga);
    }
    completed++;
    if (!gsError) guided++;
    else increment(unavailable, gsError);
  } finally {
    flight.free();
  }
}
console.log({ total, completed, guided, rejected, unavailable, stepped });
db.close();
