import { latLonToLocal } from '../scene/approach-path/coordinates';
import {
  evaluateBilinear,
  fitBilinearModel,
  type GeoReferenceMetadata
} from '../scene/plate/plate-data';

// Invert the scene's bilinear map numerically in the airport tangent plane.
export function plateProjection(meta: GeoReferenceMetadata, lat: number, lon: number) {
  const {
    mediaBox: [left, bottom, right, top],
    bbox: [west, south, east, north],
    controlPoints
  } = meta;
  const local = controlPoints;
  const xModel = fitBilinearModel(local, (p) => latLonToLocal(p.lat, p.lon, lat, lon).x);
  const zModel = fitBilinearModel(local, (p) => latLonToLocal(p.lat, p.lon, lat, lon).z);
  if (!xModel || !zModel || !(right > left && top > bottom && east > west && north > south))
    throw Error('Invalid plate georeference');
  const project = (x: number, z: number) => {
    let u = 0.5,
      v = 0.5;
    for (let i = 0; i < 8; i++) {
      const dx = x - evaluateBilinear(xModel, u, v),
        dz = z - evaluateBilinear(zModel, u, v);
      const a = xModel[1] + xModel[3] * v,
        b = xModel[2] + xModel[3] * u,
        c = zModel[1] + zModel[3] * v,
        d = zModel[2] + zModel[3] * u;
      const det = a * d - b * c;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-9)
        throw Error('Degenerate plate georeference');
      u += (d * dx - b * dz) / det;
      v += (a * dz - c * dx) / det;
    }
    return [west - left + u * (east - west), top - south - v * (north - south)] as const;
  };
  project(0, 0);
  return {
    width: right - left,
    height: top - bottom,
    clip: { x: west - left, y: top - north, width: east - west, height: north - south },
    project
  };
}
