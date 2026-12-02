//! tests: unit tests for the formulas, the solver, the cavity models, unsteady friction and the turbine.

use super::*;

/// Strong case (v = 3.8 m/s, no friction) that is expected to cavitate after the first 2L/a.
fn strong() -> Params {
    Params { friction: FrictionModel::None, ..Params::default() }
}

/// Gentle case (v = 0.76 m/s, no friction) whose pressure never drops to vapour, so the clean textbook checks apply.
fn gentle() -> Params {
    Params { friction: FrictionModel::None, q0: 0.6, ..Params::default() }
}

/// Steel test rig from Kubrak et al. (Water 2022, 14, 3107), system 7: 48.1 m, D = 53 mm, a = 1195 m/s, V0 about 0.42 m/s.
/// Wall thickness, roughness, static head and closing time are NOT given there, so they are assumed here.
fn steel_rig(unsteady: UnsteadyFriction) -> Params {
    Params {
        length: 48.1,
        diameter: 0.053,
        wall: 0.0011,
        wave_speed_override: Some(1195.0),
        q0: 9.167e-4,
        h_reservoir: 60.0,
        n: 48,
        t_end: 2.0,
        closure: Closure::Power { t_close: 0.06, exponent: 2.0 },
        cavity: CavityModel::None,
        unsteady,
        ..Params::default()
    }
}

/// Pressure peaks above the static head h0 (amplitudes), found as local maxima more than 1 m above h0.
fn amplitude_peaks(h: &[f64], h0: f64) -> Vec<f64> {
    let mut out = Vec::new();
    for i in 1..h.len() - 1 {
        if h[i] > h[i - 1] && h[i] >= h[i + 1] && h[i] > h0 + 1.0 {
            out.push(h[i] - h0);
        }
    }
    out
}

/// Log decrement between peak 0 and peak n: ln(p0 / pn) / n.
fn decrement(p: &[f64], n: usize) -> f64 {
    (p[0] / p[n]).ln() / n as f64
}

/// Highest head at the valve over the whole run.
fn valve_peak(r: &Results) -> f64 {
    r.h_valve.iter().cloned().fold(f64::MIN, f64::max)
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

/// Checks a measured wave speed replaces the formula, and a bad one is refused.
#[test]
fn wave_speed_override_is_used() {
    let p = Params { wave_speed_override: Some(1195.0), ..Params::default() };
    assert_eq!(p.wave_speed(), 1195.0);
    let res = simulate(&p).unwrap();
    assert_eq!(res.a, 1195.0);
    assert!(Params { wave_speed_override: Some(-1.0), ..Params::default() }.validate().is_err());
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
    assert!(simulate(&Params { unsteady: UnsteadyFriction::Brunone { k: -0.1 }, ..Params::default() }).is_err());
    let bad_turbine = Turbine { efficiency: 1.5, inertia: 1.0e5, rated_rpm: 300.0, load_rejection_time: 0.0 };
    assert!(simulate(&Params { turbine: Some(bad_turbine), ..Params::default() }).is_err());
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

/// Checks the closing laws give the right opening values.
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

/// Checks pressure can never fall below vapour pressure with either cavity model, but does without one.
#[test]
fn cavity_models_limit_the_low_pressure() {
    for model in [CavityModel::Dvcm, CavityModel::Dgcm { void_fraction: 1.0e-6 }] {
        let psi = if model == CavityModel::Dvcm { 0.5 } else { 1.0 };
        let p = Params { cavity: model, psi, ..strong() };
        let hv = p.vapour_head_gauge(); // valve is at z = 0
        let res = simulate(&p).unwrap();
        let min = res.h_valve.iter().cloned().fold(f64::MAX, f64::min);
        assert!(min >= hv - 1e-6, "{model:?}: min {min} vs vapour {hv}");
        assert!(res.had_cavitation(), "{model:?}");
        assert!(res.cavity_max[p.n] > 0.0, "{model:?}");
    }
    // Same case with no cavity model: the old, impossible, very negative head.
    let p = Params { cavity: CavityModel::None, ..strong() };
    let hv = p.vapour_head_gauge();
    let off = simulate(&p).unwrap();
    let min_off = off.h_valve.iter().cloned().fold(f64::MAX, f64::min);
    assert!(min_off < hv - 100.0, "min without model {min_off}");
}

/// Checks the DGCM refuses any psi except 1.0 and rejects silly void fractions.
#[test]
fn dgcm_input_rules() {
    let dgcm = CavityModel::Dgcm { void_fraction: 1.0e-6 };
    assert!(Params { cavity: dgcm, psi: 0.5, ..Params::default() }.validate().is_err());
    assert!(Params { cavity: dgcm, psi: 1.0, ..Params::default() }.validate().is_ok());
    assert!(Params { cavity: CavityModel::Dvcm, psi: 0.5, ..Params::default() }.validate().is_ok());
    assert!(Params { cavity: CavityModel::Dgcm { void_fraction: -1.0 }, ..Params::default() }.validate().is_err());
    assert!(Params { cavity: CavityModel::Dgcm { void_fraction: 0.5 }, ..Params::default() }.validate().is_err());
}

/// Checks the gas pockets do not disturb a case where no cavitation happens.
#[test]
fn dgcm_is_invisible_without_cavitation() {
    let with = simulate(&gentle()).unwrap();
    let without = simulate(&Params { cavity: CavityModel::None, ..gentle() }).unwrap();
    assert!((valve_peak(&with) - valve_peak(&without)).abs() < 0.1);
    let min_with = with.h_valve.iter().cloned().fold(f64::MAX, f64::min);
    let min_without = without.h_valve.iter().cloned().fold(f64::MAX, f64::min);
    assert!((min_with - min_without).abs() < 1.0);
}

/// Checks the severe-case DGCM peak barely changes with grid or gas content, while DVCM jumps around.
#[test]
fn dgcm_is_robust_but_dvcm_is_not() {
    let severe = Params { q0: 3.0, t_end: 20.0, ..Params::default() };

    let mut dgcm_peaks = Vec::new();
    for &n in &[50usize, 100, 200] {
        dgcm_peaks.push(valve_peak(&simulate(&Params { n, ..severe.clone() }).unwrap()));
    }
    for &al in &[1.0e-7, 1.0e-6, 1.0e-5] {
        let p = Params { n: 100, cavity: CavityModel::Dgcm { void_fraction: al }, ..severe.clone() };
        dgcm_peaks.push(valve_peak(&simulate(&p).unwrap()));
    }
    let max = dgcm_peaks.iter().cloned().fold(f64::MIN, f64::max);
    let min = dgcm_peaks.iter().cloned().fold(f64::MAX, f64::min);
    assert!((max - min) / (0.5 * (max + min)) < 0.08, "DGCM peaks {dgcm_peaks:?}");

    let mut dvcm_peaks = Vec::new();
    for &n in &[50usize, 100] {
        let p = Params { n, cavity: CavityModel::Dvcm, psi: 0.5, ..severe.clone() };
        dvcm_peaks.push(valve_peak(&simulate(&p).unwrap()));
    }
    let spread = (dvcm_peaks[1] - dvcm_peaks[0]).abs() / (0.5 * (dvcm_peaks[0] + dvcm_peaks[1]));
    assert!(spread > 0.15, "DVCM peaks {dvcm_peaks:?}");
}

/// Checks the cavity-aware mass balance closes (loosely) when gas or vapour volumes grow.
#[test]
fn mass_balance_with_cavities() {
    let p = Params { q0: 3.0, n: 100, t_end: 6.0, ..Params::default() };
    let res = simulate(&p).unwrap();
    assert!(res.had_cavitation() && res.cavity_final_total > 0.0);
    let err = res.mass_balance_error();
    assert!(err < 1e-2, "mass balance error with cavities {err:e}");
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

/// Checks the answer converges at first order as the grid gets finer (no cavity model, to isolate the grid effect).
#[test]
fn grid_convergence_is_first_order() {
    let mut p = Params {
        friction: FrictionModel::QuasiSteady,
        cavity: CavityModel::None,
        q0: 0.6,
        ..Params::default()
    };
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

/// Checks a pipe that is never disturbed stays exactly steady (with slope, friction, tailwater and unsteady friction on).
#[test]
fn steady_state_is_preserved() {
    let p = Params {
        inlet_elevation: 30.0,
        tailwater: 5.0,
        unsteady: UnsteadyFriction::Brunone { k: 0.042 },
        closure: Closure::Table(vec![(0.0, 1.0), (1000.0, 1.0)]),
        t_end: 3.0,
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

/// Checks the simple-Reynolds friction shortcut and the live-Reynolds model agree in strongly turbulent flow.
#[test]
fn constant_and_quasi_steady_friction_agree_when_turbulent() {
    let base = Params { q0: 0.6, t_end: 20.0, ..Params::default() };
    let c = simulate(&Params { friction: FrictionModel::Constant, ..base.clone() }).unwrap();
    let q = simulate(&Params { friction: FrictionModel::QuasiSteady, ..base }).unwrap();
    let pc = valve_peak(&c);
    let pq = valve_peak(&q);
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

/// Checks the Vardy-Brown coefficient at two Reynolds numbers.
#[test]
fn vardy_brown_values() {
    assert!((vardy_brown_k(22022.0) - 0.0125).abs() < 0.0005);
    assert!((vardy_brown_k(1000.0) - 0.0345).abs() < 0.0005);
}

/// Checks unsteady friction with k = 0 gives exactly the same answer as leaving it off.
#[test]
fn unsteady_friction_k_zero_is_off() {
    let off = simulate(&steel_rig(UnsteadyFriction::Off)).unwrap();
    let zero = simulate(&steel_rig(UnsteadyFriction::Brunone { k: 0.0 })).unwrap();
    assert_eq!(off.h_valve, zero.h_valve);
}

/// Checks unsteady friction damps the steel-rig waves much more than quasi-steady friction, with the damping
/// rate near the 0.087 that Kubrak et al. measured (their k = 0.042 was calibrated on that rig, so this checks
/// the implementation behaves like theirs, not that k is predictive).
#[test]
fn unsteady_friction_matches_published_damping() {
    let h0 = 60.0;
    let q = simulate(&steel_rig(UnsteadyFriction::Off)).unwrap();
    let v = simulate(&steel_rig(UnsteadyFriction::VardyBrown)).unwrap();
    let u = simulate(&steel_rig(UnsteadyFriction::Brunone { k: 0.042 })).unwrap();
    let dq = decrement(&litude_peaks(&q.h_valve, h0), 10);
    let dv = decrement(&litude_peaks(&v.h_valve, h0), 10);
    let du = decrement(&litude_peaks(&u.h_valve, h0), 10);
    assert!(dq < 0.01, "quasi-steady {dq}");
    assert!(du > 0.07 && du < 0.10, "k = 0.042: {du}");
    assert!(dq < dv && dv < du, "quasi {dq}, Vardy-Brown {dv}, calibrated {du}");
}

/// Checks the simulated first pressure rise on the steel rig is within 8% of the published measurement (48.28 m).
#[test]
fn steel_rig_first_peak_close_to_published() {
    let r = simulate(&steel_rig(UnsteadyFriction::Off)).unwrap();
    let first = amplitude_peaks(&r.h_valve, 60.0)[0];
    assert!(((first - 48.28) / 48.28).abs() < 0.08, "first peak {first:.2} m vs 48.28 m measured");
}

/// A turbine used by the next three tests (illustrative numbers).
fn test_turbine(load_rejection_time: f64) -> Turbine {
    Turbine { efficiency: 0.9, inertia: 2.0e5, rated_rpm: 300.0, load_rejection_time }
}

/// Checks speed rise with the gate left open matches the exact energy balance (power surplus / inertia).
#[test]
fn turbine_speed_rise_matches_energy_balance() {
    let p = Params {
        turbine: Some(test_turbine(0.0)),
        closure: Closure::Table(vec![(0.0, 1.0), (1000.0, 1.0)]),
        t_end: 5.0,
        ..Params::default()
    };
    let res = simulate(&p).unwrap();
    let p0 = p.rho * G * 0.9 * p.q0 * (res.h_initial[p.n] - p.tailwater);
    let w0 = 300.0 * 2.0 * std::f64::consts::PI / 60.0;
    let expected = (1.0 + 2.0 * p0 * res.t_end_actual() / (2.0e5 * w0 * w0)).sqrt();
    let got = *res.speed_ratio.last().unwrap();
    assert!((got - expected).abs() < 1e-6, "speed ratio {got} vs {expected}");
    assert_eq!(res.speed_ratio.len(), res.time.len());
}

/// Checks speed stays at rated speed when the load is never rejected.
#[test]
fn turbine_speed_is_steady_while_loaded() {
    let p = Params {
        turbine: Some(test_turbine(1.0e9)),
        closure: Closure::Table(vec![(0.0, 1.0), (1000.0, 1.0)]),
        t_end: 5.0,
        ..Params::default()
    };
    let res = simulate(&p).unwrap();
    assert!(res.speed_ratio.iter().all(|s| (s - 1.0).abs() < 1e-9));
}

/// Checks a faster gate closure after load rejection gives a smaller speed rise.
#[test]
fn faster_gate_closure_limits_speed_rise() {
    let make = |t_close: f64| Params {
        q0: 0.6,
        turbine: Some(test_turbine(0.0)),
        closure: Closure::Linear { t_close },
        t_end: 30.0,
        ..Params::default()
    };
    let fast = simulate(&make(3.0)).unwrap().max_speed_rise();
    let slow = simulate(&make(12.0)).unwrap().max_speed_rise();
    assert!(fast > 0.0 && fast < slow, "fast {fast}, slow {slow}");
}

/// Checks the reported end time is at most one step longer than requested.
#[test]
fn actual_end_time_is_reported() {
    let res = simulate(&Params { t_end: 1.0, ..Params::default() }).unwrap();
    let t = res.t_end_actual();
    assert!(t >= 1.0 && t < 1.0 + 1.0001 * res.dt, "t = {t}, dt = {}", res.dt);
}

/// Checks pressure and wall-stress helpers on a simple number.
#[test]
fn hoop_stress_basic() {
    // 5 MPa in a 1 m pipe with 20 mm wall -> 125 MPa
    assert!((hoop_stress_pa(5.0e6, 1.0, 0.02) - 125.0e6).abs() < 1.0);
}

/// Checks spacetime frames have valid dimensions, bounded frame count, and match initial/final heads.
#[test]
fn spacetime_frames_match_results() {
    let p = Params { q0: 0.6, n: 40, t_end: 5.0, ..Params::default() };
    let full = simulate_with_frames(&p, 60).unwrap();
    let nodes = p.n + 1;
    let nf = full.frames.num_frames;

    assert!(nf >= 2 && nf <= 60, "num_frames = {nf}");
    assert_eq!(full.frames.num_nodes, nodes);
    assert_eq!(full.frames.frame_times.len(), nf);
    assert_eq!(full.frames.h.len(), nf * nodes);
    assert_eq!(full.frames.q.len(), nf * nodes);
    assert_eq!(full.frames.cavity.len(), nf * nodes);

    // Frame 0 matches h_initial; last frame matches h_final and t_end_actual.
    assert_eq!(full.frames.frame_times[0], 0.0);
    assert!((full.frames.frame_times[nf - 1] - full.results.t_end_actual() as f32).abs() < 1e-4);
    for i in 0..nodes {
        assert!((full.frames.h[i] - full.results.h_initial[i] as f32).abs() < 1e-4);
        let last_idx = (nf - 1) * nodes + i;
        assert!((full.frames.h[last_idx] - full.results.h_final[i] as f32).abs() < 1e-4);
    }
}

/// Checks requesting more frames than MOC steps records every single time step cleanly.
#[test]
fn spacetime_frames_when_steps_fewer_than_max() {
    let p = Params { n: 10, t_end: 0.05, ..Params::default() };
    let full = simulate_with_frames(&p, 500).unwrap();
    assert_eq!(full.frames.num_frames, full.results.time.len());
}

/// Checks `simulate` and `simulate_with_frames` produce identical `Results`.
#[test]
fn simulate_and_simulate_with_frames_agree() {
    let p = Params::default();
    let plain = simulate(&p).unwrap();
    let full = simulate_with_frames(&p, 120).unwrap();
    assert_eq!(plain.h_valve, full.results.h_valve);
    assert_eq!(plain.q_valve, full.results.q_valve);
    assert_eq!(plain.h_final, full.results.h_final);
    assert_eq!(plain.cavity_final_total, full.results.cavity_final_total);
}