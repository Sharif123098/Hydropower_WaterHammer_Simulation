/**
 * Manual valve control. The Rust solver runs whole histories, so each slider move edits a (time, opening)
 * table and re-solves from t = 0. The method is deterministic, so everything before the move is unchanged.
 * Opening tau is the solver's effective orifice opening: closure % = (1 - tau) x 100.
 */
import type { WasmParams } from '../types';
import { clamp, valveOpening } from './math';

const LEAD = 0.02; // s, a move starts just after the current instant

/** A new session starts fully open, with the generator connected to the grid. */
export function startManual(p: WasmParams, duration: number): WasmParams {
  return {
    ...p,
    closure: { type: 'Table', points: [[0, 1], [duration, 1]] },
    t_end: duration,
    max_frames: 2000,
    turbine: p.turbine ? { ...p.turbine, load_rejection_time: 1e9 } : null,
  };
}

/** Manual session that starts from an imported gate schedule; the slider can take over at any moment. */
export function scheduleSession(p: WasmParams, seconds: number): WasmParams {
  if (p.closure.type !== 'Table') return startManual(p, seconds);
  const points = p.closure.points.filter(([t]) => t < p.t_end);
  const last = p.closure.points[p.closure.points.length - 1];
  // Hold the final opening to the end of the session so there is time left to steer.
  const end = Math.max(p.t_end, last[0] + 1, seconds);
  if (last[0] >= p.t_end) points.push(last);
  points.push([end, last[1]]);
  return { ...p, closure: { type: 'Table', points }, t_end: end, max_frames: 2000 };
}

/** Drive the needle from where it is now towards a new opening at a limited actuator speed. */
export function moveValve(p: WasmParams, now: number, target: number, fullStroke: number): WasmParams {
  if (p.closure.type !== 'Table') return p;
  const t0 = now + LEAD;
  if (t0 >= p.t_end) return p;
  const goal = clamp(target, 0, 1);
  const current = valveOpening(p.closure, t0);
  const points: [number, number][] = p.closure.points.filter(([t]) => t < t0 - 1e-6);
  points.push([t0, current]);
  const t1 = t0 + Math.max(Math.abs(goal - current) * fullStroke, 0.02);
  points.push([t1, goal]);
  if (t1 < p.t_end) points.push([p.t_end, goal]);
  return { ...p, closure: { type: 'Table', points } };
}

export function rejectLoad(p: WasmParams, now: number): WasmParams {
  return p.turbine ? { ...p, turbine: { ...p.turbine, load_rejection_time: now + LEAD } } : p;
}