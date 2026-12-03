import { OrbitControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { ElementRef, useEffect, useMemo, useRef, useState } from 'react';
import type { FailureEvent } from '../sim/failure';
import { RunnerHistory, sizePelton } from '../sim/pelton';
import type { SimResult, WasmParams } from '../types';
import { Cavities, Particles } from './Flow';
import { EnvelopeToggles, Hgl } from './Hgl';
import { Legend } from './Legend';
import { Layout, axisY, makeLayout } from './layout';
import { Pipe } from './Pipe';
import { Rupture } from './Rupture';
import { Nozzle, Powerhouse, Reservoir, Supports, nozzleLength } from './Structures';
import { PeltonTurbine } from './Turbine';

type View = 'Overview' | 'Turbine' | 'Pipe' | 'Reservoir' | 'Failure';
type Vec = [number, number, number];

function frameView(view: View, l: Layout, head: number, wheel: number, event: FailureEvent | null): { target: Vec; position: Vec } {
  const at = (target: Vec, d: number, lift = 0.25): { target: Vec; position: Vec } => ({
    target,
    position: [target[0] + d * 0.25, target[1] + d * lift, target[2] + d],
  });
  if (view === 'Turbine') {
    const x = l.length + nozzleLength(l) + wheel;
    return at([x, wheel * 0.6, 0], Math.max(wheel * 6, 3));
  }
  if (view === 'Pipe') return at([l.length / 2, axisY(l, 0.5), 0], l.radius * 14);
  if (view === 'Reservoir') return at([0, head / 2, 0], Math.max(head * 2.2, l.radius * 20));
  if (view === 'Failure' && event) return at([event.s * l.length, axisY(l, event.s), 0], l.radius * 18);
  return at([l.length / 2, head / 3, 0], Math.max(l.length, head * 2) * 0.95);
}

function CameraRig({ shot, version }: { shot: { target: Vec; position: Vec }; version: string }) {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    camera.position.set(...shot.position);
    controls.current?.target.set(...shot.target);
    controls.current?.update();
    // Only move the camera when the view or the geometry changes, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, camera]);
  return <OrbitControls ref={controls} makeDefault />;
}

interface Props {
  params: WasmParams;
  result: SimResult | null;
  runner: RunnerHistory | null;
  event: FailureEvent | null;
}

export function PenstockScene({ params, result, runner, event }: Props) {
  const [view, setView] = useState<View>('Turbine');
  const [exaggeration, setExaggeration] = useState(1);
  const [show, setShow] = useState<EnvelopeToggles>({ hgl: true, max: true, min: false, vapour: false });
  const [reset, setReset] = useState(0);
  const layout = useMemo(() => makeLayout(params), [params]);
  const shown = result?.params ?? params;
  const size = useMemo(() => sizePelton(shown), [shown]);
  const hasTurbine = shown.turbine !== null;
  const shot = frameView(view, layout, params.h_reservoir, size.radius, event);
  const version = [view, reset, layout.length, layout.radius, layout.zIn, size.radius, event?.time].join('|');
  const floor = Math.min(0, layout.zIn) - Math.max(size.radius * 2.8, layout.shell * 2);
  const grid = Math.max(layout.length * 1.6, 40);
  const broken = event && (event.kind === 'burst' || event.kind === 'collapse' || event.kind === 'nozzle') ? event : null;

  const toggle = (key: keyof EnvelopeToggles, label: string) => (
    <label>
      <input type="checkbox" checked={show[key]} onChange={(e) => setShow({ ...show, [key]: e.target.checked })} /> {label}
    </label>
  );

  return (
    <div className="scene-wrap">
      <div className="scene-tools">
        {(['Overview', 'Turbine', 'Pipe', 'Reservoir', ...(event ? ['Failure'] : [])] as View[]).map((v) => (
          <button key={v} className={view === v ? 'on' : ''} onClick={() => { setView(v); setReset((n) => n + 1); }}>{v}</button>
        ))}
        <label title="1 = true scale">
          Strain ×{exaggeration} <input type="range" min={1} max={500} value={exaggeration} onChange={(e) => setExaggeration(Number(e.target.value))} />
        </label>
        {toggle('hgl', 'HGL')}
        {toggle('max', 'h max')}
        {toggle('min', 'h min')}
        {toggle('vapour', 'vapour')}
      </div>
      <div className="scene">
        <Canvas camera={{ fov: 45, near: 0.05, far: 200000 }} dpr={[1, 2]} gl={{ logarithmicDepthBuffer: true }}>
          <color attach="background" args={['#080d16']} />
          <ambientLight intensity={0.8} />
          <hemisphereLight args={['#bfdbfe', '#1e293b', 0.8]} />
          <directionalLight position={[100, 200, 150]} intensity={1.6} />
          <gridHelper args={[grid, Math.min(200, Math.round(grid / 10)), '#1e293b', '#131c2b']} position={[layout.length / 2, floor, 0]} />
          <Reservoir params={params} layout={layout} />
          <Supports layout={layout} floor={floor} />
          <Pipe result={result} params={params} layout={layout} strain={exaggeration} />
          <Nozzle result={result} params={params} layout={layout} jetDiameter={size.jetDiameter} />
          <Powerhouse params={params} layout={layout} size={size} />
          {result && (
            <>
              <Hgl result={result} layout={layout} show={show} />
              <Particles result={result} layout={layout} />
              <Cavities result={result} layout={layout} />
              {hasTurbine && (
                <PeltonTurbine result={result} layout={layout} size={size} runner={runner} damagedAt={event?.kind === 'overspeed' ? event.time : null} />
              )}
            </>
          )}
          {broken && <Rupture event={broken} layout={layout} rho={params.rho} />}
          <CameraRig shot={shot} version={version} />
        </Canvas>
        {result && <Legend result={result} />}
        <div className="scene-note">1 unit = 1 m. Figure is 1.75 m tall. Pelton wheel is sized from head, flow and rpm.</div>
      </div>
    </div>
  );
}
