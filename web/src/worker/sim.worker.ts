/// <reference types="vite/client" />
import init, { default_params_json, run_simulation } from '../wasm/hydro_wasm';
import wasmUrl from '../wasm/hydro_wasm_bg.wasm?url';
import type { SimArrays, SimSummary } from '../types';
import type { WorkerRequest, WorkerResponse } from './protocol';

const ready = init({ module_or_path: wasmUrl });

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg, transfer);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const id = req.type === 'run' ? req.id : 0;
  try {
    await ready;
    if (req.type === 'defaults') {
      post({ type: 'defaults', params: JSON.parse(default_params_json()) });
      return;
    }
    const out = run_simulation(JSON.stringify(req.params));
    try {
      const summary: SimSummary = JSON.parse(out.summary_json);
      // Every getter returns a fresh JS-owned copy, so the buffers can be transferred.
      const arrays: SimArrays = {
        x: out.x(),
        z: out.z(),
        h_initial: out.h_initial(),
        h_max: out.h_max(),
        h_min: out.h_min(),
        h_vapour: out.h_vapour(),
        pressure_head_max: out.pressure_head_max(),
        pressure_head_min: out.pressure_head_min(),
        time: out.time(),
        h_valve: out.h_valve(),
        q_valve: out.q_valve(),
        q_reservoir: out.q_reservoir(),
        speed_ratio: out.speed_ratio(),
        frame_times: out.frame_times(),
        h_frames: out.h_frames(),
        q_frames: out.q_frames(),
        cavity_frames: out.cavity_frames(),
      };
      post(
        { type: 'result', id, summary, arrays },
        Object.values(arrays).map((a) => a.buffer as ArrayBuffer),
      );
    } finally {
      out.free();
    }
  } catch (err) {
    // ParamError arrives as a plain string. Anything else (trap, out of memory) means
    // the WASM instance can no longer be trusted, so the UI restarts the worker.
    const fatal = typeof err !== 'string';
    post({ type: 'error', id, message: fatal ? String(err) : (err as string), fatal });
  }
};
