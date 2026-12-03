import type { SimResult } from '../types';

export interface ColorStop {
  p: number; // pressure head, m
  rgb: [number, number, number];
}

/** Stops from vapour pressure, through the steady state, up to a Joukowsky surge. */
export function colorStops(r: SimResult): ColorStop[] {
  const vapour = r.h_vapour[0] - r.z[0];
  let steady = 0;
  for (let i = 0; i < r.h_initial.length; i++) steady += r.h_initial[i] - r.z[i];
  steady /= r.h_initial.length;
  const surge = Math.max(r.summary.joukowsky_head, 1);
  const low = Math.max(steady - vapour, 1);
  return [
    { p: vapour, rgb: [0.24, 0.04, 0.45] },
    { p: vapour + 0.4 * low, rgb: [0.12, 0.25, 0.9] },
    { p: steady, rgb: [0.05, 0.75, 0.75] },
    { p: steady + 0.5 * surge, rgb: [1.0, 0.68, 0.08] },
    { p: steady + surge, rgb: [0.86, 0.04, 0.2] },
  ];
}

export function colorAt(stops: ColorStop[], p: number, out: Float32Array, offset: number) {
  let k = 1;
  while (k < stops.length - 1 && p > stops[k].p) k++;
  const a = stops[k - 1];
  const b = stops[k];
  const w = Math.min(1, Math.max(0, (p - a.p) / (b.p - a.p || 1)));
  for (let c = 0; c < 3; c++) out[offset + c] = a.rgb[c] + (b.rgb[c] - a.rgb[c]) * w;
}

export const css = (rgb: [number, number, number]) => `rgb(${rgb.map((v) => Math.round(v * 255)).join(',')})`;
