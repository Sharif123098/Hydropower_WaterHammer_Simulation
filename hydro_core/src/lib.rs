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
//!   * vapour / gas cavities: DVCM (vapour) or DGCM (a little free gas at every node), so head never goes below vapour pressure
//!   * optional unsteady friction (Brunone-Vitkovsky) and an optional simple turbine for generator speed rise
//!
//! What is NOT modelled (be honest in reports!):
//!   * real turbine characteristics (hill charts) and governor logic, surge tanks, branches,
//!     minor losses, dissolved gas release, pipe viscoelasticity, reverse flow through the valve.
//!
//! Cavity warning: cavity models are only trusted while the biggest cavity stays below about 10% of one
//! reach volume. Check `Results::cavity_is_reliable()` before believing any cavity-collapse peak.
//! Nothing here has been validated against measured column-separation data yet.

#![allow(clippy::needless_range_loop)]

// The code is split by job. Everything public is re-exported below, so users still write `use hydro_core::{...}`.
mod params; // what you give the solver: inputs, options, closing laws, input checks
mod physics; // pure formulas: wave speed, friction, Joukowsky, wall stress
mod solver; // the Method of Characteristics solver and the results it returns
#[cfg(test)]
mod tests; // all unit tests

pub use params::*;
pub use physics::*;
pub use solver::*;