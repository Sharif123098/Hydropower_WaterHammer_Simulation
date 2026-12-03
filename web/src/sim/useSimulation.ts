import { useCallback, useEffect, useRef, useState } from 'react';
import type { SimResult, WasmParams } from '../types';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';

/** Largest n * max_frames we allow, so a typo cannot exhaust browser memory. */
const MAX_FIELD_CELLS = 8_000_000;

export function useSimulation() {
  const [defaults, setDefaults] = useState<WasmParams | null>(null);
  const [result, setResult] = useState<SimResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const worker = useRef<Worker | null>(null);
  const busy = useRef(false);
  const nextId = useRef(0);
  const pending = useRef<WasmParams | null>(null);

  const spawn = useCallback(() => {
    const w = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
    const restart = () => {
      w.terminate();
      if (worker.current === w) worker.current = null;
    };
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'defaults') {
        setDefaults(msg.params);
        return;
      }
      if (msg.type === 'error' && msg.fatal) restart();
      if (msg.type === 'error' && msg.id === 0) {
        setError(msg.message);
        return;
      }
      if (msg.id !== nextId.current) return;
      busy.current = false;
      setRunning(false);
      if (msg.type === 'error') setError(msg.message);
      else if (pending.current) {
        setError(null);
        setResult({ ...msg.arrays, summary: msg.summary, params: pending.current });
      }
    };
    w.onerror = (event) => {
      restart();
      busy.current = false;
      setRunning(false);
      setError(`Simulation worker failed: ${event.message || 'could not load the worker or WASM file'}`);
    };
    worker.current = w;
    return w;
  }, []);

  useEffect(() => {
    spawn().postMessage({ type: 'defaults' } satisfies WorkerRequest);
    return () => {
      worker.current?.terminate();
      worker.current = null;
      busy.current = false;
    };
  }, [spawn]);

  const run = useCallback(
    (params: WasmParams) => {
      if (params.n * Math.min(params.max_frames, 2000) > MAX_FIELD_CELLS) {
        nextId.current++;
        setRunning(false);
        setError('n × max_frames is too large for the browser (limit 8,000,000). Reduce one of them.');
        return;
      }
      // A run still in progress is obsolete: kill it so the newest inputs start at once.
      if (busy.current) {
        worker.current?.terminate();
        worker.current = null;
      }
      const w = worker.current ?? spawn();
      busy.current = true;
      pending.current = params;
      setRunning(true);
      w.postMessage({ type: 'run', id: ++nextId.current, params } satisfies WorkerRequest);
    },
    [spawn],
  );

  return { defaults, result, error, running, run };
}
