import { PRESETS } from '../sim/presets';
import { waveSpeed } from '../sim/math';
import { sizePelton } from '../sim/pelton';
import type { WasmCavity, WasmClosure, WasmParams, WasmUnsteady } from '../types';
import { ReactNode, useState } from 'react';
import { scaleWithDiameter } from '../sim/scale';
import { Check, Group, Num, Select } from './fields';

interface Props {
  params: WasmParams;
  defaults: WasmParams;
  preset: string;
  onChange: (p: WasmParams) => void;
  onPreset: (id: string) => void;
  children?: ReactNode;
  manual: ReactNode | null; // set while the valve is under manual control
  onManual: () => void;
}

function newClosure(type: WasmClosure['type'], p: WasmParams): WasmClosure {
  const t = Number(((10 * p.length) / waveSpeed(p)).toPrecision(3));
  if (type === 'Linear') return { type, t_close: t };
  if (type === 'Power') return { type, t_close: t, exponent: 2 };
  if (type === 'Table') return { type, points: [[0, 1], [t / 2, 0.4], [t, 0]] };
  return { type: 'Instant' };
}

export function Sidebar({ params: p, defaults, preset, onChange, onPreset, children, manual, onManual }: Props) {
  const [follow, setFollow] = useState(true);
  const set = (patch: Partial<WasmParams>) => onChange({ ...p, ...patch });
  /** Geometry edits switch the thick-wall formulas on automatically when D/e drops below 25. */
  const geometry = (patch: Partial<WasmParams>) => {
    const next = { ...p, ...patch };
    if (next.diameter / next.wall < 25) next.thick_wall = true;
    onChange(next);
  };
  const ratio = p.diameter / p.wall;
  const c = p.closure;
  const cavity = p.cavity;
  const unsteady = p.unsteady;
  const turbine = p.turbine;
  const note = PRESETS.find((x) => x.id === preset)?.note;

  const setCavity = (type: WasmCavity['type']) =>
    type === 'Dgcm' ? set({ cavity: { type, void_fraction: 1e-6 }, psi: 1 }) : set({ cavity: { type } });
  const setUnsteady = (type: WasmUnsteady['type']) =>
    set({ unsteady: type === 'Brunone' ? { type, k: 0.03 } : { type } });
  const setPoints = (points: [number, number][]) => set({ closure: { type: 'Table', points } });

  return (
    <aside className="sidebar">
      <h1>Water Hammer Simulator</h1>
      <label className="field wide">
        <span>Preset</span>
        <select value={preset} onChange={(e) => onPreset(e.target.value)}>
          <option value="">Custom / defaults</option>
          {PRESETS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </label>
      {note && <p className="muted">{note}</p>}
      <button onClick={() => onPreset('')}>Restore Rust defaults</button>

      {children}

      <Group title="Geometry & pipe" open>
        <Num label="Length" unit="m" value={p.length} onChange={(length) => set({ length })} />
        <Num label="Diameter" unit="m" commit title="Press Enter to apply" value={p.diameter} onChange={(diameter) => geometry(follow ? scaleWithDiameter(p, diameter) : { diameter })} />
        <Check label="Flow and turbine grow with diameter" checked={follow} onChange={setFollow} />
        <p className="muted">
          Pipe velocity {(p.q0 / ((Math.PI * p.diameter ** 2) / 4)).toFixed(2)} m/s · jet {(sizePelton(p).jetDiameter * 1000).toFixed(0)} mm
          {follow ? '' : ' (jet depends on flow and head only)'}
        </p>
        <Num label="Wall" unit="mm" scale={0.001} value={p.wall} onChange={(wall) => geometry({ wall })} />
        <p className={ratio < 25 ? 'warn-text' : 'muted'}>
          D/e = {ratio.toFixed(1)} {ratio < 25 ? '(thick-wall formulas required)' : ''}
        </p>
        <Check label="Thick-wall formulas" checked={p.thick_wall} onChange={(thick_wall) => set({ thick_wall })} />
        <Num label="Inlet elevation" unit="m" value={p.inlet_elevation} onChange={(inlet_elevation) => set({ inlet_elevation })} />
        <Num label="Young's modulus" unit="GPa" scale={1e9} value={p.young} onChange={(young) => set({ young })} />
        <Select label="Anchoring" value={p.anchoring} options={['ExpansionJoints', 'AnchoredUpstream', 'AnchoredThroughout'] as const} onChange={(anchoring) => set({ anchoring })} />
        <Check label="Measured wave speed" checked={p.wave_speed_override !== null} onChange={(on) => set({ wave_speed_override: on ? Math.round(waveSpeed(p)) : null })} />
        {p.wave_speed_override !== null && (
          <Num label="Wave speed" unit="m/s" value={p.wave_speed_override} onChange={(wave_speed_override) => set({ wave_speed_override })} />
        )}
      </Group>

      <Group title="Hydraulics" open>
        <Num label="Reservoir head" unit="m" value={p.h_reservoir} onChange={(h_reservoir) => set({ h_reservoir })} />
        <Num label="Tailwater" unit="m" value={p.tailwater} onChange={(tailwater) => set({ tailwater })} />
        <Num label="Initial flow Q₀" unit="m³/s" value={p.q0} onChange={(q0) => set({ q0 })} />
        <Num label="Roughness" unit="mm" scale={0.001} value={p.roughness} onChange={(roughness) => set({ roughness })} />
      </Group>

      <Group title="Valve closure" open>
        <Select label="Law" value={manual ? 'Manual' : c.type} options={['Instant', 'Linear', 'Power', 'Table', 'Manual'] as const} onChange={(type) => (type === 'Manual' ? onManual() : set({ closure: newClosure(type, p) }))} />
        {manual}
        {!manual && (<>
        {(c.type === 'Linear' || c.type === 'Power') && (
          <Num label="Closing time" unit="s" value={c.t_close} onChange={(t_close) => set({ closure: { ...c, t_close } })} />
        )}
        {c.type === 'Power' && (
          <Num label="Exponent" value={c.exponent} onChange={(exponent) => set({ closure: { ...c, exponent } })} />
        )}
        {c.type === 'Table' && (
          <>
            {c.points.length > 30 && <p className="muted">{c.points.length} points (imported data). Editing rows is hidden.</p>}
            {c.points.length <= 30 && c.points.map(([t, tau], i) => (
              <div className="row" key={i}>
                <Num label="t" unit="s" value={t} onChange={(v) => setPoints(c.points.map((q, k) => (k === i ? [v, q[1]] : q)))} />
                <Num label="τ" value={tau} onChange={(v) => setPoints(c.points.map((q, k) => (k === i ? [q[0], v] : q)))} />
                <button disabled={c.points.length <= 2} onClick={() => setPoints(c.points.filter((_, k) => k !== i))}>×</button>
              </div>
            ))}
            <button onClick={() => setPoints([...c.points, [c.points[c.points.length - 1][0] + 1, c.points[c.points.length - 1][1]]])}>
              Add row
            </button>
          </>
        )}
        </>)}
      </Group>

      <Group title="Solver & physics">
        <Num label="Reaches n" value={p.n} onChange={(v) => set({ n: Math.max(0, Math.round(v)) })} />
        <Num label="Simulated time" unit="s" value={p.t_end} onChange={(t_end) => set({ t_end })} />
        <Num label="Max frames" value={p.max_frames} onChange={(v) => set({ max_frames: Math.max(0, Math.round(v)) })} />
        <Select label="Friction" value={p.friction} options={['None', 'Constant', 'QuasiSteady'] as const} onChange={(friction) => set({ friction })} />
        <Select label="Unsteady friction" value={unsteady.type} options={['Off', 'Brunone', 'VardyBrown'] as const} onChange={setUnsteady} />
        {unsteady.type === 'Brunone' && (
          <Num label="Brunone k" value={unsteady.k} onChange={(k) => set({ unsteady: { type: 'Brunone', k } })} />
        )}
        <Select label="Cavity model" value={cavity.type} options={['None', 'Dvcm', 'Dgcm'] as const} onChange={setCavity} />
        {cavity.type === 'Dgcm' && (
          <Num label="Void fraction" value={cavity.void_fraction} onChange={(void_fraction) => set({ cavity: { type: 'Dgcm', void_fraction } })} />
        )}
        <Num label="ψ weighting" value={p.psi} disabled={cavity.type === 'Dgcm'} title={cavity.type === 'Dgcm' ? 'The gas cavity model is unstable unless ψ = 1.0' : '0.5 to 1.0'} onChange={(psi) => set({ psi })} />
        {cavity.type === 'Dgcm' && <p className="muted">ψ is locked at 1.0: DGCM is unstable otherwise.</p>}
      </Group>

      <Group title="Turbine">
        <Check
          label="Enable turbine"
          checked={turbine !== null}
          onChange={(on) => set({ turbine: on ? (defaults.turbine ?? { efficiency: 0.9, inertia: 5e4, rated_rpm: 300, load_rejection_time: 0 }) : null })}
        />
        {turbine && (
          <>
            <Num label="Efficiency" value={turbine.efficiency} onChange={(efficiency) => set({ turbine: { ...turbine, efficiency } })} />
            <Num label="Inertia" unit="kg·m²" value={turbine.inertia} onChange={(inertia) => set({ turbine: { ...turbine, inertia } })} />
            <Num label="Rated speed" unit="rpm" value={turbine.rated_rpm} onChange={(rated_rpm) => set({ turbine: { ...turbine, rated_rpm } })} />
            <Num label="Load rejection at" unit="s" value={turbine.load_rejection_time} onChange={(load_rejection_time) => set({ turbine: { ...turbine, load_rejection_time } })} />
            {(() => {
              const size = sizePelton(p);
              return (
                <>
                  <p className="muted">
                    Pelton: pitch diameter {(2 * size.radius).toFixed(2)} m, jet {(size.jetDiameter * 1000).toFixed(0)} mm, {size.buckets} buckets
                  </p>
                  {size.oversizedJet && (
                    <>
                      <p className="warn-text">One jet is too thick for this wheel at this speed.</p>
                      <button onClick={() => set({ turbine: { ...turbine, rated_rpm: size.singleJetRpm } })}>Resize for one jet ({size.singleJetRpm} rpm)</button>
                    </>
                  )}
                </>
              );
            })()}
          </>
        )}
      </Group>
    </aside>
  );
}