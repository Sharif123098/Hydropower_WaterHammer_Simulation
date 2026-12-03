/** One description of the site, shared by the ground mesh, supports, trees and damage effects. All in metres. */
import type { WasmParams } from '../types';
import type { PeltonSize } from '../sim/pelton';
import { Layout, axisY } from './layout';

export const nozzleLength = (l: Layout) => Math.max(l.radius * 2.2, 0.05);

export function makeSite(p: WasmParams, l: Layout, size: PeltonSize) {
  const wheel = size.radius + size.bucketWidth / 2;
  const gap = Math.max(l.shell * 1.6, 0.15);
  const water = Math.min(p.tailwater, -1.6 * wheel);
  const bed = water - Math.max(wheel, 1);
  const slab = water + wheel * 0.3;
  const house = {
    x: l.length + nozzleLength(l) + wheel * 1.6,
    width: Math.max(wheel * 8, 9),
    depth: Math.max(wheel * 9, 10),
    height: Math.max(wheel * 4.5, 6),
  };
  const head = Math.max(p.h_reservoir, l.zIn + 5, 5);
  const reach = Math.max(head * 3, l.length * 0.35, house.width * 4);
  const corridor = Math.max(house.depth * 0.8, l.shell * 14, head * 0.25);
  const damTop = head * 1.07 + 1;
  const reservoirBed = l.zIn - l.shell - gap;
  const smooth = (v: number) => {
    const t = Math.min(1, Math.max(0, v));
    return t * t * (3 - 2 * t);
  };

  const ground = (x: number, z: number): number => {
    const az = Math.abs(z);
    const inHouse = x > house.x - house.width / 2 - 1 && x < house.x + house.width / 2 + 1;
    let base: number;
    if (x < 0) base = reservoirBed;
    else if (x < house.x - house.width / 2 - 1) base = axisY(l, Math.min(1, x / l.length)) - l.shell - gap;
    else if (inHouse) base = bed - 0.1;
    else base = az < wheel * 2 ? bed : water + 0.8; // tailrace channel and its banks
    const out = Math.max(0, az - (inHouse ? house.depth / 2 + 2 : corridor));
    if (out === 0) return base;
    const rough = Math.sin(x * 0.021 + z * 0.013) + Math.sin(x * 0.007 - z * 0.031) * 1.6 + Math.sin((x + z) * 0.083) * 0.35;
    const peak = damTop * 1.45;
    const rise = peak * (1 - Math.exp((-out * 1.1) / peak));
    return base + rise + rough * head * 0.035 * smooth(out / (corridor + 1));
  };

  /** Lowest height the camera may use: terrain, the powerhouse floor, or the tailrace surface. */
  const floor = (x: number, z: number): number => {
    let y = ground(x, z);
    if (x > house.x - house.width / 2) {
      y = Math.max(y, water);
      if (x < house.x + house.width / 2 && Math.abs(z) < house.depth / 2) y = Math.max(y, slab);
    }
    return y;
  };

  return { wheel, gap, water, bed, slab, house, head, reach, corridor, damTop, reservoirBed, ground, floor };
}

export type Site = ReturnType<typeof makeSite>;