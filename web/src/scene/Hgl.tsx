import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { SimResult } from '../types';
import { locate, sampleField, sampleSeries } from '../sim/math';
import { playback } from '../sim/playback';
import { Layout, axisY } from './layout';

const POINTS = 241;

function ribbonGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(POINTS * 6), 3));
  const index: number[] = [];
  for (let i = 0; i < POINTS - 1; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  g.setIndex(index);
  return g;
}

export interface EnvelopeToggles {
  hgl: boolean;
  max: boolean;
  min: boolean;
  vapour: boolean;
}

export function Hgl({ result, layout, show }: { result: SimResult; layout: Layout; show: EnvelopeToggles }) {
  const ribbon = useMemo(ribbonGeometry, []);
  const crest = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(POINTS * 3), 3));
    return new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#bdf6ff' }));
  }, []);
  useEffect(() => () => {
    ribbon.dispose();
    crest.geometry.dispose();
    (crest.material as THREE.Material).dispose();
  }, [ribbon, crest]);

  const lines = useMemo(() => {
    const build = (values: Float64Array) =>
      Array.from({ length: POINTS }, (_, i) => {
        const s = i / (POINTS - 1);
        const h = sampleSeries(result.x, values, s * result.params.length);
        return [s * layout.length, h, 0] as [number, number, number];
      });
    return { max: build(result.h_max), min: build(result.h_min), vapour: build(result.h_vapour) };
  }, [result, layout]);

  useFrame(() => {
    const frame = locate(result.frame_times, playback.time);
    const a = ribbon.getAttribute('position') as THREE.BufferAttribute;
    const b = crest.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < POINTS; i++) {
      const s = i / (POINTS - 1);
      const y = sampleField(result.h_frames, result.summary.num_nodes, frame, s);
      a.setXYZ(2 * i, s * layout.length, axisY(layout, s), 0);
      a.setXYZ(2 * i + 1, s * layout.length, y, 0);
      b.setXYZ(i, s * layout.length, y, 0);
    }
    a.needsUpdate = true;
    b.needsUpdate = true;
  });

  return (
    <group>
      {show.hgl && (
        <>
          <mesh geometry={ribbon} frustumCulled={false} renderOrder={1}>
            <meshBasicMaterial color="#38d6e8" transparent opacity={0.16} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
          <primitive object={crest} frustumCulled={false} />
        </>
      )}
      {show.max && <Line points={lines.max} color="#ffb02e" lineWidth={1.5} />}
      {show.min && <Line points={lines.min} color="#7f8cff" lineWidth={1.5} />}
      {show.vapour && <Line points={lines.vapour} color="#ff4d5e" lineWidth={1.5} dashed dashSize={layout.length / 80} gapSize={layout.length / 130} />}
    </group>
  );
}
