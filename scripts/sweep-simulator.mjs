// Exercise actual shipped guidance, including the MAP gate, through a full circuit.
import { ProcedureFlight, initSync } from '../packages/approach-viz-core-wasm/approach_viz_core.js';
import aircraft from '../crates/approach-viz-core/src/simulator/aircraft.json' with { type: 'json' };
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
// Keep the original headless test condition for comparisons. It supplies
// no published entry restriction and is never passed to a cockpit lesson.
const testAltitudeFt = 3000;
const missingEntryAltitude = [];
const filters = process.argv.slice(2);
const increment = (obj, key) => {
  obj[key] = (obj[key] ?? 0) + 1;
};
const missed = { crossingsGraded: 0, pilotAttributable: 0, performanceLimited: 0 };
const stepped = {
  total: 0,
  verticalVerified: 0,
  verticalSteps: 0,
  invalid: [],
  aboveTable: [],
  completed: 0,
  ...missed,
  allMet: 0,
  rejected: {}
};

// Independent check against the SQLite fields, including repeated hold fixes.
// A correct grade can be a failure if a short leg runs out of climb time.
function verifyCrossings(id, expected, crossings, end, toga, isStepped) {
  let previous = toga;
  let altitude = toga.altitudeFt;
  let pilot = 0,
    limited = 0;
  for (const [i, leg] of expected.entries()) {
    const c = crossings[i];
    const where = id + ' sequence ' + leg.sequence;
    assert.equal(c.kind, leg.pathTerminator, where);
    assert.equal(c.index, end.passed.length - leg.fromEnd, where);
    if (isStepped) assert.equal(c.assignedFt, leg.target, where);
    assert.equal(c.selectedFt, c.assignedFt, where);
    const target = c.assignedFt;
    // Keep integrating from TOGA through the assignments, independently of
    // measured intermediate crossings. Allow one foot for speed changes.
    const ticks = Math.round((c.timeS - previous.timeS) * 10);
    assert.ok(ticks > 0, where);
    for (let j = 0; j < ticks && altitude !== target; j++) {
      if (altitude > target) {
        altitude = Math.max(target, altitude - aircraft.maxDescentFpm / 600);
        continue;
      }
      const level = Math.max(0, altitude / 1000);
      const i = Math.floor(level);
      const rate =
        aircraft.climb[i][1] + (level - i) * (aircraft.climb[i + 1][1] - aircraft.climb[i][1]);
      altitude = Math.min(target, altitude + rate / 600);
    }
    assert.ok(
      Math.abs(c.altitudeFt - altitude) < 1,
      where + ' expected ' + altitude + ' got ' + c.altitudeFt
    );
    previous = c;
    const low = leg.altitudeConstraint === '-' ? -Infinity : (leg.altitudeLower ?? leg.altitude);
    const high = leg.altitudeConstraint === '+' ? Infinity : leg.altitude;
    assert.equal(c.met, c.altitudeFt >= low - 100 && c.altitudeFt <= high + 100, where);
    assert.equal(c.performanceLimited, c.altitudeFt < low - 100 && altitude < low - 100, where);
    if (c.performanceLimited) limited++;
    else if (!c.met) pilot++;
  }
  const findings = end.findings.filter(
    (f) => f.timeS > toga.timeS && f.message.startsWith('Crossed at ')
  );
  assert.equal(findings.length, pilot, id);
  if (filters.length) console.table(crossings);
  for (const counts of isStepped ? [missed, stepped] : [missed]) {
    counts.pilotAttributable += pilot;
    counts.performanceLimited += limited;
    counts.crossingsGraded += crossings.length;
  }
  if (isStepped) {
    if (!pilot && !limited) stepped.allMet++;
    stepped.completed++;
  }
}

let total = 0,
  completed = 0,
  guided = 0,
  gs = 0,
  gp = 0,
  advisoryGp = 0;
for (const r of db
  .prepare(
    "select airport_id,procedure_id,data_json,lat,lon,mag_var from approaches join airports on airports.id=airport_id where source='cifp'"
  )
  .iterate()) {
  const id = r.airport_id + '/' + r.procedure_id;
  if (filters.length && !filters.includes(id)) continue;
  total++;
  const { finalLegs, missedLegs, tchFt, type, minima, station, procedureId } = JSON.parse(
    r.data_json
  );
  const ids = new Set(
    [...finalLegs, ...missedLegs]
      .flatMap((l) => [l.waypointId, l.rfCenterWaypointId])
      .filter(Boolean)
      .flatMap((key) => [key, key.split('_').at(-1)])
  );
  const input = {
    approachType: type,
    minima: minima ?? [],
    station,
    procedureId,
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
      if (String(error).includes('Above aircraft performance table')) stepped.aboveTable.push(id);
      else stepped.invalid.push(id + ' ' + String(error));
      invalid = true;
    }
  }
  let flight;
  try {
    const entry = finalLegs[0];
    if (entry && entry.altitude == null) missingEntryAltitude.push(id);
    flight = new ProcedureFlight(input, entry?.altitude ?? testAltitudeFt, aircraft.approachKias);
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
    const { controls, gsError, service, profileValid } = flight.snapshot();
    // A profile is a headless trajectory reference even where no GS or GP exists.
    const vertical = !profileValid ? 'ALT' : !service ? 'PROFILE' : service === 'GS' ? 'GS' : 'GP';
    if (filters.length) console.log(id, gsError ?? service ?? 'Lateral only');
    flight.apply({
      ...controls,
      lateral: 'NAV',
      vertical,
      altitudeFt:
        vertical === 'ALT' ? (missedLegs[0].altitude ?? controls.altitudeFt) : controls.altitudeFt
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
    assert.ok(toga !== undefined && end.missed, id);
    const crossings = flight.report().missedCrossings;
    assert.equal(crossings.length, restrictions.length, id);
    verifyCrossings(id, restrictions, crossings, end, toga, isStepped);
    completed++;
    if (profileValid) guided++;
    if (vertical === 'GS') gs++;
    else if (service === 'LNAV+V') advisoryGp++;
    else if (vertical === 'GP') gp++;
    else increment(unavailable, gsError ?? 'Lateral only');
  } finally {
    flight.free();
  }
}
console.log({
  total,
  completed,
  missingEntryAltitude: { testAltitudeFt, procedures: missingEntryAltitude },
  validatedProfiles: guided,
  gs,
  gp,
  advisoryGp,
  missed,
  rejected,
  unavailable,
  stepped
});
db.close();
