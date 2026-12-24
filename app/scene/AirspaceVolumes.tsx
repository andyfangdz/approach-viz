/**
 * 3D Airspace volume visualization
 * Renders translucent Class B/C/D airspace boundaries, or (TRACON scope) only
 * their shelf outlines in a video-map gray.
 */

import { memo, useEffect, useState } from 'react';
import * as THREE from 'three';
import type {
  AirspaceBuffers,
  AirspaceEdgeStyle,
  AirspaceFeature
} from './airspace/airspace-geometry';
import { buildAirspaceBuffersWithWorker } from './geometry/scene-geometry-client';

const COLORS = {
  B: 0x0066ff,
  C: 0xff00ff,
  D: 0x0099ff
} as const;

interface AirspaceVolumesProps {
  features: AirspaceFeature[];
  refLat: number;
  refLon: number;
  verticalScale: number;
  airportElevationFeet: number;
  /**
   * `outline`: each sector's floor and ceiling outline and its corner edges,
   * with no walls, drawn in `outlineColor` (a STARS video-map gray).
   */
  presentation?: 'volume' | 'outline';
  outlineColor?: string;
}

interface AirspaceMesh {
  key: string;
  color: number;
  geometry: THREE.BufferGeometry;
  edgesGeometry: THREE.BufferGeometry;
}

function toAirspaceMesh(
  feature: AirspaceFeature,
  index: number,
  buffers: AirspaceBuffers
): AirspaceMesh | null {
  const color =
    feature.class === 'B' || feature.class === 'C' || feature.class === 'D'
      ? COLORS[feature.class]
      : undefined;
  if (color === undefined) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(buffers.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(buffers.uvs, 2));
  const edgesGeometry = new THREE.BufferGeometry();
  edgesGeometry.setAttribute('position', new THREE.BufferAttribute(buffers.edgePositions, 3));
  return { key: `${feature.name}-${index}`, color, geometry, edgesGeometry };
}

export const AirspaceVolumes = memo(function AirspaceVolumes({
  features,
  refLat,
  refLon,
  verticalScale,
  airportElevationFeet,
  presentation = 'volume',
  outlineColor
}: AirspaceVolumesProps) {
  const edgeStyle: AirspaceEdgeStyle = presentation === 'outline' ? 'outline' : 'facets';
  // Sectors are built in the scene-geometry worker for one set of inputs and
  // drawn only while those inputs are current: after an airport change the
  // old sectors sit in the old reference frame, so they are hidden rather
  // than shown until the new ones arrive.
  const [built, setBuilt] = useState<{
    features: AirspaceFeature[];
    refLat: number;
    refLon: number;
    airportElevationFeet: number;
    edgeStyle: AirspaceEdgeStyle;
    meshes: Array<AirspaceMesh | null>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const drawable = features.filter((feature) => feature.class in COLORS);
    const inputs = { features, refLat, refLon, airportElevationFeet, edgeStyle };
    buildAirspaceBuffersWithWorker(drawable, refLat, refLon, airportElevationFeet, edgeStyle).then(
      (results) => {
        if (cancelled) return;
        setBuilt({
          ...inputs,
          meshes: results.map((buffers, index) =>
            buffers ? toAirspaceMesh(drawable[index], index, buffers) : null
          )
        });
      },
      (error) => {
        if (cancelled) return;
        console.error('Airspace geometry worker failed.', error);
        setBuilt({ ...inputs, meshes: [] });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [features, refLat, refLon, airportElevationFeet, edgeStyle]);

  useEffect(
    () => () => {
      for (const mesh of built?.meshes ?? []) {
        mesh?.geometry.dispose();
        mesh?.edgesGeometry.dispose();
      }
    },
    [built]
  );

  const meshes =
    built &&
    built.features === features &&
    built.refLat === refLat &&
    built.refLon === refLon &&
    built.airportElevationFeet === airportElevationFeet &&
    built.edgeStyle === edgeStyle
      ? built.meshes
      : [];

  return (
    <group scale={[1, verticalScale, 1]}>
      {meshes.map((mesh) =>
        mesh ? (
          <group key={mesh.key}>
            {presentation === 'volume' && (
              <mesh geometry={mesh.geometry}>
                <meshStandardMaterial
                  color={mesh.color}
                  transparent
                  opacity={0.15}
                  side={THREE.DoubleSide}
                  depthWrite={false}
                />
              </mesh>
            )}
            <lineSegments geometry={mesh.edgesGeometry}>
              {presentation === 'volume' ? (
                <lineBasicMaterial color={mesh.color} transparent opacity={0.4} />
              ) : (
                <lineBasicMaterial color={outlineColor ?? mesh.color} />
              )}
            </lineSegments>
          </group>
        ) : null
      )}
    </group>
  );
});
