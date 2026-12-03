import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type * as THREE from 'three';
import type { SimResult, WasmParams } from '../types';
import { valveOpening } from '../sim/math';
import { playback } from '../sim/playback';
import type { Layout } from './layout';
import { nozzleLength } from './terrain';

/** Nozzle with a moving needle (the solver's valve): the needle plugs the outlet as tau falls. */
export function Nozzle({ result, params, layout, jetDiameter }: { result: SimResult | null; params: WasmParams; layout: Layout; jetDiameter: number }) {
  const needle = useRef<THREE.Group>(null);
  const len = nozzleLength(layout);
  const outlet = Math.min(jetDiameter * 0.62, layout.radius);
  useFrame(() => {
    const tau = valveOpening((result?.params ?? params).closure, playback.time);
    if (needle.current) needle.current.position.x = len - outlet * 1.2 - tau * outlet * 2;
  });
  return (
    <group position={[layout.length, 0, 0]}>
      <mesh position={[len / 2, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
        <cylinderGeometry args={[outlet, layout.shell, len, 32, 1, true]} />
        <meshStandardMaterial color="#8795ab" metalness={0.7} roughness={0.35} transparent opacity={0.55} side={2} />
      </mesh>
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[layout.shell * 1.18, layout.shell * 1.18, layout.radius * 0.18, 32, 1, true]} />
        <meshStandardMaterial color="#475569" metalness={0.6} side={2} />
      </mesh>
      <group ref={needle}>
        <mesh rotation={[0, 0, -Math.PI / 2]} position={[outlet * 1.2, 0, 0]}>
          <coneGeometry args={[outlet * 0.9, outlet * 2.4, 24]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.7} roughness={0.3} />
        </mesh>
        <mesh rotation={[0, 0, Math.PI / 2]} position={[-len * 0.35, 0, 0]}>
          <cylinderGeometry args={[outlet * 0.22, outlet * 0.22, len * 0.7, 12]} />
          <meshStandardMaterial color="#b45309" metalness={0.6} />
        </mesh>
      </group>
    </group>
  );
}