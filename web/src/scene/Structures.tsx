import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type * as THREE from 'three';
import type { SimResult, WasmParams } from '../types';
import { cumulative, sampleSeries, valveOpening } from '../sim/math';
import { playback } from '../sim/playback';
import { Layout, PIPE_UNITS } from './layout';

function WaterBlock({ x, floor, surface, width, depth }: { x: number; floor: number; surface: number; width: number; depth: number }) {
  const height = Math.max(surface - floor, 0.02);
  return (
    <group>
      <mesh position={[x, floor + height / 2, 0]}>
        <boxGeometry args={[width, height, depth]} />
        <meshStandardMaterial color="#1f7ae0" transparent opacity={0.32} depthWrite={false} />
      </mesh>
      <mesh position={[x, floor - 0.15, 0]}>
        <boxGeometry args={[width + 0.3, 0.3, depth + 0.3]} />
        <meshStandardMaterial color="#4a5568" />
      </mesh>
    </group>
  );
}

export function Reservoir({ params, layout }: { params: WasmParams; layout: Layout }) {
  return (
    <WaterBlock x={-2.2} floor={layout.zIn - layout.shell} surface={params.h_reservoir * layout.sy} width={4.4} depth={6} />
  );
}

export function Tailwater({ params, layout }: { params: WasmParams; layout: Layout }) {
  const floor = Math.min(-layout.shell - 1.2, params.tailwater * layout.sy - 0.2);
  return <WaterBlock x={PIPE_UNITS + 4.2} floor={floor} surface={params.tailwater * layout.sy} width={4.4} depth={5} />;
}

/** Gate that slides down across the pipe end as the opening tau(t) falls. */
export function Valve({ result, params, layout }: { result: SimResult | null; params: WasmParams; layout: Layout }) {
  const gate = useRef<THREE.Mesh>(null);
  const jet = useRef<THREE.Mesh>(null);
  const r = Math.max(layout.shell, 0.15);

  useFrame(() => {
    const tau = valveOpening((result?.params ?? params).closure, playback.time);
    if (gate.current) gate.current.position.y = tau * 2 * r;
    if (jet.current) {
      const flow = result ? Math.max(0, sampleSeries(result.time, result.q_valve, playback.time) / result.params.q0) : 1;
      jet.current.visible = flow > 0.01;
      jet.current.scale.set(1, Math.min(flow, 1.5), Math.min(flow, 1.5));
    }
  });

  return (
    <group position={[PIPE_UNITS, 0, 0]}>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[0.35, r, side * r * 1.35]}>
          <boxGeometry args={[0.5, r * 4.4, r * 0.25]} />
          <meshStandardMaterial color="#64748b" />
        </mesh>
      ))}
      <mesh ref={gate}>
        <boxGeometry args={[0.22, r * 2.1, r * 2.4]} />
        <meshStandardMaterial color="#f59e0b" metalness={0.4} roughness={0.4} />
      </mesh>
      <mesh ref={jet} position={[1.4, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[layout.radius * 0.35, layout.radius * 0.5, 2, 12]} />
        <meshBasicMaterial color="#59c3ff" transparent opacity={0.45} depthWrite={false} />
      </mesh>
    </group>
  );
}

export function TurbineRunner({ result, layout }: { result: SimResult; layout: Layout }) {
  const wheel = useRef<THREE.Group>(null);
  const turns = useMemo(() => cumulative(result.time, result.speed_ratio), [result]);
  const size = Math.max(layout.shell * 1.8, 0.5);

  useFrame(() => {
    // Visual rate: one revolution per simulated second at rated speed.
    if (wheel.current) wheel.current.rotation.x = -2 * Math.PI * sampleSeries(result.time, turns, playback.time);
  });

  return (
    <group position={[PIPE_UNITS + 1.7, 0, 0]}>
      <group ref={wheel}>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[size * 0.28, size * 0.28, 0.7, 20]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.35} />
        </mesh>
        {Array.from({ length: 10 }, (_, i) => (
          <group key={i} rotation={[(i / 10) * Math.PI * 2, 0, 0]}>
            <mesh position={[0, size * 0.62, 0]} rotation={[0, 0.5, 0]}>
              <boxGeometry args={[0.45, size * 0.75, 0.08]} />
              <meshStandardMaterial color={i === 0 ? '#ef4444' : '#e2a84b'} metalness={0.5} roughness={0.4} />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}
