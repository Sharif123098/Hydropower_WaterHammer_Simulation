import { useEffect, useState } from 'react';
import { Charts } from './charts/Charts';
import { PenstockScene } from './scene/PenstockScene';
import { setDuration, startClock } from './sim/playback';
import { PRESETS } from './sim/presets';
import { useSimulation } from './sim/useSimulation';
import type { WasmParams } from './types';
import { Sidebar } from './ui/Sidebar';
import { Telemetry } from './ui/Telemetry';
import { Transport } from './ui/Transport';

export default function App() {
  const { defaults, result, error, running, run } = useSimulation();
  const [params, setParams] = useState<WasmParams | null>(null);
  const [preset, setPreset] = useState('b');

  useEffect(startClock, []);

  useEffect(() => {
    if (defaults) setParams(PRESETS.find((p) => p.id === 'b')!.build(defaults));
  }, [defaults]);

  // Re-run shortly after the last edit. The 3D geometry follows the inputs immediately.
  useEffect(() => {
    if (!params) return;
    const timer = setTimeout(() => run(params), 300);
    return () => clearTimeout(timer);
  }, [params, run]);

  useEffect(() => {
    if (result) setDuration(result.summary.t_end_actual);
  }, [result]);

  if (!params || !defaults) return <div className="loading">{error ?? 'Loading WebAssembly solver…'}</div>;

  return (
    <div className="app">
      <Sidebar
        params={params}
        defaults={defaults}
        preset={preset}
        onChange={(p) => {
          setPreset('');
          setParams(p);
        }}
        onPreset={(id) => {
          setPreset(id);
          const found = PRESETS.find((p) => p.id === id);
          setParams(found ? found.build(defaults) : { ...defaults });
        }}
      />
      <main>
        <Telemetry result={result} error={error} running={running} />
        <PenstockScene params={params} result={result} />
        <Transport result={result} />
        {result ? <Charts result={result} /> : <div className="charts" />}
      </main>
    </div>
  );
}
