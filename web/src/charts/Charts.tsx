import { useMemo } from 'react';
import type { SimResult } from '../types';
import { RefLine, Series, TimeChart } from './TimeChart';

export function Charts({ result }: { result: SimResult }) {
  const head = useMemo<Series[]>(() => [{ label: 'H valve', color: '#38d6e8', y: result.h_valve }], [result]);
  const refs = useMemo<RefLine[]>(() => {
    const { params, summary, h_vapour } = result;
    return [
      { label: 'reservoir', color: '#7fa7ff', value: params.h_reservoir },
      { label: 'reservoir + Joukowsky', color: '#ffb02e', value: params.h_reservoir + summary.joukowsky_head },
      { label: 'vapour', color: '#ff4d5e', value: h_vapour[summary.num_nodes - 1] },
    ];
  }, [result]);
  const flow = useMemo<Series[]>(() => {
    const list: Series[] = [
      { label: 'Q valve', color: '#38d6e8', y: result.q_valve },
      { label: 'Q reservoir', color: '#b58cff', y: result.q_reservoir },
    ];
    if (result.speed_ratio.length > 0)
      list.push({ label: 'N/N₀ (right)', color: '#ffb02e', y: result.speed_ratio, axis: 'right' });
    return list;
  }, [result]);

  return (
    <div className="charts">
      <TimeChart title="Valve head" unit="m" time={result.time} series={head} refs={refs} />
      <TimeChart title="Discharge" unit="m³/s" time={result.time} series={flow} />
    </div>
  );
}
