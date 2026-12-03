/** Small shared machine parts. */
import { useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';

export function Steel({ color = '#8d99a8', rough = 0.38, metal = 0.75 }: { color?: string; rough?: number; metal?: number }) {
  return <meshStandardMaterial color={color} metalness={metal} roughness={rough} side={THREE.DoubleSide} />;
}

/** Ring of hex bolts around the local x axis, heads on both faces of a flange. */
export function Bolts({ radius, count, size, length, color = '#cfd6de' }: { radius: number; count: number; size: number; length: number; color?: string }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      o.position.set(0, Math.cos(a) * radius, Math.sin(a) * radius);
      o.rotation.set(0, 0, Math.PI / 2);
      o.scale.set(size, length, size);
      o.updateMatrix();
      mesh.current!.setMatrixAt(i, o.matrix);
    }
    mesh.current!.instanceMatrix.needsUpdate = true;
  }, [radius, count, size, length]);
  return (
    <instancedMesh key={count} ref={mesh} args={[undefined, undefined, count]} frustumCulled={false}>
      <cylinderGeometry args={[1, 1, 1, 6]} />
      <meshStandardMaterial color={color} metalness={0.85} roughness={0.3} />
    </instancedMesh>
  );
}

/** Cylinder lying along x. */
export function Tube({ x = 0, r, r2 = r, length, color, open = false }: { x?: number; r: number; r2?: number; length: number; color?: string; open?: boolean }) {
  return (
    <mesh position={[x, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
      <cylinderGeometry args={[r2, r, length, 48, 1, open]} />
      <Steel color={color} />
    </mesh>
  );
}

/** Bolted flange joint centred at x, axis along x. */
export function Flange({ x, r, thick, color = '#5b6878' }: { x: number; r: number; thick: number; color?: string }) {
  const bolts = 20;
  return (
    <group position={[x, 0, 0]}>
      {[-0.55, 0.55].map((o) => <Tube key={o} x={o * thick} r={r * 1.22} length={thick} color={color} />)}
      <Bolts radius={r * 1.11} count={bolts} size={r * 0.045} length={thick * 3} />
    </group>
  );
}
