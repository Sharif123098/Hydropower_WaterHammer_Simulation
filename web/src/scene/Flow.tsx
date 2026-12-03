import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimResult } from '../types';
import { clamp, locate, sampleField } from '../sim/math';
import { playback } from '../sim/playback';
import { Layout, PIPE_UNITS, axisY } from './layout';

const SLOTS = 60;
const LANES: [number, number][] = [[0, 0], [0.5, 0], [-0.25, 0.43], [-0.25, -0.43]];
const COUNT = SLOTS * LANES.length;
const MAX_POCKETS = 600;

/** Running integral of Q at every node, so particle positions are exact when scrubbing. */
function flowIntegral(r: SimResult): Float32Array {
  const n = r.summary.num_nodes;
  const out = new Float32Array(r.q_frames.length);
  for (let f = 1; f < r.frame_times.length; f++) {
    const dt = r.frame_times[f] - r.frame_times[f - 1];
    for (let i = 0; i < n; i++)
      out[f * n + i] = out[(f - 1) * n + i] + 0.5 * (r.q_frames[f * n + i] + r.q_frames[(f - 1) * n + i]) * dt;
  }
  return out;
}

export function Particles({ result, layout }: { result: SimResult; layout: Layout }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const integral = useMemo(() => flowIntegral(result), [result]);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const nodes = result.summary.num_nodes;
    const frame = locate(result.frame_times, playback.time);
    const q0 = result.params.q0;
    // Visual drift: at steady flow a chevron covers 15% of the pipe in one wave travel time L/a.
    const gain = (0.15 * result.summary.a) / result.params.length / q0;
    const slope = Math.atan2(-layout.zIn, PIPE_UNITS);
    const size = layout.radius * 0.22;
    for (let k = 0; k < COUNT; k++) {
      const lane = k % LANES.length;
      const home = (Math.floor(k / LANES.length) + lane / LANES.length) / SLOTS;
      const travelled = sampleField(integral, nodes, frame, home) * gain * SLOTS;
      const shift = travelled - Math.floor(travelled);
      const s = (home + shift / SLOTS) % 1;
      const rel = sampleField(result.q_frames, nodes, frame, s) / q0;
      dummy.position.set(
        s * PIPE_UNITS,
        axisY(layout, s) + LANES[lane][0] * layout.radius,
        LANES[lane][1] * layout.radius,
      );
      // Cone points along +Y by default: lay it along the pipe, flipped when the flow reverses.
      dummy.rotation.set(0, 0, slope + (rel >= 0 ? -Math.PI / 2 : Math.PI / 2));
      const stretch = clamp(Math.abs(rel), 0, 1.6);
      dummy.scale.set(size * 0.7, size * (0.35 + 1.8 * stretch), size * 0.7);
      dummy.updateMatrix();
      m.setMatrixAt(k, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, COUNT]} frustumCulled={false}>
      <coneGeometry args={[1, 1, 8]} />
      <meshBasicMaterial color="#e8fbff" />
    </instancedMesh>
  );
}

export function Cavities({ result, layout }: { result: SimResult; layout: Layout }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const count = Math.min(result.summary.num_nodes, MAX_POCKETS);

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const nodes = result.summary.num_nodes;
    const frame = locate(result.frame_times, playback.time);
    const stride = nodes / count;
    for (let k = 0; k < count; k++) {
      // On very fine grids each pocket shows the largest cavity among the nodes it covers.
      let volume = 0;
      let node = Math.floor(k * stride);
      for (let i = node; i < Math.min(nodes, Math.floor((k + 1) * stride)); i++) {
        const v0 = result.cavity_frames[frame.i * nodes + i];
        const v = v0 + (result.cavity_frames[frame.j * nodes + i] - v0) * frame.w;
        if (v > volume) {
          volume = v;
          node = i;
        }
      }
      const fraction = volume / result.summary.reach_volume;
      const size = fraction > 1e-4 ? layout.radius * clamp(1.6 * Math.cbrt(fraction), 0.08, 1) : 0;
      const s = node / (nodes - 1);
      dummy.position.set(s * PIPE_UNITS, axisY(layout, s) + layout.radius * 0.35, 0);
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      m.setMatrixAt(k, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh key={count} ref={mesh} args={[undefined, undefined, count]} frustumCulled={false} renderOrder={4}>
      <sphereGeometry args={[1, 14, 10]} />
      <meshBasicMaterial
        color={result.summary.cavity_is_reliable ? '#e6ffff' : '#ff7a1a'}
        transparent
        opacity={0.75}
        depthWrite={false}
      />
    </instancedMesh>
  );
}
