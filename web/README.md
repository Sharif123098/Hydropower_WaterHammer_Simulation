# Water hammer 3D simulator (web UI)

Run from this `web/` folder:

    npm install
    npm run dev        # open the printed local URL
    npm run build      # type check + production build into dist/

`src/wasm/` is the compiled solver and is not part of these files. After changing Rust code,
rebuild it from the repository root:

    wasm-pack build hydro_wasm --target web --out-dir ../web/src/wasm

wasm-pack usually writes a `.gitignore` containing `*` into that folder. If you deploy from git,
either build the WASM in CI or commit those files deliberately.
