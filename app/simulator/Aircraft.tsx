import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Session } from './session';

// Billboard the silhouette so it remains recognizable in low-angle views.
// One half of the fuselage, wing and tail, mirrored about the centerline.
const half = [
  [0, 1],
  [0.12, 0.78],
  [0.075, -0.87],
  [0, -0.87],
  [0.1, 0.24],
  [0.93, -0.14],
  [0.93, -0.31],
  [0.09, -0.15],
  [0.07, -0.68],
  [0.36, -0.85],
  [0.36, -0.96],
  [0.07, -0.87]
];
const vertices = new Float32Array(
  [-1, 1].flatMap((side) =>
    [0, 4, 8].flatMap((i) =>
      [i, i + 1, i + 2, i, i + 2, i + 3].flatMap((j) => [side * half[j][0], half[j][1], 0])
    )
  )
);

export function Aircraft({
  session,
  verticalScale,
  curved
}: {
  session: Session;
  verticalScale: number;
  curved: boolean;
}) {
  const { update, ended } = useSyncExternalStore(session.subscribe, session.read, session.read);
  const marker = useRef<THREE.Group>(null);
  const icon = useRef<THREE.Mesh>(null);
  const [origin, nose] = useMemo(() => [new THREE.Vector3(), new THREE.Vector3()], []);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    invalidate();
  }, [update, ended, verticalScale, curved, invalidate]);
  useFrame(({ camera, viewport, size }) => {
    if (!marker.current || !icon.current || !update) return;
    const height = viewport.getCurrentViewport(camera, marker.current.position).height;
    marker.current.scale.setScalar((18 * height) / size.height);
    marker.current.quaternion.copy(camera.quaternion);
    const yaw = update.pose[4];
    origin.copy(marker.current.position).project(camera);
    nose.set(-Math.sin(yaw), 0, -Math.cos(yaw)).add(marker.current.position).project(camera);
    icon.current.rotation.z = Math.atan2(
      (origin.x - nose.x) * size.width,
      (nose.y - origin.y) * size.height
    );
  });
  if (!update || ended) return null;
  const [x, y, z, drop] = update.pose;
  return (
    <group
      renderOrder={1100}
      ref={marker}
      position={[x, (y - (curved ? drop : 0)) * verticalScale, z]}
    >
      <mesh renderOrder={1000}>
        <circleGeometry args={[1.1, 48]} />
        <meshBasicMaterial
          color="#090b1b"
          transparent
          opacity={0.82}
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
      <mesh renderOrder={1001}>
        <ringGeometry args={[1.02, 1.1, 48]} />
        <meshBasicMaterial
          color="#ffda70"
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      <mesh ref={icon} renderOrder={1002}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[vertices, 3]} />
        </bufferGeometry>
        <meshBasicMaterial
          side={THREE.DoubleSide}
          color="#ffda70"
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}
