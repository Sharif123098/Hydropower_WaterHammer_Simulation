import { useEffect, useMemo, useRef, useState } from 'react';
import { Charts, Imported } from './charts/Charts';
import { PenstockScene } from './scene/PenstockScene';
import { DEFAULT_STRENGTH, Strength, assess, describe } from './sim/failure';
import { G } from './sim/math';
import { runnerHistory } from './sim/pelton';
import { moveValve, rejectLoad, scheduleSession, startManual } from './sim/manual';
import { onTick, playback, seek, setDuration, startClock } from './sim/playback';
import { PRESETS } from './sim/presets';
import { useSimulation } from './sim/useSimulation';
import type { WasmParams } from './types';
import { DataPanel } from './ui/DataPanel';
import { ManualValve } from './ui/ManualValve';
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
  // Data belongs either to one gate-schedule closure, or to a manual session (which outlives slider moves).
  const [data, setData] = useState<{ imported: Imported; closure?: WasmParams['closure']; session?: number } | null>(null);

  // Manual valve: `before` keeps the settings to restore on leaving; each session has its own id.
  const [manual, setManual] = useState<{ before: WasmParams; session: number; schedule: WasmParams | null; start: WasmParams['closure'] } | null>(null);
  const [stroke, setStroke] = useState(3);
  const [length, setLength] = useState(120);
  const sessions = useRef(new WeakMap<WasmParams, number>());
  const shownSession = useRef(0);
  const nextSession = useRef(0);
  const requested = useRef<WasmParams | null>(null);
  const [reached, setReached] = useState(false);
  const live = manual !== null && result !== null && sessions.current.get(result.params) === manual.session;

  const runner = useMemo(() => (result ? runnerHistory(result) : null), [result]);
  const assessment = useMemo(() => (result ? assess(result, strength, runner) : null), [result, strength, runner]);
  const event = assessment?.event ?? null;
  const stopAt = event ? event.time : null;

  const imported =
    data && result && (data.session ? sessions.current.get(result.params) === data.session : result.params.closure === data.closure)
      ? data.imported
      : null;

  useEffect(startClock, []);

  useEffect(() => {
    if (defaults) setParams(PRESETS.find((p) => p.id === 'c')!.build(defaults));
  }, [defaults]);

  useEffect(() => {
    if (!params || manual) return;
    const timer = setTimeout(() => run(params), 300);
    return () => clearTimeout(timer);
  }, [params, manual, run]);

  // Manual mode solves at once, but never interrupts a run: the newest slider position goes next.
  useEffect(() => {
    if (!params || !manual || running || requested.current === params) return;
    requested.current = params;
    run(params);
  }, [params, manual, running, run]);

  useEffect(() => {
    setReached(false);
    if (stopAt === null) return;
    return onTick(() => setReached(playback.time >= stopAt - 1e-3));
  }, [result, stopAt]);

  // Playback stops at the first destructive event: nothing after it is physically simulated.
  useEffect(() => {
    if (!result) return;
    const end = stopAt ?? result.summary.t_end_actual;
    const session = sessions.current.get(result.params) ?? 0;
    if (session && session === shownSession.current) {
      playback.duration = end; // same manual session: keep the clock running
      playback.time = Math.min(playback.time, end);
    } else {
      setDuration(end);
      if (session) playback.speed = 1;
    }
    shownSession.current = session;
    playback.loop = !session && stopAt === null;
  }, [result, stopAt]);

  if (!params || !defaults) return <div className="loading">{error ?? 'Loading WebAssembly solver…'}</div>;

  // While steering by hand, damage that lies ahead of the clock has not happened and may still be avoided.
  const visible = manual && !reached ? null : event;

  const tag = (p: WasmParams, session: number) => { sessions.current.set(p, session); return p; };
  /** Rewind at once; the new result starts playing when it arrives. */
  const rewind = () => {
    playback.time = 0;
    playback.playing = false;
    setReached(false);
  };
  /** Start a manual session. With a schedule, imported data drives the valve until the slider is touched. */
  const restart = (base: WasmParams, before: WasmParams, schedule: WasmParams | null, imported: Imported | null, seconds = length) => {
    const session = ++nextSession.current;
    const next = schedule ? scheduleSession(schedule, seconds) : startManual(base, seconds);
    rewind();
    setManual({ before, session, schedule, start: next.closure });
    setData(imported ? { imported, session } : null);
    setPreset('');
    setParams(tag(next, session));
  };
  const again = (seconds = length) => {
    if (manual) restart(params, manual.before, manual.schedule, data?.imported ?? null, seconds);
  };
  const steer = (change: (p: WasmParams, now: number) => WasmParams) => {
    if (!manual) return;
    // Until the first result of a session arrives, its clock is still at zero.
    const now = live ? playback.time : 0;
    if (live) playback.playing = true;
    setParams((p) => (p ? tag(change(p, now), manual.session) : p));
  };
  const leave = (p: WasmParams): WasmParams => {
    if (!manual) return p;
    const b = manual.before;
    setManual(null);
    setData(null);
    return {
      ...p,
      t_end: b.t_end,
      max_frames: b.max_frames,
      turbine: p.turbine ? { ...p.turbine, load_rejection_time: b.turbine?.load_rejection_time ?? 0 } : null,
    };
  };
  const edit = (p: WasmParams) => {
    setPreset('');
    if (!manual) setParams(p);
    else if (p.closure !== params.closure) setParams(leave(p));
    else {
      // Any other input change starts the session again, keeping the imported schedule if there is one.
      const old = manual.schedule;
      const schedule = old
        ? { ...p, closure: old.closure, t_end: old.t_end, turbine: p.turbine && { ...p.turbine, load_rejection_time: old.turbine?.load_rejection_time ?? 1e9 } }
        : null;
      restart(p, manual.before, schedule, data?.imported ?? null);
    }
  };

  return (
    <div className="app">
      <Sidebar
        params={params}
        defaults={defaults}
        preset={preset}
        onChange={edit}
        onManual={() => { if (!manual) restart(params, params, imported ? params : null, imported); }}
        manual={manual && (
          <ManualValve
            params={params}
            locked={live && visible !== null}
            stroke={stroke}
            duration={length}
            onTarget={(opening) => steer((p, now) => moveValve(p, now, opening, stroke))}
            onStroke={setStroke}
            onDuration={(s) => { setLength(s); again(s); }}
            onReject={() => steer(rejectLoad)}
            onRestart={() => again()}
            following={manual.schedule !== null && params.closure === manual.start}
            hasData={manual.schedule !== null}
            onClearData={() => restart(params, manual.before, null, null)}
          />
        )}
        onPreset={(id) => {
          rewind();
          setPreset(id);
          setManual(null);
          setData(null);
          const found = PRESETS.find((p) => p.id === id);
          setParams(found ? found.build(defaults) : { ...defaults });
        }}
      >
        <DataPanel
          params={params}
          strength={strength}
          onApply={(next, imported) => {
            if (manual) {
              restart(next, manual.before, next, imported);
              return;
            }
            rewind();
            playback.speed = 1;
            setData({ imported, closure: next.closure });
            setPreset('');
            setParams(next);
          }}
        />
        <StrengthPanel
          strength={strength}
          assessment={assessment}
          onStrength={setStrength}
          onMaterial={(patch) => edit({ ...params, ...patch })}
        />
      </Sidebar>
      <main>
        <div>
          <Telemetry result={result} error={error} running={running} />
          {visible && result && (
            <div className="banner error fail">
              {describe(visible, result.params.length)}. Playback stops here; the aftermath is illustrative.
              <button onClick={() => { if (manual) again(); else { seek(0); playback.playing = true; } }}>{manual ? 'Repair and restart' : 'Repair and replay'}</button>
              <button onClick={onResetAll}>Reset everything</button>
            </div>
          )}
          {!event && assessment?.yielded && <div className="banner warn fail">Pipe wall exceeds yield strength: permanent deformation expected.</div>}
          {runner && <div className="runner">Pelton runner: peak speed {(runner.maxRatio * 100).toFixed(0)} % of rated · initial water power {(runner.power[0] / 1e6).toFixed(2)} MW</div>}
        </div>
        <PenstockScene params={params} result={result} runner={runner} event={visible} />
        <Transport
          result={result}
          data={imported}
          onResetAll={onResetAll}
          onRewind={() => { if (manual) again(); else { rewind(); } }}
        />
        {result && assessment ? (
          <Charts result={result} runner={runner} imported={imported} burstHead={assessment.burstPressure / (result.params.rho * G)} />
        ) : (
          <div className="charts" />
        )}
      </main>
    </div>
  );
}