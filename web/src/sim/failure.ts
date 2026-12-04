/** Preliminary strength checks: wall rupture, vacuum buckling, nozzle rating and runner overspeed. */
import type { SimResult } from '../types';
import { G } from './math';
import type { RunnerHistory } from './pelton';

export interface Strength {
  material: string;
  yield: number; // Pa
  ultimate: number; // Pa
  overspeedLimit: number; // N/N0 at which the runner is damaged
  nozzleRating: number; // Pa
}

/** Typical handbook-order values for illustration. Replace with certified values for real work. */
export const MATERIALS: Record<string, { yield: number; ultimate: number; young: number; poisson: number }> = {
  'Steel S235': { yield: 235e6, ultimate: 360e6, young: 210e9, poisson: 0.3 },
  'Steel S355': { yield: 355e6, ultimate: 490e6, young: 210e9, poisson: 0.3 },
  'Ductile iron': { yield: 300e6, ultimate: 420e6, young: 170e9, poisson: 0.28 },
  GRP: { yield: 90e6, ultimate: 120e6, young: 25e9, poisson: 0.3 },
  PVC: { yield: 45e6, ultimate: 52e6, young: 3e9, poisson: 0.4 },
  HDPE: { yield: 22e6, ultimate: 30e6, young: 1e9, poisson: 0.45 },
};

export const DEFAULT_STRENGTH: Strength = {
  material: 'Steel S235',
  yield: 235e6,
  ultimate: 360e6,
  overspeedLimit: 1.5,
  nozzleRating: 8e6,
};

export type FailureKind = 'burst' | 'collapse' | 'overspeed' | 'nozzle';

export interface FailureEvent {
  kind: FailureKind;
  time: number;
  s: number; // position along the pipe, 0..1
  value: number; // pressure in Pa, or speed ratio
}

export interface Assessment {
  event: FailureEvent | null; // earliest destructive event
  peakStress: number;
  safety: number; // ultimate / peak stress
  yielded: boolean;
  yieldTime: number | null; // first instant the wall exceeds yield
  burstPressure: number;
  collapsePressure: number;
}

export function assess(r: SimResult, st: Strength, runner: RunnerHistory | null): Assessment {
  const p = r.params;
  const ri = p.diameter / 2;
  const ro = ri + p.wall;
  // Stress per pascal: Lame at the inner face for thick walls, hoop formula for thin ones.
  const k = p.diameter / p.wall < 25 ? (ro * ro + ri * ri) / (ro * ro - ri * ri) : p.diameter / (2 * p.wall);
  const burstPressure = st.ultimate / k;
  const collapsePressure = ((2 * p.young) / (1 - p.poisson ** 2)) * (p.wall / (p.diameter + p.wall)) ** 3;
  const nodes = r.summary.num_nodes;
  const gamma = p.rho * G;
  const events: FailureEvent[] = [];
  const found = new Set<FailureKind>();
  const add = (kind: FailureKind, time: number, s: number, value: number) => {
    events.push({ kind, time, s, value });
    found.add(kind);
  };
  // Without a cavity model the solver can go below vapour pressure; that is not a real load.
  const floor = p.p_vapour - p.p_atm;

  for (let f = 0; f < r.frame_times.length && !(found.has('burst') && found.has('collapse')); f++) {
    // Fail at the most heavily loaded node of that instant (the downstream one on ties), not the first in the list.
    let high = -Infinity;
    let low = Infinity;
    let iHigh = 0;
    let iLow = 0;
    for (let i = 0; i < nodes; i++) {
      const pr = Math.max((r.h_frames[f * nodes + i] - r.z[i]) * gamma, floor);
      if (pr >= high - 1) { high = Math.max(high, pr); iHigh = i; }
      if (pr <= low + 1) { low = Math.min(low, pr); iLow = i; }
    }
    if (!found.has('burst') && high >= burstPressure) add('burst', r.frame_times[f], iHigh / (nodes - 1), high);
    if (!found.has('collapse') && -low >= collapsePressure) add('collapse', r.frame_times[f], iLow / (nodes - 1), low);
  }
  // The valve node is available at every time step, which catches spikes between 3D frames.
  const done = new Set<FailureKind>();
  for (let j = 0; j < r.time.length; j++) {
    const pr = Math.max((r.h_valve[j] - r.z[nodes - 1]) * gamma, floor);
    if (!done.has('burst') && pr >= burstPressure) { add('burst', r.time[j], 1, pr); done.add('burst'); }
    if (!done.has('collapse') && -pr >= collapsePressure) { add('collapse', r.time[j], 1, pr); done.add('collapse'); }
    if (!done.has('nozzle') && pr >= st.nozzleRating) { add('nozzle', r.time[j], 1, pr); done.add('nozzle'); }
    if (runner && !done.has('overspeed') && runner.ratio[j] >= st.overspeedLimit) {
      add('overspeed', r.time[j], 1, runner.ratio[j]);
      done.add('overspeed');
    }
  }
  let peak = 0;
  for (let i = 0; i < nodes; i++) peak = Math.max(peak, r.pressure_head_max[i] * gamma);
  const peakStress = peak * k;
  const yieldPressure = st.yield / k;
  let yieldTime: number | null = null;
  for (let j = 0; j < r.time.length; j++) {
    if ((r.h_valve[j] - r.z[nodes - 1]) * gamma >= yieldPressure) { yieldTime = r.time[j]; break; }
  }
  for (let f = 0; f < r.frame_times.length && (yieldTime === null || r.frame_times[f] < yieldTime); f++) {
    for (let i = 0; i < nodes; i++) {
      if ((r.h_frames[f * nodes + i] - r.z[i]) * gamma >= yieldPressure) { yieldTime = r.frame_times[f]; break; }
    }
  }
  events.sort((a, b) => a.time - b.time);
  return {
    event: events[0] ?? null,
    peakStress,
    safety: st.ultimate / Math.max(peakStress, 1),
    yielded: peakStress >= st.yield,
    yieldTime,
    burstPressure,
    collapsePressure,
  };
}

export const describe = (e: FailureEvent, length: number) => {
  const at = `t = ${e.time.toFixed(3)} s`;
  if (e.kind === 'burst') return `Penstock BURST at x = ${(e.s * length).toFixed(1)} m, ${at}, ${(e.value / 1e6).toFixed(2)} MPa`;
  if (e.kind === 'collapse') return `Penstock COLLAPSE (vacuum buckling) at x = ${(e.s * length).toFixed(1)} m, ${at}`;
  if (e.kind === 'nozzle') return `Nozzle / valve casing over its rating, ${at}, ${(e.value / 1e6).toFixed(2)} MPa`;
  return `Turbine runner DAMAGED by overspeed (N/N0 = ${e.value.toFixed(2)}), ${at}`;
};