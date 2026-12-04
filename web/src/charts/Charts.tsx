import { useMemo, useState } from 'react';
import type { RunnerHistory } from '../sim/pelton';
import { sampleSeries } from '../sim/math';
import type { SimResult } from '../types';
import { RefLine, Series, TimeChart } from './TimeChart';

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
      <label className="check">
        <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Show whole result at once
      </label>
      <TimeChart full={full} title="Valve head" unit="m" time={result.time} series={head} refs={refs} />
      <TimeChart full={full} title="Discharge" unit="m³/s" time={result.time} series={flow} />
    </div>
  );
}