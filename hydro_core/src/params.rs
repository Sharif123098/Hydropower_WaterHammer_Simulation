//! params: everything you give the solver (inputs, model options, valve closing laws) and the checks on them.

use crate::physics::{wave_speed, Anchoring, FrictionModel, G};
use std::f64::consts::PI;
use std::fmt;

/// Safety limit: refuse runs with more time steps than this (keeps memory sane).
pub const MAX_STEPS: usize = 2_000_000;

/// Safety limit: refuse runs with more pipe reaches than this.
pub const MAX_REACHES: usize = 100_000;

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

// ---------------------------------------------------------------- model options

/// Which model keeps the head from falling below vapour pressure.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum CavityModel {
    /// No limit at all: head can fall below vapour pressure (physically impossible, for comparison only).
    None,
    /// Discrete Vapour Cavity Model: head is pinned at vapour pressure while a cavity exists (peaks can jump with grid and psi).
    Dvcm,
    /// Discrete Gas Cavity Model: a tiny amount of free gas (void fraction at the steady pressure) sits at every node; needs psi = 1.0.
    Dgcm { void_fraction: f64 },
}

/// Extra friction that depends on how fast the flow is changing (added on top of the quasi-steady friction).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum UnsteadyFriction {
    /// Off: quasi-steady friction only.
    Off,
    /// Brunone-Vitkovsky model with your own coefficient k (about 0.01 to 0.05; calibrate it on measurements).
    Brunone { k: f64 },
    /// Brunone-Vitkovsky with k worked out from the steady Reynolds number (Vardy-Brown); known to under-damp some rigs.
    VardyBrown,
}



/// A simple turbine at the downstream end: gives the generator speed rise after load rejection (preliminary model).
/// It uses the same orifice flow law as the valve (flow does not depend on speed) and a constant efficiency.
#[derive(Debug, Clone, PartialEq)]
pub struct Turbine {
    pub efficiency: f64,          // hydraulic to shaft efficiency, 0 to 1
    pub inertia: f64,             // moment of inertia of turbine + generator, kg m2
    pub rated_rpm: f64,           // speed before the event, rpm
    pub load_rejection_time: f64, // time when the generator load drops to zero, s (0 = at the start)
}

// ---------------------------------------------------------------- inputs / outputs

/// Everything you can set for a run. Use `Params::default()` and change what you need.
#[derive(Debug, Clone)]
pub struct Params {
    pub length: f64,              // L, pipe length, m
    pub diameter: f64,            // D, inside diameter, m
    pub wall: f64,                // e, wall thickness, m
    pub young: f64,               // pipe Young's modulus (stiffness of the material), Pa
    pub poisson: f64,             // pipe Poisson ratio (steel ~0.3)
    pub anchoring: Anchoring,     // how the pipe is supported
    pub bulk: f64,                // water bulk modulus, Pa
    pub rho: f64,                 // water density, kg/m3
    pub kinematic_viscosity: f64, // water, m2/s (1e-6 at about 20 C)
    pub roughness: f64,           // wall roughness eps, m
    pub h_reservoir: f64,         // reservoir level above the valve, m
    pub inlet_elevation: f64,     // pipe inlet height above the valve, m (0 = flat pipe)
    pub tailwater: f64,           // water level downstream of the valve above the valve datum, m
    pub q0: f64,                  // steady flow before the event, m3/s
    pub n: usize,                 // number of reaches (pipe pieces), at least 2
    pub t_end: f64,               // simulated time, s
    pub closure: Closure,         // how the valve (or turbine gate) closes
    pub friction: FrictionModel,  // which friction law to use (None only for the Joukowsky check)
    pub unsteady: UnsteadyFriction, // extra friction from fast flow changes
    pub thick_wall: bool,         // true = use thick-wall wave speed formulas (needed when D/e < 25)
    pub wave_speed_override: Option<f64>, // set this to use a measured wave speed (m/s) instead of the formula
    pub cavity: CavityModel,      // how low pressure / column separation is handled
    pub psi: f64,                 // time weighting for the cavity models, 0.5 to 1.0 (DGCM needs exactly 1.0)
    pub p_atm: f64,               // atmospheric pressure, Pa
    pub p_vapour: f64,            // vapour pressure of water, Pa (2340 at 20 C)
    pub turbine: Option<Turbine>, // optional turbine for generator speed rise after load rejection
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
            unsteady: UnsteadyFriction::Off,
            thick_wall: false,
            wave_speed_override: None,
            cavity: CavityModel::Dgcm { void_fraction: 1.0e-6 },
            psi: 1.0,
            p_atm: 101_325.0,
            p_vapour: 2_340.0,
            turbine: None,
        }
    }
}

impl Params {
    /// Wave speed (m/s): your measured value if you gave one, otherwise worked out from the pipe.
    pub fn wave_speed(&self) -> f64 {
        if let Some(a) = self.wave_speed_override {
            return a;
        }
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
        if let Some(a) = self.wave_speed_override {
            check_positive("wave_speed_override", a)?;
        }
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
        if let CavityModel::Dgcm { void_fraction } = self.cavity {
            if !void_fraction.is_finite() || void_fraction <= 0.0 || void_fraction > 0.01 {
                return Err(ParamError::Invalid { field: "cavity.void_fraction", reason: "must be in (0, 0.01]" });
            }
            if self.psi != 1.0 {
                return Err(ParamError::Invalid { field: "psi", reason: "the gas cavity model (DGCM) is unstable unless psi = 1.0" });
            }
        }
        if let UnsteadyFriction::Brunone { k } = self.unsteady {
            if !k.is_finite() || !(0.0..=0.5).contains(&k) {
                return Err(ParamError::Invalid { field: "unsteady.k", reason: "must be in [0, 0.5]" });
            }
        }
        if let Some(t) = &self.turbine {
            check_positive("turbine.inertia", t.inertia)?;
            check_positive("turbine.rated_rpm", t.rated_rpm)?;
            if !t.efficiency.is_finite() || t.efficiency <= 0.0 || t.efficiency > 1.0 {
                return Err(ParamError::Invalid { field: "turbine.efficiency", reason: "must be in (0, 1]" });
            }
            if !t.load_rejection_time.is_finite() || t.load_rejection_time < 0.0 {
                return Err(ParamError::Invalid { field: "turbine.load_rejection_time", reason: "must be finite and not negative" });
            }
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