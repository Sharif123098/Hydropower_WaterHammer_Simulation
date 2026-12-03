import { useFrame } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Layout, axisY } from './layout';
import type { Site } from './terrain';

/** Sample positions that bunch up around the places that need detail. */
function axis(lo: number, hi: number, count: number, focus: [number, number][]): number[] {
  const set = new Set<number>();
  for (let i = 0; i <= count; i++) set.add(lo + ((hi - lo) * i) / count);
  for (const [c, w] of focus) for (let i = -30; i <= 30; i++) set.add(c + (w * i) / 30);
  return [...set].filter((v) => v >= lo && v <= hi).sort((a, b) => a - b);
}

function Terrain({ layout, site }: { layout: Layout; site: Site }) {
  const geometry = useMemo(() => {
    const { house, reach, corridor } = site;
    const wide = corridor + reach * 1.4;
    const xs = axis(-reach, layout.length + reach, 200, [[house.x, house.width * 1.2], [0, corridor * 0.3]]);
    const zs = axis(-wide, wide, 90, [[0, corridor * 1.5], [0, site.wheel * 4]]);
    const pos: number[] = [];
    const col: number[] = [];
    const index: number[] = [];
    const color = new THREE.Color();
    for (const x of xs)
      for (const z of zs) {
        const y = site.ground(x, z);
        pos.push(x, y, z);
        const high = (y - site.ground(x, 0)) / site.damTop;
        const grain = 0.5 + 0.5 * Math.sin(x * 1.7 + z * 2.3) * Math.sin(x * 0.13 - z * 0.19);
        if (high < 0.01) color.set('#8a8272');
        else if (high < 0.75) color.set('#4f7a3a').lerp(new THREE.Color('#6f8f45'), grain);
        else color.set('#77736b').lerp(new THREE.Color('#a8a49c'), grain);
        col.push(color.r, color.g, color.b);
      }
    const n = zs.length;
    for (let i = 0; i < xs.length - 1; i++)
      for (let k = 0; k < n - 1; k++) {
        const a = i * n + k;
        index.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  }, [layout, site]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial vertexColors roughness={1} side={THREE.DoubleSide} />
    </mesh>
  );
}

function Water({ x0, x1, y, width, opacity }: { x0: number; x1: number; y: number; width: number; opacity: number }) {
  const geometry = useMemo(() => {
    const g = new THREE.PlaneGeometry(x1 - x0, width, 90, 60);
    g.rotateX(-Math.PI / 2);
    return g;
  }, [x0, x1, width]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(({ clock }) => {
    const p = geometry.getAttribute('position') as THREE.BufferAttribute;
    const t = clock.elapsedTime;
    for (let i = 0; i < p.count; i++) p.setY(i, 0.07 * (Math.sin(p.getX(i) * 0.7 + t * 1.6) + Math.sin(p.getZ(i) * 1.1 - t * 1.2)));
    p.needsUpdate = true;
    geometry.computeVertexNormals();
  });
  return (
    <mesh geometry={geometry} position={[(x0 + x1) / 2, y, 0]} renderOrder={1}>
      <meshStandardMaterial color="#1d6f9e" metalness={0.35} roughness={0.18} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}

function Box({ at, size, color, opacity = 1 }: { at: [number, number, number]; size: [number, number, number]; color: string; opacity?: number }) {
  return (
    <mesh position={at}>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} roughness={0.8} transparent={opacity < 1} opacity={opacity} depthWrite={opacity === 1} />
    </mesh>
  );
}

function Dam({ layout, site }: { layout: Layout; site: Site }) {
  const { damTop, reservoirBed, corridor, head } = site;
  const height = damTop - reservoirBed;
  const thick = Math.max(height * 0.08, 0.8);
  const span = (corridor + head * 1.6) * 2;
  return (
    <group>
      <Box at={[-thick / 2, reservoirBed + height / 2, 0]} size={[thick, height, span]} color="#b9b5ab" />
      <Box at={[-thick / 2, damTop + 0.25, 0]} size={[thick * 1.5, 0.5, span]} color="#6b6e73" />
      {Array.from({ length: 11 }, (_, i) => (
        <Box key={i} at={[0.15 * thick, reservoirBed + height / 2, ((i - 5) / 11) * span + span / 22]} size={[thick * 0.3, height, thick * 0.35]} color="#a5a196" />
      ))}
      {/* Intake collar where the penstock leaves the dam. */}
      <mesh position={[thick * 0.2, layout.zIn, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[layout.shell * 1.6, layout.shell * 1.6, thick * 0.5, 32, 1, true]} />
        <meshStandardMaterial color="#475569" side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

function Supports({ layout, site }: { layout: Layout; site: Site }) {
  const end = site.house.x - site.house.width / 2 - 1;
  const count = Math.min(90, Math.max(3, Math.round(layout.length / Math.max(20 * layout.radius, 2))));
  return (
    <group>
      {Array.from({ length: count }, (_, i) => {
        const x = Math.min(((i + 0.5) / count) * layout.length, end);
        const top = axisY(layout, x / layout.length) - layout.radius * 0.7;
        const bottom = site.ground(x, 0) - 0.2;
        return <Box key={i} at={[x, (top + bottom) / 2, 0]} size={[layout.radius * 0.8, Math.max(top - bottom, 0.05), layout.radius * 2.5]} color="#9a968c" />;
      })}
    </group>
  );
}

/** Cutaway powerhouse: the front wall and most of the roof are left open so the machine stays visible. */
function Powerhouse({ site }: { site: Site }) {
  const { house, slab, bed, wheel } = site;
  const { width: w, depth: d, height: h } = house;
  const t = Math.max(w * 0.02, 0.2);
  const side = d / 2 - wheel;
  const wallH = h + (slab - bed);
  return (
    <group position={[house.x, 0, 0]}>
      {[-1, 1].map((s) => (
        <Box key={s} at={[0, (slab + bed) / 2, s * (wheel + side / 2)]} size={[w, slab - bed, side]} color="#a8a49a" />
      ))}
      <Box at={[0, bed + wallH / 2, -d / 2]} size={[w, wallH, t]} color="#d8d2c4" />
      <Box at={[w / 2, slab + h * 0.75, -d / 4]} size={[t, h * 0.5, d / 2]} color="#cfc9bb" />
      {Array.from({ length: 5 }, (_, i) => (
        <Box key={i} at={[((i - 2) / 5) * w, slab + h * 0.62, -d / 2 + t]} size={[w * 0.1, h * 0.3, t * 0.5]} color="#7dc4ea" />
      ))}
      {[-1, 0, 1].map((i) => (
        <group key={i}>
          <Box at={[(i * w) / 2.05, slab + h / 2, -d / 2 + t * 2]} size={[t * 1.5, h, t * 1.5]} color="#64748b" />
          <Box at={[(i * w) / 2.05, slab + h, -d / 4]} size={[t, t, d / 2]} color="#64748b" />
        </group>
      ))}
      <Box at={[0, slab + h + t, -d * 0.36]} size={[w * 1.08, t, d * 0.36]} color="#9f3f35" />
      {/* Generator pedestal and control cabinets. */}
      <Box at={[-site.wheel * 0.6, slab + wheel * 0.2, -wheel * 2.2]} size={[wheel * 1.8, wheel * 0.4, wheel * 1.4]} color="#7c7a74" />
      {[0, 1, 2].map((i) => (
        <Box key={i} at={[w * 0.22 + i * 1.0, slab + 1, -d / 2 + 0.8]} size={[0.8, 2, 0.6]} color="#3f6b57" />
      ))}
      {/* 1.75 m operator for scale. */}
      <group position={[w * 0.32, slab, wheel + side * 0.5]}>
        <mesh position={[0, 0.72, 0]}>
          <capsuleGeometry args={[0.22, 1.0, 4, 10]} />
          <meshStandardMaterial color="#1e3a8a" />
        </mesh>
        <mesh position={[0, 1.58, 0]}>
          <sphereGeometry args={[0.16, 16, 12]} />
          <meshStandardMaterial color="#facc15" />
        </mesh>
      </group>
      {/* Handrails beside the turbine pit. */}
      {[-1, 1].map((s) => (
        <group key={s}>
          <Box at={[0, slab + 1.05, s * wheel * 1.05]} size={[w, 0.07, 0.07]} color="#facc15" />
          {Array.from({ length: 8 }, (_, i) => (
            <Box key={i} at={[((i - 3.5) / 8) * w, slab + 0.52, s * wheel * 1.05]} size={[0.06, 1.05, 0.06]} color="#facc15" />
          ))}
        </group>
      ))}
    </group>
  );
}

function Switchyard({ site }: { site: Site }) {
  const { house, water } = site;
  const base = water + 0.8;
  const z = -(site.wheel * 2 + 12);
  const x = house.x + house.width / 2 + 8;
  const towers = [0, 1, 2, 3].map((i) => x + 12 + i * 55);
  const wires = useMemo(() => {
    const pts: number[] = [];
    for (let i = 0; i < 3; i++)
      for (const off of [-3, 0, 3])
        for (let k = 0; k < 20; k++)
          for (const u of [k / 20, (k + 1) / 20]) pts.push(x + 12 + (i + u) * 55, base + 24 - 10 * u * (1 - u), z + off);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [x, base, z]);
  useEffect(() => () => wires.dispose(), [wires]);
  return (
    <group>
      {[0, 1].map((i) => (
        <group key={i} position={[x - 4 + i * 5, base, z]}>
          <Box at={[0, 1.4, 0]} size={[3, 2.8, 2.4]} color="#8a949e" />
          {[-0.8, 0, 0.8].map((o) => <Box key={o} at={[o, 3.4, 0]} size={[0.25, 1.2, 0.25]} color="#7c2d12" />)}
        </group>
      ))}
      {towers.map((tx) => (
        <group key={tx} position={[tx, base, z]}>
          <mesh position={[0, 12, 0]}>
            <cylinderGeometry args={[0.4, 2.4, 24, 4, 6]} />
            <meshStandardMaterial color="#9aa4ae" wireframe />
          </mesh>
          <Box at={[0, 24, 0]} size={[0.3, 0.3, 8]} color="#9aa4ae" />
        </group>
      ))}
      <lineSegments geometry={wires}>
        <lineBasicMaterial color="#1f2937" />
      </lineSegments>
    </group>
  );
}

function Trees({ layout, site }: { layout: Layout; site: Site }) {
  const crowns = useRef<THREE.InstancedMesh>(null);
  const trunks = useRef<THREE.InstancedMesh>(null);
  const COUNT = 1400;
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    const random = (k: number) => {
      const v = Math.sin(k * 127.1 + 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    for (let k = 0; k < COUNT; k++) {
      const x = -site.reach + random(k) * (layout.length + 2 * site.reach);
      const side = random(k + 7000) > 0.5 ? 1 : -1;
      const z = side * (site.corridor + 4 + random(k + 3000) ** 1.4 * site.reach * 0.9);
      const y = site.ground(x, z);
      const drowned = x < 0 && y < site.head + 1;
      const tooHigh = y - site.ground(x, 0) > site.damTop * 0.85;
      const s = drowned || tooHigh ? 0 : 0.6 + random(k + 9000) * 0.9;
      o.scale.setScalar(s);
      o.position.set(x, y + 4.4 * s, z);
      o.updateMatrix();
      crowns.current!.setMatrixAt(k, o.matrix);
      o.position.set(x, y + 0.9 * s, z);
      o.updateMatrix();
      trunks.current!.setMatrixAt(k, o.matrix);
    }
    crowns.current!.instanceMatrix.needsUpdate = true;
    trunks.current!.instanceMatrix.needsUpdate = true;
  }, [layout, site]);
  return (
    <group>
      <instancedMesh ref={crowns} args={[undefined, undefined, COUNT]} frustumCulled={false}>
        <coneGeometry args={[2.2, 6, 8]} />
        <meshStandardMaterial color="#2f5d34" roughness={1} />
      </instancedMesh>
      <instancedMesh ref={trunks} args={[undefined, undefined, COUNT]} frustumCulled={false}>
        <cylinderGeometry args={[0.3, 0.4, 2, 6]} />
        <meshStandardMaterial color="#6b4a2f" />
      </instancedMesh>
    </group>
  );
}

export function Environment({ layout, site }: { layout: Layout; site: Site }) {
  const { reach, corridor, head, house, water, wheel } = site;
  const tailStart = house.x - house.width / 2;
  const tailEnd = layout.length + reach;
  return (
    <group>
      <Terrain layout={layout} site={site} />
      <Water x0={-reach} x1={-0.5} y={head} width={(corridor + head * 2) * 2} opacity={0.82} />
      <Water x0={tailStart} x1={tailEnd} y={water} width={wheel * 3.9} opacity={0.75} />
      <Dam layout={layout} site={site} />
      <Supports layout={layout} site={site} />
      <Powerhouse site={site} />
      <Switchyard site={site} />
      <Trees layout={layout} site={site} />
    </group>
  );
}