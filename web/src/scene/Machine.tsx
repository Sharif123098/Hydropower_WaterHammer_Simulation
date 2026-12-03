/** Fixed parts around the runner, in hub coordinates: casing, shaft, bearings, coupling and generator. */
import { Bolts, Steel } from './parts';

/** Disc or drum with its axis along z (the shaft direction). */
function Drum({ z, r, length, color, segments = 48 }: { z: number; r: number; length: number; color?: string; segments?: number }) {
  return (
    <mesh position={[0, 0, z]} rotation={[Math.PI / 2, 0, 0]}>
      <cylinderGeometry args={[r, r, length, segments]} />
      <Steel color={color} />
    </mesh>
  );
}

function Ring({ z, radius, count, size, length }: { z: number; radius: number; count: number; size: number; length: number }) {
  return (
    <group position={[0, 0, z]} rotation={[0, Math.PI / 2, 0]}>
      <Bolts radius={radius} count={count} size={size} length={length} />
    </group>
  );
}

export function Machine({ R, cup }: { R: number; cup: number }) {
  const casing = R + cup * 2.3;
  const back = -cup * 2.8;
  const bearing = -R * 0.98;
  const coupling = -R * 1.35;
  const generator = -R * 2.15;
  const body = R * 0.78;
  const width = R * 0.95;

  return (
    <group>
      {/* Casing: bolted back plate and a ribbed hood over the top half; the front stays open for viewing. */}
      <mesh position={[0, 0, back]}>
        <ringGeometry args={[R * 0.2, casing, 64, 1, 0, Math.PI]} />
        <Steel color="#35566b" metal={0.55} rough={0.5} />
      </mesh>
      <mesh position={[0, 0, back + cup * 0.9]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[casing, casing, cup * 1.8, 64, 1, true, Math.PI / 2, Math.PI]} />
        <Steel color="#3f6a82" metal={0.55} rough={0.45} />
      </mesh>
      {[back, back + cup * 1.8].map((z) => (
        <mesh key={z} position={[0, 0, z]}>
          <torusGeometry args={[casing, cup * 0.12, 10, 64, Math.PI]} />
          <Steel color="#274355" />
        </mesh>
      ))}
      {Array.from({ length: 15 }, (_, i) => {
        const a = ((i + 0.5) / 15) * Math.PI;
        return (
          <group key={i} rotation={[0, 0, a]}>
            <mesh position={[casing * 0.99, 0, back + cup * 1.8]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[cup * 0.13, cup * 0.13, cup * 0.45, 6]} />
              <Steel color="#d4dae1" />
            </mesh>
            <mesh position={[casing * 0.64, 0, back - cup * 0.12]}>
              <boxGeometry args={[casing * 0.7, cup * 0.18, cup * 0.24]} />
              <Steel color="#2c4a5e" />
            </mesh>
          </group>
        );
      })}

      {/* Shaft, shaft seal and journal bearings on pedestals. */}
      <Drum z={-R * 1.15} r={R * 0.095} length={R * 2.3} color="#dbe1e8" />
      <Drum z={back - cup * 0.2} r={R * 0.19} length={cup * 0.7} color="#475569" />
      <Ring z={back - cup * 0.2} radius={R * 0.155} count={10} size={R * 0.016} length={cup * 0.95} />
      <group position={[0, 0, bearing]}>
        <Drum z={0} r={R * 0.21} length={R * 0.24} color="#b45309" />
        <Drum z={R * 0.135} r={R * 0.14} length={R * 0.035} color="#475569" />
        <Drum z={-R * 0.135} r={R * 0.14} length={R * 0.035} color="#475569" />
        <mesh position={[0, -R * 0.52, 0]}>
          <boxGeometry args={[R * 0.34, R * 0.72, R * 0.2]} />
          <Steel color="#56616f" />
        </mesh>
        <mesh position={[0, -R * 0.9, 0]}>
          <boxGeometry args={[R * 0.62, R * 0.1, R * 0.34]} />
          <Steel color="#3b4552" />
        </mesh>
        <mesh position={[0, R * 0.24, 0]}>
          <cylinderGeometry args={[R * 0.025, R * 0.025, R * 0.1, 10]} />
          <Steel color="#facc15" />
        </mesh>
      </group>

      {/* Bolted shaft coupling. */}
      {[0.06, -0.06].map((o) => <Drum key={o} z={coupling + o * R} r={R * 0.23} length={R * 0.09} color="#64748b" />)}
      <Ring z={coupling} radius={R * 0.175} count={12} size={R * 0.022} length={R * 0.28} />

      {/* Generator: finned stator frame, end shields, cooling fan cover, exciter and terminal box. */}
      <group position={[0, 0, generator]}>
        <Drum z={0} r={body} length={width} color="#1d4ed8" />
        {Array.from({ length: 44 }, (_, i) => (
          <group key={i} rotation={[0, 0, (i / 44) * Math.PI * 2]}>
            <mesh position={[body * 1.035, 0, 0]}>
              <boxGeometry args={[body * 0.085, body * 0.028, width * 0.82]} />
              <Steel color="#1e40af" metal={0.5} />
            </mesh>
          </group>
        ))}
        {[0.52, -0.52].map((o) => (
          <group key={o}>
            <Drum z={o * width} r={body * 1.08} length={width * 0.09} color="#172554" />
            <Ring z={o * width} radius={body * 0.99} count={24} size={body * 0.022} length={width * 0.14} />
          </group>
        ))}
        {[0.3, 0.44, 0.58, 0.72, 0.86].map((k) => (
          <mesh key={k} position={[0, 0, width * 0.575]}>
            <torusGeometry args={[body * k, body * 0.012, 8, 56]} />
            <Steel color="#93a4bd" />
          </mesh>
        ))}
        <Drum z={-width * 0.68} r={body * 0.52} length={width * 0.24} color="#334155" />
        <Drum z={-width * 0.88} r={body * 0.28} length={width * 0.18} color="#b91c1c" />
        <mesh position={[0, body * 1.17, 0]}>
          <boxGeometry args={[body * 0.5, body * 0.26, width * 0.45]} />
          <Steel color="#334155" />
        </mesh>
        {[-0.15, 0, 0.15].map((x) => (
          <mesh key={x} position={[x * body, body * 1.55, 0]}>
            <cylinderGeometry args={[body * 0.03, body * 0.03, body * 0.55, 10]} />
            <Steel color="#111827" metal={0.2} rough={0.8} />
          </mesh>
        ))}
        {[-0.6, 0.6].map((x) => (
          <mesh key={x} position={[x * body, -body * 0.98, 0]}>
            <boxGeometry args={[body * 0.34, body * 0.42, width * 1.15]} />
            <Steel color="#3b4552" />
          </mesh>
        ))}
        <mesh position={[0, body * 1.07, width * 0.34]}>
          <torusGeometry args={[body * 0.09, body * 0.028, 8, 24]} />
          <Steel color="#cbd5e1" />
        </mesh>
      </group>

      {/* Concrete plinth carrying the generator down to the powerhouse floor. */}
      <mesh position={[0, -body * 1.15 - R * 1.4, generator]}>
        <boxGeometry args={[body * 1.8, R * 2.8, width * 1.3]} />
        <meshStandardMaterial color="#8f8b82" roughness={0.9} />
      </mesh>

      {/* Lubrication pipes feeding the bearing. */}
      {[-0.12, 0.12].map((x) => (
        <mesh key={x} position={[x * R, -R * 0.42, bearing + R * 0.14]}>
          <cylinderGeometry args={[R * 0.018, R * 0.018, R * 0.82, 8]} />
          <Steel color={x < 0 ? '#ca8a04' : '#15803d'} metal={0.5} />
        </mesh>
      ))}
    </group>
  );
}
