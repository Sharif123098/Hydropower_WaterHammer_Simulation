/** Pelton wheel sizing and jet-momentum runner dynamics, computed from the solver's valve head and flow. */
import type { SimResult, WasmParams } from '../types';
import { G, cumulative } from './math';

const CV = 0.98; // nozzle velocity coefficient
const PHI = 0.47; // bucket speed / jet speed at rated speed
const TURN = 1 + 0.9 * Math.cos((15 * Math.PI) / 180); // bucket friction 0.9, exit angle 15 deg
const RUNAWAY = 1.8; // assumed runaway speed ratio at rated head and flow (sets mechanical losses)
const MAX_JET_RATIO = 0.11; // jet diameter / wheel diameter for a comfortable single jet

export interface PeltonSize {
  head: number;
  jetSpeed: number;
  jetDiameter: number;
  radius: number; // pitch radius, m
  buckets: number;
  bucketWidth: number;
  jetRatio: number;
  singleJetRpm: number;
  oversizedJet: boolean;
}

/** Largest steady flow the gate schedule asks for; q0 for every other closing law. */
export function designFlow(p: WasmParams): number {
  if (p.closure.type !== 'Table' || !(p.closure.points[0]?.[1] > 0)) return p.q0;
  return (p.q0 * Math.max(...p.closure.points.map((x) => x[1]))) / p.closure.points[0][1];
}

export function sizePelton(p: WasmParams, flow = designFlow(p)): PeltonSize {
  const head = Math.max(p.h_reservoir - p.tailwater, 1);
  const jetSpeed = CV * Math.sqrt(2 * G * head);
  const rpm = Math.max(p.turbine?.rated_rpm ?? 300, 1);
  const radius = (PHI * jetSpeed) / ((rpm * 2 * Math.PI) / 60);
  const jetDiameter = Math.sqrt((4 * Math.max(flow, 1e-9)) / (Math.PI * jetSpeed));
  const jetRatio = jetDiameter / (2 * radius);
  const singleRadius = jetDiameter / (2 * MAX_JET_RATIO);
  return {
    head,
    jetSpeed,
    jetDiameter,
    radius,
    jetRatio,
    buckets: Math.min(40, Math.max(14, Math.round(radius / jetDiameter + 15))),
    bucketWidth: Math.min(3.2 * jetDiameter, radius * 0.7),
    singleJetRpm: Math.floor(((PHI * jetSpeed) / singleRadius) * (60 / (2 * Math.PI))),
    oversizedJet: jetRatio > MAX_JET_RATIO * 1.15,
  };
}

export interface RunnerHistory {
  ratio: Float64Array; // N / N0
  angle: Float64Array; // rad
  power: Float64Array; // water power on the runner, W
  maxRatio: number;
}

/**
 * One-way coupling: the solver's valve flow does not depend on runner speed, so the runner can be
 * integrated afterwards. Torque = rho Q (vj - u)(1 + k cos beta) R. While connected, the grid holds N0.
 */
export function runnerHistory(r: SimResult): RunnerHistory | null {
  const p = r.params;
  const tb = p.turbine;
  if (!tb) return null;
  const size = sizePelton(p);
  const R = size.radius;
  const w0 = (tb.rated_rpm * 2 * Math.PI) / 60;
  const u0 = w0 * R;
  const vj0 = CV * Math.sqrt(2 * G * Math.max(r.h_valve[0] - p.tailwater, 0));
  const loss = (p.rho * designFlow(p) * Math.max(vj0 - RUNAWAY * u0, 0) * TURN * R) / (RUNAWAY * w0) ** 2;
  const n = r.time.length;
  const ratio = new Float64Array(n);
  const power = new Float64Array(n);
  const omega = new Float64Array(n);
  let w = w0;
  let maxRatio = 1;
  for (let k = 0; k < n; k++) {
    const vj = CV * Math.sqrt(2 * G * Math.max(r.h_valve[k] - p.tailwater, 0));
    const force = p.rho * Math.max(r.q_valve[k], 0) * Math.max(vj - w * R, 0) * TURN;
    if (k > 0 && r.time[k] > tb.load_rejection_time) {
      const dt = r.time[k] - r.time[k - 1];
      w = Math.max(0, w + (dt * (force * R - loss * w * w)) / tb.inertia);
    }
    omega[k] = w;
    ratio[k] = w / w0;
    power[k] = force * w * R;
    if (ratio[k] > maxRatio) maxRatio = ratio[k];
  }
  return { ratio, power, maxRatio, angle: cumulative(r.time, omega) };
}
