import { useEffect, useRef, useState } from 'react';
import type { Imported } from '../charts/Charts';
import { Strength } from '../sim/failure';
import { SAMPLE, gateSchedule, parseDischarge, resizePipe } from '../sim/ingest';
import { G, waveSpeed } from '../sim/math';
import type { SimSummary, WasmParams } from '../types';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';
import { Check, Group, Num } from './fields';

interface Row {
  flow: number;
  peak?: number; // Pa
  safety?: number;
  error?: string;
}

interface Props {
  params: WasmParams;
  strength: Strength;
  onApply: (p: WasmParams, data: Imported) => void;
}

const MAX_BATCH = 1000;

export function DataPanel({ params, strength, onApply }: Props) {
  const [text, setText] = useState('');
  const [seconds, setSeconds] = useState(1);
  const [closeTime, setCloseTime] = useState(10);
  const [resize, setResize] = useState(true);
  const [reject, setReject] = useState(true);
  const [message, setMessage] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const worker = useRef<Worker | null>(null);

  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
  };
  useEffect(() => stop, []);

  const attempt = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const apply = () =>
    attempt(() => {
      const data = parseDischarge(text);
      const next = gateSchedule(params, data.flows, { secondsPerRow: seconds, resize, rejectAtEnd: reject, closeTime });
      onApply(next, { flows: data.flows, secondsPerRow: seconds });
      setMessage(`${data.flows.length} rows from "${data.column}" (${data.skipped} skipped). Simulating ${next.t_end.toFixed(0)} s.`);
    });

  /** One closure event per row: what happens if the gate shuts while carrying that flow? */
  const batch = () =>
    attempt(() => {
      const flows = parseDischarge(text).flows.slice(0, MAX_BATCH);
      let base: WasmParams = { ...params, turbine: null, max_frames: 2 };
      if (resize) base = resizePipe(base, Math.max(...flows));
      base.closure = { type: 'Linear', t_close: closeTime };
      base.t_end = closeTime + (8 * base.length) / waveSpeed(base);
      const done: Row[] = [];
      stop();
      const w = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      const send = () => {
        while (done.length < flows.length && flows[done.length] <= 0) done.push({ flow: 0, error: 'no flow' });
        setRows([...done]);
        if (done.length >= flows.length) {
          stop();
          setMessage(`Batch finished: ${done.length} rows.`);
          return;
        }
        setMessage(`Batch ${done.length + 1} / ${flows.length}…`);
        w.postMessage({ type: 'run', id: done.length + 1, params: { ...base, q0: flows[done.length] } } satisfies WorkerRequest);
      };
      w.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        const flow = flows[done.length];
        if (msg.type === 'result') {
          const s: SimSummary = msg.summary;
          let head = 0;
          for (const h of msg.arrays.pressure_head_max) head = Math.max(head, h);
          const ri = base.diameter / 2;
          const ro = ri + base.wall;
          const k = base.diameter / base.wall < 25 ? (ro * ro + ri * ri) / (ro * ro - ri * ri) : base.diameter / (2 * base.wall);
          const peak = head * base.rho * G;
          done.push({ flow, peak: s.peak_pressure_pa, safety: strength.ultimate / (peak * k) });
        } else if (msg.type === 'error') {
          done.push({ flow, error: msg.message });
          if (msg.fatal) { stop(); setRows([...done]); setMessage(msg.message); return; }
        }
        send();
      };
      w.onerror = (e) => { stop(); setMessage(e.message || 'Batch worker failed.'); };
      send();
    });

  const download = () => {
    const csv = ['flow_m3s,peak_pressure_pa,safety_factor,error', ...rows.map((r) => `${r.flow},${r.peak ?? ''},${r.safety ?? ''},"${r.error ?? ''}"`)].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'batch_results.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <Group title="Import discharge data" open>
      <input type="file" accept=".csv,.tsv,.txt" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} />
      <textarea rows={5} placeholder="Paste data with a header such as discharge_m3s or discharge_cfs" value={text} onChange={(e) => setText(e.target.value)} />
      <button onClick={() => setText(SAMPLE)}>Load sample data</button>
      <Num label="Simulated seconds per row" unit="s" value={seconds} onChange={setSeconds} />
      <Num label="Closing time" unit="s" value={closeTime} onChange={setCloseTime} />
      <Check label="Resize pipe and turbine to fit the data" checked={resize} onChange={setResize} />
      <Check label="Reject load and close after last row" checked={reject} onChange={setReject} />
      <button onClick={apply}>Run as continuous gate schedule</button>
      <button onClick={batch}>Closure test for every row</button>
      <p className="muted">At 1 s per row the data plays one row per real second at 1× speed. The gate ramps between rows, and fast changes lag in the water because of pressure waves. Daily values are compressed into seconds; this does not replay real days.</p>
      {message && <p className="warn-text">{message}</p>}
      {rows.length > 0 && (
        <>
          <div className="table">
            <table>
              <thead><tr><th>Q m³/s</th><th>Peak MPa</th><th>Safety</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} title={r.error} className={r.error || (r.safety ?? 2) < 1 ? 'warn-text' : ''}>
                    <td>{r.flow.toFixed(3)}</td>
                    <td>{r.peak === undefined ? 'error' : (r.peak / 1e6).toFixed(2)}</td>
                    <td>{r.safety?.toFixed(2) ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button onClick={download}>Download results CSV</button>
        </>
      )}
    </Group>
  );
}