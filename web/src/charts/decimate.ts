/** Min and max of a series inside each pixel column, so single-sample spikes always survive. */
export function minMaxColumns(
  t: ArrayLike<number>,
  y: ArrayLike<number>,
  tEnd: number,
  columns: number,
): { min: Float64Array; max: Float64Array } {
  const min = new Float64Array(columns).fill(Infinity);
  const max = new Float64Array(columns).fill(-Infinity);
  for (let k = 0; k < t.length; k++) {
    const c = Math.min(columns - 1, Math.max(0, Math.floor((t[k] / tEnd) * columns)));
    if (y[k] < min[c]) min[c] = y[k];
    if (y[k] > max[c]) max[c] = y[k];
  }
  return { min, max };
}

export function niceTicks(lo: number, hi: number, count = 5): number[] {
  const raw = (hi - lo) / count;
  if (!(raw > 0) || !Number.isFinite(raw)) return [lo];
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = mag * ([1, 2, 5, 10].find((m) => m * mag >= raw) ?? 10);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}
