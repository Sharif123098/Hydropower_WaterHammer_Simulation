import { OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { ElementRef, useEffect, useRef } from 'react';
import * as THREE from 'three';

export type Move = 'left' | 'right' | 'up' | 'down' | 'in' | 'out' | 'turnLeft' | 'turnRight';
export type Vec = [number, number, number];

/** Moves currently held by a key or an on-screen button. */
export const held = new Set<Move>();

const KEYS: Record<string, Move> = {
  ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right', ArrowUp: 'up', w: 'up', ArrowDown: 'down', s: 'down',
  '+': 'in', '=': 'in', '-': 'out', q: 'turnLeft', e: 'turnRight',
};

export function CameraRig({ shot, version }: { shot: { target: Vec; position: Vec }; version: string }) {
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
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement).closest?.('input, textarea, select')) return;
      const move = key(e);
      if (move) { held.add(move); e.preventDefault(); }
    };
    const up = (e: KeyboardEvent) => { const move = key(e); if (move) held.delete(move); };
    const clear = () => held.clear();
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
    if (!c || held.size === 0) return;
    const dt = Math.min(delta, 0.05);
    const offset = camera.position.clone().sub(c.target);
    const distance = offset.length();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
    const top = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
    const pan = new THREE.Vector3();
    if (held.has('left')) pan.addScaledVector(right, -1);
    if (held.has('right')) pan.add(right);
    if (held.has('up')) pan.add(top);
    if (held.has('down')) pan.addScaledVector(top, -1);
    pan.multiplyScalar(distance * 0.8 * dt);
    if (held.has('in')) offset.multiplyScalar(Math.exp(-1.4 * dt));
    if (held.has('out')) offset.multiplyScalar(Math.exp(1.4 * dt));
    const turn = (held.has('turnRight') ? 1 : 0) - (held.has('turnLeft') ? 1 : 0);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * 1.2 * dt);
    c.target.add(pan);
    camera.position.copy(c.target).add(offset);
    c.update();
  });

  return <OrbitControls ref={controls} makeDefault screenSpacePanning zoomToCursor minDistance={0.3} maxDistance={60000} />;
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