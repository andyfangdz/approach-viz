// Exercise actual shipped guidance, including the MAP gate, through a full circuit.
import { ProcedureFlight, initSync } from '../packages/approach-viz-core-wasm/approach_viz_core.js';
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
    if (filters.length) console.log(id, reason);
    continue;
  }
  try {
    const { controls, gsError } = flight.snapshot();
    if (filters.length) console.log(id, gsError ?? 'GS');
    flight.apply({
      ...controls,
      lateral: 'NAV',
      vertical: gsError ? 'ALT' : 'GS',
      altitudeFt: gsError ? (missedLegs[0].altitude ?? controls.altitudeFt) : controls.altitudeFt
    });
    let done = false;
    for (let i = 0; i < 72000; i++) {
      if (flight.step()) {
        done = true;
        break;
      }
      if (i % 50 === 0 && flight.waitingToga) flight.toga();
    }
    const end = flight.snapshot();
    if (filters.length)
      console.log(id, end.timeS, end.passed, end.guidance, end.findings.slice(0, 6));
    if (!done) {
      console.warn('Timed out', id, end.guidance.kind);
      increment(rejected, 'Timeout on ' + end.guidance.kind);
      continue;
    }
    completed++;
    if (!gsError) guided++;
    else increment(unavailable, gsError);
  } finally {
    flight.free();
  }
}
console.log({ total, completed, guided, rejected, unavailable });
db.close();
