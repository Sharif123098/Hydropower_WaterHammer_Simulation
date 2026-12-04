import { Assessment, MATERIALS, Strength } from '../sim/failure';
import type { WasmParams } from '../types';
import { Group, Num } from './fields';

interface Props {
  strength: Strength;
  assessment: Assessment | null;
  onStrength: (s: Strength) => void;
  onMaterial: (patch: Pick<WasmParams, 'young' | 'poisson'>) => void;
}

export function StrengthPanel({ strength: s, assessment: a, onStrength, onMaterial }: Props) {
  return (
    <Group title="Material strength & damage" open>
      <label className="field">
        <span>Material</span>
        <select
          value={s.material}
          onChange={(e) => {
            const m = MATERIALS[e.target.value];
            onStrength({ ...s, material: e.target.value, ...(m && { yield: m.yield, ultimate: m.ultimate }) });
            if (m) onMaterial({ young: m.young, poisson: m.poisson });
          }}
        >
          {[...Object.keys(MATERIALS), 'Custom'].map((k) => <option key={k}>{k}</option>)}
        </select>
      </label>
      <Num commit label="Yield strength" unit="MPa" scale={1e6} value={s.yield} onChange={(v) => onStrength({ ...s, yield: v, material: 'Custom' })} />
      <Num commit label="Ultimate strength" unit="MPa" scale={1e6} value={s.ultimate} onChange={(v) => onStrength({ ...s, ultimate: v, material: 'Custom' })} />
      <Num commit label="Nozzle rating" unit="MPa" scale={1e6} value={s.nozzleRating} onChange={(v) => onStrength({ ...s, nozzleRating: v })} />
      <Num commit label="Overspeed limit" unit="N/N₀" value={s.overspeedLimit} onChange={(v) => onStrength({ ...s, overspeedLimit: v })} />
      {a && (
        <p className={a.safety < 1 ? 'warn-text' : 'muted'}>
          Prediction for this run: peak hoop stress {(a.peakStress / 1e6).toFixed(1)} MPa · safety factor {a.safety.toFixed(2)}
          <br />
          Burst at {(a.burstPressure / 1e6).toFixed(2)} MPa · buckles at −{(a.collapsePressure / 1e6).toFixed(3)} MPa
        </p>
      )}
      <p className="muted">Press Enter to apply a value. Damage appears only when playback reaches it.</p>
    </Group>
  );
}