import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimResult } from '../types';
import { G, sampleSeries } from '../sim/math';
import type { PeltonSize, RunnerHistory } from '../sim/pelton';
import { playback } from '../sim/playback';
import type { Layout } from './layout';
import { nozzleLength } from './Structures';

const DROPS = 700;

interface Props {
  result: SimResult;
  layout: Layout;
  size: PeltonSize;
  runner: RunnerHistory | null;
  damagedAt: number | null;
}

/** Pelton runner, generator, and the water jet that strikes the buckets and falls into the pit. */
export function PeltonTurbine({ result, layout, size, runner, damagedAt }: Props) {
  const wheel = useRef<THREE.Group>(null);
  const buckets = useRef<(THREE.Group | null)[]>([]);
  const jet = useRef<THREE.Mesh>(null);
  const drops = useRef<THREE.InstancedMesh>(null);
  const flight = useRef(0);
  const clock = useRef(0);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const R = size.radius;
  const cup = size.bucketWidth / 4;
  const start = layout.length + nozzleLength(layout);
  const hubX = start + (R + size.bucketWidth / 2) * 1.2; // the jet is tangent to the pitch circle below the hub

  useFrame((_, delta) => {
    const t = playback.time;
    const broken = damagedAt !== null && t >= damagedAt - 1e-6;
    flight.current = broken ? flight.current + Math.min(delta, 0.05) : 0;
    const angle = runner ? sampleSeries(result.time, runner.angle, t) : 0;
    if (wheel.current) wheel.current.rotation.z = angle;
    buckets.current.forEach((b, i) => {
      if (!b) return;
      const a = (i / size.buckets) * Math.PI * 2;
      const off = broken && i % 3 === 0 ? Math.min(flight.current, 2.5) : 0;
      // Torn buckets fly outwards and drop.
      b.position.set(Math.sin(a) * R * (1 + off * 1.4), -Math.cos(a) * R * (1 + off * 1.4) - off * off * R * 0.35, off * R * (i % 2 ? 0.5 : -0.5));
      b.rotation.set(off * 4, off * 3, a);
    });

    const q = Math.max(sampleSeries(result.time, result.q_valve, t), 0);
    const head = Math.max(sampleSeries(result.time, result.h_valve, t) - result.params.tailwater, 0);
    const vj = 0.98 * Math.sqrt(2 * G * head);
    const dj = vj > 0.1 ? Math.sqrt((4 * q) / (Math.PI * vj)) : 0;
    if (jet.current) {
      jet.current.visible = dj > size.jetDiameter * 0.02;
      jet.current.scale.set(dj / 2, 1, dj / 2);
    }
    const m = drops.current;
    if (!m) return;
    if (playback.playing) clock.current += Math.min(delta, 0.05) * playback.speed;
    const u = runner ? sampleSeries(result.time, runner.ratio, t) * ((result.params.turbine!.rated_rpm * 2 * Math.PI) / 60) * R : 0;
    // Velocity leaving the bucket (momentum theory with a 15 degree exit angle).
    const vx = u - 0.9 * Math.max(vj - u, 0) * 0.966;
    const life = Math.sqrt((2 * R * 2) / G);
    for (let k = 0; k < DROPS; k++) {
      const seed = (k * 0.61803398875) % 1;
      const age = ((clock.current / life + k / DROPS) % 1) * life;
      const side = k % 2 ? 1 : -1;
      dummy.position.set(
        hubX + vx * age * (0.5 + 0.5 * seed),
        -0.5 * G * age * age + (seed - 0.5) * dj,
        side * (cup + age * Math.max(vj - u, 0) * 0.25 * (0.4 + seed)),
      );
      const outside = Math.abs(dummy.position.x - hubX) > R * 3.5 || dummy.position.y < -R * 2.4;
      dummy.scale.setScalar(dj > 0 && !outside ? dj * 0.09 : 0);
      dummy.updateMatrix();
      m.setMatrixAt(k, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });

  const jetLength = hubX - start;
  const color = damagedAt !== null ? '#c2410c' : '#d4a24c';

  return (
    <group>
      <mesh ref={jet} position={[start + jetLength / 2, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[1, 1, jetLength, 20]} />
        <meshStandardMaterial color="#7dd3fc" emissive="#1d4ed8" emissiveIntensity={0.4} transparent opacity={0.8} />
      </mesh>
      <instancedMesh ref={drops} args={[undefined, undefined, DROPS]} frustumCulled={false}>
        <sphereGeometry args={[1, 6, 4]} />
        <meshBasicMaterial color="#bae6fd" />
      </instancedMesh>
      <group position={[hubX, R, 0]}>
        <group ref={wheel}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[R * 0.82, R * 0.82, cup * 0.8, 48]} />
            <meshStandardMaterial color="#aab6c8" metalness={0.8} roughness={0.3} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[R * 0.22, R * 0.22, cup * 3, 32]} />
            <meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.35} />
          </mesh>
          {Array.from({ length: size.buckets }, (_, i) => (
            <group key={i} ref={(g) => { buckets.current[i] = g; }}>
              <mesh position={[0, cup * 0.9, 0]}>
                <boxGeometry args={[cup * 0.5, cup * 1.8, cup * 0.45]} />
                <meshStandardMaterial color={color} metalness={0.7} roughness={0.35} />
              </mesh>
              {[-1, 1].map((side) => (
                <mesh key={side} position={[0, 0, side * cup]} scale={[0.8, 1.15, 1]}>
                  <sphereGeometry args={[cup, 18, 12, Math.PI / 2, Math.PI]} />
                  <meshStandardMaterial color={color} metalness={0.75} roughness={0.3} side={THREE.DoubleSide} />
                </mesh>
              ))}
            </group>
          ))}
        </group>
        <mesh position={[0, 0, -R * 0.9]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[R * 0.1, R * 0.1, R * 1.8, 20]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0, -R * 2.1]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[R * 0.8, R * 0.8, R * 0.9, 40]} />
          <meshStandardMaterial color="#2563eb" metalness={0.45} roughness={0.5} />
        </mesh>
        {/* Back half of the casing only, so the runner stays visible. */}
        <mesh position={[0, 0, -cup * 2.6]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[R * 1.38, R * 1.38, cup * 0.2, 48, 1, false]} />
          <meshStandardMaterial color="#334155" transparent opacity={0.45} />
        </mesh>
      </group>
    </group>
  );
}
