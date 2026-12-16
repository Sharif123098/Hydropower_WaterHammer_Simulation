/* tslint:disable */
/* eslint-disable */

export class WasmSimOutput {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    cavity_frames(): Float32Array;
    frame_times(): Float32Array;
    h_frames(): Float32Array;
    h_initial(): Float64Array;
    h_max(): Float64Array;
    h_min(): Float64Array;
    h_valve(): Float64Array;
    h_vapour(): Float64Array;
    pressure_head_max(): Float64Array;
    pressure_head_min(): Float64Array;
    q_frames(): Float32Array;
    q_reservoir(): Float64Array;
    q_valve(): Float64Array;
    speed_ratio(): Float64Array;
    time(): Float64Array;
    x(): Float64Array;
    z(): Float64Array;
    readonly summary_json: string;
}

/**
 * Returns the default simulation parameters serialized as JSON so the UI can initialize from Rust defaults.
 */
export function default_params_json(): string;

/**
 * Runs a water hammer simulation from a JSON-encoded `WasmParams` object.
 */
export function run_simulation(params_json: string): WasmSimOutput;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wasmsimoutput_free: (a: number, b: number) => void;
    readonly default_params_json: () => [number, number];
    readonly run_simulation: (a: number, b: number) => [number, number, number];
    readonly wasmsimoutput_cavity_frames: (a: number) => any;
    readonly wasmsimoutput_frame_times: (a: number) => any;
    readonly wasmsimoutput_h_frames: (a: number) => any;
    readonly wasmsimoutput_h_initial: (a: number) => any;
    readonly wasmsimoutput_h_max: (a: number) => any;
    readonly wasmsimoutput_h_min: (a: number) => any;
    readonly wasmsimoutput_h_valve: (a: number) => any;
    readonly wasmsimoutput_h_vapour: (a: number) => any;
    readonly wasmsimoutput_pressure_head_max: (a: number) => any;
    readonly wasmsimoutput_pressure_head_min: (a: number) => any;
    readonly wasmsimoutput_q_frames: (a: number) => any;
    readonly wasmsimoutput_q_reservoir: (a: number) => any;
    readonly wasmsimoutput_q_valve: (a: number) => any;
    readonly wasmsimoutput_speed_ratio: (a: number) => any;
    readonly wasmsimoutput_summary_json: (a: number) => [number, number];
    readonly wasmsimoutput_time: (a: number) => any;
    readonly wasmsimoutput_x: (a: number) => any;
    readonly wasmsimoutput_z: (a: number) => any;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
