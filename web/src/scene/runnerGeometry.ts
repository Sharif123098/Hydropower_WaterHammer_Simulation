/**
 * One Pelton bucket: two cups divided by a sharp splitter, with a notch at the outer lip.
 * Local frame: the jet arrives travelling +x, y points to the hub, z is across the wheel.
 */
import * as THREE from 'three';

const NU = 20; // across one cup
const NV = 28; // radial

export interface BucketShape {
  halfWidth: number;
  height: number; // half height, radial
  depth: number;
}

function point(s: BucketShape, side: number, u: number, v: number, wall: number): [number, number, number] {
  const w = v * 2 - 1; // -1 outer tip, +1 root
  const notch = w < 0 ? 0.38 * Math.exp(-((u / 0.38) ** 2)) * w * w : 0;
  const outline = 0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, u * 0.85 + 0.15));
  const y = w * s.height * outline * (1 - notch);
  const a = u * 2 - 1; // -1 at the splitter, +1 at the side rim
  const cup = Math.sqrt(Math.max(0, 1 - (a > 0 ? a * a : a ** 8))) * Math.pow(Math.max(0, 1 - w * w), 0.45);
  const x = s.depth * cup + wall * (0.35 + cup);
  return [x, y, side * u * s.halfWidth * (0.8 + 0.2 * Math.sqrt(Math.max(0, 1 - w * w * 0.8)))];
}

export function bucketGeometry(s: BucketShape): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  const wall = s.depth * 0.22;
  const sheet = (side: number, offset: number, flip: boolean) => {
    const base = pos.length / 3;
    for (let i = 0; i <= NU; i++) for (let j = 0; j <= NV; j++) pos.push(...point(s, side, i / NU, j / NV, offset));
    for (let i = 0; i < NU; i++)
      for (let j = 0; j < NV; j++) {
        const a = base + i * (NV + 1) + j;
        const b = a + NV + 1;
        if (flip) index.push(a, a + 1, b, b, a + 1, b + 1);
        else index.push(a, b, a + 1, b, b + 1, a + 1);
      }
  };
  const lip = (side: number) => {
    // Closes the gap between the inner and outer skins along the whole edge.
    const edge: [number, number][] = [];
    for (let i = 0; i <= NU; i++) edge.push([i / NU, 0]);
    for (let j = 1; j <= NV; j++) edge.push([1, j / NV]);
    for (let i = NU - 1; i >= 0; i--) edge.push([i / NU, 1]);
    const base = pos.length / 3;
    for (const [u, v] of edge) pos.push(...point(s, side, u, v, 0), ...point(s, side, u, v, wall));
    for (let k = 0; k < edge.length - 1; k++) {
      const a = base + k * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  };
  for (const side of [1, -1]) {
    sheet(side, 0, side > 0);
    sheet(side, wall, side < 0);
    lip(side);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
