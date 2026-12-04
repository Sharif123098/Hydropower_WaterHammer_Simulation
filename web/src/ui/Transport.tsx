import { Pause, Play, Repeat, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { onTick, playback, seek, togglePlay } from '../sim/playback';
import type { Imported } from '../charts/Charts';
import { sampleSeries, valveOpening } from '../sim/math';
import type { SimResult } from '../types';

const SPEEDS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20];

interface Props {
  result: SimResult | null;
  data: Imported | null;
  onResetAll: () => void;
  onRewind: () => void;
}

export function Transport({ result, data, onResetAll, onRewind }: Props) {
  const row = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(playback.playing);
  const [loop, setLoop] = useState(playback.loop);
  const [speed, setSpeed] = useState(playback.speed);

  useEffect(
    () =>
      onTick(() => {
        // React bails out when the value is unchanged, so this does not re-render every frame.
        setPlaying(playback.playing);
        setLoop(playback.loop);
        setSpeed(playback.speed);
        if (row.current) {
          if (data) {
            const i = Math.min(data.flows.length - 1, Math.floor(playback.time / data.secondsPerRow + 1e-6));
            const sim = result ? sampleSeries(result.time, result.q_valve, playback.time) : 0;
            row.current.textContent = `Data row ${i + 1} / ${data.flows.length}: ${data.flows[i].toFixed(3)} m³/s · simulated ${sim.toFixed(3)} m³/s`;
          } else row.current.textContent = '';
        }
        if (slider.current) slider.current.value = String(playback.duration ? playback.time / playback.duration : 0);
        if (clock.current) {
          const tau = result ? valveOpening(result.params.closure, playback.time) : 1;
          const total = playback.endless && !playback.loop ? '∞' : `${playback.duration.toFixed(3)} s`;
          clock.current.textContent = `${playback.time.toFixed(3)} s / ${total} · τ = ${tau.toFixed(2)}`;
        }
      }),
    [result, data],
  );

  return (
    <div className="transport">
      <button onClick={togglePlay} title="Play / pause">{playing ? <Pause size={16} /> : <Play size={16} />}</button>
      <button onClick={onRewind} title="Reset to start"><RotateCcw size={16} /></button>
      <button className={loop ? 'on' : ''} title="Loop the computed run instead of running on" onClick={() => { playback.loop = !loop; setLoop(!loop); }}>
        <Repeat size={16} />
      </button>
      <select value={speed} onChange={(e) => { playback.speed = Number(e.target.value); setSpeed(playback.speed); }}>
        {SPEEDS.map((s) => (
          <option key={s} value={s}>{s}×</option>
        ))}
      </select>
      <input ref={slider} type="range" min={0} max={1} step="any" defaultValue={0} onChange={(e) => { playback.playing = false; seek(Number(e.target.value) * playback.duration); }} />
      <span ref={clock} className="clock" />
      <button onClick={onResetAll} title="Repair and restore all settings">Reset everything</button>
      <div ref={row} className="datarow" />
    </div>
  );
}