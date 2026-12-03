import { Canvas } from '@react-three/fiber';
import { useEffect, useMemo, useState } from 'react';
import type { FailureEvent } from '../sim/failure';
import { RunnerHistory, sizePelton } from '../sim/pelton';
import { onTick, playback } from '../sim/playback';
import type { SimResult, WasmParams } from '../types';
import { CameraPad, CameraRig, Vec } from './CameraControls';
import { Environment } from './Environment';
import { Cavities, Particles } from './Flow';
import { EnvelopeToggles, Hgl } from './Hgl';
import { Legend } from './Legend';
import { Layout, axisY, makeLayout } from './layout';
import { Pipe } from './Pipe';
import { Rupture } from './Rupture';
import { Nozzle } from './Structures';
import { Site, makeSite, nozzleLength } from './terrain';
import { PeltonTurbine } from './Turbine';

type View = 'Overview' | 'Turbine' | 'Pipe' | 'Dam' | 'Failure';

function frameView(view: View, l: Layout, site: Site, wheel: number, event: FailureEvent | null): { target: Vec; position: Vec } {
  const at = (target: Vec, side: number, up: number, front: number): { target: Vec; position: Vec } => ({
    target,
    position: [target[0] + side, target[1] + up, target[2] + front],
  });
  if (view === 'Failure' && event) {
    const x = event.s * l.length;
    if (event.kind !== 'overspeed') {
      const d = Math.max(l.radius * 30, 18);
      return at([x, axisY(l, event.s) + d * 0.15, 0], -d * 0.5, d * 0.35, d);
    }
  }
  if (view === 'Turbine' || (view === 'Failure' && event)) {
    const d = Math.max(wheel * 6, 4);
    return at([l.length + nozzleLength(l) + wheel, wheel * 0.5, 0], d * 0.35, d * 0.35, d);
  }
  if (view === 'Pipe') {
    const d = Math.max(l.radius * 16, 6);
    return at([l.length / 2, axisY(l, 0.5), 0], d * 0.5, d * 0.45, d);
  }
  if (view === 'Dam') return at([0, site.head * 0.45, 0], site.head * 1.7, site.head * 0.8, site.head * 1.5);
  const span = Math.max(l.length, site.head * 2.5);
  return at([l.length / 2, site.head * 0.2, 0], span * 0.15, span * 0.42, span * 0.72);
}

interface Props {
  params: WasmParams;
  result: SimResult | null;
  runner: RunnerHistory | null;
  event: FailureEvent | null;
}

export function PenstockScene({ params, result, runner, event }: Props) {
  const [chosen, setView] = useState<View>('Turbine');
  const [xray, setXray] = useState(false);
  const [exaggeration, setExaggeration] = useState(1);
  const [show, setShow] = useState<EnvelopeToggles>({ hgl: false, max: false, min: false, vapour: false });
  const [jump, setJump] = useState(0);
  const view: View = chosen === 'Failure' && !event ? 'Turbine' : chosen;
  const layout = useMemo(() => makeLayout(params), [params]);
  const shown = result?.params ?? params;
  const size = useMemo(() => sizePelton(shown), [shown]);
  const site = useMemo(() => makeSite(params, layout, size), [params, layout, size]);
  const shot = frameView(view, layout, site, size.radius, event);
  const version = [jump, layout.length, layout.radius, layout.zIn, size.radius, site.head].join('|');

  const go = (v: View) => { setView(v); setJump((n) => n + 1); };

  // Fly to the damage once, at the moment it happens.
  useEffect(() => {
    if (!event) return;
    let before = true;
    return onTick(() => {
      const now = playback.time >= event.time - 1e-3;
      if (now && before) go('Failure');
      before = !now;
    });
  }, [event]);

  const toggle = (key: keyof EnvelopeToggles, label: string) => (
    <label>
      <input type="checkbox" checked={show[key]} onChange={(e) => setShow({ ...show, [key]: e.target.checked })} /> {label}
    </label>
  );
  const fog = Math.max(layout.length, site.reach) * 2;

  return (
    <div className="scene-wrap">
      <div className="scene-tools">
        {(['Overview', 'Turbine', 'Pipe', 'Dam', ...(event ? ['Failure'] : [])] as View[]).map((v) => (
          <button key={v} className={view === v ? 'on' : ''} onClick={() => go(v)}>{v}</button>
        ))}
        <label>
          <input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} /> Pressure X-ray
        </label>
        <label title="1 = true scale">
          Strain ×{exaggeration} <input type="range" min={1} max={500} value={exaggeration} onChange={(e) => setExaggeration(Number(e.target.value))} />
        </label>
        {toggle('hgl', 'HGL')}
        {toggle('max', 'h max')}
        {toggle('min', 'h min')}
        {toggle('vapour', 'vapour')}
      </div>
      <div className="scene">
        <Canvas camera={{ fov: 45, near: 0.1, far: 200000 }} dpr={[1, 2]} gl={{ logarithmicDepthBuffer: true }}>
          <color attach="background" args={['#a9cbe8']} />
          <fog attach="fog" args={['#a9cbe8', fog * 0.6, fog * 3]} />
          <hemisphereLight args={['#e0f0ff', '#4a4334', 1.1]} />
          <ambientLight intensity={0.35} />
          <directionalLight position={[300, 500, 400]} intensity={1.9} color="#fff4e0" />
          <Environment layout={layout} site={site} />
          <Pipe result={result} params={params} layout={layout} strain={exaggeration} xray={xray} event={event} />
          <Nozzle result={result} params={params} layout={layout} jetDiameter={size.jetDiameter} />
          {result && (
            <>
              <Hgl result={result} layout={layout} show={show} />
              {xray && <Particles result={result} layout={layout} />}
              {xray && <Cavities result={result} layout={layout} />}
              <PeltonTurbine result={result} layout={layout} size={size} runner={runner} damagedAt={event?.kind === 'overspeed' ? event.time : null} />
            </>
          )}
          {event && event.kind !== 'overspeed' && (
            <Rupture key={`${event.kind}|${event.time}|${event.s}`} event={event} layout={layout} site={site} rho={params.rho} />
          )}
          <CameraRig shot={shot} version={version} floor={site.floor} />
        </Canvas>
        {xray && result && <Legend result={result} />}
        <CameraPad />
        <div className="scene-note">Drag: rotate · right-drag: pan · wheel: zoom · keys: WASD / arrows, + −, Q E · Shift = faster</div>
      </div>
    </div>
  );
}