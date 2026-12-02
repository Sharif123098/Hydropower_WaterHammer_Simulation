//! solver: the Method of Characteristics solver (`simulate` / `simulate_with_frames`) and the `Results` it returns.

use crate::params::*;
use crate::physics::*;
use std::f64::consts::PI;

/// Rule of thumb from the DVCM literature: keep the biggest cavity under this share of one reach volume.
pub const DVCM_GUIDE_FRACTION: f64 = 0.10;

/// Head within this many metres of vapour pressure counts as cavitation (or as having needed a cavity model).
pub const CAVITATION_MARGIN: f64 = 1.0;

// ---------------------------------------------------------------- results

/// Everything the solver gives back.
#[derive(Debug, Clone)]
pub struct Results {
    pub a: f64,                  // wave speed, m/s
    pub dt: f64,                 // time step, s
    pub area: f64,               // pipe area, m2
    pub reach_volume: f64,       // water volume of one pipe reach, m3
    pub friction_factor: f64,    // Darcy f at the steady flow (the model may update it as flow changes)
    pub x: Vec<f64>,             // distance of each node from the reservoir, m
    pub z: Vec<f64>,             // pipe elevation at each node, m
    pub h_vapour: Vec<f64>,      // vapour-pressure head at each node, m
    pub time: Vec<f64>,          // time list, s
    pub h_valve: Vec<f64>,       // head at the valve, m
    pub q_valve: Vec<f64>,       // flow through the valve, m3/s
    pub q_reservoir: Vec<f64>,   // flow leaving the reservoir, m3/s
    pub cavity_valve: Vec<f64>,  // gas or vapour volume added at the valve, m3
    pub speed_ratio: Vec<f64>,   // generator speed / rated speed (empty if no turbine)
    pub h_max: Vec<f64>,         // highest head seen at each node, m
    pub h_min: Vec<f64>,         // lowest head seen at each node, m
    pub cavity_max: Vec<f64>,    // biggest gas or vapour volume added at each node, m3
    pub h_initial: Vec<f64>,     // head at each node at t = 0, m
    pub h_final: Vec<f64>,       // head at each node at the end, m
    pub cavity_final_total: f64, // total gas or vapour volume added over all nodes at the end, m3
}

/// Decimated spacetime snapshots packed as flat row-major arrays: `[frame * num_nodes + node]`.
/// Stored as `f32` so WebAssembly / Three.js can consume them directly as `Float32Array` buffers.
#[derive(Debug, Clone)]
pub struct SpacetimeFrames {
    pub num_frames: usize,
    pub num_nodes: usize,      // n + 1
    pub frame_times: Vec<f32>, // length: num_frames
    pub h: Vec<f32>,           // piezometric head H(x, t), m
    pub q: Vec<f32>,           // node-centered flow Q(x, t), m3/s
    pub cavity: Vec<f32>,      // excess cavity volume V(x, t), m3
}

/// Combined simulation output containing full-resolution `Results` and decimated `SpacetimeFrames`.
#[derive(Debug, Clone)]
pub struct FullSimulation {
    pub results: Results,
    pub frames: SpacetimeFrames,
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

    /// Did the head come within 1 m of vapour pressure anywhere (that is, did cavitation happen or would it have)?
    pub fn had_cavitation(&self) -> bool {
        self.h_min.iter().zip(&self.h_vapour).any(|(h, hv)| h - hv < CAVITATION_MARGIN)
    }

    /// Time actually simulated, s (can be up to one step longer than the t_end you asked for).
    pub fn t_end_actual(&self) -> f64 {
        *self.time.last().unwrap_or(&0.0)
    }

    /// Biggest gas or vapour volume as a share of one reach volume (above 0.10 the cavity model is outside its trusted range).
    pub fn max_cavity_fraction(&self) -> f64 {
        self.cavity_max.iter().cloned().fold(0.0, f64::max) / self.reach_volume
    }

    /// True when no cavity grew past the 10% guideline, so cavity-collapse peaks may be trusted (still unvalidated).
    pub fn cavity_is_reliable(&self) -> bool {
        self.max_cavity_fraction() <= DVCM_GUIDE_FRACTION
    }

    /// Largest generator speed rise as a fraction of rated speed (0.2 means +20%); 0 if there is no turbine.
    pub fn max_speed_rise(&self) -> f64 {
        self.speed_ratio.iter().cloned().fold(1.0, f64::max) - 1.0
    }

    /// Checks water in = water stored by squeezing - gas or vapour volume added; returns the relative error.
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

/// Sign of a number: +1, -1, or 0.
fn sgn(x: f64) -> f64 {
    if x > 0.0 {
        1.0
    } else if x < 0.0 {
        -1.0
    } else {
        0.0
    }
}

// ---------------------------------------------------------------- solver

/// Updates the vapour cavity volume over two time steps (the usual DVCM formula).
fn cavity_volume(vol_old: f64, dq: f64, dq_prev: f64, psi: f64, dt: f64) -> f64 {
    vol_old + 2.0 * dt * (psi * dq + (1.0 - psi) * dq_prev)
}

/// Runs the whole water hammer simulation and returns the results (or an error if inputs are bad).
pub fn simulate(p: &Params) -> Result<Results, ParamError> {
    simulate_internal(p, None).map(|(results, _)| results)
}

/// Runs the simulation and captures up to `max_frames` evenly spaced spacetime snapshots for 3D visualization.
pub fn simulate_with_frames(p: &Params, max_frames: usize) -> Result<FullSimulation, ParamError> {
    let (results, frames) = simulate_internal(p, Some(max_frames.max(2)))?;
    Ok(FullSimulation {
        results,
        frames: frames.expect("frames initialized when max_frames is Some"),
    })
}

fn simulate_internal(
    p: &Params,
    max_frames: Option<usize>,
) -> Result<(Results, Option<SpacetimeFrames>), ParamError> {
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

    // Friction factor and unsteady-friction coefficient from the steady flow.
    let v0 = p.q0 / area;
    let re0 = v0 * p.diameter / p.kinematic_viscosity;
    let f = if p.friction == FrictionModel::None {
        0.0
    } else {
        friction_factor(p.roughness, p.diameter, re0)
    };
    let k_unsteady = match p.unsteady {
        UnsteadyFriction::Off => 0.0,
        UnsteadyFriction::Brunone { k } => k,
        UnsteadyFriction::VardyBrown => vardy_brown_k(re0),
    };
    let use_uf = k_unsteady > 0.0 && p.friction != FrictionModel::None;

    let b = a / (G * area);                               // pipe "impedance"
    let coef = dx / (2.0 * G * p.diameter * area * area); // friction coefficient per reach
    let r = f * coef;                                     // resistance at the steady flow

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

    // Cavity models. DVCM starts with no volume; DGCM starts with a tiny gas pocket at every node
    // (half size at the valve) whose pressure and volume follow the isothermal gas law u * V = kg.
    let dvcm = p.cavity == CavityModel::Dvcm;
    let dgcm = matches!(p.cavity, CavityModel::Dgcm { .. });
    let mut v_gas0 = vec![0.0; n + 1];
    if let CavityModel::Dgcm { void_fraction } = p.cavity {
        for v in v_gas0.iter_mut().take(n).skip(1) {
            *v = void_fraction * area * dx;
        }
        v_gas0[n] = 0.5 * void_fraction * area * dx;
    }
    let kg: Vec<f64> = (0..=n).map(|i| v_gas0[i] * (h0[i] - hv[i])).collect();

    // Optional spacetime snapshot buffer for 3D visualization.
    let stride = max_frames
        .map(|mf| {
            let intervals = mf.saturating_sub(1).max(1);
            steps.div_ceil(intervals).max(1)
        })
        .unwrap_or(usize::MAX);

    let mut frames = max_frames.map(|mf| {
        let nodes = n + 1;
        let cap = mf + 1;
        let mut sf = SpacetimeFrames {
            num_frames: 1,
            num_nodes: nodes,
            frame_times: Vec::with_capacity(cap),
            h: Vec::with_capacity(cap * nodes),
            q: Vec::with_capacity(cap * nodes),
            cavity: Vec::with_capacity(cap * nodes),
        };
        sf.frame_times.push(0.0);
        sf.h.extend(h0.iter().map(|&val| val as f32));
        sf.q.extend(std::iter::repeat_n(p.q0 as f32, nodes));
        sf.cavity.extend(std::iter::repeat_n(0.0f32, nodes));
        sf
    });

    // Buffers. "old" = time t-dt, "old2" = time t-2dt (used by unsteady friction), "new" = time t.
    // Each node keeps two flows: qu (pipe side, upstream of the node) and qd (downstream of the node).
    // They are equal unless a cavity or gas pocket sits at that node.
    let mut h_old = h0.clone();
    let mut h_new = h0.clone();
    let mut qu_old = vec![p.q0; n + 1];
    let mut qd_old = vec![p.q0; n + 1];
    let mut qu_new = qu_old.clone();
    let mut qd_new = qd_old.clone();
    let mut qu_old2 = qu_old.clone();
    let mut qd_old2 = qd_old.clone();

    // Cavity memory. The classic MOC grid splits into two interleaved sub-grids, so every node
    // needs its own memory from 2 steps ago: [step % 2][node].
    let mut vol = [v_gas0.clone(), v_gas0.clone()];
    let mut dq_prev = [vec![0.0; n + 1], vec![0.0; n + 1]];

    // Turbine state (only used if a turbine is given): speed squared and shaft power of the last step.
    let omega0_sq = match &p.turbine {
        Some(tb) => {
            let w = tb.rated_rpm * 2.0 * PI / 60.0;
            w * w
        }
        None => 1.0,
    };
    let p_load0 = match &p.turbine {
        Some(tb) => p.rho * G * tb.efficiency * p.q0 * (h0[n] - p.tailwater),
        None => 0.0,
    };
    let mut omega_sq = omega0_sq;
    let mut p_prev = p_load0;

    let mut res = Results {
        a,
        dt,
        area,
        reach_volume: area * dx,
        friction_factor: f,
        x: (0..=n).map(|i| i as f64 * dx).collect(),
        z,
        h_vapour: hv.clone(),
        time: vec![0.0],
        h_valve: vec![h0[n]],
        q_valve: vec![p.q0],
        q_reservoir: vec![p.q0],
        cavity_valve: vec![0.0],
        speed_ratio: if p.turbine.is_some() { vec![1.0] } else { Vec::new() },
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

        // Unsteady-friction head at the neighbour node j for the C+ line (zero when switched off).
        let ju_plus = |j: usize| -> f64 {
            if !use_uf {
                return 0.0;
            }
            let q = qd_old[j];
            let vt = (q - qd_old2[j]) / (area * dt);
            let dq = if j >= 1 { qd_old[j] - qd_old[j - 1] } else { qd_old[1] - qd_old[0] };
            let vx = dq / dx / area;
            k_unsteady / G * (vt + a * sgn(q) * vx.abs())
        };
        // Unsteady-friction head at the neighbour node j for the C- line (zero when switched off).
        let ju_minus = |j: usize| -> f64 {
            if !use_uf {
                return 0.0;
            }
            let q = qu_old[j];
            let vt = (q - qu_old2[j]) / (area * dt);
            let dq = if j < n { qu_old[j + 1] - qu_old[j] } else { qu_old[n] - qu_old[n - 1] };
            let vx = dq / dx / area;
            k_unsteady / G * (vt + a * sgn(q) * vx.abs())
        };

        // Interior nodes: C+ from i-1, C- from i+1 (both read the OLD arrays).
        for i in 1..n {
            let cp = h_old[i - 1] + b * qd_old[i - 1] - fric(qd_old[i - 1]) - dx * ju_plus(i - 1);
            let cm = h_old[i + 1] - b * qu_old[i + 1] + fric(qu_old[i + 1]) + dx * ju_minus(i + 1);

            if dgcm {
                // Gas pocket: solve 2*K1*u^2 + (W - K1*S)*u - kg = 0 for the gas pressure head u (stable root form).
                let k1 = 2.0 * dt * p.psi / b;
                let w = vol[slot][i] + 2.0 * dt * (1.0 - p.psi) * dq_prev[slot][i];
                let s = cp + cm - 2.0 * hv[i];
                let bq = w - k1 * s;
                let disc = bq * bq + 8.0 * k1 * kg[i];
                let u = if bq > 0.0 {
                    2.0 * kg[i] / (bq + disc.sqrt())
                } else {
                    (-bq + disc.sqrt()) / (4.0 * k1)
                };
                let h = u + hv[i];
                let qu = (cp - h) / b;
                let qd = (h - cm) / b;
                h_new[i] = h;
                qu_new[i] = qu;
                qd_new[i] = qd;
                vol[slot][i] = kg[i] / u;
                dq_prev[slot][i] = qd - qu;
                continue;
            }

            let h_n = 0.5 * (cp + cm);
            let q_n = (cp - cm) / (2.0 * b);
            let vol_old = vol[slot][i];
            let mut in_cavity = false;
            if dvcm && (vol_old > 0.0 || h_n < hv[i]) {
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
            let cm = h_old[1] - b * qu_old[1] + fric(qu_old[1]) + dx * ju_minus(1);
            h_new[0] = p.h_reservoir;
            let q = (h_new[0] - cm) / b;
            qu_new[0] = q;
            qd_new[0] = q;
        }

        // Downstream boundary: valve, uses C+ from node n-1. ONE-WAY valve: head below tailwater gives Q = 0, never reverse flow.
        {
            let cp = h_old[n - 1] + b * qd_old[n - 1] - fric(qd_old[n - 1]) - dx * ju_plus(n - 1);
            let k = cv * p.closure.opening(t);
            let k2 = k * k;

            if dgcm {
                // Gas pocket at the valve: find the gas pressure head u that satisfies u * V(u) = kg by bisection.
                // Here dq is a flow in m3/s, so the weight is 2*dt*psi (no 1/b).
                let k1f = 2.0 * dt * p.psi;
                let w = vol[slot][n] + 2.0 * dt * (1.0 - p.psi) * dq_prev[slot][n];
                let g_fn = |u: f64| -> f64 {
                    let h = u + hv[n];
                    let qd = k * (h - p.tailwater).max(0.0).sqrt();
                    let qu = (cp - h) / b;
                    u * (w + k1f * (qd - qu)) - kg[n]
                };
                let mut lo: f64 = 1e-14;
                let mut hi: f64 = (cp - hv[n] + 1.0).max(1.0);
                for _ in 0..200 {
                    if g_fn(hi) > 0.0 {
                        break;
                    }
                    hi *= 2.0;
                }
                for _ in 0..200 {
                    let mid = 0.5 * (lo + hi);
                    if g_fn(mid) > 0.0 {
                        hi = mid;
                    } else {
                        lo = mid;
                    }
                    if hi - lo < 1e-13 * hi.max(1.0) {
                        break;
                    }
                }
                let u = 0.5 * (lo + hi);
                let h = u + hv[n];
                let qd = k * (h - p.tailwater).max(0.0).sqrt();
                let qu = (cp - h) / b;
                h_new[n] = h;
                qu_new[n] = qu;
                qd_new[n] = qd;
                vol[slot][n] = kg[n] / u;
                dq_prev[slot][n] = qd - qu;
            } else {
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
                if dvcm && (vol_old > 0.0 || h_n < hv[n]) {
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
        }

        // Turbine: shaft power from flow and net head; generator speed from the power surplus (energy balance).
        if let Some(tb) = &p.turbine {
            let q_out = qd_new[n];
            let h_net = (h_new[n] - p.tailwater).max(0.0);
            let p_t = p.rho * G * tb.efficiency * q_out * h_net;
            let load = if t > tb.load_rejection_time { 0.0 } else { p_load0 };
            omega_sq += 2.0 * dt * (0.5 * (p_t + p_prev) - load) / tb.inertia;
            if omega_sq < 0.0 {
                omega_sq = 0.0;
            }
            p_prev = p_t;
            res.speed_ratio.push((omega_sq / omega0_sq).sqrt());
        }

        // Record the highest / lowest head and biggest gas or vapour volume at each node.
        for i in 0..=n {
            res.h_max[i] = res.h_max[i].max(h_new[i]);
            res.h_min[i] = res.h_min[i].min(h_new[i]);
            res.cavity_max[i] = res.cavity_max[i].max(vol[slot][i] - v_gas0[i]);
        }

        // Remember flows from two steps ago, then swap buffers: new becomes old for the next step.
        qu_old2.copy_from_slice(&qu_old);
        qd_old2.copy_from_slice(&qd_old);
        std::mem::swap(&mut h_old, &mut h_new);
        std::mem::swap(&mut qu_old, &mut qu_new);
        std::mem::swap(&mut qd_old, &mut qd_new);

        res.time.push(t);
        res.h_valve.push(h_old[n]);
        res.q_valve.push(qd_old[n]);
        res.q_reservoir.push(qu_old[0]);
        res.cavity_valve.push(vol[slot][n] - v_gas0[n]);

        if let Some(ref mut sf) = frames {
            if step % stride == 0 || step == steps {
                sf.num_frames += 1;
                sf.frame_times.push(t as f32);
                sf.h.extend(h_old.iter().map(|&val| val as f32));
                for i in 0..=n {
                    let q_mid = 0.5 * (qu_old[i] + qd_old[i]);
                    sf.q.push(q_mid as f32);
                    sf.cavity.push((vol[slot][i] - v_gas0[i]) as f32);
                }
            }
        }
    }

    res.cavity_final_total = (0..=n).map(|i| vol[steps % 2][i] - v_gas0[i]).sum();
    res.h_final = h_old;
    Ok((res, frames))
}