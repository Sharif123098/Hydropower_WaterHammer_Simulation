import type { SimResult } from '../types';
import { G } from '../sim/math';
import { colorStops, css } from './color';

export function Legend({ result }: { result: SimResult }) {
  const stops = colorStops(result);
  const lo = stops[0].p;
  const span = stops[stops.length - 1].p - lo || 1;
  const gradient = stops.map((s) => `${css(s.rgb)} ${((s.p - lo) / span) * 100}%`).join(', ');
  return (
    <div className="legend">
      <div>Gauge pressure head</div>
      <div className="legend-bar" style={{ background: `linear-gradient(to top, ${gradient})` }} />
      <ul>
        {[...stops].reverse().map((s, i) => (
          <li key={i}>
            <span style={{ background: css(s.rgb) }} />
            {s.p.toFixed(0)} m · {((s.p * result.params.rho * G) / 1e6).toFixed(2)} MPa
          </li>
        ))}
      </ul>
    </div>
  );
}
