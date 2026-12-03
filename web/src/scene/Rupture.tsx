import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { FailureEvent } from '../sim/failure';
import { G } from '../sim/math';
import { playback } from '../sim/playback';
import { Layout, axisY } from './layout';
import type { Site } from './terrain';

const DROPS = 1600;
const MIST = 90;
const SHARDS = 36;
const PETALS = 8;
const rnd = (k: number, m: number) => (k * m) % 1;

/**
 * Failure effects: peeled wall petals, a pressure-driven water jet, mist, fragments and ground flooding.
 * Jet speed is sqrt(2P/rho) at the failure pressure. This is a visual effect; the leak is not simulated.
 */
export function Rupture({ event, layout, site, rho }: { event: FailureEvent; layout: Layout; site: Site; rho: number }) {
  const root = useRef<THREE.Group>(null);
  const drops = useRef<THREE.InstancedMesh>(null);
  const mist = useRef<THREE.InstancedMesh>(null);
  const shards = useRef<THREE.InstancedMesh>(null);
  const petals = useRef<(THREE.Group | null)[]>([]);
  const flood = useRef<THREE.Mesh>(null);
  const wall = useRef(0);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const velocity = useMemo(() => new THREE.Vector3(), []);

  const R = layout.shell;
  const x = event.s * layout.length;
  const y = axisY(layout, event.s);
  const floor = site.ground(x, 0) - y; // relative to the pipe axis
  const collapse = event.kind === 'collapse';
  const speed = collapse ? Math.max(R * 3, 2) : Math.min(Math.sqrt((2 * Math.abs(event.value)) / rho), 90);

  useFrame((_, delta) => {
    const active = playback.time >= event.time - 1e-3;
    if (root.current) root.current.visible = active;
    wall.current = active ? wall.current + Math.min(delta, 0.05) : 0;
    const w = wall.current;
    // The jet is strongest at first, then settles as the line depressurises (visual assumption).
    const strength = 0.45 + 0.55 * Math.exp(-w / 6);
    const v = speed * strength;

    const open = Math.min(w / 0.22, 1);
    petals.current.forEach((p, i) => {
      if (p) p.rotation.x = (i % 2 ? 1 : -1) * open * (0.7 + 0.6 * rnd(i + 1, 0.618));
    });

    const d = drops.current;
    if (d) {
      const life = Math.max((2 * v) / G, 0.6);
      for (let k = 0; k < DROPS; k++) {
        const a = rnd(k + 1, 0.6180339887);
        const b = rnd(k + 1, 0.7548776662);
        const c = rnd(k + 1, 0.5698402909);
        const t = (w + a * life) % life;
        const born = w - t > 0;
        const sp = v * (0.75 + 0.25 * b);
        const fan = (a - 0.5) * 0.7;
        const turn = (c - 0.5) * 0.9;
        velocity.set(Math.sin(fan) * sp, Math.cos(fan) * Math.cos(turn) * sp - G * t, Math.sin(turn) * sp);
        dummy.position.set(Math.sin(fan) * sp * t + (b - 0.5) * R, R + Math.cos(fan) * Math.cos(turn) * sp * t - 0.5 * G * t * t, Math.sin(turn) * sp * t);
        const alive = born && dummy.position.y > floor;
        const s = alive ? R * (0.025 + 0.05 * c) : 0;
        const pace = velocity.length();
        dummy.quaternion.setFromUnitVectors(up, velocity.normalize());
        dummy.scale.set(s, s * (1 + pace * 0.12), s);
        dummy.updateMatrix();
        d.setMatrixAt(k, dummy.matrix);
      }
      d.instanceMatrix.needsUpdate = true;
    }

    const m = mist.current;
    if (m) {
      for (let k = 0; k < MIST; k++) {
        const a = rnd(k + 1, 0.6180339887);
        const b = rnd(k + 1, 0.7548776662);
        const age = (w * 0.35 + a) % 1;
        const rise = Math.min((v * v) / (2 * G), R * 30);
        dummy.position.set((b - 0.5) * R * (3 + 16 * age), R + rise * Math.sin(age * 2.4) * (0.3 + 0.7 * a), (a * b - 0.25) * R * 16 * age);
        dummy.quaternion.identity();
        dummy.scale.setScalar(w > a * 2 ? R * (0.4 + 2.2 * age) * (1 - age * 0.5) : 0);
        dummy.updateMatrix();
        m.setMatrixAt(k, dummy.matrix);
      }
      m.instanceMatrix.needsUpdate = true;
    }

    const f = shards.current;
    if (f) {
      for (let k = 0; k < SHARDS; k++) {
        const a = rnd(k + 1, 0.6180339887);
        const b = rnd(k + 1, 0.7548776662);
        const v0 = Math.max(speed * 0.35, 4) * (0.4 + 0.6 * b);
        const fan = (a - 0.5) * 2;
        const vy = Math.cos(fan) * v0;
        // Fall back and stay where the fragment lands.
        const land = (vy + Math.sqrt(vy * vy + 2 * G * Math.max(R - floor, 0))) / G;
        const t = Math.min(w, land);
        dummy.position.set(Math.sin(fan) * v0 * t * 0.7, R + vy * t - 0.5 * G * t * t, (b - 0.5) * v0 * t);
        dummy.rotation.set(t * 7 * a, t * 5 * b, t * 3);
        dummy.scale.set(R * 0.35 * (0.4 + a), R * 0.05, R * 0.25 * (0.4 + b));
        dummy.updateMatrix();
        f.setMatrixAt(k, dummy.matrix);
      }
      f.instanceMatrix.needsUpdate = true;
    }
    if (flood.current) flood.current.scale.setScalar(Math.min(R * 2 + Math.sqrt(w) * R * 6, site.corridor * 0.95));
  });

  return (
    <group ref={root} position={[x, y, 0]}>
      {!collapse && (
        <>
          <mesh position={[0, R * 1.2, 0]} scale={[R * 1.5, R * 0.14, R * 0.55]}>
            <sphereGeometry args={[1, 20, 12]} />
            <meshBasicMaterial color="#05070a" />
          </mesh>
          {Array.from({ length: PETALS }, (_, i) => {
            const side = i % 2 ? 1 : -1;
            return (
              <group key={i} ref={(g) => { petals.current[i] = g; }} position={[(Math.floor(i / 2) - 1.5) * R * 0.75, R * 1.18, side * R * 0.5]}>
                <mesh position={[0, 0, -side * R * 0.3]} rotation={[0, side * 0.3 * (i % 3), -Math.PI / 2]} scale={[1, 1, side]}>
                  <coneGeometry args={[R * 0.42, R * 0.75, 3, 1, true]} />
                  <meshStandardMaterial color="#6b7f91" metalness={0.7} roughness={0.45} side={THREE.DoubleSide} />
                </mesh>
              </group>
            );
          })}
        </>
      )}
      <instancedMesh ref={drops} args={[undefined, undefined, DROPS]} frustumCulled={false}>
        <sphereGeometry args={[1, 6, 4]} />
        <meshStandardMaterial color="#dff3ff" emissive="#5b8fb0" emissiveIntensity={0.5} transparent opacity={0.85} />
      </instancedMesh>
      <instancedMesh ref={mist} args={[undefined, undefined, MIST]} frustumCulled={false} renderOrder={5}>
        <sphereGeometry args={[1, 10, 8]} />
        <meshBasicMaterial color={collapse ? '#a39a86' : '#eef8ff'} transparent opacity={0.1} depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={shards} args={[undefined, undefined, SHARDS]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#5d7285" metalness={0.6} roughness={0.5} />
      </instancedMesh>
      <mesh ref={flood} position={[0, floor + 0.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[1, 48]} />
        <meshStandardMaterial color="#2b6a8f" metalness={0.4} roughness={0.2} transparent opacity={0.75} depthWrite={false} />
      </mesh>
    </group>
  );
}