// Class B/C/D airspace extrusion, built in the scene-geometry worker so the
// shape triangulation and edge extraction never run on the main thread.

import * as THREE from 'three';
import { float32AttributeArray } from '../shared/geometry-arrays';
import { ALTITUDE_SCALE } from '../approach-path/constants';
import { latLonToLocal } from '../approach-path/coordinates';

const SEA_LEVEL_FEET = 0;
const SEA_LEVEL_BOTTOM_CAP_HIDE_THRESHOLD_FEET = 100;

export interface AirspaceFeature {
  type: string;
  class: string;
  name: string;
  lowerAlt: number;
  upperAlt: number;
  coordinates: [number, number][][];
}

/** Non-indexed triangle and edge-segment buffers for one airspace sector. */
export interface AirspaceBuffers {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  edgePositions: Float32Array;
}

function altToBaseY(altFeet: number): number {
  return altFeet * ALTITUDE_SCALE;
}

function shouldHideBottomCap(lowerAltFeet: number): boolean {
  return lowerAltFeet <= SEA_LEVEL_FEET + SEA_LEVEL_BOTTOM_CAP_HIDE_THRESHOLD_FEET;
}

function resolveLowerAltitudeFeet(lowerAltFeet: number, airportElevationFeet: number): number {
  if (lowerAltFeet > SEA_LEVEL_FEET) return lowerAltFeet;
  if (!Number.isFinite(airportElevationFeet)) return lowerAltFeet;
  return Math.max(lowerAltFeet, airportElevationFeet);
}

function stripBottomCapTriangles(
  geometry: THREE.BufferGeometry,
  bottomY: number,
  epsilonY: number
): void {
  if (geometry.getIndex()) {
    const nonIndexed = geometry.toNonIndexed();
    geometry.copy(nonIndexed);
    nonIndexed.dispose();
  }

  const position = geometry.getAttribute('position');
  if (!(position instanceof THREE.BufferAttribute)) return;

  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const hasNormal = normal instanceof THREE.BufferAttribute;
  const hasUv = uv instanceof THREE.BufferAttribute;

  const keptPositions: number[] = [];
  const keptNormals: number[] = [];
  const keptUvs: number[] = [];

  for (let i = 0; i < position.count; i += 3) {
    const ay = position.getY(i);
    const by = position.getY(i + 1);
    const cy = position.getY(i + 2);
    const isBottomCapTriangle =
      Math.abs(ay - bottomY) <= epsilonY &&
      Math.abs(by - bottomY) <= epsilonY &&
      Math.abs(cy - bottomY) <= epsilonY;
    if (isBottomCapTriangle) continue;

    for (let j = 0; j < 3; j += 1) {
      const vi = i + j;
      keptPositions.push(position.getX(vi), position.getY(vi), position.getZ(vi));
      if (hasNormal) {
        keptNormals.push(normal.getX(vi), normal.getY(vi), normal.getZ(vi));
      }
      if (hasUv) {
        keptUvs.push(uv.getX(vi), uv.getY(vi));
      }
    }
  }

  if (keptPositions.length === position.array.length) return;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(keptPositions, 3));
  if (hasUv) {
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(keptUvs, 2));
  }
  if (hasNormal) {
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(keptNormals, 3));
  } else {
    geometry.deleteAttribute('normal');
    geometry.computeVertexNormals();
  }
  geometry.clearGroups();
}

function stripBottomEdgeSegments(
  geometry: THREE.BufferGeometry,
  bottomY: number,
  epsilonY: number
): void {
  const position = geometry.getAttribute('position');
  if (!(position instanceof THREE.BufferAttribute)) return;

  const keptPositions: number[] = [];
  for (let i = 0; i < position.count; i += 2) {
    const aY = position.getY(i);
    const bY = position.getY(i + 1);
    const isBottomEdge = Math.abs(aY - bottomY) <= epsilonY && Math.abs(bY - bottomY) <= epsilonY;
    if (isBottomEdge) continue;

    keptPositions.push(
      position.getX(i),
      position.getY(i),
      position.getZ(i),
      position.getX(i + 1),
      position.getY(i + 1),
      position.getZ(i + 1)
    );
  }

  if (keptPositions.length === position.array.length) return;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(keptPositions, 3));
}

/**
 * `facets`: every edge between faces more than 1 degree apart, so each facet
 * of a curved wall gets a vertical line. `outline`: floor and ceiling outlines
 * plus sparse corner posts (see `buildAirspaceOutlineEdges`).
 */
export type AirspaceEdgeStyle = 'facets' | 'outline';

/** Turn at a vertex (degrees) that counts as a corner for an outline post. */
export const OUTLINE_CORNER_TURN_DEG = 30;
/** Minimum spacing along the boundary between outline corner posts. */
export const OUTLINE_POST_SPACING_NM = 3;

/**
 * Line segments (6 floats each) outlining one extruded sector in the local
 * frame: its ceiling, its floor when `drawFloor`, and vertical posts only at
 * corners turning at least `OUTLINE_CORNER_TURN_DEG`, at least
 * `OUTLINE_POST_SPACING_NM` apart along the boundary. Jagged boundaries (a
 * river corridor, a coastline) would otherwise read as a striped wall.
 */
export function buildAirspaceOutlineEdges(
  ring: ReadonlyArray<{ x: number; z: number }>,
  lowerY: number,
  upperY: number,
  drawFloor: boolean
): Float32Array {
  const points = ring.slice();
  const last = points[points.length - 1];
  if (points.length > 1 && last.x === points[0].x && last.z === points[0].z) points.pop();
  const count = points.length;
  if (count < 2) return new Float32Array(0);

  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % count];
    out.push(a.x, upperY, a.z, b.x, upperY, b.z);
    if (drawFloor) out.push(a.x, lowerY, a.z, b.x, lowerY, b.z);
  }

  const turnDeg = (i: number) => {
    const prev = points[(i - 1 + count) % count];
    const here = points[i];
    const next = points[(i + 1) % count];
    const inAngle = Math.atan2(here.z - prev.z, here.x - prev.x);
    const outAngle = Math.atan2(next.z - here.z, next.x - here.x);
    let turn = Math.abs(outAngle - inAngle);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    return (turn * 180) / Math.PI;
  };
  const corners: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (turnDeg(i) >= OUTLINE_CORNER_TURN_DEG) corners.push(i);
  }
  // Distance along the boundary from vertex 0 to each vertex.
  const along = new Float64Array(count + 1);
  for (let i = 0; i < count; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % count];
    along[i + 1] = along[i] + Math.hypot(b.x - a.x, b.z - a.z);
  }
  const perimeter = along[count];
  let lastPost = Number.NEGATIVE_INFINITY;
  const firstPost = corners.length > 0 ? along[corners[0]] : 0;
  for (const i of corners) {
    const distance = along[i];
    if (distance - lastPost < OUTLINE_POST_SPACING_NM) continue;
    // Closing gap back to the first post, going around the ring.
    if (
      lastPost > Number.NEGATIVE_INFINITY &&
      perimeter - distance + firstPost < OUTLINE_POST_SPACING_NM
    ) {
      continue;
    }
    const p = points[i];
    out.push(p.x, lowerY, p.z, p.x, upperY, p.z);
    lastPost = distance;
  }
  return new Float32Array(out);
}

export function buildAirspaceBuffers(
  feature: AirspaceFeature,
  refLat: number,
  refLon: number,
  airportElevationFeet: number,
  edgeStyle: AirspaceEdgeStyle = 'facets'
): AirspaceBuffers | null {
  const meshes: THREE.BufferGeometry[] = [];
  let firstOutline: { ring: { x: number; z: number }[]; lowerY: number; upperY: number } | null =
    null;

  for (const ring of feature.coordinates) {
    const planOutline = new THREE['Shape']();
    const localRing: { x: number; z: number }[] = [];

    for (let i = 0; i < ring.length; i++) {
      const [lon, lat] = ring[i];
      const pos = latLonToLocal(lat, lon, refLat, refLon);
      localRing.push(pos);

      // With rotateX(-PI/2): localY → -worldZ
      // So outline Y = -pos.z → worldZ = pos.z
      // pos.z = -dLat*60, so south (dLat<0) has pos.z>0 → worldZ>0
      if (i === 0) {
        planOutline.moveTo(pos.x, -pos.z);
      } else {
        planOutline.lineTo(pos.x, -pos.z);
      }
    }

    const resolvedLowerAlt = resolveLowerAltitudeFeet(feature.lowerAlt, airportElevationFeet);
    const lowerY = altToBaseY(resolvedLowerAlt);
    const upperY = altToBaseY(feature.upperAlt);
    const height = upperY - lowerY;

    if (height <= 0) continue;
    firstOutline ??= { ring: localRing, lowerY, upperY };

    const extrudeSettings = {
      depth: height,
      bevelEnabled: false
    };

    const geo = new THREE.ExtrudeGeometry(planOutline, extrudeSettings);
    // Rotate so extrusion goes UP (Y+)
    // rotateX(-PI/2): localZ → +worldY (up)
    geo.rotateX(-Math.PI / 2);
    // After rotation, geometry spans worldY=0 to worldY=height
    // Translate so bottom is at lowerY
    geo.translate(0, lowerY, 0);
    if (shouldHideBottomCap(feature.lowerAlt)) {
      stripBottomCapTriangles(geo, lowerY, Math.max(altToBaseY(1), 1e-6));
    }
    meshes.push(geo);
  }

  if (meshes.length === 0) return null;

  // Only the first ring renders (the established behavior); the transferred
  // buffers are non-indexed triangles.
  const firstRing = meshes[0];
  const mergedGeo = firstRing.getIndex() ? firstRing.toNonIndexed() : firstRing;

  let edgePositions: Float32Array;
  if (edgeStyle === 'outline' && firstOutline) {
    edgePositions = buildAirspaceOutlineEdges(
      firstOutline.ring,
      firstOutline.lowerY,
      firstOutline.upperY,
      !shouldHideBottomCap(feature.lowerAlt)
    );
  } else {
    const edgesGeometry = new THREE.EdgesGeometry(mergedGeo);
    if (shouldHideBottomCap(feature.lowerAlt)) {
      stripBottomEdgeSegments(
        edgesGeometry,
        altToBaseY(resolveLowerAltitudeFeet(feature.lowerAlt, airportElevationFeet)),
        Math.max(altToBaseY(1), 1e-6)
      );
    }
    edgePositions = float32AttributeArray(edgesGeometry, 'position');
    edgesGeometry.dispose();
  }

  const buffers: AirspaceBuffers = {
    positions: float32AttributeArray(mergedGeo, 'position'),
    normals: float32AttributeArray(mergedGeo, 'normal'),
    uvs: float32AttributeArray(mergedGeo, 'uv'),
    edgePositions
  };
  mergedGeo.dispose();
  return buffers;
}
