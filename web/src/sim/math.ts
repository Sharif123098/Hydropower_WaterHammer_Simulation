import type { WasmClosure, WasmParams } from '../types';

export const G = 9.81;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Same law as Closure::opening in hydro_core. */
export function valveOpening(c: WasmClosure, t: number): number {
  switch (c.type) {
    case 'Instant':
      return t <= 0 ? 1 : 0;
    case 'Linear':
      return clamp(1 - t / c.t_close, 0, 1);
    case 'Power':
      return clamp(1 - t / c.t_close, 0, 1) ** c.exponent;
    case 'Table': {
      const p = c.points;
      if (p.length === 0) return 1;
      if (t <= p[0][0]) return p[0][1];
      for (let i = 1; i < p.length; i++) {
        if (t <= p[i][0]) {
          const [t0, o0] = p[i - 1];
          const [t1, o1] = p[i];
          return o0 + ((o1 - o0) * (t - t0)) / (t1 - t0);
        }
      }
      return p[p.length - 1][1];
    }
  }
}

/** Same formulas as Params::wave_speed in hydro_core. Used for previews and presets. */
export function waveSpeed(p: WasmParams): number {
  if (p.wave_speed_override !== null) return p.wave_speed_override;
  const nu = p.poisson;
  const base =
    p.anchoring === 'ExpansionJoints' ? 1 : p.anchoring === 'AnchoredUpstream' ? 1 - nu / 2 : 1 - nu * nu;
  const c1 = p.thick_wall
    ? ((2 * p.wall) / p.diameter) * (1 + nu) + (p.diameter / (p.diameter + p.wall)) * base
    : base;
  return Math.sqrt(p.bulk / p.rho) / Math.sqrt(1 + ((p.bulk * p.diameter) / (p.young * p.wall)) * c1);
}

export const joukowskyEstimate = (p: WasmParams) =>
  (waveSpeed(p) * (p.q0 / ((Math.PI * p.diameter ** 2) / 4))) / G;

/** Index i such that xs[i] <= v < xs[i + 1] (clamped to the ends), plus the blend weight. */
export function locate(xs: ArrayLike<number>, v: number): { i: number; j: number; w: number } {
  const last = xs.length - 1;
  if (last <= 0 || v <= xs[0]) return { i: 0, j: 0, w: 0 };
  if (v >= xs[last]) return { i: last, j: last, w: 0 };
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= v) lo = mid;
    else hi = mid;
  }
  return { i: lo, j: hi, w: (v - xs[lo]) / (xs[hi] - xs[lo]) };
}

export function sampleSeries(xs: ArrayLike<number>, ys: ArrayLike<number>, v: number): number {
  const { i, j, w } = locate(xs, v);
  return ys[i] + (ys[j] - ys[i]) * w;
}

/** Interpolates a [frame * nodes + node] field in time and along the pipe (s = 0..1). */
export function sampleField(
  field: Float32Array,
  nodes: number,
  frame: { i: number; j: number; w: number },
  s: number,
): number {
  const pos = clamp(s, 0, 1) * (nodes - 1);
  const a = Math.floor(pos);
  const b = Math.min(a + 1, nodes - 1);
  const u = pos - a;
  const f0 = field[frame.i * nodes + a] * (1 - u) + field[frame.i * nodes + b] * u;
  const f1 = field[frame.j * nodes + a] * (1 - u) + field[frame.j * nodes + b] * u;
  return f0 + (f1 - f0) * frame.w;
}

/** Running trapezoidal integral of ys over xs. */
export function cumulative(xs: ArrayLike<number>, ys: ArrayLike<number>): Float64Array {
  const out = new Float64Array(xs.length);
  for (let k = 1; k < xs.length; k++) out[k] = out[k - 1] + 0.5 * (ys[k] + ys[k - 1]) * (xs[k] - xs[k - 1]);
  return out;
}
