# Water hammer 3D simulator (web UI)

Run from this `web/` folder:

    npm install
    npm run dev        # open the printed local URL
    npm run build      # type check + production build into dist/

`src/wasm/` is the compiled solver and is not part of these files.

## Model limits
- The scene is in metres. The Pelton wheel is a preliminary sizing from head, flow and rpm.
- The runner speed comes from jet momentum, computed from the solver's valve head and flow. It does
  not feed back into the pipe flow (a Pelton nozzle's flow does not depend on wheel speed).
  Runaway speed is assumed to be 1.8 x rated.
- The solver's own turbine (constant efficiency) is a separate, simpler estimate.
- Strength checks use hoop stress and elastic vacuum buckling with illustrative material values.
  No corrosion, welds, fatigue or safety codes. Leakage after rupture is not simulated.
- Imported discharge rows are turned into gate openings. Seconds per row is your assumption.
