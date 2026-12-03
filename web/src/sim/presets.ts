import type { WasmParams } from '../types';
import { waveSpeed } from './math';

export interface Preset {
  id: string;
  label: string;
  note: string;
  build: (defaults: WasmParams) => WasmParams;
}

/** Shared base of the three demo cases in hydro_viz/src/main.rs. */
const demo = (d: WasmParams): WasmParams => ({ ...d, q0: 3.0, n: 100, t_end: 20.0 });

export const PRESETS: Preset[] = [
  {
    id: 'a',
    label: 'Case A: Instant closure, no cavity model',
    note: 'Deliberately unphysical: head falls below vapour pressure.',
    build: (d) => ({ ...demo(d), cavity: { type: 'None' } }),
  },
  {
    id: 'b',
    label: 'Case B: Instant closure, gas cavity (DGCM)',
    note: 'Cavities grow past the 10% guideline, so collapse peaks are indicative only.',
    build: demo,
  },
  {
    id: 'c',
    label: 'Case C: Load rejection, linear closure 5 × 2L/a',
    note: 'Illustrative turbine: 300 rpm, 5e4 kg·m², 90% efficiency.',
    build: (d) => {
      const base = demo(d);
      return {
        ...base,
        closure: { type: 'Linear', t_close: (5 * 2 * base.length) / waveSpeed(base) },
        turbine: { efficiency: 0.9, inertia: 5.0e4, rated_rpm: 300, load_rejection_time: 0 },
      };
    },
  },
  {
    id: 'kubrak',
    label: 'Kubrak steel rig, calibrated Brunone k = 0.042',
    note: 'Wall, roughness, static head and closing time are assumed (not given in the paper). k was fitted to this rig.',
    build: (d) => ({
      ...d,
      length: 48.1,
      diameter: 0.053,
      wall: 0.0011,
      wave_speed_override: 1195,
      q0: 9.167e-4,
      h_reservoir: 60,
      n: 48,
      t_end: 2,
      closure: { type: 'Power', t_close: 0.06, exponent: 2 },
      cavity: { type: 'None' },
      unsteady: { type: 'Brunone', k: 0.042 },
    }),
  },
];
