import { OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { ElementRef, useEffect, useRef } from 'react';
import * as THREE from 'three';

export type Move = 'left' | 'right' | 'up' | 'down' | 'in' | 'out' | 'turnLeft' | 'turnRight';
export type Vec = [number, number, number];

/** Moves currently held by a key or an on-screen button. */
export const held = new Set<Move>();

/** Camera speed. Raise these numbers for faster movement. */
const PAN = 2.5; // view distances per second
const MIN_PAN = 15; // m/s, so close-up movement stays quick
const ZOOM = 3.5;
const TURN = 2.8; // rad/s
const BOOST = 3; // while Shift is held
let boosted = false;

const KEYS: Record<string, Move> = {
  ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right', ArrowUp: 'up', w: 'up', ArrowDown: 'down', s: 'down',
  '+': 'in', '=': 'in', '-': 'out', q: 'turnLeft', e: 'turnRight',
};

interface Props {
  shot: { target: Vec; position: Vec };
  version: string;
  /** Lowest solid surface at a point of the site, m. */
  floor: (x: number, z: number) => number;
}

export function CameraRig({ shot, version, floor }: Props) {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);

  useEffect(() => {
    camera.position.set(...shot.position);
    controls.current?.target.set(...shot.target);
    controls.current?.update();
    // Only jump when a view button is pressed or the geometry changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, camera]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    const down = (e: KeyboardEvent) => {
      boosted = e.shiftKey;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement).closest?.('input, textarea, select')) return;
      const move = key(e);
      if (move) { held.add(move); e.preventDefault(); }
    };
    const up = (e: KeyboardEvent) => { boosted = e.shiftKey; const move = key(e); if (move) held.delete(move); };
    const clear = () => { held.clear(); boosted = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('pointerup', clear);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('pointerup', clear);
      window.removeEventListener('blur', clear);
      held.clear();
    };
  }, []);

  useFrame((_, delta) => {
    const c = controls.current;
    if (!c) return;
    if (held.size > 0) {
      const dt = Math.min(delta, 0.05) * (boosted ? BOOST : 1);
      const offset = camera.position.clone().sub(c.target);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
      const top = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
      const pan = new THREE.Vector3();
      if (held.has('left')) pan.addScaledVector(right, -1);
      if (held.has('right')) pan.add(right);
      if (held.has('up')) pan.add(top);
      if (held.has('down')) pan.addScaledVector(top, -1);
      pan.multiplyScalar(Math.max(offset.length() * PAN, MIN_PAN) * dt);
      if (held.has('in')) offset.multiplyScalar(Math.exp(-ZOOM * dt));
      if (held.has('out')) offset.multiplyScalar(Math.exp(ZOOM * dt));
      const turn = (held.has('turnRight') ? 1 : 0) - (held.has('turnLeft') ? 1 : 0);
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * TURN * dt);
      c.target.add(pan);
      camera.position.copy(c.target).add(offset);
    }

    // Ground limit, applied after mouse, keys, buttons and view jumps alike.
    let changed = held.size > 0;
    const sink = floor(c.target.x, c.target.z) - c.target.y;
    if (sink > 0) {
      // Moving down stops at the surface: lift target and camera together.
      c.target.y += sink;
      camera.position.y += sink;
      changed = true;
    }
    const clearance = Math.max(0.6, camera.position.distanceTo(c.target) * 0.015);
    const lowest = floor(camera.position.x, camera.position.z) + clearance;
    if (camera.position.y < lowest) {
      camera.position.y = lowest;
      changed = true;
    }
    if (changed) c.update();
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      screenSpacePanning
      zoomToCursor
      enableDamping={false}
      rotateSpeed={1.5}
      panSpeed={2.2}
      zoomSpeed={2.8}
      minDistance={0.3}
      maxDistance={60000}
    />
  );
}

export function CameraPad() {
  const button = (move: Move, label: string, title: string) => (
    <button
      title={title}
      style={{ gridArea: move }}
      onPointerDown={() => held.add(move)}
      onPointerUp={() => held.delete(move)}
      onPointerLeave={() => held.delete(move)}
    >
      {label}
    </button>
  );
  return (
    <div className="pad">
      {button('turnLeft', '⟲', 'Rotate left (Q)')}
      {button('up', '▲', 'Move up (W)')}
      {button('turnRight', '⟳', 'Rotate right (E)')}
      {button('left', '◀', 'Move left (A)')}
      {button('down', '▼', 'Move down (S)')}
      {button('right', '▶', 'Move right (D)')}
      {button('in', '＋', 'Zoom in (+)')}
      {button('out', '－', 'Zoom out (-)')}
    </div>
  );
}