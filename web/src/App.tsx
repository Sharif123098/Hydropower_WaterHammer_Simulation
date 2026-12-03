import { useEffect, useMemo, useState } from 'react';
import { Charts, Imported } from './charts/Charts';
import { PenstockScene } from './scene/PenstockScene';
import { DEFAULT_STRENGTH, Strength, assess, describe } from './sim/failure';
import { G } from './sim/math';
import { runnerHistory } from './sim/pelton';
import { playback, seek, setDuration, startClock } from './sim/playback';
import { PRESETS } from './sim/presets';
import { useSimulation } from './sim/useSimulation';
import type { WasmParams } from './types';
import { DataPanel } from './ui/DataPanel';
import { Sidebar } from './ui/Sidebar';
import { StrengthPanel } from './ui/Strength';
import { Telemetry } from './ui/Telemetry';
import { Transport } from './ui/Transport';

/** Changing the key rebuilds the whole simulator: settings, damage, data, camera and worker. */
export default function App() {
  const [session, setSession] = useState(0);
  return (
    <Simulator
      key={session}
      onResetAll={() => {
        Object.assign(playback, { time: 0, duration: 0, playing: false, speed: 0.25, loop: true });
        setSession((n) => n + 1);
      }}
    />
  );
}

function Simulator({ onResetAll }: { onResetAll: () => void }) {
  const { defaults, result, error, running, run } = useSimulation();
  const [params, setParams] = useState<WasmParams | null>(null);
  const [preset, setPreset] = useState('c');
  const [strength, setStrength] = useState<Strength>(DEFAULT_STRENGTH);
  const [data, setData] = useState<{ imported: Imported; closure: WasmParams['closure'] } | null>(null);

  const runner = useMemo(() => (result ? runnerHistory(result) : null), [result]);
  const assessment = useMemo(() => (result ? assess(result, strength, runner) : null), [result, strength, runner]);
  const event = assessment?.event ?? null;
  const stopAt = event ? event.time : null;
  const imported = data && result && result.params.closure === data.closure ? data.imported : null;

  useEffect(startClock, []);

  useEffect(() => {
    if (defaults) setParams(PRESETS.find((p) => p.id === 'c')!.build(defaults));
  }, [defaults]);

  useEffect(() => {
    if (!params) return;
    const timer = setTimeout(() => run(params), 300);
    return () => clearTimeout(timer);
  }, [params, run]);

  // Playback stops at the first destructive event: nothing after it is physically simulated.
  useEffect(() => {
    if (!result) return;
    setDuration(stopAt ?? result.summary.t_end_actual);
    playback.loop = stopAt === null;
  }, [result, stopAt]);

  if (!params || !defaults) return <div className="loading">{error ?? 'Loading WebAssembly solver…'}</div>;

  return (
    <div className="app">
      <Sidebar
        params={params}
        defaults={defaults}
        preset={preset}
        onChange={(p) => { setPreset(''); setParams(p); }}
        onPreset={(id) => {
          setPreset(id);
          const found = PRESETS.find((p) => p.id === id);
          setParams(found ? found.build(defaults) : { ...defaults });
        }}
      >
        <DataPanel
          params={params}
          strength={strength}
          onApply={(next, imported) => { playback.speed = 1; setData({ imported, closure: next.closure }); setPreset(''); setParams(next); }}
        />
        <StrengthPanel
          strength={strength}
          assessment={assessment}
          onStrength={setStrength}
          onMaterial={(patch) => { setPreset(''); setParams({ ...params, ...patch }); }}
        />
      </Sidebar>
      <main>
        <div>
          <Telemetry result={result} error={error} running={running} />
          {event && result && (
            <div className="banner error fail">
              {describe(event, result.params.length)}. Playback stops here; the aftermath is illustrative.
              <button onClick={() => { seek(0); playback.playing = true; }}>Repair and replay</button>
              <button onClick={onResetAll}>Reset everything</button>
            </div>
          )}
          {!event && assessment?.yielded && <div className="banner warn fail">Pipe wall exceeds yield strength: permanent deformation expected.</div>}
          {runner && <div className="runner">Pelton runner: peak speed {(runner.maxRatio * 100).toFixed(0)} % of rated · initial water power {(runner.power[0] / 1e6).toFixed(2)} MW</div>}
        </div>
        <PenstockScene params={params} result={result} runner={runner} event={event} />
        <Transport result={result} data={imported} onResetAll={onResetAll} />
        {result && assessment ? (
          <Charts result={result} runner={runner} imported={imported} burstHead={assessment.burstPressure / (result.params.rho * G)} />
        ) : (
          <div className="charts" />
        )}
      </main>
    </div>
  );
}