import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimResult } from '../types';
import { G, cumulative, sampleSeries } from '../sim/math';
import type { PeltonSize, RunnerHistory } from '../sim/pelton';
import { playback } from '../sim/playback';
import type { Layout } from './layout';
import { nozzleLength } from './terrain';
import { Machine } from './Machine';
import { bucketGeometry } from './runnerGeometry';
import { Bolts, Steel } from './parts';

const DROPS = 2200;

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
  const jet = useRef<THREE.Group>(null);
  const drops = useRef<THREE.InstancedMesh>(null);
  const flight = useRef(0);
  const clock = useRef(0);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const smoke = useRef<THREE.InstancedMesh>(null);
  const sparks = useRef<THREE.InstancedMesh>(null);
  // With the turbine model off, the wheel still turns with the jet so the plant never loses its runner.
  const idle = useMemo(() => cumulative(result.time, result.q_valve), [result]);
  const R = size.radius;
  const cup = size.bucketWidth / 4;
  const bucket = useMemo(() => bucketGeometry({ halfWidth: cup * 2, height: cup * 1.4, depth: cup * 0.95 }), [cup]);
  useEffect(() => () => bucket.dispose(), [bucket]);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const velocity = useMemo(() => new THREE.Vector3(), []);
  const start = layout.length + nozzleLength(layout);
  const hubX = start + (R + size.bucketWidth / 2) * 1.2; // the jet is tangent to the pitch circle below the hub

  useFrame((_, delta) => {
    const t = playback.time;
    const broken = damagedAt !== null && t >= damagedAt - 1e-6;
    flight.current = broken ? flight.current + Math.min(delta, 0.05) : 0;
    const angle = runner
      ? sampleSeries(result.time, runner.angle, t)
      : (sampleSeries(result.time, idle, t) / result.params.q0) * 10 * Math.PI;
    if (wheel.current) {
      wheel.current.rotation.z = angle + (broken ? flight.current * 18 * Math.exp(-flight.current / 3) : 0);
      const shake = broken ? R * 0.06 * Math.exp(-flight.current / 4) : 0;
      wheel.current.position.set(Math.sin(flight.current * 53) * shake, Math.cos(flight.current * 47) * shake, 0);
    }
    const puff = (mesh: THREE.InstancedMesh | null, count: number, spark: boolean) => {
      if (!mesh) return;
      for (let k = 0; k < count; k++) {
        const a = (k * 0.61803398875) % 1;
        const b = (k * 0.75487766625) % 1;
        const age = (flight.current * (spark ? 1.6 : 0.25) + a) % 1;
        if (spark) {
          const reach = age * R * 3;
          dummy.position.set(Math.cos(b * 6.283) * reach, Math.sin(b * 6.283) * reach - age * age * R * 1.5, (a - 0.5) * R);
          dummy.scale.setScalar(broken ? R * 0.025 * (1 - age) : 0);
        } else {
          dummy.position.set((b - 0.5) * R * (1 + age * 2), age * R * 4, -R * 1.4 + (a - 0.5) * R * (1 + age * 2));
          dummy.scale.setScalar(broken ? R * (0.12 + age * 0.45) * Math.min(flight.current, 1) : 0);
        }
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(k, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    };
    puff(smoke.current, 60, false);
    puff(sparks.current, 120, true);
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
      jet.current.scale.set(1, dj / 2, dj / 2);
    }
    const m = drops.current;
    if (!m) return;
    if (playback.playing) clock.current += Math.min(delta, 0.05) * playback.speed;
    const u = runner ? sampleSeries(result.time, runner.ratio, t) * ((result.params.turbine!.rated_rpm * 2 * Math.PI) / 60) * R : 0;
    // Velocity leaving the bucket (momentum theory with a 15 degree exit angle).
    const vx = u - 0.9 * Math.max(vj - u, 0) * 0.966;
    const life = Math.sqrt((2 * R * 2) / G);
    const slip = Math.max(vj - u, 0);
    for (let k = 0; k < DROPS; k++) {
      const seed = (k * 0.61803398875) % 1;
      const seed2 = (k * 0.75487766625) % 1;
      const seed3 = (k * 0.56984029099) % 1;
      const age = ((clock.current / life + seed3) % 1) * life * 0.7;
      const side = k % 2 ? 1 : -1;
      const sx = vx * (0.35 + 0.8 * seed) + (seed2 - 0.5) * slip * 0.35;
      const sy = (seed2 - 0.65) * vj * 0.12;
      const sz = side * slip * (0.12 + 0.3 * seed);
      dummy.position.set(hubX + sx * age, sy * age - 0.5 * G * age * age + (seed - 0.5) * dj, side * cup * 2 + sz * age);
      const outside = Math.abs(dummy.position.x - hubX) > R * 2.6 || dummy.position.y < -R * 2.4 || Math.abs(dummy.position.z) > R * 2.4;
      const grain = dj > 0 && !outside ? dj * (0.025 + 0.05 * seed2) : 0;
      velocity.set(sx, sy - G * age, sz);
      const pace = velocity.length();
      if (pace > 1e-6) dummy.quaternion.setFromUnitVectors(up, velocity.divideScalar(pace));
      dummy.scale.set(grain, grain * (1 + pace * 0.18), grain);
      dummy.updateMatrix();
      m.setMatrixAt(k, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });

  const jetLength = hubX - start;

  return (
    <group>
      {/* Jet: dense glassy core inside a faint aerated sheath. */}
      <group ref={jet} position={[start + jetLength / 2, 0, 0]}>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.9, 0.97, jetLength, 32, 1, true]} />
          <meshStandardMaterial color="#9fdcff" emissive="#2575b8" emissiveIntensity={0.45} metalness={0.2} roughness={0.08} transparent opacity={0.85} />
        </mesh>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[1.18, 1.02, jetLength, 32, 1, true]} />
          <meshBasicMaterial color="#e8f7ff" transparent opacity={0.22} depthWrite={false} />
        </mesh>
      </group>
      <instancedMesh ref={drops} args={[undefined, undefined, DROPS]} frustumCulled={false}>
        <sphereGeometry args={[1, 6, 4]} />
        <meshStandardMaterial color="#e6f6ff" emissive="#6aa6cc" emissiveIntensity={0.4} transparent opacity={0.75} />
      </instancedMesh>
      <group position={[hubX, R, 0]}>
        <instancedMesh ref={smoke} args={[undefined, undefined, 60]} frustumCulled={false}>
          <sphereGeometry args={[1, 10, 8]} />
          <meshBasicMaterial color="#30343a" transparent opacity={0.28} depthWrite={false} />
        </instancedMesh>
        <instancedMesh ref={sparks} args={[undefined, undefined, 120]} frustumCulled={false}>
          <sphereGeometry args={[1, 5, 4]} />
          <meshBasicMaterial color="#ffb21e" />
        </instancedMesh>
        <group ref={wheel}>
          <Disc R={R} cup={cup} />
          {Array.from({ length: size.buckets }, (_, i) => (
            <group key={i} ref={(g) => { buckets.current[i] = g; }}>
              <mesh geometry={bucket}>
                <meshStandardMaterial color="#c7cdd4" metalness={0.92} roughness={0.24} side={THREE.DoubleSide} />
              </mesh>
              {/* Root lug with its two fixing bolts, joining the bucket to the disc. */}
              <mesh position={[cup * 0.4, cup * 1.75, 0]}>
                <boxGeometry args={[cup * 0.75, cup * 1.25, cup * 1.05]} />
                <Steel color="#aeb6c0" metal={0.9} rough={0.3} />
              </mesh>
              {[1.5, 2.1].map((h) => (
                <mesh key={h} position={[cup * 0.4, cup * h, 0]} rotation={[Math.PI / 2, 0, 0]}>
                  <cylinderGeometry args={[cup * 0.16, cup * 0.16, cup * 1.35, 6]} />
                  <Steel color="#475569" />
                </mesh>
              ))}
            </group>
          ))}
        </group>
        <Machine R={R} cup={cup} />
      </group>
    </group>
  );
}

/** Forged runner disc with a thick rim, relief step, hub flange and bolt circles. Axis along z. */
function Disc({ R, cup }: { R: number; cup: number }) {
  const geometry = useMemo(() => {
    const outer = Math.max(R - cup * 1.55, R * 0.45);
    const profile: [number, number][] = [
      [0.001, cup * 0.95], [R * 0.2, cup * 0.95], [R * 0.26, cup * 0.45], [outer * 0.78, cup * 0.3], [outer * 0.86, cup * 0.5], [outer, cup * 0.5],
      [outer, -cup * 0.5], [outer * 0.86, -cup * 0.5], [outer * 0.78, -cup * 0.3], [R * 0.26, -cup * 0.45], [R * 0.2, -cup * 0.95], [0.001, -cup * 0.95],
    ];
    const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 72);
    g.rotateX(Math.PI / 2);
    return g;
  }, [R, cup]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const outer = Math.max(R - cup * 1.55, R * 0.45);
  return (
    <group>
      <mesh geometry={geometry}>
        <Steel color="#8f9aa8" metal={0.88} rough={0.32} />
      </mesh>
      <group rotation={[0, Math.PI / 2, 0]}>
        <Bolts radius={R * 0.15} count={12} size={R * 0.022} length={cup * 2.25} />
        <Bolts radius={outer * 0.93} count={36} size={R * 0.012} length={cup * 1.15} />
      </group>
      {/* Shaft nut and a key mark that makes rotation easy to follow. */}
      <mesh position={[0, 0, cup * 1.15]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[R * 0.085, R * 0.1, cup * 0.55, 6]} />
        <Steel color="#475569" />
      </mesh>
      <mesh position={[0, outer * 0.55, cup * 0.45]}>
        <boxGeometry args={[R * 0.035, outer * 0.28, cup * 0.12]} />
        <meshStandardMaterial color="#dc2626" />
      </mesh>
    </group>
  );
}