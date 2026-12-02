use hydro_core::Closure;
use hydro_core::*;
use js_sys::{Float32Array, Float64Array};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum WasmClosure {
    Instant,
    Linear { t_close: f64 },
    Power { t_close: f64, exponent: f64 },
    Table { points: Vec<(f64, f64)> },
}

impl From<WasmClosure> for Closure {
    fn from(c: WasmClosure) -> Self {
        match c {
            WasmClosure::Instant => Closure::Instant,
            WasmClosure::Linear { t_close } => Closure::Linear { t_close },
            WasmClosure::Power { t_close, exponent } => Closure::Power { t_close, exponent },
            WasmClosure::Table { points } => Closure::Table(points),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum WasmAnchoring {
    ExpansionJoints,
    AnchoredUpstream,
    AnchoredThroughout,
}

impl From<WasmAnchoring> for Anchoring {
    fn from(a: WasmAnchoring) -> Self {
        match a {
            WasmAnchoring::ExpansionJoints => Anchoring::ExpansionJoints,
            WasmAnchoring::AnchoredUpstream => Anchoring::AnchoredUpstream,
            WasmAnchoring::AnchoredThroughout => Anchoring::AnchoredThroughout,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum WasmFriction {
    None,
    Constant,
    QuasiSteady,
}

impl From<WasmFriction> for FrictionModel {
    fn from(f: WasmFriction) -> Self {
        match f {
            WasmFriction::None => FrictionModel::None,
            WasmFriction::Constant => FrictionModel::Constant,
            WasmFriction::QuasiSteady => FrictionModel::QuasiSteady,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum WasmUnsteady {
    Off,
    Brunone { k: f64 },
    VardyBrown,
}

impl From<WasmUnsteady> for UnsteadyFriction {
    fn from(u: WasmUnsteady) -> Self {
        match u {
            WasmUnsteady::Off => UnsteadyFriction::Off,
            WasmUnsteady::Brunone { k } => UnsteadyFriction::Brunone { k },
            WasmUnsteady::VardyBrown => UnsteadyFriction::VardyBrown,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum WasmCavity {
    None,
    Dvcm,
    Dgcm { void_fraction: f64 },
}

impl From<WasmCavity> for CavityModel {
    fn from(c: WasmCavity) -> Self {
        match c {
            WasmCavity::None => CavityModel::None,
            WasmCavity::Dvcm => CavityModel::Dvcm,
            WasmCavity::Dgcm { void_fraction } => CavityModel::Dgcm { void_fraction },
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WasmTurbine {
    pub efficiency: f64,
    pub inertia: f64,
    pub rated_rpm: f64,
    pub load_rejection_time: f64,
}

impl From<WasmTurbine> for Turbine {
    fn from(t: WasmTurbine) -> Self {
        Turbine {
            efficiency: t.efficiency,
            inertia: t.inertia,
            rated_rpm: t.rated_rpm,
            load_rejection_time: t.load_rejection_time,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct WasmParams {
    pub length: f64,
    pub diameter: f64,
    pub wall: f64,
    pub young: f64,
    pub poisson: f64,
    pub anchoring: WasmAnchoring,
    pub bulk: f64,
    pub rho: f64,
    pub kinematic_viscosity: f64,
    pub roughness: f64,
    pub h_reservoir: f64,
    pub inlet_elevation: f64,
    pub tailwater: f64,
    pub q0: f64,
    pub n: usize,
    pub t_end: f64,
    pub closure: WasmClosure,
    pub friction: WasmFriction,
    pub unsteady: WasmUnsteady,
    pub thick_wall: bool,
    pub wave_speed_override: Option<f64>,
    pub cavity: WasmCavity,
    pub psi: f64,
    pub p_atm: f64,
    pub p_vapour: f64,
    pub turbine: Option<WasmTurbine>,
    pub max_frames: usize,
}

impl Default for WasmParams {
    fn default() -> Self {
        let d = Params::default();
        Self {
            length: d.length,
            diameter: d.diameter,
            wall: d.wall,
            young: d.young,
            poisson: d.poisson,
            anchoring: WasmAnchoring::ExpansionJoints,
            bulk: d.bulk,
            rho: d.rho,
            kinematic_viscosity: d.kinematic_viscosity,
            roughness: d.roughness,
            h_reservoir: d.h_reservoir,
            inlet_elevation: d.inlet_elevation,
            tailwater: d.tailwater,
            q0: d.q0,
            n: d.n,
            t_end: d.t_end,
            closure: WasmClosure::Instant,
            friction: WasmFriction::QuasiSteady,
            unsteady: WasmUnsteady::Off,
            thick_wall: d.thick_wall,
            wave_speed_override: d.wave_speed_override,
            cavity: WasmCavity::Dgcm { void_fraction: 1.0e-6 },
            psi: d.psi,
            p_atm: d.p_atm,
            p_vapour: d.p_vapour,
            turbine: None,
            max_frames: 400,
        }
    }
}

impl From<WasmParams> for Params {
    fn from(w: WasmParams) -> Self {
        Params {
            length: w.length,
            diameter: w.diameter,
            wall: w.wall,
            young: w.young,
            poisson: w.poisson,
            anchoring: w.anchoring.into(),
            bulk: w.bulk,
            rho: w.rho,
            kinematic_viscosity: w.kinematic_viscosity,
            roughness: w.roughness,
            h_reservoir: w.h_reservoir,
            inlet_elevation: w.inlet_elevation,
            tailwater: w.tailwater,
            q0: w.q0,
            n: w.n,
            t_end: w.t_end,
            closure: w.closure.into(),
            friction: w.friction.into(),
            unsteady: w.unsteady.into(),
            thick_wall: w.thick_wall,
            wave_speed_override: w.wave_speed_override,
            cavity: w.cavity.into(),
            psi: w.psi,
            p_atm: w.p_atm,
            p_vapour: w.p_vapour,
            turbine: w.turbine.map(Into::into),
        }
    }
}

#[derive(Serialize)]
pub struct WasmSummary {
    pub a: f64,
    pub dt: f64,
    pub area: f64,
    pub reach_volume: f64,
    pub friction_factor: f64,
    pub t_end_actual: f64,
    pub joukowsky_head: f64,
    pub peak_pressure_pa: f64,
    pub min_pressure_pa: f64,
    pub had_cavitation: bool,
    pub max_cavity_fraction: f64,
    pub cavity_is_reliable: bool,
    pub max_speed_rise: f64,
    pub mass_balance_error: f64,
    pub num_frames: usize,
    pub num_nodes: usize,
}

#[wasm_bindgen]
pub struct WasmSimOutput {
    summary_json: String,
    sim: FullSimulation,
}

#[wasm_bindgen]
impl WasmSimOutput {
    #[wasm_bindgen(getter)]
    pub fn summary_json(&self) -> String {
        self.summary_json.clone()
    }

    // Spatial coordinates & static envelopes
    pub fn x(&self) -> Float64Array {
        Float64Array::from(self.sim.results.x.as_slice())
    }
    pub fn z(&self) -> Float64Array {
        Float64Array::from(self.sim.results.z.as_slice())
    }
    pub fn h_initial(&self) -> Float64Array {
        Float64Array::from(self.sim.results.h_initial.as_slice())
    }
    pub fn h_max(&self) -> Float64Array {
        Float64Array::from(self.sim.results.h_max.as_slice())
    }
    pub fn h_min(&self) -> Float64Array {
        Float64Array::from(self.sim.results.h_min.as_slice())
    }
    pub fn h_vapour(&self) -> Float64Array {
        Float64Array::from(self.sim.results.h_vapour.as_slice())
    }
    pub fn pressure_head_max(&self) -> Float64Array {
        Float64Array::from(self.sim.results.pressure_head_max().as_slice())
    }
    pub fn pressure_head_min(&self) -> Float64Array {
        Float64Array::from(self.sim.results.pressure_head_min().as_slice())
    }

    // High-resolution boundary time series (for 2D charts)
    pub fn time(&self) -> Float64Array {
        Float64Array::from(self.sim.results.time.as_slice())
    }
    pub fn h_valve(&self) -> Float64Array {
        Float64Array::from(self.sim.results.h_valve.as_slice())
    }
    pub fn q_valve(&self) -> Float64Array {
        Float64Array::from(self.sim.results.q_valve.as_slice())
    }
    pub fn q_reservoir(&self) -> Float64Array {
        Float64Array::from(self.sim.results.q_reservoir.as_slice())
    }
    pub fn speed_ratio(&self) -> Float64Array {
        Float64Array::from(self.sim.results.speed_ratio.as_slice())
    }

    // Decimated spacetime buffers (for 3D animation & GPU shaders)
    pub fn frame_times(&self) -> Float32Array {
        Float32Array::from(self.sim.frames.frame_times.as_slice())
    }
    pub fn h_frames(&self) -> Float32Array {
        Float32Array::from(self.sim.frames.h.as_slice())
    }
    pub fn q_frames(&self) -> Float32Array {
        Float32Array::from(self.sim.frames.q.as_slice())
    }
    pub fn cavity_frames(&self) -> Float32Array {
        Float32Array::from(self.sim.frames.cavity.as_slice())
    }
}

/// Returns the default simulation parameters serialized as JSON so the UI can initialize from Rust defaults.
#[wasm_bindgen]
pub fn default_params_json() -> String {
    serde_json::to_string(&WasmParams::default()).expect("default params serialize")
}

/// Runs a water hammer simulation from a JSON-encoded `WasmParams` object.
#[wasm_bindgen]
pub fn run_simulation(params_json: &str) -> Result<WasmSimOutput, JsValue> {
    let wasm_params: WasmParams = serde_json::from_str(params_json)
        .map_err(|e| JsValue::from_str(&format!("invalid parameter JSON: {e}")))?;

    let max_frames = wasm_params.max_frames.clamp(2, 2000);
    let sim_params: Params = wasm_params.into();

    let sim = simulate_with_frames(&sim_params, max_frames)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;

    let r = &sim.results;
    let summary = WasmSummary {
        a: r.a,
        dt: r.dt,
        area: r.area,
        reach_volume: r.reach_volume,
        friction_factor: r.friction_factor,
        t_end_actual: r.t_end_actual(),
        joukowsky_head: joukowsky(r.a, sim_params.q0 / r.area),
        peak_pressure_pa: r.peak_pressure_pa(sim_params.rho),
        min_pressure_pa: r.min_pressure_pa(sim_params.rho),
        had_cavitation: r.had_cavitation(),
        max_cavity_fraction: r.max_cavity_fraction(),
        cavity_is_reliable: r.cavity_is_reliable(),
        max_speed_rise: r.max_speed_rise(),
        mass_balance_error: r.mass_balance_error(),
        num_frames: sim.frames.num_frames,
        num_nodes: sim.frames.num_nodes,
    };

    let summary_json = serde_json::to_string(&summary)
        .map_err(|e| JsValue::from_str(&format!("failed to serialize summary: {e}")))?;

    Ok(WasmSimOutput { summary_json, sim })
}