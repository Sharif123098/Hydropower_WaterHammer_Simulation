import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type * as THREE from 'three';
import type { SimResult, WasmParams } from '../types';
import { sampleSeries, valveOpening } from '../sim/math';
import type { PeltonSize } from '../sim/pelton';
import { playback } from '../sim/playback';
import { Layout, axisY } from './layout';

export const nozzleLength = (l: Layout) => Math.max(l.radius * 2.2, 0.05);

export function Reservoir({ params, layout }: { params: WasmParams; layout: Layout }) {
  const floor = layout.zIn - layout.shell * 2;
  const depth = Math.max(params.h_reservoir - floor, 0.05);
  const size = Math.max(depth * 0.8, layout.radius * 12);
  return (
    <group position={[-size / 2, 0, 0]}>
      <mesh position={[0, floor + depth / 2, 0]}>
        <boxGeometry args={[size, depth, size]} />
        <meshStandardMaterial color="#1f7ae0" transparent opacity={0.3} depthWrite={false} />
      </mesh>
      <mesh position={[0, floor - size * 0.02, 0]}>
        <boxGeometry args={[size * 1.05, size * 0.04, size * 1.05]} />
        <meshStandardMaterial color="#4a5568" />
      </mesh>
    </group>
  );
}

/** Concrete saddle supports every few diameters, which also gives a sense of scale. */
export function Supports({ layout, floor }: { layout: Layout; floor: number }) {
  const count = Math.min(80, Math.max(3, Math.round(layout.length / (20 * layout.radius))));
  return (
    <group>
      {Array.from({ length: count }, (_, i) => {
        const s = (i + 0.5) / count;
        const top = axisY(layout, s) - layout.shell;
        const h = Math.max(top - floor, 0.01);
        return (
          <mesh key={i} position={[s * layout.length, floor + h / 2, 0]}>
            <boxGeometry args={[layout.radius * 0.7, h, layout.radius * 2.2]} />
            <meshStandardMaterial color="#6b7280" />
          </mesh>
        );
      })}
    </group>
  );
}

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

/** Powerhouse pit with tailwater and a 1.75 m person for scale. */
export function Powerhouse({ params, layout, size }: { params: WasmParams; layout: Layout; size: PeltonSize }) {
  const R = size.radius + size.bucketWidth / 2;
  const width = Math.max(R * 7, 5);
  const x = layout.length + nozzleLength(layout) + R * 1.2;
  const floor = -R * 1.2;
  // A Pelton wheel runs in air: water is never drawn above the pit level under the buckets.
  const water = Math.min(params.tailwater, floor + size.radius * 0.3);
  const waterFloor = floor - size.radius;
  return (
    <group position={[x, 0, 0]}>
      <mesh position={[0, (water + waterFloor) / 2, 0]}>
        <boxGeometry args={[width, Math.max(water - waterFloor, 0.02), width * 0.7]} />
        <meshStandardMaterial color="#1f7ae0" transparent opacity={0.45} depthWrite={false} />
      </mesh>
      <mesh position={[0, waterFloor - 0.1, 0]}>
        <boxGeometry args={[width * 1.1, 0.2, width * 0.8]} />
        <meshStandardMaterial color="#4a5568" />
      </mesh>
      <group position={[width * 0.65, waterFloor, width * 0.2]}>
        <mesh position={[0, 0.75, 0]}>
          <capsuleGeometry args={[0.22, 1.0, 4, 10]} />
          <meshStandardMaterial color="#fbbf24" />
        </mesh>
        <mesh position={[0, 1.6, 0]}>
          <sphereGeometry args={[0.15, 16, 12]} />
          <meshStandardMaterial color="#fcd9b6" />
        </mesh>
      </group>
    </group>
  );
}
