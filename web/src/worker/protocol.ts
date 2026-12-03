import type { SimArrays, SimSummary, WasmParams } from '../types';

export type WorkerRequest = { type: 'defaults' } | { type: 'run'; id: number; params: WasmParams };

export type WorkerResponse =
  | { type: 'defaults'; params: WasmParams }
  | { type: 'result'; id: number; summary: SimSummary; arrays: SimArrays }
  | { type: 'error'; id: number; message: string; fatal: boolean };
