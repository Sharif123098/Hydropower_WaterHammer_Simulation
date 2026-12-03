/** Turns pasted or uploaded discharge data into simulation inputs. */
import type { WasmParams } from '../types';
import { waveSpeed } from './math';
import { sizePelton } from './pelton';

export const SAMPLE = `discharge_cfs\tdischarge_m3s
415\t11.7515
425\t12.0346
334\t9.4578
268\t7.5889
241\t6.8243
224\t6.343
212\t6.0032
206\t5.8333
196\t5.5501
185\t5.2386
176\t4.9838
172\t4.8705
170\t4.8139
165\t4.6723
163\t4.6156
164\t4.644
182\t5.1537
361\t10.2224`;

export interface Discharge {
  flows: number[]; // m3/s
  column: string;
  skipped: number;
}

export function parseDischarge(text: string): Discharge {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (rows.length === 0) throw new Error('No data found.');
  const split = (l: string) => l.split(/[\t,;]|\s+/).map((c) => c.trim().replace(/^"|"$/g, '')).filter((c) => c !== '');
  const first = split(rows[0]);
  const header = first.some((c) => !Number.isFinite(Number(c))) ? first.map((c) => c.toLowerCase()) : null;
  let index = 0;
  let factor = 1;
  if (header) {
    const metric = header.findIndex((h) => /m3s|m3\/s|m\^3|cms/.test(h));
    const imperial = header.findIndex((h) => /cfs|ft3/.test(h));
    if (metric >= 0) index = metric;
    else if (imperial >= 0) { index = imperial; factor = 0.028316846592; }
    else throw new Error('Name a discharge column discharge_m3s or discharge_cfs.');
  } else if (first.length > 1) {
    throw new Error('Add a header row so the discharge column can be identified.');
  }
  const flows: number[] = [];
  let skipped = 0;
  for (const row of rows.slice(header ? 1 : 0)) {
    const v = Number(split(row)[index] ?? NaN) * factor;
    if (Number.isFinite(v) && v >= 0) flows.push(v);
    else skipped++;
  }
  if (flows.length < 2) throw new Error('At least 2 valid rows are needed.');
  return { flows, column: header ? header[index] : 'm3/s', skipped };
}

/** Pipe diameter that keeps the largest flow near 3 m/s, with D/e = 50. */
export function resizePipe(p: WasmParams, qmax: number): WasmParams {
  const diameter = Math.ceil(Math.sqrt((4 * qmax) / (Math.PI * 3)) * 10) / 10;
  return { ...p, diameter, wall: Number((diameter / 50).toFixed(4)), thick_wall: false };
}

export interface GateOptions {
  secondsPerRow: number;
  resize: boolean;
  rejectAtEnd: boolean;
  closeTime: number;
}

/** Each row becomes a gate opening, so the simulated flow follows the data. */
export function gateSchedule(base: WasmParams, flows: number[], o: GateOptions): WasmParams {
  if (!(flows[0] > 0)) throw new Error('The first flow must be greater than 0.');
  if (!(o.secondsPerRow > 0) || !(o.closeTime > 0)) throw new Error('Times must be greater than 0.');
  const qmax = Math.max(...flows);
  let p: WasmParams = o.resize ? resizePipe(base, qmax) : { ...base };
  const points: [number, number][] = flows.map((q, i) => [i * o.secondsPerRow, q / qmax]);
  // The last row is held for its full duration, like every other row.
  const dataEnd = flows.length * o.secondsPerRow;
  points.push([dataEnd, flows[flows.length - 1] / qmax]);
  if (o.rejectAtEnd) points.push([dataEnd + o.closeTime, 0]);
  const tail = (12 * p.length) / waveSpeed(p);
  p = { ...p, q0: flows[0], closure: { type: 'Table', points }, t_end: dataEnd + (o.rejectAtEnd ? o.closeTime : 0) + tail, n: 40, max_frames: 2000 };
  const turbine = base.turbine ?? { efficiency: 0.9, inertia: 5e4, rated_rpm: 300, load_rejection_time: 0 };
  const rpm = sizePelton({ ...p, turbine }, qmax).singleJetRpm;
  // A resized unit gets an inertia matching a 6 s inertia constant at the largest flow.
  const omega = (Math.max(rpm, 1) * 2 * Math.PI) / 60;
  const power = turbine.efficiency * p.rho * 9.81 * qmax * Math.max(p.h_reservoir - p.tailwater, 1);
  const inertia = o.resize ? Number(((2 * 6 * power) / omega ** 2).toPrecision(2)) : turbine.inertia;
  p.turbine = { ...turbine, inertia, rated_rpm: Math.max(rpm, 1), load_rejection_time: o.rejectAtEnd ? dataEnd : 1e9 };
  return p;
}