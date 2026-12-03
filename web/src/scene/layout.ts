import type { WasmParams } from '../types';

/** Everything is in metres: 1 world unit = 1 m on every axis. */
export interface Layout {
  length: number;
  radius: number; // inner
  shell: number; // outer
  zIn: number;
}

export const makeLayout = (p: WasmParams): Layout => ({
  length: Math.max(p.length, 0.1),
  radius: Math.max(p.diameter / 2, 1e-3),
  shell: Math.max(p.diameter / 2 + p.wall, 1e-3),
  zIn: p.inlet_elevation,
});

/** Pipe centreline height at fraction s (0 = reservoir, 1 = valve). */
export const axisY = (l: Layout, s: number) => l.zIn * (1 - s);
