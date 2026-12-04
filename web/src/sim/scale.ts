/**
 * The jet is set by flow and head, not by pipe size. To make a bigger pipe carry more water, this keeps the
 * pipe velocity and D/e, and scales the Pelton unit to match (wheel size ~ D, speed ~ 1/D, inertia ~ D^4).
 */
import type { WasmParams } from '../types';

const round = (v: number) => Number(v.toPrecision(6));

export function scaleWithDiameter(p: WasmParams, diameter: number): WasmParams {
  const k = diameter / p.diameter;
  if (!(k > 0) || !Number.isFinite(k)) return { ...p, diameter };
  return {
    ...p,
    diameter,
    wall: round(p.wall * k),
    q0: round(p.q0 * k * k),
    turbine: p.turbine ? { ...p.turbine, rated_rpm: round(p.turbine.rated_rpm / k), inertia: round(p.turbine.inertia * k ** 4) } : null,
  };
}
