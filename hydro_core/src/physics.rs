//! physics: pure formulas with no solver state (wave speed, friction, Joukowsky, wall stress).

/// Gravity, m/s2.
pub const G: f64 = 9.81;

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


/// Brunone coefficient k from the Vardy-Brown shear decay coefficient at a given Reynolds number.
pub fn vardy_brown_k(re: f64) -> f64 {
    let c_star = if re < 2000.0 { 0.00476 } else { 7.41 / re.powf((14.3 / re.powf(0.05)).log10()) };
    c_star.sqrt() / 2.0
}