import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { airportChannels } from '../lib/cifp/radios';
import { parseCIFP } from '../lib/cifp/parser';
import { selectMissingHistoricalApproachFallbacks } from '../lib/cifp/historical-approaches';
import { parseDOF } from '../lib/dof/parser';
import { parseScopeMapRecords } from '../lib/cifp/scope-map-records';
import { parseMvaChart } from '../lib/mva/parser';
import { polygonLabelPoint } from '../lib/polygon-label-point';
import { TRACON_FACILITIES } from '../lib/tracon-facilities';

import { parseApproachReferenceSource } from '../lib/approach-reference-source';
import { resolveApproachReferences } from './resolve-approach-references';

interface AirspacePolygonGeometry {
  type: 'Polygon';
  coordinates: number[][][];
}

interface AirspaceMultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: number[][][][];
}

interface AirspaceGeoJson {
  features: Array<{
    properties: {
      NAME?: string;
      AIRSPACE?: string;
      LOWALT?: string;
      HIGHALT?: string;
    };
    geometry: AirspacePolygonGeometry | AirspaceMultiPolygonGeometry;
  }>;
}

const DATA_DIR = path.join(process.cwd(), 'public', 'data');
const CIFP_PATH = path.join(DATA_DIR, 'cifp', 'FAACIFP18');
const APPROACH_DB_PATH = path.join(DATA_DIR, 'approach-db', 'approaches.json');
const AIRSPACE_DIR = path.join(DATA_DIR, 'airspace');
const DOF_PATH = path.join(DATA_DIR, 'obstacles', 'DOF.DAT');
const MVA_DIR = path.join(DATA_DIR, 'mva');
const DB_DIR = path.join(process.cwd(), 'data');
const DB_PATH = path.join(DB_DIR, 'approach-viz.sqlite');

function parseAltitude(alt: string | undefined): number {
  if (!alt || alt === 'SFC') return 0;
  const parsed = parseInt(alt, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractLonLatRing(rawRing: number[][]): [number, number][] {
  const ring: [number, number][] = [];
  for (const point of rawRing) {
    if (point.length < 2) continue;
    ring.push([point[0], point[1]]);
  }
  return ring;
}

function extractRings(feature: AirspaceGeoJson['features'][number]): [number, number][][] {
  if (feature.geometry.type === 'Polygon') {
    return feature.geometry.coordinates.map(extractLonLatRing).filter((ring) => ring.length > 0);
  }
  const rings: [number, number][][] = [];
  for (const polygon of feature.geometry.coordinates) {
    for (const rawRing of polygon) {
      const ring = extractLonLatRing(rawRing);
      if (ring.length > 0) rings.push(ring);
    }
  }
  return rings;
}

interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

function computeBounds(rings: [number, number][][]): GeoBounds {
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let minLon = Number.POSITIVE_INFINITY;
  let maxLon = Number.NEGATIVE_INFINITY;

  for (const ring of rings) {
    for (const [lon, lat] of ring) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
  }

  return { minLat, maxLat, minLon, maxLon };
}

function ensureSourceFile(filePath: string) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required file: ${filePath}`);
  }
}

function loadCifpCycle(): string {
  const cifpCyclePath = path.join(DATA_DIR, 'cifp', 'cycle.txt');
  try {
    return fs.readFileSync(cifpCyclePath, 'utf8').trim();
  } catch {
    console.warn(
      `⚠️  ${cifpCyclePath} is missing; cifp_cycle metadata will be blank. ` +
        'Run `npm run download-data` to record the CIFP cycle.'
    );
    return '';
  }
}

function main() {
  ensureSourceFile(CIFP_PATH);
  ensureSourceFile(APPROACH_DB_PATH);
  ensureSourceFile(path.join(AIRSPACE_DIR, 'class_b.geojson'));
  ensureSourceFile(path.join(AIRSPACE_DIR, 'class_c.geojson'));
  ensureSourceFile(path.join(AIRSPACE_DIR, 'class_d.geojson'));
  ensureSourceFile(DOF_PATH);

  // Validate required reference data before replacing an existing database.
  const minimumsDb = parseApproachReferenceSource(fs.readFileSync(APPROACH_DB_PATH, 'utf8'));

  fs.mkdirSync(DB_DIR, { recursive: true });
  const buildPath = `${DB_PATH}.building-${process.pid}`;
  const db = new Database(buildPath);
  try {
    // DELETE journal mode is chosen deliberately: the DB is opened read-only at
    // runtime (see lib/db.ts) and deployed to environments with read-only
    // filesystems (e.g. Vercel serverless lambdas).  WAL mode requires the
    // runtime to create -wal and -shm sidecar files, which fails on read-only
    // mounts.  DELETE mode produces a single self-contained .sqlite file that
    // works everywhere without sidecar writes.
    db.pragma('journal_mode = DELETE');
    db.pragma('synchronous = NORMAL');

    db.exec(`
    CREATE TABLE metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE airports (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      elevation INTEGER NOT NULL,
      mag_var REAL NOT NULL
    );

    CREATE TABLE waypoints (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      type TEXT NOT NULL
    );

    CREATE TABLE runways (
      airport_id TEXT NOT NULL,
      id TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      PRIMARY KEY (airport_id, id)
    );

    CREATE TABLE approaches (
      airport_id TEXT NOT NULL,
      procedure_id TEXT NOT NULL,
      type TEXT NOT NULL,
      runway TEXT NOT NULL,
      data_json TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('cifp', 'historical')),
      source_cycle TEXT NOT NULL,
      historical_waypoints_json TEXT,
      PRIMARY KEY (airport_id, procedure_id)
    );

    CREATE INDEX idx_approaches_airport ON approaches(airport_id);

    CREATE TABLE airspace (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class TEXT NOT NULL,
      name TEXT NOT NULL,
      lower_alt INTEGER NOT NULL,
      upper_alt INTEGER NOT NULL,
      coordinates_json TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE airspace_rtree USING rtree(id, min_lat, max_lat, min_lon, max_lon);

    CREATE TABLE obstacles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      oas_number TEXT NOT NULL,
      obstacle_type TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      agl_feet INTEGER NOT NULL,
      amsl_feet INTEGER NOT NULL,
      lighting TEXT NOT NULL,
      marking TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      verified INTEGER NOT NULL
    );

    CREATE VIRTUAL TABLE obstacle_rtree USING rtree(id, min_lat, max_lat, min_lon, max_lon);

    CREATE TABLE airport_rtree_map (
      id INTEGER PRIMARY KEY,
      airport_id TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE airport_rtree USING rtree(id, min_lat, max_lat, min_lon, max_lon);

    CREATE TABLE nav_stations (lat REAL NOT NULL, data_json TEXT NOT NULL);
    CREATE INDEX nav_by_lat ON nav_stations(lat);
    CREATE TABLE com_channels (airport_id TEXT PRIMARY KEY, data_json TEXT NOT NULL);

    CREATE TABLE navaids (
      ident TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('VOR', 'NDB')),
      lat REAL NOT NULL,
      lon REAL NOT NULL
    );

    CREATE INDEX idx_navaids_lat ON navaids(lat);

    CREATE TABLE star_routes (
      airport_id TEXT NOT NULL,
      procedure_id TEXT NOT NULL,
      route_type TEXT NOT NULL,
      transition_id TEXT NOT NULL,
      paths_json TEXT NOT NULL,
      fixes_json TEXT NOT NULL,
      PRIMARY KEY (airport_id, procedure_id, route_type, transition_id)
    );

    CREATE TABLE restrictive_airspace (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      lower_limit TEXT NOT NULL,
      upper_limit TEXT NOT NULL,
      coordinates_json TEXT NOT NULL,
      label_lat REAL NOT NULL,
      label_lon REAL NOT NULL
    );

    CREATE VIRTUAL TABLE restrictive_airspace_rtree USING rtree(id, min_lat, max_lat, min_lon, max_lon);

    CREATE TABLE mva_sectors (
      chart_id TEXT NOT NULL,
      chart_edition TEXT NOT NULL,
      minimum_altitude_ft INTEGER NOT NULL,
      coordinates_json TEXT NOT NULL,
      label_lat REAL NOT NULL,
      label_lon REAL NOT NULL
    );

    CREATE INDEX idx_mva_sectors_chart ON mva_sectors(chart_id);
  `);

    const cifpContent = fs.readFileSync(CIFP_PATH, 'utf8');
    const parsed = parseCIFP(cifpContent);
    const cifpCycle = loadCifpCycle();
    const historicalApproachFallbacks = selectMissingHistoricalApproachFallbacks(parsed.approaches);

    const insertMetadata = db.prepare('INSERT INTO metadata (key, value) VALUES (?, ?)');
    const insertAirport = db.prepare(
      'INSERT INTO airports (id, name, lat, lon, elevation, mag_var) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const insertWaypoint = db.prepare(
      'INSERT INTO waypoints (id, name, lat, lon, type) VALUES (?, ?, ?, ?, ?)'
    );
    const insertRunway = db.prepare(
      'INSERT INTO runways (airport_id, id, lat, lon) VALUES (?, ?, ?, ?)'
    );
    const insertApproach = db.prepare(
      `INSERT INTO approaches
      (airport_id, procedure_id, type, runway, data_json, source, source_cycle, historical_waypoints_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertAirspace = db.prepare(
      'INSERT INTO airspace (class, name, lower_alt, upper_alt, coordinates_json) VALUES (?, ?, ?, ?, ?)'
    );
    const insertAirspaceRtree = db.prepare(
      'INSERT INTO airspace_rtree (id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?)'
    );
    const insertAirportRtreeMap = db.prepare(
      'INSERT INTO airport_rtree_map (id, airport_id) VALUES (?, ?)'
    );
    const insertAirportRtree = db.prepare(
      'INSERT INTO airport_rtree (id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?)'
    );

    const channels = airportChannels(
      fs.readFileSync(path.join(DATA_DIR, 'nasr', 'APT_BASE.csv'), 'latin1'),
      fs.readFileSync(path.join(DATA_DIR, 'nasr', 'FRQ.csv'), 'latin1'),
      cifpCycle
    );
    const insertNav = db.prepare('INSERT INTO nav_stations VALUES (?,?)');
    const insertCom = db.prepare('INSERT INTO com_channels VALUES (?,?)');
    const insertCifpData = db.transaction(() => {
      for (const station of parsed.stations) insertNav.run(station.lat, JSON.stringify(station));
      for (const [id, list] of channels) insertCom.run(id, JSON.stringify(list));
      for (const airport of parsed.airports.values()) {
        if (!Number.isFinite(airport.lat) || !Number.isFinite(airport.lon)) {
          continue;
        }
        insertAirport.run(
          airport.id,
          airport.name,
          airport.lat,
          airport.lon,
          Number.isFinite(airport.elevation) ? airport.elevation : 0,
          airport.magVar
        );
      }

      for (const waypoint of parsed.waypoints.values()) {
        if (!Number.isFinite(waypoint.lat) || !Number.isFinite(waypoint.lon)) {
          continue;
        }
        insertWaypoint.run(waypoint.id, waypoint.name, waypoint.lat, waypoint.lon, waypoint.type);
      }

      for (const [airportId, runways] of parsed.runways.entries()) {
        for (const runway of runways) {
          if (!Number.isFinite(runway.lat) || !Number.isFinite(runway.lon)) {
            continue;
          }
          insertRunway.run(airportId, runway.id, runway.lat, runway.lon);
        }
      }

      for (const [airportId, approaches] of parsed.approaches.entries()) {
        for (const approach of approaches) {
          const procedureId = (approach.procedureId || '').trim();
          const type = (approach.type || '').trim();
          const runway = (approach.runway || '').trim();
          if (!procedureId || !type || !runway) {
            continue;
          }
          const serializable = {
            ...approach,
            transitions: Array.from(approach.transitions.entries())
          };
          insertApproach.run(
            airportId,
            procedureId,
            type,
            runway,
            JSON.stringify(serializable),
            'cifp',
            cifpCycle,
            null
          );
        }
      }

      for (const fixture of historicalApproachFallbacks) {
        const { approach } = fixture;
        insertApproach.run(
          approach.airportId,
          approach.procedureId,
          approach.type,
          approach.runway,
          JSON.stringify(approach),
          'historical',
          fixture.source.cycle,
          JSON.stringify(fixture.waypoints)
        );
      }
    });

    insertCifpData();

    resolveApproachReferences(db, minimumsDb);

    const insertObstacle = db.prepare(`
    INSERT INTO obstacles
      (oas_number, obstacle_type, lat, lon, agl_feet, amsl_feet, lighting, marking, quantity, verified)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
    const insertObstacleRtree = db.prepare(
      'INSERT INTO obstacle_rtree (id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?)'
    );

    const insertAirspaceData = db.transaction(() => {
      const classes: Array<{ file: string; classCode: string }> = [
        { file: 'class_b.geojson', classCode: 'B' },
        { file: 'class_c.geojson', classCode: 'C' },
        { file: 'class_d.geojson', classCode: 'D' }
      ];

      for (const { file, classCode } of classes) {
        // SAFETY: download-data installs FAA Class B/C/D GeoJSON matching AirspaceGeoJson.
        const geo = JSON.parse(
          fs.readFileSync(path.join(AIRSPACE_DIR, file), 'utf8')
        ) as AirspaceGeoJson;
        for (const feature of geo.features) {
          const rings = extractRings(feature);
          if (!rings.length) continue;
          const bounds = computeBounds(rings);
          const info = insertAirspace.run(
            classCode,
            feature.properties.NAME || feature.properties.AIRSPACE || `${classCode} Airspace`,
            parseAltitude(feature.properties.LOWALT),
            parseAltitude(feature.properties.HIGHALT),
            JSON.stringify(rings)
          );
          insertAirspaceRtree.run(
            info.lastInsertRowid,
            bounds.minLat,
            bounds.maxLat,
            bounds.minLon,
            bounds.maxLon
          );
        }
      }
    });

    insertAirspaceData();

    // TRACON video map sources: navaids, STAR routes, and special use
    // airspace from the CIFP, and each facility preset's FAA MVA chart.
    const scopeMap = parseScopeMapRecords(cifpContent);
    const mvaCharts = TRACON_FACILITIES.map(({ mvaChartId }) => {
      const chartPath = path.join(MVA_DIR, `${mvaChartId}.xml`);
      if (!fs.existsSync(chartPath)) {
        throw new Error(`Missing MVA chart ${chartPath}. Run npm run download-data.`);
      }
      return {
        chartId: mvaChartId,
        chart: parseMvaChart(fs.readFileSync(chartPath, 'utf8'), mvaChartId)
      };
    });
    const insertNavaid = db.prepare(
      'INSERT INTO navaids (ident, name, kind, lat, lon) VALUES (?, ?, ?, ?, ?)'
    );
    const insertStarRoute = db.prepare(
      `INSERT INTO star_routes (airport_id, procedure_id, route_type, transition_id, paths_json, fixes_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertRestrictive = db.prepare(
      `INSERT INTO restrictive_airspace (type, name, lower_limit, upper_limit, coordinates_json, label_lat, label_lon)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const insertRestrictiveRtree = db.prepare(
      'INSERT INTO restrictive_airspace_rtree (id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?)'
    );
    const insertMvaSector = db.prepare(
      `INSERT INTO mva_sectors (chart_id, chart_edition, minimum_altitude_ft, coordinates_json, label_lat, label_lon)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertScopeMapData = db.transaction(() => {
      for (const navaid of scopeMap.navaids) {
        insertNavaid.run(navaid.ident, navaid.name, navaid.kind, navaid.lat, navaid.lon);
      }
      for (const route of scopeMap.stars) {
        insertStarRoute.run(
          route.airportId,
          route.procedureId,
          route.routeType,
          route.transitionId,
          JSON.stringify(route.paths),
          JSON.stringify(route.fixes)
        );
      }
      for (const area of scopeMap.restrictiveAirspace) {
        // Each ring (a multiple-code part) is its own row, labeled inside itself.
        for (const ring of area.rings) {
          const [labelLon, labelLat] = polygonLabelPoint([ring]);
          const info = insertRestrictive.run(
            area.type,
            area.name,
            area.lowerLimit,
            area.upperLimit,
            JSON.stringify([ring]),
            labelLat,
            labelLon
          );
          const bounds = computeBounds([ring]);
          insertRestrictiveRtree.run(
            info.lastInsertRowid,
            bounds.minLat,
            bounds.maxLat,
            bounds.minLon,
            bounds.maxLon
          );
        }
      }
      for (const { chartId, chart } of mvaCharts) {
        for (const sector of chart.sectors) {
          const [labelLon, labelLat] = polygonLabelPoint(sector.rings);
          insertMvaSector.run(
            chartId,
            chart.edition,
            sector.minimumAltitudeFt,
            JSON.stringify(sector.rings),
            labelLat,
            labelLon
          );
        }
      }
    });
    insertScopeMapData();

    // Published obstacles from the FAA Digital Obstacle File. The parser throws
    // on malformed coordinates/heights; records without an AMSL height are
    // skipped by the parser (counted below) because they cannot be placed
    // vertically without fabricating a ground elevation.
    const parsedDof = parseDOF(fs.readFileSync(DOF_PATH, 'latin1'));
    let obstacleCount = 0;
    const insertObstacleData = db.transaction(() => {
      for (const obstacle of parsedDof.obstacles) {
        const info = insertObstacle.run(
          obstacle.oasNumber,
          obstacle.obstacleType,
          obstacle.lat,
          obstacle.lon,
          obstacle.aglFeet,
          obstacle.amslFeet,
          obstacle.lighting,
          obstacle.marking,
          obstacle.quantity,
          obstacle.verified ? 1 : 0
        );
        insertObstacleRtree.run(
          info.lastInsertRowid,
          obstacle.lat,
          obstacle.lat,
          obstacle.lon,
          obstacle.lon
        );
        obstacleCount++;
      }
    });
    insertObstacleData();
    if (parsedDof.skippedMissingAmslCount > 0) {
      console.warn(
        `⚠️  Skipped ${parsedDof.skippedMissingAmslCount} DOF records with no published AMSL height`
      );
    }

    // Build airport R-tree spatial index (replaces external kdbush binary)
    const insertAirportSpatial = db.transaction(() => {
      let idx = 1;
      for (const airport of parsed.airports.values()) {
        if (!Number.isFinite(airport.lat) || !Number.isFinite(airport.lon)) continue;
        insertAirportRtreeMap.run(idx, airport.id);
        insertAirportRtree.run(idx, airport.lat, airport.lat, airport.lon, airport.lon);
        idx++;
      }
      return idx - 1;
    });
    const airportSpatialCount = insertAirportSpatial();

    insertMetadata.run('cifp_cycle', cifpCycle);
    // dtpp_cycle_number from approaches.json (d-TPP cycle embedded by scraper)
    insertMetadata.run('dtpp_cycle_number', minimumsDb.dtpp_cycle_number || '');
    insertMetadata.run('generated_at', new Date().toISOString());
    insertMetadata.run('airport_count', String(parsed.airports.size));
    insertMetadata.run(
      'approach_count',
      String(Array.from(parsed.approaches.values()).reduce((sum, rows) => sum + rows.length, 0))
    );
    insertMetadata.run('historical_approach_count', String(historicalApproachFallbacks.length));
    insertMetadata.run('dof_currency_date', parsedDof.currencyDate);
    insertMetadata.run('obstacle_count', String(obstacleCount));
    insertMetadata.run('mva_chart_editions', mvaCharts.map(({ chart }) => chart.edition).join(','));

    db.close();
    fs.renameSync(buildPath, DB_PATH);
    console.log(`✅ SQLite DB built at ${DB_PATH}`);
    console.log(`✅ Airport spatial R-tree built (${airportSpatialCount} airports)`);
    console.log(
      `✅ Obstacles loaded (${obstacleCount} records, DOF currency ${parsedDof.currencyDate})`
    );
    console.log(
      `✅ TRACON map data loaded (${scopeMap.navaids.length} navaids, ${scopeMap.stars.length} STAR routes, ` +
        `${scopeMap.restrictiveAirspace.length} special use areas, ${mvaCharts.length} MVA charts)`
    );
    if (historicalApproachFallbacks.length > 0) {
      console.log(
        `✅ Historical training fallbacks loaded (${historicalApproachFallbacks.length} procedures)`
      );
    }
  } finally {
    if (db.open) db.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      fs.rmSync(`${buildPath}${suffix}`, { force: true });
    }
  }
}

main();
