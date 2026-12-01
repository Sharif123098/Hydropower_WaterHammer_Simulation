//! hydro_viz: runs three water hammer scenarios, prints a safety report,
//! and writes CSV files + SVG charts (open the .svg files in any browser).
//!
//! Usage:  cargo run --release -p hydro_viz -- [output_folder]

#![allow(clippy::needless_range_loop)]

use hydro_core::{hoop_stress_pa, joukowsky, michaud, simulate, Closure, Params, Results};
use std::error::Error;
use std::fmt::Write as _;
use std::fs;
use std::path::Path;

/// Demo steel limit: yield 250 MPa divided by a safety factor of 1.5 (preliminary check only).
const ALLOWABLE_STRESS_PA: f64 = 250.0e6 / 1.5;

/// One named case to simulate.
struct Scenario {
    name: &'static str,
    slug: &'static str,
    params: Params,
}

/// One line on a chart.
struct Series<'a> {
    name: &'a str,
    x: &'a [f64],
    y: &'a [f64],
}

/// Builds the three demo cases: wrong physics, right physics, and a safe slow closure.
fn scenarios() -> Vec<Scenario> {
    let base = Params { q0: 3.0, n: 100, t_end: 20.0, ..Params::default() };
    let t_slow = 5.0 * 2.0 * base.length / base.wave_speed();
    vec![
        Scenario {
            name: "A: instant closure, cavity model OFF (physically wrong)",
            slug: "a_instant_no_cavity_model",
            params: Params { cavitation: false, ..base.clone() },
        },
        Scenario {
            name: "B: instant closure, cavity model ON",
            slug: "b_instant_with_cavity_model",
            params: base.clone(),
        },
        Scenario {
            name: "C: linear closure over 5 x 2L/a, cavity model ON",
            slug: "c_slow_closure",
            params: Params { closure: Closure::Linear { t_close: t_slow }, ..base },
        },
    ]
}

/// Writes the valve time history of one run to a CSV file.
fn write_valve_csv(path: &Path, r: &Results) -> std::io::Result<()> {
    let mut s = String::from("time_s,h_valve_m,q_valve_m3s,q_reservoir_m3s,cavity_volume_valve_m3\n");
    for i in 0..r.time.len() {
        let _ = writeln!(
            s,
            "{:.6},{:.6},{:.6},{:.6},{:.9}",
            r.time[i], r.h_valve[i], r.q_valve[i], r.q_reservoir[i], r.cavity_valve[i]
        );
    }
    fs::write(path, s)
}

/// Writes the highest / lowest pressure along the pipe of one run to a CSV file.
fn write_envelope_csv(path: &Path, r: &Results) -> std::io::Result<()> {
    let pmax = r.pressure_head_max();
    let pmin = r.pressure_head_min();
    let mut s = String::from("x_m,elevation_m,h_max_m,h_min_m,pressure_head_max_m,pressure_head_min_m,cavity_max_m3\n");
    for i in 0..r.x.len() {
        let _ = writeln!(
            s,
            "{:.3},{:.3},{:.4},{:.4},{:.4},{:.4},{:.9}",
            r.x[i], r.z[i], r.h_max[i], r.h_min[i], pmax[i], pmin[i], r.cavity_max[i]
        );
    }
    fs::write(path, s)
}

/// Turns a number into a short axis label.
fn tick_label(v: f64) -> String {
    if v.abs() >= 100.0 {
        format!("{v:.0}")
    } else {
        format!("{v:.1}")
    }
}

/// Draws a simple line chart as an SVG file (no extra libraries needed).
fn write_svg(path: &Path, title: &str, x_label: &str, y_label: &str, series: &[Series]) -> std::io::Result<()> {
    const COLORS: [&str; 5] = ["#d62728", "#1f77b4", "#2ca02c", "#ff7f0e", "#9467bd"];
    let (w, h) = (900.0_f64, 520.0_f64);
    let (ml, mr, mt, mb) = (80.0_f64, 30.0_f64, 50.0_f64, 60.0_f64);

    let mut xmin = f64::MAX;
    let mut xmax = f64::MIN;
    let mut ymin = f64::MAX;
    let mut ymax = f64::MIN;
    for s in series {
        for &v in s.x {
            xmin = xmin.min(v);
            xmax = xmax.max(v);
        }
        for &v in s.y {
            ymin = ymin.min(v);
            ymax = ymax.max(v);
        }
    }
    if (xmax - xmin).abs() < 1e-12 {
        xmax = xmin + 1.0;
    }
    if (ymax - ymin).abs() < 1e-12 {
        ymax = ymin + 1.0;
    }
    let pad = 0.05 * (ymax - ymin);
    ymin -= pad;
    ymax += pad;

    let px = |v: f64| ml + (v - xmin) / (xmax - xmin) * (w - ml - mr);
    let py = |v: f64| h - mb - (v - ymin) / (ymax - ymin) * (h - mt - mb);

    let mut s = String::new();
    let _ = writeln!(s, r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" font-family="sans-serif" font-size="12">"#);
    let _ = writeln!(s, r#"<rect width="{w}" height="{h}" fill="white"/>"#);
    let _ = writeln!(s, r#"<text x="{}" y="28" font-size="16" text-anchor="middle">{title}</text>"#, w / 2.0);

    // Grid + tick labels.
    for k in 0..=5 {
        let fx = xmin + (xmax - xmin) * k as f64 / 5.0;
        let fy = ymin + (ymax - ymin) * k as f64 / 5.0;
        let _ = writeln!(s, r##"<line x1="{x}" y1="{t}" x2="{x}" y2="{b}" stroke="#e0e0e0"/>"##, x = px(fx), t = mt, b = h - mb);
        let _ = writeln!(s, r##"<line x1="{l}" y1="{y}" x2="{r}" y2="{y}" stroke="#e0e0e0"/>"##, l = ml, r = w - mr, y = py(fy));
        let _ = writeln!(s, r#"<text x="{}" y="{}" text-anchor="middle">{}</text>"#, px(fx), h - mb + 18.0, tick_label(fx));
        let _ = writeln!(s, r#"<text x="{}" y="{}" text-anchor="end">{}</text>"#, ml - 8.0, py(fy) + 4.0, tick_label(fy));
    }
    // Frame and axis titles.
    let _ = writeln!(s, r#"<rect x="{ml}" y="{mt}" width="{}" height="{}" fill="none" stroke="black"/>"#, w - ml - mr, h - mt - mb);
    let _ = writeln!(s, r#"<text x="{}" y="{}" text-anchor="middle">{x_label}</text>"#, (ml + w - mr) / 2.0, h - 15.0);
    let _ = writeln!(s, r#"<text x="20" y="{}" text-anchor="middle" transform="rotate(-90 20 {})">{y_label}</text>"#, h / 2.0, h / 2.0);

    // Lines + legend.
    for (idx, sr) in series.iter().enumerate() {
        let color = COLORS[idx % COLORS.len()];
        let mut pts = String::new();
        for i in 0..sr.x.len() {
            let _ = write!(pts, "{:.2},{:.2} ", px(sr.x[i]), py(sr.y[i]));
        }
        let _ = writeln!(s, r#"<polyline fill="none" stroke="{color}" stroke-width="1.6" points="{pts}"/>"#);
        let ly = mt + 18.0 + 18.0 * idx as f64;
        let _ = writeln!(s, r#"<line x1="{}" y1="{ly}" x2="{}" y2="{ly}" stroke="{color}" stroke-width="3"/>"#, ml + 10.0, ml + 34.0);
        let _ = writeln!(s, r#"<text x="{}" y="{}">{}</text>"#, ml + 40.0, ly + 4.0, sr.name);
    }
    let _ = writeln!(s, "</svg>");
    fs::write(path, s)
}

/// Prints the safety numbers of one run in plain words.
fn print_report(sc: &Scenario, r: &Results) {
    let p = &sc.params;
    let v0 = p.q0 / r.area;
    let peak_pa = r.peak_pressure_pa(p.rho);
    let stress = hoop_stress_pa(peak_pa, p.diameter, p.wall);
    let valve_max = r.h_valve.iter().cloned().fold(f64::MIN, f64::max);
    let valve_min = r.h_valve.iter().cloned().fold(f64::MAX, f64::min);

    println!("\n=== {} ===", sc.name);
    println!("  highest valve head      = {:8.1} m", valve_max);
    println!("  lowest valve head       = {:8.1} m", valve_min);
    println!("  highest pressure (pipe) = {:8.2} MPa (gauge)", peak_pa / 1.0e6);
    println!("  lowest pressure (pipe)  = {:8.2} MPa (gauge)", r.min_pressure_pa(p.rho) / 1.0e6);
    println!(
        "  prelim. hoop stress     = {:8.1} MPa  (allowed {:.1} MPa) -> {}",
        stress / 1.0e6,
        ALLOWABLE_STRESS_PA / 1.0e6,
        if stress <= ALLOWABLE_STRESS_PA { "OK" } else { "FAIL: pipe too weak for this event" }
    );
    match p.closure {
        Closure::Instant => println!("  Joukowsky rise (theory) = {:8.1} m  (first jump only)", joukowsky(r.a, v0)),
        Closure::Linear { t_close } => {
            println!("  Michaud estimate        = {:8.1} m  (rough, slow closures only)", michaud(p.length, v0, t_close))
        }
        _ => {}
    }
    if r.had_cavitation() {
        let biggest = r.cavity_max.iter().cloned().fold(0.0, f64::max);
        println!(
            "  CAVITATION: yes, largest vapour cavity = {:.2} m3 = {:.0}% of one reach volume",
            biggest,
            100.0 * r.max_cavity_fraction()
        );
        if !r.cavity_is_reliable() {
            println!("  WARNING: cavity is above the ~10% guideline. Cavity-collapse pressures from this model are NOT reliable.");
        }
    } else {
        println!("  CAVITATION: no");
    }
    println!(
        "  mass balance error      = {:.2e} ({})",
        r.mass_balance_error(),
        if r.had_cavitation() { "cavities make this about 0.5% by design" } else { "should be tiny" }
    );
    println!("  simulated time          = {:.3} s (asked for {:.3} s)", r.t_end_actual(), p.t_end);
}

/// Re-runs one case on finer grids to show how much the answer depends on the grid.
fn grid_check(sc: &Scenario) -> Result<(), Box<dyn Error>> {
    println!("\n--- grid check for \"{}\" ---", sc.name);
    for factor in [1usize, 2, 4] {
        let p = Params { n: sc.params.n * factor, ..sc.params.clone() };
        let r = simulate(&p)?;
        let peak = r.h_valve.iter().cloned().fold(f64::MIN, f64::max);
        println!(
            "  n = {:5}  ->  highest valve head = {:7.1} m,  biggest cavity = {:5.1}% of a reach",
            p.n,
            peak,
            100.0 * r.max_cavity_fraction()
        );
    }
    println!("  The cavity volume stays the same while each reach gets smaller, so its share of a reach grows with n.");
    println!("  Above ~10% the cavity model is outside its trusted range: do not use collapse peaks for design.");
    Ok(())
}

/// Runs everything: simulate, report, write CSV and SVG files.
fn main() -> Result<(), Box<dyn Error>> {
    let out_dir = std::env::args().nth(1).unwrap_or_else(|| "output".to_string());
    fs::create_dir_all(&out_dir)?;
    let out = Path::new(&out_dir);

    let cases = scenarios();
    let mut runs: Vec<(&Scenario, Results)> = Vec::new();
    for sc in &cases {
        let r = simulate(&sc.params)?;
        println!("{}: wave speed a = {:.1} m/s, time step dt = {:.5} s, friction f = {:.4}", sc.slug, r.a, r.dt, r.friction_factor);
        write_valve_csv(&out.join(format!("valve_{}.csv", sc.slug)), &r)?;
        write_envelope_csv(&out.join(format!("envelope_{}.csv", sc.slug)), &r)?;
        runs.push((sc, r));
    }
    for (sc, r) in &runs {
        print_report(sc, r);
    }
    grid_check(&cases[1])?;

    // Chart 1: head at the valve over time, all scenarios.
    let series: Vec<Series> = runs
        .iter()
        .map(|(sc, r)| Series { name: sc.name, x: &r.time, y: &r.h_valve })
        .collect();
    write_svg(&out.join("valve_head.svg"), "Head at the valve", "time (s)", "head above valve (m)", &series)?;

    // Chart 2: highest / lowest pressure head along the pipe, scenario B and C.
    let (_, rb) = &runs[1];
    let (_, rc) = &runs[2];
    let b_max = rb.pressure_head_max();
    let b_min = rb.pressure_head_min();
    let c_max = rc.pressure_head_max();
    let env = [
        Series { name: "B highest", x: &rb.x, y: &b_max },
        Series { name: "B lowest", x: &rb.x, y: &b_min },
        Series { name: "C highest", x: &rc.x, y: &c_max },
    ];
    write_svg(&out.join("pressure_envelope.svg"), "Pressure envelope along the pipe", "distance from reservoir (m)", "pressure head (m)", &env)?;

    println!("\nNote: the valve is a one-way orifice (no reverse flow) and the pipe is one uniform pipe; this is not a turbine model.");
    println!("Files written to ./{out_dir}/  (open the .svg files in a browser)");
    Ok(())
}