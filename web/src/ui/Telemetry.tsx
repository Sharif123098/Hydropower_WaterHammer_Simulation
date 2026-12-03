import type { SimResult } from '../types';

export const belowVapour = (r: SimResult) =>
  r.params.cavity.type === 'None' && r.h_min.some((h, i) => h - r.h_vapour[i] <= 0);

export function Telemetry({ result, error, running }: { result: SimResult | null; error: string | null; running: boolean }) {
  const s = result?.summary;
  const items: [string, string][] =
    result && s
      ? [
          ['Wave speed a', `${s.a.toFixed(1)} m/s`],
          ['Period 4L/a', `${((4 * result.params.length) / s.a).toFixed(3)} s`],
          ['Joukowsky ΔH', `${s.joukowsky_head.toFixed(1)} m`],
          ['Peak gauge', `${(s.peak_pressure_pa / 1e6).toFixed(3)} MPa`],
          ['Min gauge', `${(s.min_pressure_pa / 1e6).toFixed(3)} MPa`],
          ['Speed rise (solver)', result.params.turbine && result.params.closure.type !== 'Table' ? `+${(s.max_speed_rise * 100).toFixed(1)} %` : 'n/a'],
          ['Mass balance error', s.mass_balance_error.toExponential(2)],
        ]
      : [];
  const coarse =
    result && s && s.num_frames > 1 && s.t_end_actual / (s.num_frames - 1) > (0.5 * result.params.length) / s.a;
  return (
    <header className="telemetry">
      <div className="kpis">
        {items.map(([k, v]) => (
          <div className="kpi" key={k}>
            <span>{k}</span>
            <strong>{v}</strong>
          </div>
        ))}
        {running && <div className="kpi busy">Simulating…</div>}
      </div>
      {error && (
        <div className="banner error">
          {error}
          {result && ' (showing the last valid result)'}
        </div>
      )}
      {s && !s.cavity_is_reliable && (
        <div className="banner warn">
          Cavity model outside its trusted range: largest cavity is {(s.max_cavity_fraction * 100).toFixed(0)}% of a reach
          volume (guideline 10%). Do not use collapse peaks for design.
        </div>
      )}
      {result && belowVapour(result) && (
        <div className="banner error">
          Physically invalid: head reaches or falls below vapour pressure and no cavity model is on.
        </div>
      )}
      {coarse && (
        <div className="banner warn">3D animation frames are too sparse to resolve the waves. Raise Max frames or shorten the run. Charts stay full resolution.</div>
      )}
    </header>
  );
}
