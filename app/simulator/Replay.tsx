import { Canvas } from '@react-three/fiber';
import { Line, OrbitControls } from '@react-three/drei';
import { useState, useEffect, useMemo } from 'react';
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
  const [playing, setPlaying] = useState(false);
  const path = useMemo(
    () => report.track.map(([x, y, z]): [number, number, number] => [x, y * 5, z]),
    [report]
  );
  const last = path.length - 1;
  const running = playing && index < last;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setIndex((i) => Math.min(i + 1, last)), 50);
    return () => clearInterval(timer);
  }, [running, last]);

  const ground = altToY(airport.elevation, 5);
  const reference = useMemo(
    () => report.procedure.map(([x, z]): [number, number, number] => [x, ground + 0.01, z]),
    [report, ground]
  );
  // Frame both paths, including fixes outside the FAA plan viewport.
  const { target, camera, radius } = useMemo(() => {
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (const point of [...reference, ...path]) {
      point.forEach((value, i) => {
        lo[i] = Math.min(lo[i], value);
        hi[i] = Math.max(hi[i], value);
      });
    }
    const middle = (i: number) => (lo[i] + hi[i]) / 2;
    const target: [number, number, number] = [middle(0), middle(1), middle(2)];
    const radius = Math.max(2, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
    const position: [number, number, number] = [
      target[0] + radius,
      target[1] + radius * 1.2,
      target[2] + radius
    ];
    return { target, radius, camera: { position, far: radius * 20 } };
  }, [reference, path]);
  return (
    <div>
      <div style={{ height: 320 }}>
        <Canvas frameloop="demand" camera={camera}>
          <ApproachPlateSurface
            plate={plate}
            refLat={airport.lat}
            refLon={airport.lon}
            airportElevationFeet={airport.elevation}
            verticalScale={5}
          />
          <Line points={reference} color="#cf007e" lineWidth={3} />
          {path.length > 1 && <Line points={path} color="#228aff" lineWidth={3} />}
          <mesh position={path[index]} renderOrder={3}>
            <sphereGeometry args={[radius * 0.05]} />
            <meshBasicMaterial color="#ff9400" depthTest={false} transparent toneMapped={false} />
          </mesh>
          <OrbitControls makeDefault target={target} />
        </Canvas>
      </div>
      <button
        disabled={!last}
        onClick={() => {
          if (index === last) setIndex(0);
          setPlaying(!running);
        }}
      >
        {running ? 'Pause replay' : 'Play 20×'}
      </button>{' '}
      <label>
        Replay · {Math.round(report.track[index][3])} s · 5× vertical
        <input
          aria-label="Replay time"
          style={{ width: '100%' }}
          type="range"
          max={path.length - 1}
          value={index}
          onChange={(e) => {
            setPlaying(false);
            setIndex(Number(e.target.value));
          }}
        />
      </label>
    </div>
  );
}
