/**
 * Continuous running. The Rust solver computes whole histories, so when playback nears the end of the
 * computed time the run is solved again with a longer end time. The method is deterministic with a fixed
 * time step, so everything already played comes out the same.
 */
import type { SimResult, WasmParams } from '../types';
import { playback } from './playback';

const MAX_STEPS = 2_000_000; // same limit as hydro_core

/** Longest time the solver can compute for this pipe and grid. */
export const longestRun = (r: SimResult) => r.summary.dt * (MAX_STEPS - 2);

export const nearEnd = () =>
  playback.playing && !playback.loop && playback.time > playback.duration - Math.max(10, playback.speed * 5, playback.duration * 0.2);

export function longer(r: SimResult): WasmParams {
  const p = r.params;
  return { ...p, t_end: Math.min(longestRun(r), Math.max(p.t_end * 2, p.t_end + 60)), max_frames: 2000 };
}
