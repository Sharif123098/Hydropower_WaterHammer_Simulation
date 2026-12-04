import { useEffect, useMemo, useRef, useState } from 'react';
import { Charts, Imported } from './charts/Charts';
import { PenstockScene } from './scene/PenstockScene';
import { DEFAULT_STRENGTH, FailureEvent, Strength, assess, describe } from './sim/failure';
import { G } from './sim/math';
import { runnerHistory } from './sim/pelton';
import { moveValve, rejectLoad, scheduleSession, startManual } from './sim/manual';
import { longer, longestRun, nearEnd } from './sim/endless';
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
        Object.assign(playback, { time: 0, duration: 0, playing: false, speed: 0.25, loop: false, endless: false, started: false });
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
  // What playback has actually got to. Predictions are never shown as damage before that.
  const [reached, setReached] = useState<FailureEvent | null>(null);
  const [yielding, setYielding] = useState(false);
  // Set only by an explicit "Run" button; every other change waits for Play.
  const autoplay = useRef<WasmParams | null>(null);
  // Parameter sets that only lengthen a run, mapped to the length the user had asked for.
  const extended = useRef(new WeakMap<WasmParams, number>());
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
    const timer = setTimeout(() => run(params), extended.current.has(params) ? 0 : 300);
    return () => clearTimeout(timer);
  }, [params, manual, run]);

  // Manual mode solves at once, but never interrupts a run: the newest slider position goes next.
  useEffect(() => {
    if (!params || !manual || running || requested.current === params) return;
    requested.current = params;
    run(params);
  }, [params, manual, running, run]);

  useEffect(() => {
    const yieldAt = assessment?.yieldTime ?? null;
    const passed = (t: number) => playback.started && playback.time >= t - 1e-3;
    setReached(null);
    setYielding(false);
    return onTick(() => {
      setReached(event && passed(event.time) ? event : null);
      setYielding(yieldAt !== null && passed(yieldAt));
    });
  }, [assessment, event]);

  // Playback stops at the first destructive event: nothing after it is physically simulated.
  useEffect(() => {
    if (!result) return;
    const end = stopAt ?? result.summary.t_end_actual;
    const session = sessions.current.get(result.params) ?? 0;
    playback.endless = stopAt === null && end < longestRun(result) - 1;
    if (extended.current.has(result.params) || (session && session === shownSession.current)) {
      playback.duration = end; // a longer run or the same manual session: keep the clock running
      playback.time = Math.min(playback.time, end);
    } else {
      setDuration(end);
      if (session) playback.speed = 1;
    }
    shownSession.current = session;
    if (autoplay.current === result.params) {
      autoplay.current = null;
      playback.playing = playback.duration > 0;
      playback.started = true;
    }
    if (session || stopAt !== null) playback.loop = false;
  }, [result, stopAt]);

  // Run for as long as playback does: compute further ahead before the clock gets to the end.
  useEffect(() => {
    if (!params || !result || result.params !== params || running) return;
    let asked = false;
    return onTick(() => {
      if (asked || !playback.endless || !nearEnd()) return;
      asked = true;
      const next = longer(result);
      extended.current.set(next, extended.current.get(params) ?? params.t_end);
      const session = sessions.current.get(params);
      if (session) sessions.current.set(next, session);
      setParams(next);
    });
  }, [params, result, running]);

  if (!params || !defaults) return <div className="loading">{error ?? 'Loading WebAssembly solver…'}</div>;

  // Damage exists only once playback has reached it.
  const visible = reached !== null && reached === event ? event : null;

  const tag = (p: WasmParams, session: number) => { sessions.current.set(p, session); return p; };
  /** Rewind at once; the new result starts playing when it arrives. */
  const rewind = () => {
    playback.time = 0;
    playback.playing = false;
    playback.started = false;
    setReached(null);
    setYielding(false);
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
    return next;
  };
  const again = (seconds = length) => {
    if (manual) restart(params, manual.before, manual.schedule, data?.imported ?? null, seconds);
  };
  const steer = (change: (p: WasmParams, now: number) => WasmParams) => {
    if (!manual) return;
    // Until the first result of a session arrives, its clock is still at zero.
    const now = live ? playback.time : 0;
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
    // A changed input starts again from the user's own run length, not the extended one.
    const asked = extended.current.get(params);
    if (asked !== undefined && p.t_end === params.t_end) p = { ...p, t_end: asked };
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
              autoplay.current = restart(next, manual.before, next, imported);
              return;
            }
            rewind();
            playback.speed = 1;
            autoplay.current = next;
            setData({ imported, closure: next.closure });
            setPreset('');
            setParams(next);
          }}
        />
        <StrengthPanel
          length={params.length}
          strength={strength}
          assessment={assessment}
          onStrength={(s) => {
            // Renaming a material changes no limit, so only real changes rewind.
            const numbers = (v: Strength) => JSON.stringify([v.yield, v.ultimate, v.nozzleRating, v.overspeedLimit, v.weak.on, v.weak.x, v.weak.yield, v.weak.ultimate]);
            if (numbers(s) !== numbers(strength)) rewind();
            setStrength(s);
          }}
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
          {!visible && yielding && <div className="banner warn fail">Pipe wall exceeds yield strength: permanent deformation expected.</div>}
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