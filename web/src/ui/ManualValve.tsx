import { useEffect, useRef, useState } from 'react';
import { valveOpening } from '../sim/math';
import { onTick, playback } from '../sim/playback';
import type { WasmParams } from '../types';
import { Num } from './fields';

export interface ManualProps {
  params: WasmParams;
  locked: boolean; // true once damage has happened
  stroke: number;
  duration: number;
  onTarget: (opening: number) => void;
  onStroke: (s: number) => void;
  onDuration: (s: number) => void;
  onReject: () => void;
  onRestart: () => void;
  following: boolean; // imported data is still driving the valve
  hasData: boolean;
  onClearData: () => void;
}

export function ManualValve(p: ManualProps) {
  const points = p.params.closure.type === 'Table' ? p.params.closure.points : [];
  const commanded = points.length ? Math.round((1 - points[points.length - 1][1]) * 100) : 0;
  const [value, setValue] = useState(commanded);
  const readout = useRef<HTMLParagraphElement>(null);
  const rejected = p.params.turbine !== null && p.params.turbine.load_rejection_time < p.params.t_end;

  useEffect(() => {
    if (!p.following) setValue(commanded);
  }, [commanded, p.following, p.params]);
  useEffect(
    () =>
      onTick(() => {
        if (!readout.current) return;
        const closed = (1 - valveOpening(p.params.closure, playback.time)) * 100;
        // While the data drives the valve, the slider follows it.
        if (p.following) setValue(Math.round(closed));
        const ended = !playback.endless && playback.time >= p.params.t_end - 0.05;
        readout.current.textContent = ended ? 'Session ended. Restart to continue.' : `Needle now ${closed.toFixed(1)} % closed`;
      }),
    [p.params, p.following],
  );

  return (
    <div className="manual">
      <label>
        Valve closure: <strong>{value} %</strong>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          disabled={p.locked}
          onChange={(e) => {
            const v = Number(e.target.value);
            setValue(v);
            p.onTarget(1 - v / 100);
          }}
        />
        <span className="ends"><span>0 % open</span><span>100 % closed</span></span>
      </label>
      <p ref={readout} className="muted" />
      {p.hasData && (
        <>
          <p className="warn-text">
            {p.following ? 'Imported data is driving the valve. Move the slider to take over.' : 'You have taken over. Restart session to replay the data.'}
          </p>
          <button onClick={p.onClearData}>Remove data</button>
        </>
      )}
      <Num label="Full stroke time" unit="s" value={p.stroke} onChange={(s) => p.onStroke(Math.max(s, 0))} title="Time for the needle to travel 0 to 100 %. Small values give strong water hammer." />
      <Num commit label="First computed length" unit="s" value={p.duration} onChange={(s) => p.onDuration(Math.min(600, Math.max(10, s)))} title="Changing this restarts the session" />
      <div className="row two">
        <button onClick={p.onRestart}>Restart session</button>
        <button disabled={!p.params.turbine || rejected || p.locked} onClick={p.onReject}>
          {rejected ? 'Load rejected' : 'Reject generator load'}
        </button>
      </div>
      <p className="muted">Press play to start; runs at 1×. Moving the slider while paused sets the command from the current time.</p>
    </div>
  );
}