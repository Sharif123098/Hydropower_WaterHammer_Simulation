import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { G } from '../sim/math';
import type { FailureEvent } from '../sim/failure';
import { playback } from '../sim/playback';
import { Layout, axisY } from './layout';

const BITS = 500;

/** Illustrative rupture: a marker, wall fragments and (for a burst) a water spray. The leak is not simulated. */
export function Rupture({ event, layout, rho }: { event: FailureEvent; layout: Layout; rho: number }) {
  const group = useRef<THREE.Group>(null);
  const spray = useRef<THREE.InstancedMesh>(null);
  const shards = useRef<THREE.InstancedMesh>(null);
  const wall = useRef(0);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const R = layout.shell;
  const speed = event.kind === 'burst' || event.kind === 'nozzle' ? Math.sqrt((2 * Math.max(event.value, 0)) / rho) : 0;

  useFrame((_, delta) => {
    const active = playback.time >= event.time - 1e-3;
    if (group.current) group.current.visible = active;
    wall.current = active ? wall.current + Math.min(delta, 0.05) : 0;
    const place = (mesh: THREE.InstancedMesh | null, count: number, scale: number, v: number, loop: boolean) => {
      if (!mesh) return;
      const life = Math.max((2 * v) / G, 1);
      for (let k = 0; k < count; k++) {
        const a = (k * 0.61803398875) % 1;
        const b = (k * 0.75487766625) % 1;
        const raw = wall.current * 0.6 + (loop ? a * life : 0);
        const t = loop ? raw % life : Math.min(raw, life * 0.7);
        const sp = v * (0.35 + 0.65 * b);
        const spread = (a - 0.5) * 1.4;
        dummy.position.set(Math.sin(spread) * sp * t * 0.6, R + Math.cos(spread) * sp * t - 0.5 * G * t * t, (b - 0.5) * sp * t);
        dummy.rotation.set(t * 5 * a, t * 4 * b, 0);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(k, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    };
    place(spray.current, BITS, speed > 0 ? R * 0.07 : 0, speed * 0.6, true);
    place(shards.current, 24, R * 0.22, Math.max(speed * 0.25, 4), false);
  });

  return (
    <group ref={group} position={[event.s * layout.length, axisY(layout, event.s), 0]}>
      <mesh rotation={[0, Math.PI / 2, 0]}>
        <torusGeometry args={[R * 1.15, R * 0.12, 12, 40]} />
        <meshBasicMaterial color="#ff2d55" />
      </mesh>
      <pointLight color="#ff3b30" intensity={R * R * 40} />
      <instancedMesh ref={spray} args={[undefined, undefined, BITS]} frustumCulled={false}>
        <sphereGeometry args={[1, 6, 4]} />
        <meshBasicMaterial color="#bfe9ff" />
      </instancedMesh>
      <instancedMesh ref={shards} args={[undefined, undefined, 24]} frustumCulled={false}>
        <tetrahedronGeometry args={[1]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.7} />
      </instancedMesh>
    </group>
  );
}
