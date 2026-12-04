import { useEffect, useMemo, useRef, useState } from 'react';
import { onTick, playback } from '../sim/playback';
import type { RunnerHistory } from '../sim/pelton';
import { sampleSeries } from '../sim/math';
import type { SimResult } from '../types';
import { RefLine, Series, TimeChart } from './TimeChart';
import { DEFAULT_SPAN, makeView, pan, setWindow, zoomAtPlayhead } from './view';

export interface Imported {
  flows: number[];
  secondsPerRow: number;
}

interface Props {
  result: SimResult;
  runner: RunnerHistory | null;
  imported: Imported | null;
  burstHead: number;
}

export function Charts({ result, runner, imported, burstHead }: Props) {
  const [full, setFull] = useState(false);
  const [view] = useState(makeView);
  const label = useRef<HTMLSpanElement>(null);
  const tEnd = result.time[result.time.length - 1] || 1;
  useEffect(
    () =>
      onTick(() => {
        const text = `${Number(view.start.toFixed(2))} – ${Number((view.start + view.span).toFixed(2))} s`;
        if (label.current && label.current.textContent !== text) label.current.textContent = text;
      }),
    [view],
  );
  const head = useMemo<Series[]>(() => [{ label: 'H valve', color: '#38d6e8', y: result.h_valve }], [result]);
  const refs = useMemo<RefLine[]>(() => {
    const { params, summary, h_vapour } = result;
    const list: RefLine[] = [
      { label: 'reservoir', color: '#7fa7ff', value: params.h_reservoir },
      { label: 'reservoir + Joukowsky', color: '#ffb02e', value: params.h_reservoir + summary.joukowsky_head },
      { label: 'vapour', color: '#ff4d5e', value: h_vapour[summary.num_nodes - 1] },
    ];
    // Only drawn when close enough not to flatten the head trace.
    if (burstHead < 2 * (params.h_reservoir + summary.joukowsky_head)) list.push({ label: 'burst', color: '#ff00aa', value: burstHead });
    return list;
  }, [result, burstHead]);
  const flow = useMemo<Series[]>(() => {
    const list: Series[] = [
      { label: 'Q valve', color: '#38d6e8', y: result.q_valve },
      { label: 'Q reservoir', color: '#b58cff', y: result.q_reservoir },
    ];
    if (imported) {
      const times = imported.flows.map((_, i) => i * imported.secondsPerRow);
      const end = times[times.length - 1];
      list.push({ label: 'Q data', color: '#7ee787', y: result.time.map((t) => (t <= end ? sampleSeries(times, imported.flows, t) : imported.flows[imported.flows.length - 1])) });
    }
    if (runner) list.push({ label: 'N/N₀ Pelton (right)', color: '#ffb02e', y: runner.ratio, axis: 'right' });
    if (result.speed_ratio.length > 0 && result.params.closure.type !== 'Table') list.push({ label: 'N/N₀ solver (right)', color: '#f778ba', y: result.speed_ratio, axis: 'right' });
    return list;
  }, [result, runner, imported]);

  return (
    <div className="charts">
      <div className="chart-tools">
        <button title="Earlier" onClick={() => pan(view, -view.span / 4, tEnd)}>◀</button>
        <button title="Zoom out" onClick={() => zoomAtPlayhead(view, 1.5, tEnd, playback.time)}>−</button>
        <button title="Zoom in" onClick={() => zoomAtPlayhead(view, 1 / 1.5, tEnd, playback.time)}>+</button>
        <button title="Later" onClick={() => pan(view, view.span / 4, tEnd)}>▶</button>
        <button onClick={() => setWindow(view, playback.time - DEFAULT_SPAN / 2, DEFAULT_SPAN, tEnd)}>30 s</button>
        <button onClick={() => setWindow(view, 0, tEnd, tEnd)}>Fit all</button>
        <span ref={label} className="muted" />
        <label className="check">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Show whole result at once
        </label>
        <span className="muted">Wheel: zoom · Shift+wheel or right-drag: move · click: scrub</span>
      </div>
      <TimeChart full={full} view={view} title="Valve head" unit="m" time={result.time} series={head} refs={refs} />
      <TimeChart full={full} view={view} title="Discharge" unit="m³/s" time={result.time} series={flow} />
    </div>
  );
}