/* tslint:disable */
/* eslint-disable */

export class ProcedureFlight {
    free(): void;
    [Symbol.dispose](): void;
    acknowledge(index: number): void;
    apply(controls: any): void;
    control(action: any): void;
    install(unit: any, approach: string): void;
    static missedClimb(input: any): any;
    constructor(input: any, altitude_ft: number, speed_kt: number);
    report(): any;
    snapshot(): any;
    step(): boolean;
    toga(): void;
    readonly waitingToga: boolean;
}

/**
 * Stateful traffic merge state held in WASM memory.
 *
 * JS creates one instance and calls methods on it. The inner `TrafficState`
 * maintains the track map across calls.
 */
export class WasmTrafficState {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Build render-ready tracks projected to scene coordinates (SoA return).
     *
     * `airport_data`: flat Float64Array of `[lat, lon, elevation, ...]` triples.
     *
     * Returns a flat JS object with parallel typed arrays (SoA layout):
     * `{ trackCount, markerPositions: Float32Array, headingDeg: Float32Array,
     *    altitudeFeet: Float32Array, groundSpeedKt: Float32Array (NaN when unreported),
     *    flags: Uint8Array, trailPointsFlat: Float32Array, trailOffsets: Uint32Array,
     *    trailCounts: Uint32Array, hexes: string[], callsignLabels: (string|null)[],
     *    hash: number }`
     *
     * `flags` bit layout: bit 0 = isCurrentlyPresent, bit 1 = isOnGround, bit 2 = valid non-1200 squawk.
     */
    build_render_tracks(ref_lat: number, ref_lon: number, airport_data: Float64Array, vertical_scale: number, apply_earth_curvature: boolean, show_departed_trails: boolean): any;
    /**
     * Merge incoming traffic binary data + optional backfill history into the state.
     *
     * `data`: raw AVTR binary payload (current poll).
     * `backfill_data`: raw AVTR binary payload (backfill history), or empty slice if none.
     * `now_ms`: current timestamp in milliseconds.
     * `history_minutes`: how many minutes of history to keep.
     * `hide_ground`: whether to exclude ground aircraft.
     *
     * Returns a JS object with `{ trackCount, fetchedAtMs, source, error, trackedHexes, returnedHistoryHexes }`.
     */
    merge(data: Uint8Array, now_ms: number, history_minutes: number, hide_ground: boolean, backfill_data: Uint8Array): any;
    /**
     * Create a new empty traffic state.
     */
    constructor();
    /**
     * Prune tracks after a fetch error.
     */
    prune_for_error(now_ms: number, history_minutes: number): void;
    /**
     * Recompute tracks (trim history, hide ground, refresh timestamps).
     *
     * Returns `{ trackCount: number }`.
     */
    recompute(now_ms: number, history_minutes: number, hide_ground: boolean): any;
    /**
     * Number of active tracks.
     */
    readonly track_count: number;
}

export function approach_path_build_geometry(params: any): any;

export function approach_path_build_hold_points(center_x: number, center_z: number, heading_deg: number, hold_distance_nm: number, altitude_feet: number, turn_direction: string, vertical_scale: number): any;

export function approach_path_build_hold_protected_area(center_x: number, center_z: number, heading_deg: number, leg_length_nm: number, altitude_feet: number, turn_direction: string, vertical_scale: number): any;

export function approach_path_compose_scene(params: any): any;

export function approach_path_resolve_altitudes(params: any): any;

export function approach_path_resolve_hold_leg_length_nm(hold_distance_nm: number | null | undefined, hold_time_minutes: number | null | undefined, altitude_feet: number): number;

/**
 * Decode an AVET binary echo-top payload and build prepared surfaces in one WASM call.
 *
 * Returns `{ top18, top30, top50, summary }` where each top is an SoA object
 * with Float32Array x/z/yBase columns and scalar footprint values.
 */
export function decode_and_prepare_echo_top(data: Uint8Array, apply_earth_curvature: boolean, ref_lat: number): any;

/**
 * Decode, filter, curvature-correct, declutter, and rasterize into a dense
 * raymarch volume texture from a raw AVMR binary payload — all in one WASM
 * call, optionally building a cross-section grid.
 *
 * Returns a JS object with these top-level keys:
 *   `volumeTexture` — sparse RG8 page table + brick pool + placement metadata + altitude-guide
 *       extents from `build_volume_texture` (the `prepare_volume` dual index
 *       space is resolved here in Rust; JS never pairs
 *       `declutterIndices`/`validIndices` with payload columns), or null when
 *       nothing passes the selection
 *   `crossSection` — CrossSectionData | null
 *   `composite` — ground reflectivity raster (composite or base) | null
 *   `volumePayload` — volume metadata + full-payload phase codes (debug tally)
 *
 * This eliminates all intermediate JS<->WASM boundary crossings for the
 * `poll-and-prepare` hot path.
 */
export function decode_and_prepare_mrms(data: Uint8Array, min_dbz_tenths: number, phase_mode: number, declutter_mode: number, apply_earth_curvature: boolean, ref_lat: number, include_cross_section: boolean, slice_axis_x: number, slice_axis_z: number, slice_perp_x: number, slice_perp_z: number, normalized_range: number, half_width_nm: number, include_composite: boolean, mosaic_product: number): any;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_procedureflight_free: (a: number, b: number) => void;
    readonly __wbg_wasmtrafficstate_free: (a: number, b: number) => void;
    readonly approach_path_build_geometry: (a: any) => [number, number, number];
    readonly approach_path_build_hold_points: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly approach_path_build_hold_protected_area: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly approach_path_compose_scene: (a: any) => [number, number, number];
    readonly approach_path_resolve_altitudes: (a: any) => [number, number, number];
    readonly approach_path_resolve_hold_leg_length_nm: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly decode_and_prepare_echo_top: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly decode_and_prepare_mrms: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number) => [number, number, number];
    readonly procedureflight_acknowledge: (a: number, b: number) => void;
    readonly procedureflight_apply: (a: number, b: any) => [number, number];
    readonly procedureflight_control: (a: number, b: any) => [number, number];
    readonly procedureflight_install: (a: number, b: any, c: number, d: number) => [number, number];
    readonly procedureflight_missedClimb: (a: any) => [number, number, number];
    readonly procedureflight_new: (a: any, b: number, c: number) => [number, number, number];
    readonly procedureflight_report: (a: number) => [number, number, number];
    readonly procedureflight_snapshot: (a: number) => [number, number, number];
    readonly procedureflight_step: (a: number) => number;
    readonly procedureflight_toga: (a: number) => [number, number];
    readonly procedureflight_waitingToga: (a: number) => number;
    readonly wasmtrafficstate_build_render_tracks: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly wasmtrafficstate_merge: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly wasmtrafficstate_new: () => number;
    readonly wasmtrafficstate_prune_for_error: (a: number, b: number, c: number) => void;
    readonly wasmtrafficstate_recompute: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly wasmtrafficstate_track_count: (a: number) => number;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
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
