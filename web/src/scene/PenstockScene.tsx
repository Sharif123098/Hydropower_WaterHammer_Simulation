import { OrbitControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { ElementRef, useEffect, useMemo, useRef, useState } from 'react';
import type { SimResult, WasmParams } from '../types';
import { Cavities, Particles } from './Flow';
import { EnvelopeToggles, Hgl } from './Hgl';
import { Legend } from './Legend';
import { PIPE_UNITS, makeLayout } from './layout';
import { Pipe } from './Pipe';
import { Reservoir, Tailwater, TurbineRunner, Valve } from './Structures';

const HOME: [number, number, number] = [PIPE_UNITS * 0.6, 11, 31];
const TARGET: [number, number, number] = [PIPE_UNITS / 2, 2.5, 0];

function CameraRig({ reset }: { reset: number }) {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    camera.position.set(...HOME);
    controls.current?.target.set(...TARGET);
    controls.current?.update();
  }, [reset, camera]);
  return <OrbitControls ref={controls} makeDefault />;
}

export function PenstockScene({ params, result }: { params: WasmParams; result: SimResult | null }) {
  const [trueScale, setTrueScale] = useState(false);
  const [breathe, setBreathe] = useState(true);
  const [exaggeration, setExaggeration] = useState(300);
  const [show, setShow] = useState<EnvelopeToggles>({ hgl: true, max: true, min: true, vapour: true });
  const [reset, setReset] = useState(0);
  const layout = useMemo(() => makeLayout(params, trueScale), [params, trueScale]);

  const toggle = (key: keyof EnvelopeToggles, label: string) => (
    <label>
      <input type="checkbox" checked={show[key]} onChange={(e) => setShow({ ...show, [key]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <div className="scene">
      <Canvas camera={{ position: HOME, fov: 45, near: 0.01, far: 2000 }} dpr={[1, 2]}>
        <color attach="background" args={['#080d16']} />
        <ambientLight intensity={0.7} />
        <directionalLight position={[10, 20, 15]} intensity={1.4} />
        <gridHelper args={[60, 30, '#1e293b', '#131c2b']} position={[PIPE_UNITS / 2, -3.5, 0]} />
        <Reservoir params={params} layout={layout} />
        <Pipe result={result} params={params} layout={layout} strain={breathe ? exaggeration : 0} />
        <Valve result={result} params={params} layout={layout} />
        <Tailwater params={params} layout={layout} />
        {result && (
          <>
            <Hgl result={result} layout={layout} show={show} />
            <Particles result={result} layout={layout} />
            <Cavities result={result} layout={layout} />
            {result.speed_ratio.length > 0 && <TurbineRunner result={result} layout={layout} />}
          </>
        )}
        <CameraRig reset={reset} />
      </Canvas>
      <div className="scene-tools">
        <label>
          <input type="checkbox" checked={trueScale} onChange={(e) => setTrueScale(e.target.checked)} />
          True 1:1 scale
        </label>
        <label>
          <input type="checkbox" checked={breathe} onChange={(e) => setBreathe(e.target.checked)} />
          Hoop strain ×{exaggeration}
        </label>
        <input type="range" min={1} max={2000} value={exaggeration} disabled={!breathe} onChange={(e) => setExaggeration(Number(e.target.value))} />
        {toggle('hgl', 'HGL ribbon')}
        {toggle('max', 'h max')}
        {toggle('min', 'h min')}
        {toggle('vapour', 'vapour line')}
        <button onClick={() => setReset(reset + 1)}>Reset camera</button>
      </div>
      {result && <Legend result={result} />}
      <div className="scene-note">Flow chevrons, turbine rotation and strain are visually exaggerated.</div>
    </div>
  );
}
