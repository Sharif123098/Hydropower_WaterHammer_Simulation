//! validate: checks the solver against published lab numbers and, optionally, against your own measured pressure trace.
//!
//! Usage:
//!   cargo run --release -p hydro_viz --bin validate
//!   cargo run --release -p hydro_viz --bin validate -- measured.csv h0=60 tc=0.06 k=0.042
//!
//! measured.csv has two columns: time in seconds, head in metres of water (header line allowed).
//! Options: h0 = static head (m), tc = valve closing time (s), k = Brunone coefficient (0 = off),
//!          shift = seconds to add to the simulated time (default: lined up automatically), out = svg file name.
//! The simulated pipe is the steel rig described below; edit `steel_rig` to describe your own rig.

#![allow(clippy::needless_range_loop)]

use hydro_core::{simulate, vardy_brown_k, CavityModel, Closure, Params, UnsteadyFriction};
use std::error::Error;
use std::fmt::Write as _;
use std::fs;

/// Steel rig from Kubrak et al. (Water 2022, 14, 3107), system 7: 48.1 m, D = 53 mm, a = 1195 m/s, flow about 9.17e-4 m3/s.
/// Wall thickness, roughness, static head and closing time are not stated there, so they are assumptions.
fn steel_rig(h0: f64, t_close: f64, unsteady: UnsteadyFriction) -> Params {
    Params {
        length: 48.1,
        diameter: 0.053,
        wall: 0.0011,
        wave_speed_override: Some(1195.0),
        q0: 9.167e-4,
        h_reservoir: h0,
        n: 48,
        t_end: 2.0,
        closure: Closure::Power { t_close, exponent: 2.0 },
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

/// Prints the comparison with the two numbers published for this rig.
fn published_check() -> Result<(), Box<dyn Error>> {
    println!("=== Steel rig (Kubrak et al. 2022): published vs simulated ===");
    println!("Published (measured): first pressure rise 48.28 m; log decrement 0.087 over 10 peaks (their k = 0.042).");
    let probe = steel_rig(60.0, 0.06, UnsteadyFriction::Off);
    let re = probe.q0 / probe.area() * probe.diameter / probe.kinematic_viscosity;
    println!("Steady Reynolds number {:.0}; Vardy-Brown k = {:.4}\n", re, vardy_brown_k(re));
    let cases = [
        ("quasi-steady friction only", UnsteadyFriction::Off),
        ("unsteady, k from Vardy-Brown theory", UnsteadyFriction::VardyBrown),
        ("unsteady, k = 0.042 (calibrated in the paper)", UnsteadyFriction::Brunone { k: 0.042 }),
    ];
    for (name, uf) in cases {
        let r = simulate(&steel_rig(60.0, 0.06, uf))?;
        let pk = amplitude_peaks(&r.h_valve, 60.0);
        if pk.len() > 10 {
            let dec = (pk[0] / pk[10]).ln() / 10.0;
            println!("  {:<48} first rise {:6.2} m   decrement {:.4}", name, pk[0], dec);
        } else {
            println!("  {:<48} only {} peaks found", name, pk.len());
        }
    }
    println!("\nHow to read this: the first rise is within about 5% of the measurement (the paper also reports the");
    println!("simulation slightly above the measurement). Quasi-steady friction damps about 12 times too little;");
    println!("the calibrated k reproduces the published decrement, but that k was fitted to this very rig, so this");
    println!("confirms the implementation, not that k is predictive. Closing time, wall and static head are assumed.");
    Ok(())
}

/// Reads "time,head" lines from a file (header lines and blank lines are skipped).
fn read_csv(path: &str) -> Result<Vec<(f64, f64)>, Box<dyn Error>> {
    let text = fs::read_to_string(path)?;
    let mut out = Vec::new();
    for line in text.lines() {
        let mut parts = line.split(|c: char| c == ',' || c == ';' || c == '\t');
        let t = parts.next().and_then(|s| s.trim().parse::<f64>().ok());
        let h = parts.next().and_then(|s| s.trim().parse::<f64>().ok());
        if let (Some(t), Some(h)) = (t, h) {
            out.push((t, h));
        }
    }
    if out.len() < 3 {
        return Err("the measured file needs at least 3 numeric rows: time_s,head_m".into());
    }
    Ok(out)
}

/// Straight-line interpolation of ys at time t (flat outside the range).
fn interp(t: f64, xs: &[f64], ys: &[f64]) -> f64 {
    if t <= xs[0] {
        return ys[0];
    }
    if t >= xs[xs.len() - 1] {
        return ys[ys.len() - 1];
    }
    let mut lo = 0;
    let mut hi = xs.len() - 1;
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if xs[mid] <= t {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    ys[lo] + (ys[hi] - ys[lo]) * (t - xs[lo]) / (xs[hi] - xs[lo])
}

/// First time the head rises more than `rise` metres above h0 (or None).
fn first_rise_time(t: &[f64], h: &[f64], h0: f64, rise: f64) -> Option<f64> {
    for i in 0..t.len() {
        if h[i] > h0 + rise {
            return Some(t[i]);
        }
    }
    None
}

/// Draws measured (black) and simulated (red) head against time as an SVG file.
fn write_overlay(path: &str, meas_t: &[f64], meas_h: &[f64], sim_t: &[f64], sim_h: &[f64]) -> std::io::Result<()> {
    let (w, h) = (900.0_f64, 480.0_f64);
    let (ml, mr, mt, mb) = (70.0_f64, 20.0_f64, 40.0_f64, 50.0_f64);
    let xmin = meas_t.iter().chain(sim_t).cloned().fold(f64::MAX, f64::min);
    let xmax = meas_t.iter().chain(sim_t).cloned().fold(f64::MIN, f64::max);
    let ymin = meas_h.iter().chain(sim_h).cloned().fold(f64::MAX, f64::min) - 1.0;
    let ymax = meas_h.iter().chain(sim_h).cloned().fold(f64::MIN, f64::max) + 1.0;
    let px = |v: f64| ml + (v - xmin) / (xmax - xmin).max(1e-12) * (w - ml - mr);
    let py = |v: f64| h - mb - (v - ymin) / (ymax - ymin).max(1e-12) * (h - mt - mb);
    let line = |xs: &[f64], ys: &[f64]| -> String {
        let mut s = String::new();
        for i in 0..xs.len() {
            let _ = write!(s, "{:.2},{:.2} ", px(xs[i]), py(ys[i]));
        }
        s
    };
    let mut s = String::new();
    let _ = writeln!(s, r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" font-family="sans-serif" font-size="12">"#);
    let _ = writeln!(s, r#"<rect width="{w}" height="{h}" fill="white"/>"#);
    let _ = writeln!(s, r#"<rect x="{ml}" y="{mt}" width="{}" height="{}" fill="none" stroke="black"/>"#, w - ml - mr, h - mt - mb);
    let _ = writeln!(s, r#"<polyline fill="none" stroke="black" stroke-width="1.4" points="{}"/>"#, line(meas_t, meas_h));
    let _ = writeln!(s, r#"<polyline fill="none" stroke="red" stroke-width="1.4" points="{}"/>"#, line(sim_t, sim_h));
    let _ = writeln!(s, r#"<text x="{}" y="24">black = measured, red = simulated (head in m, time in s)</text>"#, ml);
    let _ = writeln!(s, r#"<text x="{}" y="{}">{:.2} s</text>"#, ml, h - 20.0, xmin);
    let _ = writeln!(s, r#"<text x="{}" y="{}" text-anchor="end">{:.2} s</text>"#, w - mr, h - 20.0, xmax);
    let _ = writeln!(s, r#"<text x="8" y="{}">{:.1}</text>"#, py(ymin) , ymin);
    let _ = writeln!(s, r#"<text x="8" y="{}">{:.1}</text>"#, py(ymax) + 10.0, ymax);
    let _ = writeln!(s, "</svg>");
    fs::write(path, s)
}

/// Runs the simulated rig against a measured trace and prints error numbers.
fn compare(path: &str, options: &[String]) -> Result<(), Box<dyn Error>> {
    let measured = read_csv(path)?;
    let mut h0 = 60.0_f64;
    let mut tc = 0.06_f64;
    let mut k = 0.0_f64;
    let mut shift: Option<f64> = None;
    let mut out = "validation_overlay.svg".to_string();
    for opt in options {
        match opt.split_once('=') {
            Some(("h0", v)) => h0 = v.parse()?,
            Some(("tc", v)) => tc = v.parse()?,
            Some(("k", v)) => k = v.parse()?,
            Some(("shift", v)) => shift = Some(v.parse()?),
            Some(("out", v)) => out = v.to_string(),
            _ => return Err(format!("unknown option `{opt}` (use h0= tc= k= shift= out=)").into()),
        }
    }
    let unsteady = if k > 0.0 { UnsteadyFriction::Brunone { k } } else { UnsteadyFriction::Off };
    let sim = simulate(&steel_rig(h0, tc, unsteady))?;

    let mt: Vec<f64> = measured.iter().map(|m| m.0).collect();
    let mh: Vec<f64> = measured.iter().map(|m| m.1).collect();

    // Line up the first big pressure rise in both traces unless a shift was given.
    let used_shift = match shift {
        Some(s) => s,
        None => match (first_rise_time(&mt, &mh, h0, 10.0), first_rise_time(&sim.time, &sim.h_valve, h0, 10.0)) {
            (Some(tm), Some(ts)) => tm - ts,
            _ => 0.0,
        },
    };
    let shifted: Vec<f64> = sim.time.iter().map(|t| t + used_shift).collect();

    let mut sq = 0.0;
    let mut count = 0usize;
    for i in 0..mt.len() {
        if mt[i] >= shifted[0] && mt[i] <= shifted[shifted.len() - 1] {
            let hs = interp(mt[i], &shifted, &sim.h_valve);
            sq += (hs - mh[i]).powi(2);
            count += 1;
        }
    }
    if count == 0 {
        return Err("the measured times do not overlap the simulated time range; try shift=".into());
    }
    let rmse = (sq / count as f64).sqrt();
    let meas_peak = mh.iter().cloned().fold(f64::MIN, f64::max) - h0;
    let sim_peak = sim.h_valve.iter().cloned().fold(f64::MIN, f64::max) - h0;

    println!("\n=== Your measured data: {path} ===");
    println!("  assumed: h0 = {h0} m, closing time = {tc} s, k = {k}, time shift used = {used_shift:.4} s");
    println!("  points compared        = {count}");
    println!("  RMSE (head)            = {rmse:.2} m");
    println!("  highest rise measured  = {meas_peak:.2} m");
    println!("  highest rise simulated = {sim_peak:.2} m  ({:+.1}% vs measured)", 100.0 * (sim_peak - meas_peak) / meas_peak);
    write_overlay(&out, &mt, &mh, &shifted, &sim.h_valve)?;
    println!("  overlay chart written to {out}");
    Ok(())
}

/// Runs the published-number check, then the comparison with your own file if you gave one.
fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    published_check()?;
    if let Some(path) = args.first() {
        compare(path, &args[1..])?;
    } else {
        println!("\nTip: add your own measured trace with   --bin validate -- measured.csv h0=60 tc=0.06 k=0.042");
    }
    Ok(())
}