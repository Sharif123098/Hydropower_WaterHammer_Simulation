//! hydro_core: 1D water hammer solver (Method of Characteristics, MOC).
//!
//! Layout: reservoir (x = 0) -> penstock -> valve / needle (x = L).
//! H is piezometric head above the valve datum (metres of water).
//! The pipe may slope: z(x) goes linearly from `inlet_elevation` (x = 0) down to 0 (valve).
//!
//! What is modelled:
//!   * elastic pipe wave speed (with Poisson / anchoring correction)
//!   * quasi-steady Darcy friction (laminar + turbulent), friction factor updated from the live flow
//!   * valve with any closing law, optional tailwater (ONE-WAY valve: it can never pass reverse flow)
//!   * vapour cavities (Discrete Vapour Cavity Model, DVCM) so head never goes below vapour pressure
//!
//! What is NOT modelled (be honest in reports!):
//!   * unsteady friction, turbine characteristics / governor, surge tanks, branches,
//!     minor losses, dissolved gas release, pipe viscoelasticity, reverse flow through the valve.
//!
//! Cavity warning: DVCM is only trusted while the biggest cavity stays below about 10% of one
//! reach volume. Check `Results::cavity_is_reliable()` before believing any cavity-collapse peak.

#![allow(clippy::needless_range_loop)]

use std::f64::consts::PI;
use std::fmt;

/// Gravity, m/s2.
pub const G: f64 = 9.81;

/// Safety limit: refuse runs with more time steps than this (keeps memory sane).
pub const MAX_STEPS: usize = 2_000_000;

/// Safety limit: refuse runs with more pipe reaches than this.
pub const MAX_REACHES: usize = 100_000;

/// Rule of thumb from the DVCM literature: keep the biggest cavity under this share of one reach volume.
pub const DVCM_GUIDE_FRACTION: f64 = 0.10;

// ---------------------------------------------------------------- errors

/// Everything that can go wrong before or at the start of a run.
#[derive(Debug, Clone, PartialEq)]
pub enum ParamError {
    /// One input has a bad value.
    Invalid { field: &'static str, reason: &'static str },
    /// The starting (steady) pressure is already below vapour pressure at this node.
    SteadyStateBelowVapour { node: usize },
    /// Steady head at the valve is not above the tailwater, so no flow is possible.
    ValveHeadBelowTailwater,
    /// The run would need too many time steps.
    TooManySteps { steps: usize },
}

impl fmt::Display for ParamError {
    /// Turns the error into a readable sentence.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ParamError::Invalid { field, reason } => {
                write!(f, "invalid parameter `{field}`: {reason}")
            }
            ParamError::SteadyStateBelowVapour { node } => write!(
                f,
                "steady-state head at node {node} is already below vapour pressure; \
                 raise the reservoir level or lower the flow / inlet elevation"
            ),
            ParamError::ValveHeadBelowTailwater => write!(
                f,
                "steady head at the valve is not above the tailwater level; no flow is possible"
            ),
            ParamError::TooManySteps { steps } => write!(
                f,
                "this run needs {steps} time steps (limit {MAX_STEPS}); use fewer reaches or a shorter t_end"
            ),
        }
    }
}

impl std::error::Error for ParamError {}

/// Quick check that a number is finite and strictly positive.
fn check_positive(field: &'static str, v: f64) -> Result<(), ParamError> {
    if v.is_finite() && v > 0.0 {
        Ok(())
    } else {
        Err(ParamError::Invalid { field, reason: "must be a finite number greater than 0" })
    }
}

/// Quick check that a number is finite (not NaN or infinity).
fn check_finite(field: &'static str, v: f64) -> Result<(), ParamError> {
    if v.is_finite() {
        Ok(())
    } else {
        Err(ParamError::Invalid { field, reason: "must be a finite number" })
    }
}

// ---------------------------------------------------------------- physics helpers

/// Joukowsky: how many metres of head you gain when flow stops instantly.
pub fn joukowsky(a: f64, v: f64) -> f64 {
    a * v / G
}

/// Michaud: rough head rise (m) for a slow closure of duration t_close (only valid if t_close > 2L/a).
pub fn michaud(length: f64, v: f64, t_close: f64) -> f64 {
    2.0 * length * v / (G * t_close)
}

/// How fast a pressure wave travels (m/s) in a pipe made of an elastic wall.
/// k: water bulk modulus (Pa), rho: density (kg/m3), d: diameter (m), e: wall (m),
/// young: pipe Young's modulus (Pa), c1: anchoring factor (see `Anchoring::c1`).
pub fn wave_speed(k: f64, rho: f64, d: f64, e: f64, young: f64, c1: f64) -> f64 {
    (k / rho).sqrt() / (1.0 + (k * d) / (young * e) * c1).sqrt()
}

/// How the pipe is held in place, which changes how much it stretches (thin-wall pipes, D/e > 25).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Anchoring {
    /// Expansion joints along the whole pipe: c1 = 1.
    ExpansionJoints,
    /// Anchored at the upstream end only: c1 = 1 - nu/2.
    AnchoredUpstream,
    /// Anchored along the whole pipe so it cannot move lengthwise: c1 = 1 - nu^2.
    AnchoredThroughout,
}

impl Anchoring {
    /// Gives the c1 number to use in the wave speed formula for this support type.
    pub fn c1(self, poisson: f64) -> f64 {
        match self {
            Anchoring::ExpansionJoints => 1.0,
            Anchoring::AnchoredUpstream => 1.0 - poisson / 2.0,
            Anchoring::AnchoredThroughout => 1.0 - poisson * poisson,
        }
    }

    /// Same c1 number but for thick-wall pipes (Wylie and Streeter form; d = inside diameter, e = wall).
    pub fn c1_thick(self, poisson: f64, d: f64, e: f64) -> f64 {
        let wall_part = 2.0 * e / d * (1.0 + poisson);
        let ring = d / (d + e);
        match self {
            Anchoring::ExpansionJoints => wall_part + ring,
            Anchoring::AnchoredUpstream => wall_part + ring * (1.0 - poisson / 2.0),
            Anchoring::AnchoredThroughout => wall_part + ring * (1.0 - poisson * poisson),
        }
    }
}

/// Which friction law the solver uses along the pipe.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum FrictionModel {
    /// No friction at all (needed for the pure Joukowsky checks).
    None,
    /// One friction number, worked out once from the steady flow (the textbook shortcut).
    Constant,
    /// Friction number re-worked from the live flow in every node at every step (still quasi-steady, no unsteady effects).
    QuasiSteady,
}

/// Friction number for turbulent flow using the Swamee-Jain formula (published range Re 5000 to 1e8; we start using it at 4000).
pub fn swamee_jain(eps: f64, d: f64, re: f64) -> f64 {
    let term = eps / (3.7 * d) + 5.74 / re.powf(0.9);
    0.25 / term.log10().powi(2)
}

/// Friction number for any flow: laminar below Re 2000, Swamee-Jain above 4000, smooth blend between.
pub fn friction_factor(eps: f64, d: f64, re: f64) -> f64 {
    if re <= 0.0 {
        0.0
    } else if re <= 2000.0 {
        64.0 / re
    } else if re >= 4000.0 {
        swamee_jain(eps, d, re)
    } else {
        let w = (re - 2000.0) / 2000.0;
        (1.0 - w) * (64.0 / 2000.0) + w * swamee_jain(eps, d, 4000.0)
    }
}

/// Preliminary hoop stress (Pa) in a thin wall from the pressure DIFFERENCE across it (not a full pipe design check).
pub fn hoop_stress_pa(pressure_pa: f64, diameter: f64, wall: f64) -> f64 {
    pressure_pa * diameter / (2.0 * wall)
}

// ---------------------------------------------------------------- valve closing law

/// How the valve (or turbine gate) opening changes with time. 1 = fully open, 0 = shut.
#[derive(Debug, Clone, PartialEq)]
pub enum Closure {
    /// Shut instantly at t > 0.
    Instant,
    /// Straight-line closing over `t_close` seconds.
    Linear { t_close: f64 },
    /// Opening = (1 - t/t_close)^exponent. exponent > 1 closes slowly at first, fast at the end.
    Power { t_close: f64, exponent: f64 },
    /// Your own curve: list of (time s, opening 0..1), times strictly increasing, straight lines between.
    Table(Vec<(f64, f64)>),
}

impl Closure {
    /// Gives the valve opening (0 to 1) at time t.
    pub fn opening(&self, t: f64) -> f64 {
        match self {
            Closure::Instant => {
                if t > 0.0 {
                    0.0
                } else {
                    1.0
                }
            }
            Closure::Linear { t_close } => (1.0 - t / t_close).clamp(0.0, 1.0),
            Closure::Power { t_close, exponent } => (1.0 - t / t_close).clamp(0.0, 1.0).powf(*exponent),
            Closure::Table(pts) => {
                let first = pts[0];
                let last = pts[pts.len() - 1];
                if t <= first.0 {
                    return first.1;
                }
                if t >= last.0 {
                    return last.1;
                }
                for w in pts.windows(2) {
                    let (t0, o0) = w[0];
                    let (t1, o1) = w[1];
                    if t <= t1 {
                        return o0 + (o1 - o0) * (t - t0) / (t1 - t0);
                    }
                }
                last.1
            }
        }
    }

    /// Checks the closing law makes sense (positive times, sorted table, openings between 0 and 1).
    fn validate(&self) -> Result<(), ParamError> {
        match self {
            Closure::Instant => Ok(()),
            Closure::Linear { t_close } => check_positive("closure.t_close", *t_close),
            Closure::Power { t_close, exponent } => {
                check_positive("closure.t_close", *t_close)?;
                check_positive("closure.exponent", *exponent)
            }
            Closure::Table(pts) => {
                if pts.len() < 2 {
                    return Err(ParamError::Invalid { field: "closure.table", reason: "needs at least 2 points" });
                }
                for (i, &(t, o)) in pts.iter().enumerate() {
                    if !t.is_finite() || !o.is_finite() || !(0.0..=1.0).contains(&o) {
                        return Err(ParamError::Invalid {
                            field: "closure.table",
                            reason: "times must be finite and openings must be between 0 and 1",
                        });
                    }
                    if i > 0 && t <= pts[i - 1].0 {
                        return Err(ParamError::Invalid {
                            field: "closure.table",
                            reason: "times must be strictly increasing",
                        });
                    }
                }
                Ok(())
            }
        }
    }
}

// ---------------------------------------------------------------- inputs / outputs

/// Everything you can set for a run. Use `Params::default()` and change what you need.
#[derive(Debug, Clone)]
pub struct Params {
    pub length: f64,             // L, pipe length, m
    pub diameter: f64,           // D, inside diameter, m
    pub wall: f64,               // e, wall thickness, m
    pub young: f64,              // pipe Young's modulus (stiffness of the material), Pa
    pub poisson: f64,            // pipe Poisson ratio (steel ~0.3)
    pub anchoring: Anchoring,    // how the pipe is supported
    pub bulk: f64,               // water bulk modulus, Pa
    pub rho: f64,                // water density, kg/m3
    pub kinematic_viscosity: f64, // water, m2/s (1e-6 at about 20 C)
    pub roughness: f64,          // wall roughness eps, m
    pub h_reservoir: f64,        // reservoir level above the valve, m
    pub inlet_elevation: f64,    // pipe inlet height above the valve, m (0 = flat pipe)
    pub tailwater: f64,          // water level downstream of the valve above the valve datum, m
    pub q0: f64,                 // steady flow before the event, m3/s
    pub n: usize,                // number of reaches (pipe pieces), at least 2
    pub t_end: f64,              // simulated time, s
    pub closure: Closure,        // how the valve closes
    pub friction: FrictionModel, // which friction law to use (None only for the Joukowsky check)
    pub thick_wall: bool,        // true = use thick-wall wave speed formulas (needed when D/e < 25)
    pub cavitation: bool,        // true = limit head at vapour pressure (DVCM); false = old unphysical behaviour
    pub psi: f64,                // DVCM time weighting, 0.5 to 1.0 (0.5 is the usual choice)
    pub p_atm: f64,              // atmospheric pressure, Pa
    pub p_vapour: f64,           // vapour pressure of water, Pa (2340 at 20 C)
}

impl Default for Params {
    /// A ready-made 1 km steel penstock so you can start quickly.
    fn default() -> Self {
        Params {
            length: 1000.0,
            diameter: 1.0,
            wall: 0.02,
            young: 200.0e9,
            poisson: 0.3,
            anchoring: Anchoring::ExpansionJoints,
            bulk: 2.2e9,
            rho: 1000.0,
            kinematic_viscosity: 1.0e-6,
            roughness: 0.000045,
            h_reservoir: 100.0,
            inlet_elevation: 0.0,
            tailwater: 0.0,
            q0: 3.0,
            n: 50,
            t_end: 10.0,
            closure: Closure::Instant,
            friction: FrictionModel::QuasiSteady,
            thick_wall: false,
            cavitation: true,
            psi: 0.5,
            p_atm: 101_325.0,
            p_vapour: 2_340.0,
        }
    }
}

impl Params {
    /// Wave speed (m/s) for this pipe, using the chosen anchoring.
    pub fn wave_speed(&self) -> f64 {
        let c1 = if self.thick_wall {
            self.anchoring.c1_thick(self.poisson, self.diameter, self.wall)
        } else {
            self.anchoring.c1(self.poisson)
        };
        wave_speed(self.bulk, self.rho, self.diameter, self.wall, self.young, c1)
    }

    /// Cross-section area of the pipe, m2.
    pub fn area(&self) -> f64 {
        PI * self.diameter * self.diameter / 4.0
    }

    /// Vapour pressure expressed as gauge head (m), about -10.1 m for water at 20 C.
    pub fn vapour_head_gauge(&self) -> f64 {
        (self.p_vapour - self.p_atm) / (self.rho * G)
    }

    /// Rejects nonsense inputs with a clear message instead of crashing or giving garbage.
    pub fn validate(&self) -> Result<(), ParamError> {
        check_positive("length", self.length)?;
        check_positive("diameter", self.diameter)?;
        check_positive("wall", self.wall)?;
        check_positive("young", self.young)?;
        check_positive("bulk", self.bulk)?;
        check_positive("rho", self.rho)?;
        check_positive("kinematic_viscosity", self.kinematic_viscosity)?;
        check_positive("q0", self.q0)?;
        check_positive("t_end", self.t_end)?;
        check_positive("p_atm", self.p_atm)?;
        check_finite("h_reservoir", self.h_reservoir)?;
        check_finite("inlet_elevation", self.inlet_elevation)?;
        check_finite("tailwater", self.tailwater)?;
        if !self.roughness.is_finite() || self.roughness < 0.0 {
            return Err(ParamError::Invalid { field: "roughness", reason: "must be finite and not negative" });
        }
        if !self.p_vapour.is_finite() || self.p_vapour < 0.0 || self.p_vapour >= self.p_atm {
            return Err(ParamError::Invalid { field: "p_vapour", reason: "must be at least 0 and below p_atm" });
        }
        if !self.poisson.is_finite() || !(0.0..0.5).contains(&self.poisson) {
            return Err(ParamError::Invalid { field: "poisson", reason: "must be in [0, 0.5)" });
        }
        if !self.psi.is_finite() || !(0.5..=1.0).contains(&self.psi) {
            return Err(ParamError::Invalid { field: "psi", reason: "must be in [0.5, 1.0]" });
        }
        if self.wall >= self.diameter / 2.0 {
            return Err(ParamError::Invalid { field: "wall", reason: "must be thinner than the pipe radius" });
        }
        if !self.thick_wall && self.diameter / self.wall < 25.0 {
            return Err(ParamError::Invalid {
                field: "wall",
                reason: "too thick for the thin-wall formulas (needs D/e of at least 25); set thick_wall = true",
            });
        }
        if self.n < 2 || self.n > MAX_REACHES {
            return Err(ParamError::Invalid { field: "n", reason: "must be between 2 and 100000" });
        }
        if self.inlet_elevation >= self.h_reservoir {
            return Err(ParamError::Invalid {
                field: "inlet_elevation",
                reason: "must be below the reservoir level (h_reservoir)",
            });
        }
        self.closure.validate()?;
        if self.closure.opening(0.0) <= 0.0 {
            return Err(ParamError::Invalid { field: "closure", reason: "valve must be open (> 0) at t = 0" });
        }
        Ok(())
    }
}

/// Everything the solver gives back.
#[derive(Debug, Clone)]
pub struct Results {
    pub a: f64,                // wave speed, m/s
    pub dt: f64,               // time step, s
    pub area: f64,             // pipe area, m2
    pub reach_volume: f64,     // water volume of one pipe reach, m3
    pub friction_factor: f64,  // Darcy f at the steady flow (the model may update it as flow changes)
    pub x: Vec<f64>,           // distance of each node from the reservoir, m
    pub z: Vec<f64>,           // pipe elevation at each node, m
    pub time: Vec<f64>,        // time list, s
    pub h_valve: Vec<f64>,     // head at the valve, m
    pub q_valve: Vec<f64>,     // flow through the valve, m3/s
    pub q_reservoir: Vec<f64>, // flow leaving the reservoir, m3/s
    pub cavity_valve: Vec<f64>,// vapour cavity volume at the valve, m3
    pub h_max: Vec<f64>,       // highest head seen at each node, m
    pub h_min: Vec<f64>,       // lowest head seen at each node, m
    pub cavity_max: Vec<f64>,  // biggest vapour cavity seen at each node, m3
    pub h_initial: Vec<f64>,   // head at each node at t = 0, m
    pub h_final: Vec<f64>,     // head at each node at the end, m
    pub cavity_final_total: f64, // total vapour cavity volume left at the end, m3
}

impl Results {
    /// Highest pressure head (head minus pipe height) at every node, m.
    pub fn pressure_head_max(&self) -> Vec<f64> {
        self.h_max.iter().zip(&self.z).map(|(h, z)| h - z).collect()
    }

    /// Lowest pressure head (head minus pipe height) at every node, m.
    pub fn pressure_head_min(&self) -> Vec<f64> {
        self.h_min.iter().zip(&self.z).map(|(h, z)| h - z).collect()
    }

    /// Highest gauge pressure anywhere in the pipe, Pa.
    pub fn peak_pressure_pa(&self, rho: f64) -> f64 {
        self.pressure_head_max().into_iter().fold(f64::MIN, f64::max) * rho * G
    }

    /// Lowest gauge pressure anywhere in the pipe, Pa (negative means below atmosphere).
    pub fn min_pressure_pa(&self, rho: f64) -> f64 {
        self.pressure_head_min().into_iter().fold(f64::MAX, f64::min) * rho * G
    }

    /// Did any vapour cavity form anywhere?
    pub fn had_cavitation(&self) -> bool {
        self.cavity_max.iter().any(|&v| v > 0.0)
    }

    /// Time actually simulated, s (can be up to one step longer than the t_end you asked for).
    pub fn t_end_actual(&self) -> f64 {
        *self.time.last().unwrap_or(&0.0)
    }

    /// Biggest vapour cavity as a share of one reach volume (above 0.10 the cavity model is out of its trusted range).
    pub fn max_cavity_fraction(&self) -> f64 {
        self.cavity_max.iter().cloned().fold(0.0, f64::max) / self.reach_volume
    }

    /// True when no cavity grew past the 10% guideline, so cavity-collapse peaks may be trusted (still unvalidated).
    pub fn cavity_is_reliable(&self) -> bool {
        self.max_cavity_fraction() <= DVCM_GUIDE_FRACTION
    }

    /// Checks water in = water stored by squeezing - vapour cavity volume; returns the relative error.
    pub fn mass_balance_error(&self) -> f64 {
        let mut net_in = 0.0;
        let mut through = 0.0;
        for k in 1..self.time.len() {
            let dt = self.time[k] - self.time[k - 1];
            let f0 = self.q_reservoir[k - 1] - self.q_valve[k - 1];
            let f1 = self.q_reservoir[k] - self.q_valve[k];
            net_in += 0.5 * (f0 + f1) * dt;
            through += 0.5 * (self.q_reservoir[k - 1].abs() + self.q_reservoir[k].abs()) * dt;
        }
        let dx = self.x[1] - self.x[0];
        let mut d_int = 0.0;
        for i in 0..self.h_final.len() - 1 {
            let d0 = self.h_final[i] - self.h_initial[i];
            let d1 = self.h_final[i + 1] - self.h_initial[i + 1];
            d_int += 0.5 * (d0 + d1) * dx;
        }
        let stored = G * self.area / (self.a * self.a) * d_int;
        (net_in - stored + self.cavity_final_total).abs() / through.max(1e-12)
    }
}

// ---------------------------------------------------------------- solver

/// Updates the vapour cavity volume over two time steps (the usual DVCM formula).
fn cavity_volume(vol_old: f64, dq: f64, dq_prev: f64, psi: f64, dt: f64) -> f64 {
    vol_old + 2.0 * dt * (psi * dq + (1.0 - psi) * dq_prev)
}

/// Runs the whole water hammer simulation and returns the results (or an error if inputs are bad).
pub fn simulate(p: &Params) -> Result<Results, ParamError> {
    p.validate()?;

    let n = p.n;
    let area = p.area();
    let a = p.wave_speed();

    // Grid: pick N first, then dt so that dt = dx / a holds exactly (Courant number = 1, no interpolation error).
    let dx = p.length / n as f64;
    let dt = dx / a;
    let steps_f = (p.t_end / dt).ceil();
    if steps_f > MAX_STEPS as f64 {
        return Err(ParamError::TooManySteps { steps: steps_f as usize });
    }
    let steps = steps_f as usize;

    // Friction factor from the steady velocity.
    let v0 = p.q0 / area;
    let f = if p.friction == FrictionModel::None {
        0.0
    } else {
        let re = v0 * p.diameter / p.kinematic_viscosity;
        friction_factor(p.roughness, p.diameter, re)
    };

    let b = a / (G * area);                                  // pipe "impedance"
    let coef = dx / (2.0 * G * p.diameter * area * area);    // friction coefficient per reach
    let r = f * coef;                                        // resistance at the steady flow

    // Friction head lost over one reach for flow q (sign follows the flow direction).
    let fric = |q: f64| -> f64 {
        match p.friction {
            FrictionModel::None => 0.0,
            FrictionModel::Constant => r * q * q.abs(),
            FrictionModel::QuasiSteady => {
                if q == 0.0 {
                    0.0
                } else {
                    let re = q.abs() / area * p.diameter / p.kinematic_viscosity;
                    coef * friction_factor(p.roughness, p.diameter, re) * q * q.abs()
                }
            }
        }
    };

    // Pipe height and vapour-pressure head at every node.
    let hv_gauge = p.vapour_head_gauge();
    let z: Vec<f64> = (0..=n).map(|i| p.inlet_elevation * (1.0 - i as f64 / n as f64)).collect();
    let hv: Vec<f64> = z.iter().map(|zi| zi + hv_gauge).collect();

    // Steady state: head falls linearly along the pipe because of friction.
    let h0: Vec<f64> = (0..=n).map(|i| p.h_reservoir - i as f64 * r * p.q0 * p.q0).collect();
    for i in 0..=n {
        if h0[i] <= hv[i] {
            return Err(ParamError::SteadyStateBelowVapour { node: i });
        }
    }
    if h0[n] <= p.tailwater {
        return Err(ParamError::ValveHeadBelowTailwater);
    }

    // Valve constant so that steady flow is exactly q0: Q = cv * opening * sqrt(H - tailwater).
    let cv = p.q0 / (p.closure.opening(0.0) * (h0[n] - p.tailwater).sqrt());

    // Buffers. "old" = time t-dt, "new" = time t.
    // Each node keeps two flows: qu (pipe side, upstream of the node) and qd (downstream of the node).
    // They are equal unless a vapour cavity sits at that node.
    let mut h_old = h0.clone();
    let mut h_new = h0.clone();
    let mut qu_old = vec![p.q0; n + 1];
    let mut qd_old = vec![p.q0; n + 1];
    let mut qu_new = qu_old.clone();
    let mut qd_new = qd_old.clone();

    // Cavity memory. The classic MOC grid splits into two interleaved sub-grids, so every node
    // needs its own memory from 2 steps ago: [step % 2][node].
    let mut vol = [vec![0.0; n + 1], vec![0.0; n + 1]];
    let mut dq_prev = [vec![0.0; n + 1], vec![0.0; n + 1]];

    let mut res = Results {
        a,
        dt,
        area,
        reach_volume: area * dx,
        friction_factor: f,
        x: (0..=n).map(|i| i as f64 * dx).collect(),
        z,
        time: vec![0.0],
        h_valve: vec![h0[n]],
        q_valve: vec![p.q0],
        q_reservoir: vec![p.q0],
        cavity_valve: vec![0.0],
        h_max: h0.clone(),
        h_min: h0.clone(),
        cavity_max: vec![0.0; n + 1],
        h_initial: h0.clone(),
        h_final: h0.clone(),
        cavity_final_total: 0.0,
    };

    for step in 1..=steps {
        let t = step as f64 * dt;
        let slot = step % 2;

        // Interior nodes: C+ from i-1, C- from i+1 (both read the OLD arrays).
        for i in 1..n {
            let cp = h_old[i - 1] + b * qd_old[i - 1] - fric(qd_old[i - 1]);
            let cm = h_old[i + 1] - b * qu_old[i + 1] + fric(qu_old[i + 1]);
            let h_n = 0.5 * (cp + cm);
            let q_n = (cp - cm) / (2.0 * b);

            let vol_old = vol[slot][i];
            let mut in_cavity = false;
            if p.cavitation && (vol_old > 0.0 || h_n < hv[i]) {
                // Head is pinned at vapour pressure; flows on each side of the cavity differ.
                let qu = (cp - hv[i]) / b;
                let qd = (hv[i] - cm) / b;
                let dq = qd - qu;
                let vol_new = cavity_volume(vol_old, dq, dq_prev[slot][i], p.psi, dt);
                if vol_new > 0.0 {
                    h_new[i] = hv[i];
                    qu_new[i] = qu;
                    qd_new[i] = qd;
                    vol[slot][i] = vol_new;
                    dq_prev[slot][i] = dq;
                    in_cavity = true;
                }
            }
            if !in_cavity {
                h_new[i] = h_n;
                qu_new[i] = q_n;
                qd_new[i] = q_n;
                vol[slot][i] = 0.0;
                dq_prev[slot][i] = 0.0;
            }
        }

        // Upstream boundary: reservoir at constant head, uses C- from node 1.
        {
            let cm = h_old[1] - b * qu_old[1] + fric(qu_old[1]);
            h_new[0] = p.h_reservoir;
            let q = (h_new[0] - cm) / b;
            qu_new[0] = q;
            qd_new[0] = q;
        }

        // Downstream boundary: valve, uses C+ from node n-1. ONE-WAY valve: head below tailwater gives Q = 0, never reverse flow.
        {
            let cp = h_old[n - 1] + b * qd_old[n - 1] - fric(qd_old[n - 1]);
            let k = cv * p.closure.opening(t);
            let k2 = k * k;
            // Solve Q = k*sqrt(cp - B*Q - tailwater)  ->  Q^2 + B*k2*Q - k2*(cp - tailwater) = 0
            let c_eff = (cp - p.tailwater).max(0.0);
            let q_n = if k2 == 0.0 {
                0.0
            } else {
                (-b * k2 + (b * b * k2 * k2 + 4.0 * k2 * c_eff).sqrt()) / 2.0
            };
            let h_n = cp - b * q_n;

            let vol_old = vol[slot][n];
            let mut in_cavity = false;
            if p.cavitation && (vol_old > 0.0 || h_n < hv[n]) {
                // Cavity at the valve: pipe side keeps flowing in, valve side passes only what the valve allows.
                let qu = (cp - hv[n]) / b;
                let qd = k * (hv[n] - p.tailwater).max(0.0).sqrt();
                let dq = qd - qu;
                let vol_new = cavity_volume(vol_old, dq, dq_prev[slot][n], p.psi, dt);
                if vol_new > 0.0 {
                    h_new[n] = hv[n];
                    qu_new[n] = qu;
                    qd_new[n] = qd;
                    vol[slot][n] = vol_new;
                    dq_prev[slot][n] = dq;
                    in_cavity = true;
                }
            }
            if !in_cavity {
                h_new[n] = h_n;
                qu_new[n] = q_n;
                qd_new[n] = q_n;
                vol[slot][n] = 0.0;
                dq_prev[slot][n] = 0.0;
            }
        }

        // Record the highest / lowest head and biggest cavity at each node.
        for i in 0..=n {
            res.h_max[i] = res.h_max[i].max(h_new[i]);
            res.h_min[i] = res.h_min[i].min(h_new[i]);
            res.cavity_max[i] = res.cavity_max[i].max(vol[slot][i]);
        }

        // Swap buffers: new becomes old for the next step.
        std::mem::swap(&mut h_old, &mut h_new);
        std::mem::swap(&mut qu_old, &mut qu_new);
        std::mem::swap(&mut qd_old, &mut qd_new);

        res.time.push(t);
        res.h_valve.push(h_old[n]);
        res.q_valve.push(qd_old[n]);
        res.q_reservoir.push(qu_old[0]);
        res.cavity_valve.push(vol[slot][n]);
    }

    res.cavity_final_total = vol[steps % 2].iter().sum();
    res.h_final = h_old;
    Ok(res)
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    /// Strong case (v = 3.8 m/s) that is expected to cavitate after the first 2L/a.
    fn strong() -> Params {
        Params { friction: FrictionModel::None, ..Params::default() }
    }

    /// Gentle case (v = 0.76 m/s) whose pressure never drops to vapour, so the clean textbook checks apply.
    fn gentle() -> Params {
        Params { friction: FrictionModel::None, q0: 0.6, ..Params::default() }
    }

    /// Reference friction factor from the exact Colebrook equation (solved by repeating the formula).
    fn colebrook(eps: f64, d: f64, re: f64) -> f64 {
        let mut f: f64 = 0.02;
        for _ in 0..200 {
            let rhs = -2.0 * (eps / (3.7 * d) + 2.51 / (re * f.sqrt())).log10();
            f = 1.0 / (rhs * rhs);
        }
        f
    }

    /// Checks the Joukowsky formula against a hand calculation.
    #[test]
    fn joukowsky_basic() {
        let h = joukowsky(1000.0, 4.0);
        assert!((h - 407.75).abs() < 0.01);
    }

    /// Checks the wave speed of the steel pipe is about 1191 m/s.
    #[test]
    fn wave_speed_steel() {
        let a = wave_speed(2.2e9, 1000.0, 1.0, 0.02, 200.0e9, 1.0);
        assert!((a - 1191.0).abs() < 2.0, "a = {a}");
    }

    /// Checks the three anchoring factors for nu = 0.3.
    #[test]
    fn anchoring_factors() {
        assert!((Anchoring::ExpansionJoints.c1(0.3) - 1.0).abs() < 1e-12);
        assert!((Anchoring::AnchoredUpstream.c1(0.3) - 0.85).abs() < 1e-12);
        assert!((Anchoring::AnchoredThroughout.c1(0.3) - 0.91).abs() < 1e-12);
        // A stiffer-held pipe stretches less, so waves travel faster.
        let fast = Params { anchoring: Anchoring::AnchoredThroughout, ..Params::default() }.wave_speed();
        let slow = Params::default().wave_speed();
        assert!(fast > slow);
    }

    /// Checks laminar, blended and turbulent friction numbers, including Re = 0.
    #[test]
    fn friction_factor_regimes() {
        assert_eq!(friction_factor(4.5e-5, 1.0, 0.0), 0.0);
        assert!((friction_factor(4.5e-5, 1.0, 1000.0) - 0.064).abs() < 1e-12);
        // Continuous at both edges of the transition zone.
        let lo = friction_factor(4.5e-5, 1.0, 2000.0);
        let lo_plus = friction_factor(4.5e-5, 1.0, 2000.001);
        assert!((lo - lo_plus).abs() < 1e-4);
        let hi = friction_factor(4.5e-5, 1.0, 4000.0);
        let hi_minus = friction_factor(4.5e-5, 1.0, 3999.999);
        assert!((hi - hi_minus).abs() < 1e-4);
    }

    /// Checks Swamee-Jain stays within 2% of exact Colebrook over a wide Reynolds range.
    #[test]
    fn swamee_jain_close_to_colebrook() {
        for &re in &[1.0e5, 1.0e6, 1.0e7] {
            let sj = swamee_jain(4.5e-5, 1.0, re);
            let cb = colebrook(4.5e-5, 1.0, re);
            assert!(((sj - cb) / cb).abs() < 0.02, "Re {re}: sj {sj} cb {cb}");
        }
    }

    /// Checks bad inputs are rejected with an error (no panic, no garbage).
    #[test]
    fn invalid_inputs_are_rejected() {
        assert!(simulate(&Params { n: 1, ..Params::default() }).is_err());
        assert!(simulate(&Params { n: 0, ..Params::default() }).is_err());
        assert!(simulate(&Params { length: -5.0, ..Params::default() }).is_err());
        assert!(simulate(&Params { diameter: f64::NAN, ..Params::default() }).is_err());
        assert!(simulate(&Params { q0: 0.0, ..Params::default() }).is_err());
        assert!(simulate(&Params { poisson: 0.7, ..Params::default() }).is_err());
        assert!(simulate(&Params { inlet_elevation: 150.0, ..Params::default() }).is_err());
        assert!(simulate(&Params { closure: Closure::Table(vec![(1.0, 1.0), (0.5, 0.0)]), ..Params::default() }).is_err());
        assert!(simulate(&Params { closure: Closure::Linear { t_close: 0.0 }, ..Params::default() }).is_err());
        let e = simulate(&Params { n: 1, ..Params::default() }).unwrap_err();
        assert!(e.to_string().contains("`n`"));
    }

    /// Checks a start state that is already below vapour pressure is refused.
    #[test]
    fn impossible_start_is_rejected() {
        // Huge flow in a very rough pipe: friction eats more than the whole 100 m of head.
        let p = Params { roughness: 0.05, q0: 12.0, ..Params::default() };
        assert!(simulate(&p).is_err());
    }

    /// Checks the three closing laws give the right opening values.
    #[test]
    fn closure_laws() {
        assert_eq!(Closure::Instant.opening(0.0), 1.0);
        assert_eq!(Closure::Instant.opening(0.001), 0.0);
        let lin = Closure::Linear { t_close: 10.0 };
        assert!((lin.opening(2.5) - 0.75).abs() < 1e-12);
        assert_eq!(lin.opening(20.0), 0.0);
        let pow = Closure::Power { t_close: 10.0, exponent: 2.0 };
        assert!((pow.opening(5.0) - 0.25).abs() < 1e-12);
        let tab = Closure::Table(vec![(0.0, 1.0), (2.0, 0.5), (4.0, 0.0)]);
        assert!((tab.opening(1.0) - 0.75).abs() < 1e-12);
        assert!((tab.opening(3.0) - 0.25).abs() < 1e-12);
        assert_eq!(tab.opening(9.0), 0.0);
    }

    /// Checks the first pressure jump after an instant closure equals Joukowsky.
    #[test]
    fn instant_closure_matches_joukowsky() {
        let mut p = strong();
        p.t_end = 1.9 * p.length / p.wave_speed(); // stop before any cavity can come back
        let res = simulate(&p).unwrap();
        let expected = joukowsky(res.a, p.q0 / res.area);
        let rise = res.h_max[p.n] - p.h_reservoir;
        let err = (rise - expected).abs() / expected * 100.0;
        assert!(err < 0.5, "MOC {rise:.3} vs Joukowsky {expected:.3} ({err:.3}%)");
    }

    /// Checks the pressure swings high, low, high with period 4L/a.
    #[test]
    fn period_is_4l_over_a() {
        let p = gentle();
        let res = simulate(&p).unwrap();
        let n = p.n;
        let h0 = p.h_reservoir;
        assert!(res.h_valve[n] > h0 + 10.0);     // t = L/a   -> high
        assert!(res.h_valve[3 * n] < h0 - 10.0); // t = 3L/a  -> low
        assert!(res.h_valve[5 * n] > h0 + 10.0); // t = 5L/a  -> high again
        assert!(!res.had_cavitation());
    }

    /// Checks pressure can never fall below vapour pressure when the cavity model is on.
    #[test]
    fn cavitation_limits_the_low_pressure() {
        let p = strong();
        let hv = p.vapour_head_gauge(); // valve is at z = 0
        let with = simulate(&p).unwrap();
        let min_with = with.h_valve.iter().cloned().fold(f64::MAX, f64::min);
        assert!(min_with >= hv - 1e-6, "min {min_with} vs vapour {hv}");
        assert!(with.had_cavitation());
        assert!(with.cavity_max[p.n] > 0.0);

        // Same case with the cavity model off: the old, impossible, very negative head.
        let without = simulate(&Params { cavitation: false, ..p.clone() }).unwrap();
        let min_without = without.h_valve.iter().cloned().fold(f64::MAX, f64::min);
        assert!(min_without < hv - 100.0, "min without {min_without}");
    }

    /// Checks friction makes the waves die out over time.
    #[test]
    fn friction_damps_the_waves() {
        let mut p = gentle();
        p.friction = FrictionModel::QuasiSteady;
        p.t_end = 20.0;
        let res = simulate(&p).unwrap();
        let n = p.n;
        let first = res.h_valve[1..=2 * n].iter().cloned().fold(f64::MIN, f64::max);
        let late = res.h_valve[8 * n..].iter().cloned().fold(f64::MIN, f64::max);
        assert!(late < first, "first {first:.2}, late {late:.2}");
    }

    /// Checks closing slowly gives a much smaller peak.
    #[test]
    fn slow_closure_cuts_the_peak() {
        let mut p = gentle();
        let fast = simulate(&p).unwrap().h_max[p.n];
        p.closure = Closure::Linear { t_close: 5.0 * 2.0 * p.length / p.wave_speed() };
        p.t_end = 30.0;
        let slow = simulate(&p).unwrap().h_max[p.n];
        assert!(slow < fast - 30.0, "fast {fast:.1}, slow {slow:.1}");
    }

    /// Checks the slow-closure peak is below the (cautious) Michaud estimate but not wildly below it.
    #[test]
    fn slow_closure_vs_michaud() {
        let mut p = gentle();
        p.n = 100;
        let t_close = 10.0 * 2.0 * p.length / p.wave_speed();
        p.closure = Closure::Linear { t_close };
        p.t_end = 1.5 * t_close;
        let res = simulate(&p).unwrap();
        let rise = res.h_max[p.n] - p.h_reservoir;
        let m = michaud(p.length, p.q0 / res.area, t_close);
        assert!(rise < m && rise > 0.5 * m, "MOC {rise:.2} vs Michaud {m:.2}");
    }

    /// Checks a nonlinear (power) closing law gives a higher peak than a straight-line one.
    #[test]
    fn power_closure_is_harsher_than_linear() {
        let mut p = gentle();
        p.t_end = 20.0;
        p.closure = Closure::Linear { t_close: 8.0 };
        let lin = simulate(&p).unwrap().h_max[p.n];
        p.closure = Closure::Power { t_close: 8.0, exponent: 2.0 };
        let pow = simulate(&p).unwrap().h_max[p.n];
        assert!(pow > lin, "linear {lin:.2}, power {pow:.2}");
    }

    /// Checks the answer converges at first order as the grid gets finer.
    #[test]
    fn grid_convergence_is_first_order() {
        let mut p = Params { friction: FrictionModel::QuasiSteady, q0: 0.6, ..Params::default() };
        let t_close = 3.0 * 2.0 * p.length / p.wave_speed();
        p.closure = Closure::Linear { t_close };
        p.t_end = 12.0;
        let mut peaks = Vec::new();
        for &n in &[25usize, 50, 100, 200] {
            p.n = n;
            peaks.push(simulate(&p).unwrap().h_max[n]);
        }
        let d1 = (peaks[1] - peaks[0]).abs();
        let d2 = (peaks[2] - peaks[1]).abs();
        let d3 = (peaks[3] - peaks[2]).abs();
        assert!(d1 > d2 && d2 > d3, "differences must shrink: {d1} {d2} {d3}");
        let order = (d2 / d3).log2();
        assert!(order > 0.8 && order < 1.3, "observed order {order:.2}");
    }

    /// Checks water in minus water out equals water stored (relative error tiny).
    #[test]
    fn mass_is_conserved() {
        let p = Params { q0: 0.6, n: 100, t_end: 15.0, ..Params::default() };
        let res = simulate(&p).unwrap();
        assert!(!res.had_cavitation());
        let err = res.mass_balance_error();
        assert!(err < 1e-4, "mass balance error {err:e}");
    }

    /// Checks a pipe that is never disturbed stays exactly steady (with slope, friction and tailwater all on).
    #[test]
    fn steady_state_is_preserved() {
        let p = Params {
            inlet_elevation: 30.0,
            tailwater: 5.0,
            closure: Closure::Table(vec![(0.0, 1.0), (1000.0, 1.0)]),
            t_end: 5.0,
            ..Params::default()
        };
        let res = simulate(&p).unwrap();
        let h0 = res.h_valve[0];
        assert!(res.h_valve.iter().all(|h| (h - h0).abs() < 1e-8));
        assert!(res.q_valve.iter().all(|q| (q - p.q0).abs() < 1e-8));
        assert!(res.q_reservoir.iter().all(|q| (q - p.q0).abs() < 1e-8));
    }

    /// Checks pressure head is head minus pipe height when the penstock slopes.
    #[test]
    fn elevation_profile_is_used() {
        let p = Params {
            inlet_elevation: 40.0,
            closure: Closure::Table(vec![(0.0, 1.0), (1000.0, 1.0)]),
            t_end: 1.0,
            ..Params::default()
        };
        let res = simulate(&p).unwrap();
        assert!((res.z[0] - 40.0).abs() < 1e-12 && res.z[p.n].abs() < 1e-12);
        let ph = res.pressure_head_max();
        assert!((ph[0] - 60.0).abs() < 1e-9); // 100 m reservoir - 40 m inlet height
    }

    /// Checks a valve that discharges against a tailwater still closes and gives a sensible peak.
    #[test]
    fn tailwater_case_runs() {
        let p = Params {
            tailwater: 20.0,
            q0: 1.0,
            closure: Closure::Linear { t_close: 3.0 },
            t_end: 10.0,
            ..Params::default()
        };
        let res = simulate(&p).unwrap();
        assert!(res.h_max[p.n] > p.h_reservoir);
        assert!(res.h_valve.iter().all(|h| h.is_finite()));
    }

    /// Checks pressure and wall-stress helpers on a simple number.
    #[test]
    fn hoop_stress_basic() {
        // 5 MPa in a 1 m pipe with 20 mm wall -> 125 MPa
        assert!((hoop_stress_pa(5.0e6, 1.0, 0.02) - 125.0e6).abs() < 1.0);
    }

    /// Checks the cavity-aware mass balance still closes (loosely) when vapour cavities exist.
    #[test]
    fn mass_balance_with_cavities() {
        let p = Params { q0: 3.0, n: 100, t_end: 6.0, ..Params::default() };
        let res = simulate(&p).unwrap();
        assert!(res.had_cavitation() && res.cavity_final_total > 0.0);
        let err = res.mass_balance_error();
        assert!(err < 2e-2, "mass balance error with cavities {err:e}");
    }

    /// Checks the severe demo case is flagged as outside the trusted cavity range, and a gentle one is not.
    #[test]
    fn cavity_reliability_flag() {
        let severe = simulate(&Params { q0: 3.0, n: 100, t_end: 6.0, ..Params::default() }).unwrap();
        assert!(severe.max_cavity_fraction() > DVCM_GUIDE_FRACTION);
        assert!(!severe.cavity_is_reliable());
        let calm = simulate(&gentle()).unwrap();
        assert!(calm.cavity_is_reliable());
    }

    /// Checks the simple-Reynolds friction shortcut and the live-Reynolds model agree in strongly turbulent flow.
    #[test]
    fn constant_and_quasi_steady_friction_agree_when_turbulent() {
        let base = Params { q0: 0.6, t_end: 20.0, ..Params::default() };
        let c = simulate(&Params { friction: FrictionModel::Constant, ..base.clone() }).unwrap();
        let q = simulate(&Params { friction: FrictionModel::QuasiSteady, ..base }).unwrap();
        let pc = c.h_valve.iter().cloned().fold(f64::MIN, f64::max);
        let pq = q.h_valve.iter().cloned().fold(f64::MIN, f64::max);
        assert!((pc - pq).abs() < 0.5, "constant {pc:.3}, quasi-steady {pq:.3}");
    }

    /// Checks a very slow laminar flow (Re below 2000) runs and stays finite.
    #[test]
    fn laminar_flow_runs() {
        let p = Params {
            q0: 0.0005,
            closure: Closure::Linear { t_close: 3.0 },
            t_end: 10.0,
            ..Params::default()
        };
        let res = simulate(&p).unwrap();
        assert!(res.h_valve.iter().all(|h| h.is_finite()));
        assert!(res.friction_factor > 0.05); // 64 / Re is large at low Re
    }

    /// Checks thick-wall and thin-wall wave speeds agree for thin pipes and differ for thick ones.
    #[test]
    fn thick_wall_formulas() {
        let thin = Params { wall: 0.001, ..Params::default() }; // D/e = 1000
        let a_thin = thin.wave_speed();
        let a_thick = Params { thick_wall: true, ..thin.clone() }.wave_speed();
        assert!(((a_thick - a_thin) / a_thin).abs() < 0.003);

        let thick = Params { wall: 0.1, thick_wall: true, ..Params::default() }; // D/e = 10
        assert!(thick.validate().is_ok());
        assert!(Params { wall: 0.1, ..Params::default() }.validate().is_err());
        let a_thin_formula = wave_speed(
            thick.bulk,
            thick.rho,
            thick.diameter,
            thick.wall,
            thick.young,
            thick.anchoring.c1(thick.poisson),
        );
        let diff = ((thick.wave_speed() - a_thin_formula) / a_thin_formula).abs();
        assert!(diff > 0.003 && diff < 0.05, "difference {diff}");
    }

    /// Checks the reported end time is at most one step longer than requested.
    #[test]
    fn actual_end_time_is_reported() {
        let res = simulate(&Params { t_end: 1.0, ..Params::default() }).unwrap();
        let t = res.t_end_actual();
        assert!(t >= 1.0 && t < 1.0 + 1.0001 * res.dt, "t = {t}, dt = {}", res.dt);
    }
}