import { useState } from 'react';
import { Assessment, MATERIALS, Strength, WeakSpot } from '../sim/failure';
import { SavedMaterials, loadMaterials, storeMaterials } from '../sim/materials';
import type { WasmParams } from '../types';
import { Check, Group, Num } from './fields';

interface Props {
  strength: Strength;
  assessment: Assessment | null;
  length: number;
  onStrength: (s: Strength) => void;
  onMaterial: (patch: Pick<WasmParams, 'young' | 'poisson'>) => void;
}

const mpa = (v: number) => (v / 1e6).toFixed(2);

export function StrengthPanel({ strength: s, assessment: a, length, onStrength, onMaterial }: Props) {
  const [saved, setSaved] = useState<SavedMaterials>(loadMaterials);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const weak = s.weak;
  const setWeak = (patch: Partial<WeakSpot>) => onStrength({ ...s, weak: { ...weak, ...patch } });
  const names = [...Object.keys(MATERIALS), ...Object.keys(saved), 'Custom'];
  const options = names.map((k) => <option key={k}>{k}</option>);

  const save = () => {
    const key = name.trim();
    if (!key) return setNote('Type a name first.');
    if (key === 'Custom' || key in MATERIALS) return setNote('That name is built in. Choose another.');
    const list = { ...saved, [key]: { yield: weak.yield, ultimate: weak.ultimate } };
    setSaved(list);
    setNote(storeMaterials(list) ? `Saved "${key}".` : `"${key}" is kept only until the page reloads.`);
    setName('');
    // Naming the current values changes no number, so playback carries on.
    setWeak({ material: key });
  };
  const remove = () => {
    const list = { ...saved };
    delete list[weak.material];
    setSaved(list);
    storeMaterials(list);
    setNote(`Removed "${weak.material}".`);
    setWeak({ material: 'Custom' });
  };

  return (
    <Group title="Material strength & damage" open>
      <label className="field">
        <span>Material</span>
        <select
          value={s.material}
          onChange={(e) => {
            const m = MATERIALS[e.target.value];
            const own = saved[e.target.value];
            onStrength({ ...s, material: e.target.value, ...(m && { yield: m.yield, ultimate: m.ultimate }), ...own });
            if (m) onMaterial({ young: m.young, poisson: m.poisson });
          }}
        >
          {options}
        </select>
      </label>
      <Num commit label="Yield strength" unit="MPa" scale={1e6} value={s.yield} onChange={(v) => onStrength({ ...s, yield: v, material: 'Custom' })} />
      <Num commit label="Ultimate strength" unit="MPa" scale={1e6} value={s.ultimate} onChange={(v) => onStrength({ ...s, ultimate: v, material: 'Custom' })} />
      <Num commit label="Nozzle rating" unit="MPa" scale={1e6} value={s.nozzleRating} onChange={(v) => onStrength({ ...s, nozzleRating: v })} />
      <Num commit label="Overspeed limit" unit="N/N₀" value={s.overspeedLimit} onChange={(v) => onStrength({ ...s, overspeedLimit: v })} />

      <Check label="Add a weak spot" checked={weak.on} onChange={(on) => setWeak({ on })} />
      {weak.on && (
        <>
          <Num commit label="Weak spot position" unit="m from reservoir" value={weak.x} onChange={(x) => setWeak({ x: Math.min(x, length) })} />
          <label className="field">
            <span>Weak spot material</span>
            <select
              value={weak.material}
              onChange={(e) => {
                const m = saved[e.target.value] ?? MATERIALS[e.target.value];
                setNote('');
                setWeak({ material: e.target.value, ...(m && { yield: m.yield, ultimate: m.ultimate }) });
              }}
            >
              {options}
            </select>
          </label>
          <Num commit label="Weak yield strength" unit="MPa" scale={1e6} value={weak.yield} onChange={(v) => setWeak({ yield: v, material: 'Custom' })} />
          <Num commit label="Weak ultimate strength" unit="MPa" scale={1e6} value={weak.ultimate} onChange={(v) => setWeak({ ultimate: v, material: 'Custom' })} />
          <label className="field">
            <span>Save as</span>
            <input value={name} placeholder="e.g. Corroded weld" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
          </label>
          <div className="chart-tools">
            <button onClick={save}>Save material</button>
            {weak.material in saved && <button onClick={remove}>Delete saved</button>}
          </div>
          {note && <p className="muted">{note}</p>}
          {a?.weak && (
            <p className={a.weak.safety < 1 ? 'warn-text' : 'muted'}>
              Weak spot at {a.weak.x.toFixed(1)} m: bursts at {mpa(a.weak.burstPressure)} MPa · predicted peak there {mpa(a.weak.peakPressure)} MPa · safety factor {a.weak.safety.toFixed(2)}
              {a.weak.missed && <><br />The peak there falls between 3D snapshots, so it cannot be timed. Raise Max frames or shorten the run.</>}
            </p>
          )}
        </>
      )}
      {a && (
        <p className={a.safety < 1 ? 'warn-text' : 'muted'}>
          Prediction for this run, rest of pipe: peak hoop stress {(a.peakStress / 1e6).toFixed(1)} MPa · safety factor {a.safety.toFixed(2)}
          <br />
          Burst at {mpa(a.burstPressure)} MPa · buckles at −{(a.collapsePressure / 1e6).toFixed(3)} MPa
        </p>
      )}
      <p className="muted">Press Enter to apply a value. Damage appears only when playback reaches it.</p>
    </Group>
  );
}