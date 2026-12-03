import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { SimResult, WasmParams } from '../types';
import { valveOpening } from '../sim/math';
import { playback } from '../sim/playback';
import type { Layout } from './layout';
import { Bolts, Flange, Steel, Tube } from './parts';
import { nozzleLength } from './terrain';

/** Surface of revolution along +x from [x, radius] pairs. The wedge facing the viewer (+z) can be cut away. */
function revolve(profile: [number, number][], cut: number): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(profile.map(([x, r]) => new THREE.Vector2(r, x)), 64, cut / 2, Math.PI * 2 - cut);
  g.rotateZ(-Math.PI / 2);
  return g;
}

interface Props {
  result: SimResult | null;
  params: WasmParams;
  layout: Layout;
  jetDiameter: number;
}

/**
 * Downstream end of the penstock: main inlet valve (shown open), Pelton injector with a sectioned body,
 * spear needle (this is the solver's valve), needle servomotor and a parked jet deflector.
 */
export function Nozzle({ result, params, layout, jetDiameter }: Props) {
  const needle = useRef<THREE.Group>(null);
  const piston = useRef<THREE.Group>(null);
  const R = layout.shell;
  const len = nozzleLength(layout);
  const ro = Math.min(jetDiameter * 0.56, layout.radius * 0.58); // outlet radius

  const shapes = useMemo(() => {
    const body = revolve(
      [[0, R], [len * 0.1, R * 1.04], [len * 0.4, R * 1.04], [len * 0.55, R * 0.98], [len * 0.68, R * 0.86], [len * 0.8, Math.max(ro * 1.65, R * 0.62)], [len * 0.9, ro * 1.4]],
      1.5,
    );
    const mouth = revolve(
      [[len * 0.88, ro * 1.52], [len * 0.93, ro * 1.52], [len, ro * 1.22], [len, ro], [len * 0.95, ro * 1.04], [len * 0.88, ro * 1.25]],
      1.5,
    );
    // Needle: stem, bulb and curved tip. x = 0 is the widest part of the bulb.
    const spear = revolve(
      [[-ro * 2.2, ro * 0.34], [-ro * 1.4, ro * 0.38], [-ro * 0.9, ro * 0.85], [-ro * 0.4, ro * 1.12], [0, ro * 1.18], [ro * 0.45, ro * 1.0], [ro * 0.9, ro * 0.68], [ro * 1.35, ro * 0.38], [ro * 1.8, ro * 0.15], [ro * 2.15, 0.001]],
      0,
    );
    return { body, mouth, spear };
  }, [R, len, ro]);

  useFrame(() => {
    const tau = valveOpening((result?.params ?? params).closure, playback.time);
    // Closed: the bulb seats in the outlet. Open: it is withdrawn by 1.6 outlet radii.
    const x = len - ro * 0.5 - tau * ro * 1.6;
    if (needle.current) needle.current.position.x = x;
    if (piston.current) piston.current.position.x = -tau * ro * 1.6;
  });

  const valveX = -R * 2.4;
  const thick = R * 0.09;

  return (
    <group position={[layout.length, 0, 0]}>
      {/* Main inlet (spherical) valve with trunnions, lever, counterweight and hydraulic actuator. */}
      <group position={[valveX, 0, 0]}>
        <mesh scale={[1.05, 1, 1]}>
          <sphereGeometry args={[R * 1.48, 48, 32]} />
          <Steel color="#2f6f8f" metal={0.5} rough={0.45} />
        </mesh>
        <Flange x={-R * 1.4} r={R * 1.04} thick={thick} />
        <Flange x={R * 1.4} r={R * 1.04} thick={thick} />
        <mesh rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[R * 1.49, R * 0.05, 10, 64]} />
          <Steel color="#23566f" />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[R * 0.34, R * 0.34, R * 3.5, 32]} />
          <Steel color="#475569" />
        </mesh>
        <group position={[0, 0, R * 1.85]} rotation={[0, 0, 0.75]}>
          <mesh position={[0, R * 0.75, 0]}>
            <boxGeometry args={[R * 0.28, R * 1.6, R * 0.16]} />
            <Steel color="#d97706" metal={0.4} />
          </mesh>
          <mesh position={[0, R * 1.55, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[R * 0.34, R * 0.34, R * 0.3, 32]} />
            <Steel color="#334155" />
          </mesh>
        </group>
        <mesh position={[-R * 0.9, -R * 0.35, R * 1.85]}>
          <cylinderGeometry args={[R * 0.17, R * 0.17, R * 1.4, 20]} />
          <Steel color="#b91c1c" metal={0.4} />
        </mesh>
        <mesh position={[0, -R * 1.5, 0]}>
          <boxGeometry args={[R * 1.7, R * 0.45, R * 2.2]} />
          <Steel color="#475569" />
        </mesh>
      </group>
      <Tube x={-R * 0.5} r={R} length={R} color="#5d7285" open />

      {/* Injector body, sectioned toward the viewer so the needle can be seen. */}
      <Flange x={0} r={R} thick={thick} />
      <mesh geometry={shapes.body}>
        <Steel color="#3f7d9c" metal={0.5} rough={0.42} />
      </mesh>
      <mesh geometry={shapes.mouth}>
        <Steel color="#d5dbe2" metal={0.95} rough={0.18} />
      </mesh>
      <group position={[len * 0.9, 0, 0]}>
        <Bolts radius={ro * 1.58} count={12} size={ro * 0.08} length={ro * 0.4} />
      </group>

      {/* Needle, stem and guide vanes that hold the stem on the centreline. */}
      <group ref={needle}>
        <mesh geometry={shapes.spear}>
          <Steel color="#e5e9ef" metal={0.95} rough={0.15} />
        </mesh>
        <Tube x={-len * 0.55} r={ro * 0.3} length={len * 0.75} color="#aab4c0" />
      </group>
      {[0.5, 2.6, -2.1].map((a) => (
        <group key={a} rotation={[a, 0, 0]}>
          <mesh position={[len * 0.3, R * 0.55, 0]}>
            <boxGeometry args={[len * 0.2, R * 0.9, R * 0.06]} />
            <Steel color="#64748b" />
          </mesh>
        </group>
      ))}
      <Tube x={len * 0.3} r={ro * 0.6} length={len * 0.24} color="#475569" open />

      {/* Needle servomotor mounted on top, linked to the stem; its rod follows the needle. */}
      <group position={[len * 0.28, R * 1.42, -R * 0.2]}>
        <Tube r={R * 0.28} length={len * 0.34} color="#b91c1c" />
        <Tube x={-len * 0.18} r={R * 0.33} length={R * 0.12} color="#334155" />
        <Tube x={len * 0.18} r={R * 0.33} length={R * 0.12} color="#334155" />
        <group ref={piston}>
          <Tube x={len * 0.34} r={R * 0.08} length={len * 0.36} color="#e5e9ef" />
        </group>
        <mesh position={[0, -R * 0.28, 0]}>
          <boxGeometry args={[len * 0.26, R * 0.3, R * 0.34]} />
          <Steel color="#475569" />
        </mesh>
      </group>

      {/* Jet deflector, parked clear of the jet (deflector action is not part of the model). */}
      <group position={[len * 0.98, -ro * 2.2, 0]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[ro * 0.18, ro * 0.18, ro * 4, 16]} />
          <Steel color="#334155" />
        </mesh>
        <mesh position={[ro * 0.45, -ro * 0.35, 0]} rotation={[0, 0, -0.45]}>
          <boxGeometry args={[ro * 1.1, ro * 0.16, ro * 2.4]} />
          <Steel color="#c9a45c" />
        </mesh>
      </group>
    </group>
  );
}