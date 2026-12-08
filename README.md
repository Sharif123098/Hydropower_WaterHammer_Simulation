# Hydropower Water Hammer Simulation

A 1D water hammer (hydraulic transient) solver written in Rust, with a command-line
report generator and an interactive 3D web simulator built on WebAssembly, React and
Three.js.

The model follows a reservoir → penstock → valve/turbine layout and solves the
transient flow with the **Method of Characteristics (MOC)**. It supports elastic wave
speed, quasi-steady and unsteady friction, vaporous/gas cavitation, pipe slope,
tailwater, a one-way valve, and a simple turbine for generator speed rise after load
rejection.

> **Status:** preliminary / educational. The solver reproduces published laboratory
> numbers for a steel rig, but it is not a certified design tool. Read
> [Model limits](#model-limits) before using any result for real hardware.

---

## Table of contents

- [Features](#features)
- [Repository layout](#repository-layout)
- [Quick start (native)](#quick-start-native)
- [Validation](#validation)
- [Web simulator](#web-simulator)
- [How the solver works](#how-the-solver-works)
- [Input parameters](#input-parameters)
- [Output files](#output-files)
- [Data and the USGS downloader](#data-and-the-usgs-downloader)
- [Model limits](#model-limits)
- [License / academic use](#license--academic-use)

---

## Features

**Solver (`hydro_core`)**

- Method of Characteristics with Courant number 1 (`dt = dx / a`, no interpolation error).
- Elastic wave speed with Poisson/anchoring correction (thin-wall and thick-wall forms).
- Darcy–Weisbach friction: constant, or quasi-steady with the factor updated from the
  live flow (laminar, Swamee–Jain turbulent, smooth blend in between).
- Optional unsteady friction: Brunone–Vitkovsky with a user coefficient, or
  Vardy–Brown theory.
- Valve closing laws: instant, linear, power law, or a user-supplied table.
- One-way valve (never passes reverse flow) with optional tailwater.
- Cavitation: no model, DVCM (vapour cavity), or DGCM (small free-gas pocket at every
  node). Head cannot fall below vapour pressure when a cavity model is active.
- Optional turbine: generator speed rise after load rejection from an energy balance.
- Built-in safety checks and clear `ParamError` messages instead of NaNs or panics.
- Mass-balance error and a cavity-size reliability check (`cavity_is_reliable()`).
- Unit tests in `hydro_core/src/tests.rs`.

**CLI (`hydro_viz`)**

- Runs three demo scenarios and prints a plain-language safety report.
- Compares predictions with published lab data (`validate` binary).
- Writes CSV time histories and envelopes, plus dependency-free SVG charts.
- Overlays your own measured pressure trace on the simulated one and reports RMSE.

**Web app (`web`)**

- Rust solver compiled to WebAssembly, running in a Web Worker (the UI stays smooth).
- Interactive 3D penstock scene: terrain, pipe, hydraulic grade line, flow particles,
  Pelton runner, and a rupture animation.
- Presets for the three demo cases plus the Kubrak validation rig.
- Manual valve control and load rejection, re-solved deterministically from `t = 0`.
- Import discharge data (CSV/TSV/paste) and turn it into a gate-opening schedule.
- Preliminary strength checks: wall burst, vacuum collapse, nozzle rating, runner
  overspeed, and an optional weak spot (weld/corrosion) along the pipe.
- Time charts with zoom, playback controls, and continuous/endless running.
- Playback stops at the first destructive event; the aftermath is illustrative.

---

## Repository layout

```
HydropowerWaterHammerSimulation/
├── cargo.toml                 # Rust workspace (hydro_core, hydro_viz, hydro_wasm)
├── hydro_core/                # pure solver library, no I/O
│   └── src/
│       ├── lib.rs             # crate docs and re-exports
│       ├── params.rs          # inputs, options, closing laws, validation
│       ├── physics.rs         # wave speed, friction, Joukowsky, hoop stress
│       ├── solver.rs          # MOC solver, Results, SpacetimeFrames
│       └── tests.rs           # unit tests
├── hydro_viz/                 # command-line demo + validation binaries
│   └── src/
│       ├── main.rs            # scenarios, report, CSV + SVG output
│       └── bin/validate.rs    # published-lab check and measured-data overlay
├── hydro_wasm/                # wasm-bindgen wrapper around hydro_core
│   └── src/lib.rs             # JSON params in, typed arrays + summary out
├── web/                       # React + Vite + Three.js UI
│   └── src/
│       ├── App.tsx            # app state, sessions, playback wiring
│       ├── scene/             # 3D scene, pipe, turbine, rupture, camera
│       ├── charts/            # time charts, envelopes, decimation
│       ├── sim/               # presets, Pelton sizing, strength, ingest, playback
│       ├── ui/                # sidebar, data panel, telemetry, transport
│       ├── worker/            # simulation Web Worker + message protocol
│       └── wasm/              # compiled wasm-bindgen output (generated)
├── fetch_usgs_csv.py          # downloads real river discharge from USGS
├── usgs_daily_discharge.csv   # example USGS data (two sites, 2010–2024)
├── water_discharge.csv        # example discharge series used by the web UI
├── water_discharge.xlsx       # same data in Excel format
├── validation_output.txt      # saved output of the validate binary
└── output/                    # generated CSVs and SVGs (git-ignored)
```

---

## Quick start (native)

### Prerequisites

- [Rust](https://rustup.rs/) **1.82 or newer** (edition 2021; uses `div_ceil` and
  `repeat_n`).
- Python 3 with `pandas` only if you want to re-download USGS data.
- Node.js 18+ and npm only for the web app.

### Build and test

```bash
# from the repository root
cargo build --release
cargo test
```

### Run the demo report

```bash
cargo run --release -p hydro_viz
# or choose the output folder
cargo run --release -p hydro_viz -- my_output
```

This simulates three cases and writes files into `output/` (see
[Output files](#output-files)):

| Case | Description | Purpose |
| --- | --- | --- |
| **A** | Instant closure, **no** cavity model | Deliberately wrong: head drops below vapour pressure |
| **B** | Instant closure, DGCM gas cavity | Shows cavitation and cavity-collapse peaks |
| **C** | Load rejection, linear gate closure over `5 × 2L/a`, with a turbine | Realistic slow closure and generator speed rise |

The console report includes peak/lowest valve head, peak/lowest pressure, preliminary
hoop stress and a pass/fail verdict, Joukowsky or Michaud estimates, cavitation volume
as a share of one reach, generator speed rise, mass-balance error, and a table showing
how much the answer depends on the cavity model, grid size and gas content.

### Run the validation check

```bash
cargo run --release -p hydro_viz --bin validate
```

Compare against your own measured trace:

```bash
cargo run --release -p hydro_viz --bin validate -- measured.csv h0=60 tc=0.06 k=0.042
```

Options: `h0` static head (m), `tc` closing time (s), `k` Brunone coefficient
(`0` = off), `shift` manual time shift (s), `out` SVG file name. The measured file
needs two numeric columns: **time (s), head (m)**; a header row is allowed.

---

## Validation

`hydro_viz` includes a check against the steel rig of **Kubrak et al., Water 2022,
14, 3107** (system 7): `L = 48.1 m`, `D = 53 mm`, measured wave speed
`a = 1195 m/s`, `Q ≈ 9.17 × 10⁻⁴ m³/s`.

Published values: first pressure rise **48.28 m**, log decrement **0.087** over ten
peaks (their calibrated `k = 0.042`).

Saved result in `validation_output.txt`:

| Model | First rise (m) | Log decrement |
| --- | ---: | ---: |
| Quasi-steady friction only | 50.57 | 0.0069 |
| Unsteady, Vardy–Brown `k` = 0.0125 | 50.57 | 0.0311 |
| Unsteady, calibrated `k` = 0.042 | 50.57 | 0.0873 |

The first rise is within about 5% of the measurement (the paper's own simulation is
also slightly above it). Quasi-steady friction under-damps by roughly 12×; the
calibrated `k` reproduces the published decrement. Because `k` was fitted to this same
rig, this confirms the implementation, not that `k` is predictive. Wall thickness,
roughness, static head and closing time were assumed, not published.

---

## Web simulator

### Prerequisites

- Node.js 18+
- A Rust toolchain with the `wasm32-unknown-unknown` target
- [`wasm-pack`](https://rustwasm.github.io/wasm-pack/)

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
```

### Build the WebAssembly module

The generated glue is committed under `web/src/wasm/`, so you only need this when the
Rust solver changes:

```bash
wasm-pack build hydro_wasm --target web --out-dir ../web/src/wasm
```

### Run the UI

```bash
cd web
npm install
npm run dev        # open the printed local URL
npm run build      # type check + production build into dist/
npm run preview    # serve the production build
```

### What you can do

- Pick a preset (A, B, C or the Kubrak rig) and press **Play**.
- Change pipe, fluid, valve and turbine inputs in the sidebar; the worker re-solves.
- Use **Manual valve** to steer the gate opening or reject load in a live session.
- Import a discharge CSV (`discharge_cfs` or `discharge_m3s`); rows become gate
  openings at an assumed seconds-per-row.
- Set material properties, a weak spot, runner overspeed and nozzle limits; the app
  reports yield, burst, collapse, overspeed and nozzle events.
- Watch the 3D scene and the time/envelope charts; zoom the charts, scrub, or let the
  run continue indefinitely.

---

## How the solver works

Layout: reservoir at `x = 0` → uniform penstock → valve or needle at `x = L`.
`H` is the piezometric head above the valve datum. The pipe may slope linearly from
`inlet_elevation` down to zero at the valve.

**Method of Characteristics.** The grid is chosen first (`n` reaches), then the time
step follows from `dt = dx / a`, so the Courant number is exactly 1. Interior nodes
use the `C+` and `C−` characteristic lines from their neighbours at the previous step;
boundaries use the reservoir head and the valve flow law.

**Wave speed**

```
a = sqrt(K / ρ) / sqrt(1 + (K · D) / (E · e) · c1)
```

where `K` is the water bulk modulus, `ρ` density, `D` diameter, `E` pipe Young's
modulus, `e` wall thickness, and `c1` depends on pipe anchoring. A measured wave speed
can override the formula with `wave_speed_override`.

**Friction.** Quasi-steady Darcy–Weisbach with `f` updated from the live Reynolds
number each step; laminar `f = 64/Re`, turbulent Swamee–Jain, smooth blend between.
Optional unsteady friction adds the Brunone–Vitkovsky term (explicit `k`, or
Vardy–Brown `k` from `Re`).

**Valve.** Orifice law `Q = Cv · τ(t) · sqrt(H − H_tailwater)`, solved implicitly with
the `C+` line. The valve is one-way: `Q = 0` when the head falls to tailwater, and
reverse flow is never allowed.

**Cavitation.**

- **DVCM**: head is pinned at vapour pressure while a cavity exists; cavity volume
  follows the standard discrete vapour cavity update.
- **DGCM**: a small isothermal gas pocket sits at every node; the gas pressure is
  solved from `u · V = kg`, which keeps head physical and is much less grid-sensitive.

**Turbine.** For load rejection, shaft power comes from flow and net head at constant
efficiency, and generator speed follows

```
I · ω · dω/dt = P_hydraulic − P_load
```

This is a preliminary model: the flow law does not depend on runner speed, and there
is no hill chart or governor.

**Useful closed forms** (also exposed by `hydro_core`):

- Joukowsky: `ΔH = a · ΔV / g`
- Michaud (slow closure): `ΔH = 2 · L · V / (g · t_close)`
- Hoop stress: `σ = p · D / (2 · e)`

---

## Input parameters

`hydro_core::Params` is the full input set; use `Params::default()` and change what
you need. The web UI exposes the same fields through `WasmParams`.

| Field | Unit | Meaning |
| --- | --- | --- |
| `length` | m | Pipe length `L` |
| `diameter` | m | Inside diameter `D` |
| `wall` | m | Wall thickness `e` |
| `young` | Pa | Pipe Young's modulus |
| `poisson` | – | Pipe Poisson ratio (steel ≈ 0.3) |
| `anchoring` | – | `ExpansionJoints`, `AnchoredUpstream`, `AnchoredThroughout` |
| `bulk` | Pa | Water bulk modulus (≈ 2.2 GPa) |
| `rho` | kg/m³ | Water density |
| `kinematic_viscosity` | m²/s | ≈ 1e-6 at 20 °C |
| `roughness` | m | Wall roughness |
| `h_reservoir` | m | Reservoir level above the valve |
| `inlet_elevation` | m | Pipe inlet height above the valve (0 = flat) |
| `tailwater` | m | Downstream level above the valve datum |
| `q0` | m³/s | Steady flow before the event |
| `n` | – | Number of reaches (≥ 2) |
| `t_end` | s | Simulated time |
| `closure` | – | `Instant`, `Linear`, `Power`, or `Table` |
| `friction` | – | `None`, `Constant`, `QuasiSteady` |
| `unsteady` | – | `Off`, `Brunone { k }`, `VardyBrown` |
| `thick_wall` | – | Use thick-wall wave-speed form when `D/e < 25` |
| `wave_speed_override` | m/s | Use a measured wave speed instead of the formula |
| `cavity` | – | `None`, `Dvcm`, `Dgcm { void_fraction }` |
| `psi` | – | Cavity time weighting, 0.5–1.0 (DGCM requires 1.0) |
| `p_atm` | Pa | Atmospheric pressure |
| `p_vapour` | Pa | Vapour pressure (≈ 2340 at 20 °C) |
| `turbine` | – | Optional efficiency, inertia, rated rpm, load-rejection time |

Inputs are validated before the run. Impossible steady states (below vapour pressure,
valve below tailwater), bad geometry, unstable cavity settings, or excessive step
counts return a descriptive `ParamError`.

---

## Output files

`hydro_viz` writes into `output/` (or the folder you pass):

| File | Contents |
| --- | --- |
| `valve_<case>.csv` | Time, valve head, valve flow, reservoir flow, valve cavity volume, speed ratio |
| `envelope_<case>.csv` | Distance, elevation, max/min head, max/min pressure head, max cavity volume |
| `valve_head.svg` | Head at the valve over time for all three cases |
| `pressure_envelope.svg` | Max/min pressure head along the pipe for cases B and C |

`validate` writes `validation_overlay.svg` by default (black = measured,
red = simulated).

---

## Data and the USGS downloader

`fetch_usgs_csv.py` downloads real daily river discharge from the USGS daily-values
service for two sites and saves `usgs_daily_discharge.csv`:

| Column | Meaning |
| --- | --- |
| `date` | Calendar date |
| `site` | USGS site number |
| `discharge_cfs` | Discharge in cubic feet per second |
| `discharge_m3s` | Discharge in cubic metres per second |

```bash
pip install dataretrieval pandas requests
python fetch_usgs_csv.py
```

The script tries the `dataretrieval` package first and falls back to the legacy RDB web
service. `water_discharge.csv` / `water_discharge.xlsx` contain an example series used
by the web UI's data import; imported rows are converted to gate openings, and the
seconds-per-row value is a user assumption.

---

## Model limits

Be honest about these when reporting results:

- One uniform pipe; no branches, surge tanks, air valves, or minor losses.
- A one-way orifice valve; no reverse flow through the valve.
- Quasi-steady friction by default; Brunone/Vardy–Brown are optional, and a calibrated
  `k` does not generalise to other rigs.
- No real turbine hill chart, governor, or speed-dependent flow.
- No dissolved-gas release, pipe viscoelasticity, or fluid–structure interaction.
- Cavity models are only trusted while the largest cavity stays below about **10% of
  one reach volume**; check `Results::cavity_is_reliable()`. Collapse peaks above that
  are indicative only and have not been validated against column-separation data.
- Strength checks use hoop stress, elastic vacuum buckling and illustrative material
  values. No corrosion allowance, welds, fatigue, or design codes. Leakage after
  rupture is not simulated.
- The 3D scene is a visualisation, not a finite-element model. The Pelton runner is a
  preliminary sizing; runaway speed is assumed to be 1.8 × rated, and runner speed
  does not feed back into the pipe flow.
- Playback stops at the first computed failure; anything shown afterwards is
  illustrative.

---

## License / academic use

This is an educational project. Use it for learning and preliminary studies, and have
any real penstock design checked by a qualified engineer with a validated transient
solver.
