import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { SimResult, WasmParams } from '../types';
import { G, clamp, locate, sampleField, sampleSeries } from '../sim/math';
import { playback } from '../sim/playback';
import { colorAt, colorStops } from './color';
import { Layout, PIPE_UNITS, axisY } from './layout';

const RINGS = 241;
const SIDES = 28;

function tubeGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const count = RINGS * (SIDES + 1);
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(0.5), 3));
  const index: number[] = [];
  for (let r = 0; r < RINGS - 1; r++)
    for (let s = 0; s < SIDES; s++) {
      const a = r * (SIDES + 1) + s;
      const b = a + SIDES + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  g.setIndex(index);
  return g;
}

function shapeTube(g: THREE.BufferGeometry, l: Layout, radiusAt: (s: number) => number) {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const out = pos.array as Float32Array;
  for (let r = 0; r < RINGS; r++) {
    const s = r / (RINGS - 1);
    const radius = radiusAt(s);
    for (let k = 0; k <= SIDES; k++) {
      const angle = (k / SIDES) * Math.PI * 2;
      const o = (r * (SIDES + 1) + k) * 3;
      out[o] = s * PIPE_UNITS;
      out[o + 1] = axisY(l, s) + Math.cos(angle) * radius;
      out[o + 2] = Math.sin(angle) * radius;
    }
  }
  pos.needsUpdate = true;
}

interface Props {
  result: SimResult | null;
  params: WasmParams;
  layout: Layout;
  strain: number; // visual exaggeration factor, 0 = off
}

/** Pressure heatmap wall that breathes with hoop strain, plus an outer shell showing wall thickness. */
export function Pipe({ result, params, layout, strain }: Props) {
  const wall = useMemo(tubeGeometry, []);
  const shell = useMemo(tubeGeometry, []);
  const stops = useMemo(() => (result ? colorStops(result) : null), [result]);
  useEffect(() => () => {
    wall.dispose();
    shell.dispose();
  }, [wall, shell]);

  useFrame(() => {
    // Hoop strain per metre of head change, from the current inputs so stiffness edits show at once.
    const perMetre = (params.rho * G * params.diameter) / (2 * params.wall * params.young);
    const colors = wall.getAttribute('color') as THREE.BufferAttribute;
    const rgb = colors.array as Float32Array;
    const frame = result ? locate(result.frame_times, playback.time) : null;
    const factors = new Float32Array(RINGS).fill(1);
    if (result && frame && stops) {
      const nodes = result.summary.num_nodes;
      for (let r = 0; r < RINGS; r++) {
        const s = r / (RINGS - 1);
        const x = s * result.params.length;
        const h = sampleField(result.h_frames, nodes, frame, s);
        const dh = h - sampleSeries(result.x, result.h_initial, x);
        factors[r] = clamp(1 + perMetre * dh * strain, 0.5, 1.9);
        colorAt(stops, h - sampleSeries(result.x, result.z, x), rgb, r * (SIDES + 1) * 3);
        for (let k = 1; k <= SIDES; k++) {
          const o = r * (SIDES + 1) * 3;
          rgb.copyWithin(o + k * 3, o, o + 3);
        }
      }
      colors.needsUpdate = true;
    }
    const factor = (s: number) => factors[Math.round(s * (RINGS - 1))];
    shapeTube(wall, layout, (s) => layout.radius * factor(s));
    shapeTube(shell, layout, (s) => layout.shell * factor(s));
  });

  return (
    <group>
      <mesh geometry={wall} frustumCulled={false} renderOrder={2}>
        <meshBasicMaterial vertexColors transparent opacity={0.55} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={shell} frustumCulled={false} renderOrder={3}>
        <meshBasicMaterial color="#9fb4d1" wireframe transparent opacity={0.07} depthWrite={false} />
      </mesh>
    </group>
  );
}
