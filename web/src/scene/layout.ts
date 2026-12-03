import type { WasmParams } from '../types';
import { clamp, joukowskyEstimate } from '../sim/math';

export const PIPE_UNITS = 24;

export interface Layout {
  sx: number; // world units per metre along the pipe
  sy: number; // world units per metre of height or head
  radius: number; // visual inner radius
  shell: number; // visual outer radius
  zIn: number; // inlet height in world units
}

function niceCeil(v: number): number {
  const mag = 10 ** Math.floor(Math.log10(v));
  return mag * ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((m) => m * mag >= v) ?? 10);
}

export function makeLayout(p: WasmParams, trueScale: boolean): Layout {
  const length = Math.max(p.length, 1e-6);
  const sx = PIPE_UNITS / length;
  const surge = joukowskyEstimate(p);
  const reference = niceCeil(Math.max(Math.abs(p.h_reservoir) + (Number.isFinite(surge) ? surge : 0), 1));
  const sy = trueScale ? sx : 12 / reference;
  const radius = trueScale ? (p.diameter / 2) * sx : clamp(0.5 * p.diameter ** 0.3, 0.22, 1.1);
  const shell = trueScale
    ? (p.diameter / 2 + p.wall) * sx
    : radius * (1 + clamp((p.wall / p.diameter) * 6, 0.03, 0.8));
  return { sx, sy, radius, shell, zIn: p.inlet_elevation * sy };
}

/** Pipe centreline height at fraction s (0 = reservoir, 1 = valve). */
export const axisY = (l: Layout, s: number) => l.zIn * (1 - s);
