export type WasmClosure =
  | { type: 'Instant' }
  | { type: 'Linear'; t_close: number }
  | { type: 'Power'; t_close: number; exponent: number }
  | { type: 'Table'; points: [number, number][] };

export type WasmAnchoring = 'ExpansionJoints' | 'AnchoredUpstream' | 'AnchoredThroughout';
export type WasmFriction = 'None' | 'Constant' | 'QuasiSteady';
export type WasmUnsteady = { type: 'Off' } | { type: 'Brunone'; k: number } | { type: 'VardyBrown' };
export type WasmCavity = { type: 'None' } | { type: 'Dvcm' } | { type: 'Dgcm'; void_fraction: number };

export interface WasmTurbine {
  efficiency: number;
  inertia: number;
  rated_rpm: number;
  load_rejection_time: number;
}

export interface WasmParams {
  length: number;
  diameter: number;
  wall: number;
  young: number;
  poisson: number;
  anchoring: WasmAnchoring;
  bulk: number;
  rho: number;
  kinematic_viscosity: number;
  roughness: number;
  h_reservoir: number;
  inlet_elevation: number;
  tailwater: number;
  q0: number;
  n: number;
  t_end: number;
  closure: WasmClosure;
  friction: WasmFriction;
  unsteady: WasmUnsteady;
  thick_wall: boolean;
  wave_speed_override: number | null;
  cavity: WasmCavity;
  psi: number;
  p_atm: number;
  p_vapour: number;
  turbine: WasmTurbine | null;
  max_frames: number;
}

export interface SimSummary {
  a: number;
  dt: number;
  area: number;
  reach_volume: number;
  friction_factor: number;
  t_end_actual: number;
  joukowsky_head: number;
  peak_pressure_pa: number;
  min_pressure_pa: number;
  had_cavitation: boolean;
  max_cavity_fraction: number;
  cavity_is_reliable: boolean;
  max_speed_rise: number;
  mass_balance_error: number;
  num_frames: number;
  num_nodes: number;
}

export interface SimArrays {
  x: Float64Array;
  z: Float64Array;
  h_initial: Float64Array;
  h_max: Float64Array;
  h_min: Float64Array;
  h_vapour: Float64Array;
  pressure_head_max: Float64Array;
  pressure_head_min: Float64Array;
  time: Float64Array;
  h_valve: Float64Array;
  q_valve: Float64Array;
  q_reservoir: Float64Array;
  speed_ratio: Float64Array;
  frame_times: Float32Array;
  h_frames: Float32Array;
  q_frames: Float32Array;
  cavity_frames: Float32Array;
}

export interface SimResult extends SimArrays {
  params: WasmParams;
  summary: SimSummary;
}
