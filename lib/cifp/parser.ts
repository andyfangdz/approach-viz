/**
 * CIFP (ARINC 424) Parser
 * Parses FAA CIFP data for instrument approach procedures
 */

export interface Waypoint {
  id: string;
  name: string;
  lat: number;
  lon: number;
  type: 'terminal' | 'enroute' | 'runway';
}

export interface ApproachLeg {
  sequence: number;
  waypointId: string;
  waypointName: string;
  pathTerminator: string;
  altitude?: number;
  // B publishes the upper bound first, then the lower bound.
  altitudeLower?: number;
  // Published minimum on an inbound transition reaching this same entry and next fix.
  entryMinimumFt?: number;
  isMap?: boolean;
  thresholdElevationFt?: number;
  altitudeConstraint?: '+' | '-' | 'at' | 'between';
  course?: number;
  distance?: number;
  holdCourse?: number;
  holdDistance?: number;
  // Holding time in minutes when the CIFP publishes a time instead of a leg
  // distance (ARINC 424 "T"-coded route distance field, e.g. "T010" = 1.0 min).
  holdTime?: number;
  turnDirection?: 'L' | 'R';
  holdTurnDirection?: 'L' | 'R';
  rfCenterWaypointId?: string;
  rfTurnDirection?: 'L' | 'R';
  // Positive descent angle from the MAP record or reference enrichment at the FAF.
  verticalAngleDeg?: number;
  // RNP/level-of-service values parsed from approach continuation records.
  rnpServiceLevels?: number[];
  isFinalApproachFix: boolean;
  isInitialFix: boolean;
  isFinalFix: boolean;
  isMissedApproach: boolean;
}

// ARINC 424 PI localizer or D VOR named by the final segment's recommended navaid.
export interface NavStation {
  khz: number;
  gsAngle?: number;
  gsLat?: number;
  gsLon?: number;
  gsElevationFt?: number;
  vorClass?: string;
  ident: string;
  lat: number;
  lon: number;
  magVar: number;
  course: number;
  widthDeg?: number;
  fieldElevationFt?: number;
}

export interface Approach {
  station?: NavStation;
  airportId: string;
  procedureId: string;
  type: string; // 'ILS', 'LOC', 'RNAV', 'VOR', etc
  runway: string;
  transitions: Map<string, ApproachLeg[]>;
  finalLegs: ApproachLeg[];
  missedLegs: ApproachLeg[];
}

export interface Airport {
  id: string;
  name: string;
  lat: number;
  lon: number;
  elevation: number;
  magVar: number;
}

export interface RunwayThreshold {
  id: string;
  lat: number;
  lon: number;
}

export interface CIFPData {
  stations: import('./radios').RadioData['stations'];
  airports: Map<string, Airport>;
  waypoints: Map<string, Waypoint>;
  approaches: Map<string, Approach[]>;
  runways: Map<string, RunwayThreshold[]>;
}

type SliceRange = readonly [start: number, end: number];

const FIELD = {
  recordType: [0, 1],
  sectionCode: [4, 5],
  enrouteSubsection: [5, 6],
  airportId: [6, 10],
  subsectionCode: [12, 13],
  // Shared continuation indicator used by several P-subsections.
  continuationNumber: [21, 22],

  // Airport/subsection fields.
  airportLat: [32, 41],
  airportLon: [41, 51],
  airportMagVar: [51, 56],
  airportElevation: [56, 61],
  airportName: [93, 123],

  terminalWaypointId: [13, 18],
  terminalWaypointName: [98, 123],

  runwayId: [13, 18],
  runwayLat: [32, 41],
  runwayLon: [41, 51],
  runwayElevation: [66, 71],

  enrouteWaypointId: [13, 18],
  enrouteRegion: [19, 21],
  enrouteLat: [32, 41],
  enrouteLon: [41, 51],
  enrouteNameD: [93, 123],
  enrouteNameE: [98, 123],

  // Approach (subsection F) fields.
  approachProcedureId: [13, 19],
  approachTransitionId: [20, 25],
  approachSequence: [26, 29],
  approachWaypointId: [29, 34],
  approachFixRegion: [34, 36],
  approachFixSection: [36, 38],
  approachContinuationNumber: [38, 39],
  approachApplicationType: [39, 40],
  approachDescriptor1: [41, 42],
  approachDescriptor2: [42, 43],
  approachDescriptor3: [43, 44],
  approachPathTerminator: [47, 49],
  approachRfCenterFixRf: [106, 111],
  approachRfCenterFixAf: [50, 54],
  approachCourse: [70, 74],
  approachDistance: [74, 78],
  approachAltitudeDescription: [82, 83],
  approachAltitude: [84, 89],
  approachAltitude2: [89, 94],
  approachVerticalAngle: [102, 106],

  // Procedure data continuation (Continuation 2 / application type W)
  // level-of-service RNP slots: authorization flag + 3 digits.
  rnpAuth1: [88, 89],
  rnpValue1: [89, 92],
  rnpAuth2: [92, 93],
  rnpValue2: [93, 96],
  rnpAuth3: [96, 97],
  rnpValue3: [97, 100],
  rnpAuth4: [100, 101],
  rnpValue4: [101, 104]
} as const satisfies { readonly [key: string]: SliceRange };

function sliceField(line: string, range: SliceRange): string {
  return line.slice(range[0], range[1]);
}

function trimmedField(line: string, range: SliceRange): string {
  return sliceField(line, range).trim();
}

function parseIntegerField(line: string, range: SliceRange): number | undefined {
  const trimmed = trimmedField(line, range);
  if (!trimmed || !/^-?\d+$/.test(trimmed)) {
    return undefined;
  }
  const parsed = parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseDecimalTenthsField(line: string, range: SliceRange): number | undefined {
  const parsed = parseIntegerField(line, range);
  if (parsed === undefined) {
    return undefined;
  }
  return parsed / 10;
}

// DMS field shape checks. Section D/E (enroute navaid) records include
// sub-record variants whose columns at the waypoint offsets are not
// coordinates at all; those records are skipped rather than parsed.
const DMS_LAT_PATTERN = /^[NS]\d{8}$/;
const DMS_LON_PATTERN = /^[EW]\d{9}$/;

export function isDmsLat(value: string): boolean {
  return DMS_LAT_PATTERN.test(value);
}

export function isDmsLon(value: string): boolean {
  return DMS_LON_PATTERN.test(value);
}

// Parse DMS coordinates from CIFP format
// Format: N40523081 = N40°52'30.81"
// Throws on malformed input rather than fabricating a coordinate.
export function parseDMS(dms: string): number {
  const hemisphere = dms[0];
  const rest = dms.slice(1);

  if (hemisphere !== 'N' && hemisphere !== 'S' && hemisphere !== 'E' && hemisphere !== 'W') {
    throw new Error(`Invalid CIFP DMS hemisphere in ${JSON.stringify(dms)}`);
  }

  let degrees: number;
  let minutes: number;
  let seconds: number;

  if (rest.length === 8) {
    // Latitude: DDMMSSSS (degrees 2 digits)
    degrees = parseInt(rest.slice(0, 2));
    minutes = parseInt(rest.slice(2, 4));
    seconds = parseInt(rest.slice(4, 6)) + parseInt(rest.slice(6, 8)) / 100;
  } else if (rest.length === 9) {
    // Longitude: DDDMMSSSS (degrees 3 digits)
    degrees = parseInt(rest.slice(0, 3));
    minutes = parseInt(rest.slice(3, 5));
    seconds = parseInt(rest.slice(5, 7)) + parseInt(rest.slice(7, 9)) / 100;
  } else {
    throw new Error(`Invalid CIFP DMS coordinate length in ${JSON.stringify(dms)}`);
  }

  if (!Number.isFinite(degrees) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    throw new Error(`Non-numeric CIFP DMS coordinate in ${JSON.stringify(dms)}`);
  }

  let decimal = degrees + minutes / 60 + seconds / 3600;
  if (hemisphere === 'S' || hemisphere === 'W') {
    decimal = -decimal;
  }
  return decimal;
}

// Parse altitude from CIFP format
function parseAltitude(
  alt: string,
  description: string
): { value: number; constraint: ApproachLeg['altitudeConstraint'] } | null {
  if (!alt || alt.trim() === '') return null;

  const trimmed = alt.trim();
  if (!/^-?\d+$/.test(trimmed)) throw new Error(`Malformed CIFP altitude ${alt}`);
  return {
    value: Number(trimmed),
    constraint:
      description === 'B'
        ? 'between'
        : description === '+' || description === '-'
          ? description
          : 'at'
  };
}

function parseMagneticVariation(raw: string, airportId: string): number {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) throw new Error(`Missing magnetic variation for ${airportId}`);
  const match = /^([EW+-]?)(\d{3,4})$/.exec(trimmed);
  if (!match || Number(match[2]) > 1800) {
    throw new Error(`Invalid magnetic variation for ${airportId}: ${raw}`);
  }
  return (Number(match[2]) / 10) * (match[1] === 'W' || match[1] === '-' ? -1 : 1);
}

interface ParsedLine {
  line: string;
  recordType: string;
  sectionCode: string;
  airportId: string;
  subsectionCode: string;
}

function parseLine(line: string): ParsedLine | null {
  if (line.length < 20) return null;

  const recordType = sliceField(line, FIELD.recordType);
  if (recordType !== 'S') return null;

  const sectionCode = sliceField(line, FIELD.sectionCode);
  if (sectionCode === 'H') return null;

  return {
    line,
    recordType,
    sectionCode,
    airportId: trimmedField(line, FIELD.airportId),
    subsectionCode: sliceField(line, FIELD.subsectionCode)
  };
}

interface ParsedApproachRecord {
  airportId: string;
  procedureId: string;
  transitionId: string;
  sequence: number;
  waypointName: string;
  pathTerminator: string;
  continuationNumber: string;
  applicationType: string;
  descriptor1: string;
  descriptor2: string;
  descriptor3: string;
  altitudeDescription: string;
  altitudeText: string;
  course?: number;
  distance?: number;
  holdTime?: number;
  turnDirection?: 'L' | 'R';
  rfCenterFix?: string;
  line: string;
}

// The ARINC 424 route distance/holding field is time-coded when it starts
// with 'T': the remaining digits are tenths of minutes (e.g. "T010" = 1.0
// minute holding legs) instead of a distance.
function parseHoldTimeMinutesField(line: string, range: SliceRange): number | undefined {
  const raw = sliceField(line, range).trim();
  const match = /^T(\d{3})$/.exec(raw);
  if (!match) {
    return undefined;
  }
  return parseInt(match[1], 10) / 10;
}

function parseApproachRecord(line: string, airportId: string): ParsedApproachRecord | null {
  const procedureId = trimmedField(line, FIELD.approachProcedureId);
  if (!procedureId) return null;

  const sequence = parseIntegerField(line, FIELD.approachSequence) ?? 0;
  const waypointName = trimmedField(line, FIELD.approachWaypointId);
  const pathTerminator = trimmedField(line, FIELD.approachPathTerminator);
  const continuationNumber = trimmedField(line, FIELD.approachContinuationNumber);
  const applicationType = trimmedField(line, FIELD.approachApplicationType);
  const descriptor1 = trimmedField(line, FIELD.approachDescriptor1);
  const descriptor2 = trimmedField(line, FIELD.approachDescriptor2);
  const descriptor3 = trimmedField(line, FIELD.approachDescriptor3);
  const turnDirectionRaw = descriptor3;
  const turnDirection =
    turnDirectionRaw === 'L' || turnDirectionRaw === 'R' ? turnDirectionRaw : undefined;
  const course = parseDecimalTenthsField(line, FIELD.approachCourse);
  const distance = parseDecimalTenthsField(line, FIELD.approachDistance);
  const holdTime = parseHoldTimeMinutesField(line, FIELD.approachDistance);
  const isArcLeg = pathTerminator === 'RF' || pathTerminator === 'AF';
  const rfCenterFix =
    pathTerminator === 'RF'
      ? trimmedField(line, FIELD.approachRfCenterFixRf)
      : pathTerminator === 'AF'
        ? trimmedField(line, FIELD.approachRfCenterFixAf)
        : '';

  return {
    airportId,
    procedureId,
    transitionId: trimmedField(line, FIELD.approachTransitionId),
    sequence,
    waypointName,
    pathTerminator,
    continuationNumber,
    applicationType,
    descriptor1,
    descriptor2,
    descriptor3,
    altitudeDescription: trimmedField(line, FIELD.approachAltitudeDescription),
    altitudeText: sliceField(line, FIELD.approachAltitude),
    course,
    distance,
    holdTime,
    turnDirection,
    rfCenterFix: isArcLeg && rfCenterFix ? rfCenterFix : undefined,
    line
  };
}

function parseProcedureRnpServiceLevels(line: string): number[] {
  const slots: Array<[SliceRange, SliceRange]> = [
    [FIELD.rnpAuth1, FIELD.rnpValue1],
    [FIELD.rnpAuth2, FIELD.rnpValue2],
    [FIELD.rnpAuth3, FIELD.rnpValue3],
    [FIELD.rnpAuth4, FIELD.rnpValue4]
  ];

  const values: number[] = [];
  for (const [authRange, valueRange] of slots) {
    const authorization = trimmedField(line, authRange);
    const rawDigits = trimmedField(line, valueRange);
    if (authorization !== 'A' || !/^\d{3}$/.test(rawDigits)) {
      continue;
    }
    const parsed = parseInt(rawDigits, 10);
    if (!Number.isFinite(parsed)) {
      continue;
    }
    values.push(parsed / 100);
  }

  return values;
}

type ProcedureIdent = {
  type: string;
  runway: string;
};

// Extract procedure type from procedure ID
function getProcedureType(procId: string): ProcedureIdent {
  // L22 = LOC 22, I22 = ILS 22, R04 = RNAV 04, V22 = VOR 22
  const typeChar = procId[0];
  const runway = procId.slice(1).trim();

  if (procId.startsWith('LBC-')) return { type: 'LOC/BC', runway };
  if (procId.startsWith('LDA-')) return { type: 'LDA', runway };
  switch (typeChar) {
    case 'I':
      return { type: 'ILS', runway };
    case 'L':
      return { type: 'LOC', runway };
    case 'R':
      return { type: 'RNAV', runway };
    case 'V':
      return { type: 'VOR', runway };
    case 'N':
      return { type: 'NDB', runway };
    case 'G':
      return { type: 'GPS', runway };
    // FAA CIFP "Sxx" procedure identifiers commonly represent conventional
    // non-precision runway approaches (typically VOR-based), not SDF.
    case 'S':
      return { type: 'VOR', runway };
    case 'D':
      return { type: 'VOR/DME', runway };
    case 'P':
      return { type: 'GPS', runway };
    case 'B':
      return { type: 'LOC/BC', runway };
    case 'Q':
      return { type: 'NDB/DME', runway };
    case 'H':
      return { type: 'RNAV/RNP', runway };
    case 'X':
      return { type: 'LDA/DME', runway };
    default:
      return { type: typeChar, runway };
  }
}

function getOrCreateApproach(data: CIFPData, airportId: string, procedureId: string): Approach {
  if (!data.approaches.has(airportId)) {
    data.approaches.set(airportId, []);
  }

  const approaches = data.approaches.get(airportId)!;
  let approach = approaches.find((candidate) => candidate.procedureId === procedureId);
  if (approach) {
    return approach;
  }

  const { type, runway } = getProcedureType(procedureId);
  approach = {
    airportId,
    procedureId,
    type,
    runway,
    transitions: new Map(),
    finalLegs: [],
    missedLegs: []
  };
  approaches.push(approach);
  return approach;
}

function pushApproachLeg(approach: Approach, transitionId: string, leg: ApproachLeg): void {
  // In CIFP, named transitions are stored under transition IDs.
  // Empty transition IDs represent the core approach segment.
  if (transitionId && transitionId !== 'L' && transitionId !== 'R') {
    if (!approach.transitions.has(transitionId)) {
      approach.transitions.set(transitionId, []);
    }
    approach.transitions.get(transitionId)!.push(leg);
    return;
  }
  approach.finalLegs.push(leg);
}

function navFrequency(line: string) {
  const raw = line.slice(22, 27);
  const khz = Number(raw) * 10;
  if (!/^\d{5}$/.test(raw) || khz < 108000 || khz > 117950 || khz % 50)
    throw new Error('Invalid CIFP NAV frequency ' + raw);
  return khz;
}

export function parseCIFP(content: string, airportFilter?: string): CIFPData {
  const lines = content.split('\n');
  const localizers = new Map<string, NavStation>();
  const vors = new Map<string, Omit<NavStation, 'course'>>();
  const thresholdElevations = new Map<string, number>();
  const data: CIFPData = {
    stations: [],
    airports: new Map(),
    waypoints: new Map(),
    approaches: new Map(),
    runways: new Map()
  };

  // First pass: collect airports and waypoints.
  for (const rawLine of lines) {
    const parsed = parseLine(rawLine);
    if (!parsed) continue;

    const { line, airportId, subsectionCode, sectionCode } = parsed;

    // Keep global data required to render an airport-scoped approach even when
    // parsing with airportFilter.
    const keepGlobalContext =
      sectionCode === 'D' ||
      sectionCode === 'E' ||
      (sectionCode === 'P' && (subsectionCode === 'A' || subsectionCode === 'G'));

    if (airportFilter && airportId !== airportFilter && !keepGlobalContext) {
      continue;
    }

    // Airport reference (subsection A), base continuation only.
    if (
      sectionCode === 'P' &&
      subsectionCode === 'A' &&
      sliceField(line, FIELD.continuationNumber) === '0'
    ) {
      const latStr = sliceField(line, FIELD.airportLat);
      const lonStr = sliceField(line, FIELD.airportLon);
      if (latStr.trim() && lonStr.trim()) {
        data.airports.set(airportId, {
          id: airportId,
          name: trimmedField(line, FIELD.airportName),
          lat: parseDMS(latStr),
          lon: parseDMS(lonStr),
          elevation: parseIntegerField(line, FIELD.airportElevation) ?? 0,
          magVar: parseMagneticVariation(sliceField(line, FIELD.airportMagVar), airportId)
        });
      }
      continue;
    }

    if (sectionCode === 'P' && subsectionCode === 'I' && line[21] === '0') {
      const ident = line.slice(13, 17).trim();
      const course = line.slice(51, 55);
      const width = line.slice(83, 87);
      if (
        !ident ||
        !/^\d{4}$/.test(course) ||
        !/^\d{4}$/.test(width) ||
        Number(width) === 0 ||
        !isDmsLat(line.slice(32, 41)) ||
        !isDmsLon(line.slice(41, 51))
      ) {
        throw new Error('Invalid CIFP localizer at ' + airportId);
      }
      const gs = line.slice(87, 90).trim();
      if (
        gs &&
        (!/^\d{3}$/.test(gs) ||
          !isDmsLat(line.slice(55, 64)) ||
          !isDmsLon(line.slice(64, 74)) ||
          !/^[-\d]\d{4}$/.test(line.slice(97, 102)))
      )
        throw new Error('Invalid GS data at ' + airportId);
      const site: NavStation = {
        ident,
        lat: parseDMS(line.slice(32, 41)),
        lon: parseDMS(line.slice(41, 51)),
        magVar: parseMagneticVariation(line.slice(90, 95), ident),
        khz: navFrequency(line),
        fieldElevationFt: data.airports.get(airportId)?.elevation,
        course: Number(course) / 10,
        widthDeg: Number(width) / 100
      };
      if (gs) {
        site.gsAngle = Number(gs) / 100;
        site.gsLat = parseDMS(line.slice(55, 64));
        site.gsLon = parseDMS(line.slice(64, 74));
        site.gsElevationFt = Number(line.slice(97, 102));
      }
      localizers.set(airportId + ':' + ident, site);
      continue;
    }

    // Terminal NDBs (PN) use the enroute subsection column. Keep the airport
    // qualifier so a missed leg cannot resolve to an unrelated enroute beacon.
    const terminalNdb = sliceField(line, FIELD.enrouteSubsection) === 'N';
    if (sectionCode === 'P' && (subsectionCode === 'C' || terminalNdb)) {
      const waypointId = trimmedField(line, FIELD.terminalWaypointId);
      const latStr = sliceField(line, FIELD.airportLat);
      const lonStr = sliceField(line, FIELD.airportLon);
      if (waypointId && latStr.trim() && lonStr.trim()) {
        const fullId = `${airportId}_${waypointId}`;
        data.waypoints.set(fullId, {
          id: fullId,
          name:
            trimmedField(line, terminalNdb ? FIELD.enrouteNameD : FIELD.terminalWaypointName) ||
            waypointId,
          lat: parseDMS(latStr),
          lon: parseDMS(lonStr),
          type: 'terminal'
        });
      }
      continue;
    }

    // Runway threshold reference points (subsection G), base continuation only.
    if (
      sectionCode === 'P' &&
      subsectionCode === 'G' &&
      sliceField(line, FIELD.continuationNumber) === '0'
    ) {
      const runwayId = trimmedField(line, FIELD.runwayId);
      const latStr = sliceField(line, FIELD.runwayLat);
      const lonStr = sliceField(line, FIELD.runwayLon);
      if (runwayId && latStr.trim() && lonStr.trim()) {
        const lat = parseDMS(latStr);
        const lon = parseDMS(lonStr);
        const fullId = `${airportId}_${runwayId}`;
        const elevation = parseAltitude(sliceField(line, FIELD.runwayElevation), '')?.value;
        if (elevation !== undefined) thresholdElevations.set(fullId, elevation);

        data.waypoints.set(fullId, {
          id: fullId,
          name: runwayId,
          lat,
          lon,
          type: 'runway'
        });

        if (!data.runways.has(airportId)) {
          data.runways.set(airportId, []);
        }
        const airportRunways = data.runways.get(airportId)!;
        if (!airportRunways.some((runway) => runway.id === runwayId)) {
          airportRunways.push({ id: runwayId, lat, lon });
        }
      }
      continue;
    }

    // Enroute waypoints/navaids (sections D and E).
    if (sectionCode === 'D' || sectionCode === 'E') {
      const waypointId = trimmedField(line, FIELD.enrouteWaypointId);
      const latStr = sliceField(line, FIELD.enrouteLat);
      const lonStr = sliceField(line, FIELD.enrouteLon);
      if (waypointId && isDmsLat(latStr) && isDmsLon(lonStr)) {
        if (sectionCode === 'D' && line[5] === ' ' && line[27] === 'V') {
          vors.set(line.slice(19, 21) + ':' + waypointId, {
            ident: waypointId,
            khz: navFrequency(line),
            vorClass: line[29],
            lat: parseDMS(latStr),
            lon: parseDMS(lonStr),
            magVar: parseMagneticVariation(line.slice(74, 79), waypointId)
          });
        }
        const nameRange = sectionCode === 'D' ? FIELD.enrouteNameD : FIELD.enrouteNameE;
        const waypoint: Waypoint = {
          id: waypointId,
          name: trimmedField(line, nameRange) || waypointId,
          lat: parseDMS(latStr),
          lon: parseDMS(lonStr),
          type: 'enroute'
        };
        if (!data.waypoints.has(waypointId)) data.waypoints.set(waypointId, waypoint);
        // Short NDB identifiers repeat across regions. Retain the DB record the leg names.
        if (sectionCode === 'D' && sliceField(line, FIELD.enrouteSubsection) === 'B') {
          const id = `DB:${trimmedField(line, FIELD.enrouteRegion)}:${waypointId}`;
          data.waypoints.set(id, { ...waypoint, id });
        }
      }
    }
  }

  data.stations = [...localizers.values(), ...vors.values()];
  // Second pass: collect approach procedures.
  const legIndex = new Map<string, ApproachLeg>();
  // The MAP split is known only after sorting. Final-only descriptors (e.g. H
  // with a glide-slope intercept) must never turn into exact missed crossings.
  const ambiguousMissedAltitude = new WeakSet<ApproachLeg>();

  for (const rawLine of lines) {
    const parsed = parseLine(rawLine);
    if (!parsed) continue;

    const { line, airportId, subsectionCode } = parsed;
    if (parsed.sectionCode !== 'P' || subsectionCode !== 'F') continue;
    if (airportFilter && airportId !== airportFilter) continue;

    const record = parseApproachRecord(line, airportId);
    if (!record) continue;

    const {
      procedureId,
      transitionId,
      sequence,
      waypointName,
      pathTerminator,
      continuationNumber,
      applicationType,
      descriptor1,
      descriptor2,
      descriptor3,
      altitudeText,
      course,
      distance,
      holdTime,
      turnDirection,
      rfCenterFix
    } = record;

    const legKey = `${airportId}|${procedureId}|${transitionId}|${sequence}|${waypointName}`;

    // Continuation records with no path terminator add metadata to existing legs.
    if (!pathTerminator) {
      const indexedLeg = legIndex.get(legKey);
      if (!indexedLeg) {
        continue;
      }

      // CIFP continuation 2 / application type W encodes level-of-service RNP
      // fields, not glidepath angle. Parse these explicitly so we do not
      // misinterpret A### tokens as VDA.
      if (continuationNumber === '2' && applicationType === 'W') {
        const rnpServiceLevels = parseProcedureRnpServiceLevels(line);
        if (rnpServiceLevels.length > 0) {
          indexedLeg.rnpServiceLevels = rnpServiceLevels;
        }
      }

      continue;
    }

    const isInitialFix = `${descriptor2}${descriptor3}`.trim() === 'IF';
    const isFinalApproachFix = descriptor2 === 'F';
    // Missed approach indicator can appear in adjacent descriptor slots.
    const isMissedApproach = descriptor1 === 'M' || descriptor2 === 'M';
    const altitude = parseAltitude(altitudeText, record.altitudeDescription);
    const altitudeLower =
      record.altitudeDescription === 'B'
        ? parseAltitude(sliceField(line, FIELD.approachAltitude2), '')?.value
        : undefined;
    if (
      record.altitudeDescription === 'B' &&
      (!altitude || altitudeLower === undefined || altitudeLower >= altitude.value)
    ) {
      throw new Error(`Invalid between altitudes at ${airportId} ${procedureId} ${sequence}`);
    }
    // The MAP terminates the descent. Its M is one column after the M
    // that marks the start of the missed procedure. Keep the shared split.
    const isMap = descriptor2 === 'M';
    const angle = isMap ? trimmedField(line, FIELD.approachVerticalAngle) : '';
    if (angle && !/^(-\d{3}|000)$/.test(angle)) {
      throw new Error(`Malformed MAP vertical angle at ${airportId} ${procedureId} ${sequence}`);
    }
    const isHold = pathTerminator.startsWith('H');
    const isArcLeg = pathTerminator === 'RF' || pathTerminator === 'AF';
    const holdCourse = isHold ? course : undefined;
    const holdDistance = isHold ? distance : undefined;
    const holdTimeMinutes = isHold ? holdTime : undefined;
    const holdTurnDirection = isHold ? turnDirection : undefined;
    const rfTurnDirection = isArcLeg ? turnDirection : undefined;
    const rfCenterWaypointId = rfCenterFix
      ? data.waypoints.has(`${airportId}_${rfCenterFix}`)
        ? `${airportId}_${rfCenterFix}`
        : rfCenterFix
      : undefined;

    const leg: ApproachLeg = {
      sequence,
      waypointId:
        sliceField(line, FIELD.approachFixSection) === 'DB' && waypointName
          ? `DB:${trimmedField(line, FIELD.approachFixRegion)}:${waypointName}`
          : `${airportId}_${waypointName}`,
      waypointName,
      pathTerminator,
      altitude: altitude?.value,
      altitudeLower,
      isMap,
      verticalAngleDeg: Number(angle) < 0 ? -Number(angle) / 100 : undefined,
      // Keep a sign with missing digits (e.g. KMHV R30 MEDGE) so the
      // simulator rejects the malformed crossing instead of skipping it.
      altitudeConstraint:
        altitude?.constraint ??
        (record.altitudeDescription === '+' || record.altitudeDescription === '-'
          ? record.altitudeDescription
          : undefined),
      course,
      distance,
      holdCourse,
      holdDistance,
      holdTime: holdTimeMinutes,
      turnDirection,
      holdTurnDirection,
      rfCenterWaypointId,
      rfTurnDirection,
      isFinalApproachFix,
      isInitialFix,
      isFinalFix: descriptor3 === 'E',
      isMissedApproach
    };

    if (
      !['', '+', '-', 'B'].includes(record.altitudeDescription) ||
      (record.altitudeDescription !== 'B' && trimmedField(line, FIELD.approachAltitude2))
    ) {
      ambiguousMissedAltitude.add(leg);
    }
    const approach = getOrCreateApproach(data, airportId, procedureId);
    if (leg.isMap) {
      const ident = line.slice(50, 54).trim();
      const section = line.slice(78, 80);
      if (section === 'PI') {
        const station = localizers.get(airportId + ':' + ident);
        if (station)
          approach.station = {
            ...station,
            fieldElevationFt: data.airports.get(airportId)?.elevation
          };
      } else if (section === 'D ' && course !== undefined) {
        const station = vors.get(line.slice(54, 56) + ':' + ident);
        if (station) approach.station = { ...station, course };
      }
    }
    pushApproachLeg(approach, transitionId, leg);
    legIndex.set(legKey, leg);
  }

  // Sort legs by sequence and split core segment into final/missed sections.
  for (const [, approaches] of data.approaches) {
    for (const approach of approaches) {
      const coreLegs = [...approach.finalLegs].sort((a, b) => a.sequence - b.sequence);
      for (const leg of coreLegs) {
        if (leg.isMap) leg.thresholdElevationFt = thresholdElevations.get(leg.waypointId);
      }
      const missedStartIndex = coreLegs.findIndex((leg) => leg.isMissedApproach);

      if (missedStartIndex >= 0) {
        for (const leg of coreLegs.slice(missedStartIndex)) {
          if (!leg.isMap && ambiguousMissedAltitude.has(leg)) {
            throw new Error(
              `Ambiguous missed altitude at ${approach.airportId} ${approach.procedureId} ${leg.sequence}`
            );
          }
        }
        approach.finalLegs = coreLegs.slice(0, missedStartIndex).map((leg) => ({
          ...leg,
          isMissedApproach: false
        }));
        approach.missedLegs = coreLegs.slice(missedStartIndex).map((leg) => ({
          ...leg,
          isMissedApproach: true
        }));
      } else {
        approach.finalLegs = coreLegs;
        approach.missedLegs = [];
      }

      for (const [, legs] of approach.transitions) {
        legs.sort((a, b) => a.sequence - b.sequence);
      }
      // A short transition can start with an unqualified IF (e.g. APART).
      // Reuse only an unambiguous floor at the same join on a longer transition.
      for (const [, [entry, next]] of approach.transitions) {
        if (entry?.pathTerminator !== 'IF' || entry.altitude !== undefined || !next) continue;
        const floors = new Set<number>();
        for (const legs of approach.transitions.values()) {
          legs.forEach((l, i) => {
            if (
              l.waypointId === entry.waypointId &&
              legs[i + 1]?.waypointId === next.waypointId &&
              l.altitudeConstraint === '+' &&
              l.altitude !== undefined
            )
              floors.add(l.altitude);
          });
        }
        if (floors.size === 1) entry.entryMinimumFt = [...floors][0];
      }
    }
  }

  return data;
}
