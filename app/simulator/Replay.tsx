import { Canvas } from '@react-three/fiber';
import { Line, OrbitControls } from '@react-three/drei';
import { useState } from 'react';
import type { Airport } from '@/lib/cifp/parser';
import type { ApproachPlate } from '@/lib/types';
import { ApproachPlateSurface } from '../scene/ApproachPlateSurface';
import { altToY } from '../scene/approach-path/coordinates';
import type { Report } from './flight';
export default function Replay({
  report,
  plate,
  airport
}: {
  report: Report;
  plate: ApproachPlate;
  airport: Airport;
}) {
  const [index, setIndex] = useState(0);
  const path = report.track.map(([x, y, z]): [number, number, number] => [x, y * 5, z]);
  const ground = altToY(airport.elevation, 5);
  const radius = report.procedure.reduce((r, [x, z]) => Math.max(r, Math.hypot(x, z)), 5);
  return (
    <div>
      <div style={{ height: 320 }}>
        <Canvas
          frameloop="demand"
          camera={{ position: [radius, radius * 1.3, radius], far: radius * 10 }}
        >
          <ApproachPlateSurface
            plate={plate}
            refLat={airport.lat}
            refLon={airport.lon}
            airportElevationFeet={airport.elevation}
            verticalScale={5}
          />
          <Line
            points={report.procedure.map(([x, z]) => [x, ground + 0.01, z])}
            color="#cf007e"
            lineWidth={3}
          />
          {path.length > 1 && <Line points={path} color="#228aff" lineWidth={3} />}
          <mesh position={path[index]}>
            <sphereGeometry args={[radius * 0.014]} />
            <meshBasicMaterial color="#ffa800" />
          </mesh>
          <OrbitControls makeDefault />
        </Canvas>
      </div>
      <label>
        Replay · {Math.round(report.track[index][3])} s · 5× vertical
        <input
          aria-label="Replay time"
          style={{ width: '100%' }}
          type="range"
          max={path.length - 1}
          value={index}
          onChange={(e) => setIndex(Number(e.target.value))}
        />
      </label>
    </div>
  );
}
