// wasm-bindgen bindings for approach-viz-core.
//
// Thin wrappers exposing core decode/preprocess/merge functions to JS workers
// via wasm-bindgen. The goal is to minimize JS<->WASM boundary crossings by
// accepting raw bytes / typed-array slices and returning structured JS objects.
//
// All functions in this module are feature-gated behind `#[cfg(feature = "wasm")]`
// at the module level (see lib.rs).

use wasm_bindgen::prelude::*;

fn js_err<E: std::fmt::Display>(context: &str, error: E) -> JsValue {
    JsValue::from_str(&format!("{context}: {error}"))
}

/// Build a JS object from `"key": value` pairs, setting properties in order.
/// Each value is converted with `JsValue::from`.
macro_rules! js_object {
    ($($key:literal : $value:expr),* $(,)?) => {{
        let obj = js_sys::Object::new();
        $(set_prop(&obj, $key, &JsValue::from($value))?;)*
        obj
    }};
}

/// Convert an optional value to a JS value, or `null` when absent.
fn or_null<T: Into<JsValue>>(value: Option<T>) -> JsValue {
    value.map_or(JsValue::NULL, Into::into)
}

// ---------------------------------------------------------------------------
// MRMS Decode + Prepare + Cross-Section (single boundary crossing)
// ---------------------------------------------------------------------------

/// Decode, filter, curvature-correct, declutter, and rasterize into a dense
/// raymarch volume texture from a raw AVMR binary payload — all in one WASM
/// call, optionally building a cross-section grid.
///
/// Returns a JS object with these top-level keys:
///   `volumeTexture` — sparse RG8 page table + brick pool + placement metadata + altitude-guide
///       extents from `build_volume_texture` (the `prepare_volume` dual index
///       space is resolved here in Rust; JS never pairs
///       `declutterIndices`/`validIndices` with payload columns), or null when
///       nothing passes the selection
///   `crossSection` — CrossSectionData | null
///   `composite` — ground reflectivity raster (composite or base) | null
///   `volumePayload` — volume metadata + full-payload phase codes (debug tally)
///
/// This eliminates all intermediate JS<->WASM boundary crossings for the
/// `poll-and-prepare` hot path.
#[wasm_bindgen]
pub fn decode_and_prepare_mrms(
    data: &[u8],
    // prepare params
    min_dbz_tenths: i16,
    phase_mode: u8,
    declutter_mode: u8,
    apply_earth_curvature: bool,
    ref_lat: f64,
    // cross-section params (pass include_cross_section=false to skip)
    include_cross_section: bool,
    slice_axis_x: f64,
    slice_axis_z: f64,
    slice_perp_x: f64,
    slice_perp_z: f64,
    normalized_range: f64,
    half_width_nm: f64,
    // ground reflectivity raster (pass include_composite=false to skip)
    include_composite: bool,
    // 0 = composite (column max), 1 = base (lowest echo)
    mosaic_product: u8,
) -> Result<JsValue, JsValue> {
    // 1. Verify FB root — no decode/copy
    let fb = flatbuffers::root::<crate::generated::MrmsVolume>(data)
        .map_err(|e| JsValue::from_str(&format!("AVMR payload invalid: {e}")))?;

    // Zero-copy volume view — reads directly from the FB buffer. Column
    // presence/length is validated once here so every per-voxel loop below
    // (prepare, cross-section, render-volume join) is free of Option checks.
    let vol_view =
        crate::mrms_preprocess::FbVolumeView::new(&fb).map_err(|e| JsValue::from_str(&e))?;

    // 2. Prepare (generic — uses FbVolumeView for zero-copy reads)
    let pm = crate::types::PhaseMode::from_wire(phase_mode);
    let dm = crate::types::DeclutterMode::from_wire(declutter_mode);

    let prepared = crate::mrms_preprocess::prepare_volume(
        &vol_view,
        min_dbz_tenths,
        pm,
        dm,
        apply_earth_curvature,
        ref_lat,
    );

    // 3. Cross-section (optional — also reads from FbVolumeView)
    let cross_section = if include_cross_section {
        crate::mrms_preprocess::build_cross_section(
            &vol_view,
            &prepared,
            (slice_axis_x, slice_axis_z),
            (slice_perp_x, slice_perp_z),
            normalized_range,
            half_width_nm,
        )
    } else {
        None
    };

    // 4. Rasterize the selected bricks into the dense raymarch texture (the
    //    dual index space is resolved inside `build_volume_texture`).
    let texture = crate::mrms_render::build_volume_texture(
        &vol_view,
        fb.footprint_x_milli() as f32 / 1000.0,
        fb.footprint_y_milli() as f32 / 1000.0,
        &prepared,
    )
    .map_err(|e| JsValue::from_str(&e))?;

    // 5. Build result object
    let root = js_sys::Object::new();

    // -- raymarch volume texture (RG8 page table + brick pool + placement + guide extents) --
    let volume_texture = texture.as_ref().map(|tex| -> Result<_, JsValue> {
        Ok(js_object! {
            "width": tex.width,
            "height": tex.height,
            "depth": tex.depth,
            "originXNm": tex.origin_x_nm,
            "originZNm": tex.origin_z_nm,
            "cellSizeXNm": tex.cell_size_x_nm,
            "cellSizeZNm": tex.cell_size_z_nm,
            "baseFeet": tex.base_feet,
            "binSizeFeet": tex.bin_size_feet,
            "coarsenX": tex.coarsen_x,
            "coarsenZ": tex.coarsen_z,
            "pageWidth": tex.page_width,
            "pageHeight": tex.page_height,
            "pageDepth": tex.page_depth,
            "pageTable": js_sys::Uint8Array::from(&tex.page_table[..]),
            "brickCount": tex.brick_count,
            "poolBricksX": tex.pool_bricks_x,
            "poolBricksY": tex.pool_bricks_y,
            "poolBricksZ": tex.pool_bricks_z,
            "pool": js_sys::Uint8Array::from(&tex.pool[..]),
            "filledTexelCount": tex.filled_texel_count,
            "renderedVoxelCount": prepared.declutter_count as u32,
            "maxAbsXNm": tex.max_abs_x_nm,
            "maxAbsZNm": tex.max_abs_z_nm,
            "maxCorrectedTopFeet": tex.max_corrected_top_feet,
        })
    });
    set_prop(
        &root,
        "volumeTexture",
        &or_null(volume_texture.transpose()?),
    )?;

    // -- cross-section --
    let cross_section = cross_section.as_ref().map(|cs| -> Result<_, JsValue> {
        Ok(js_object! {
            "binsX": cs.bins_x as u32,
            "binsY": cs.bins_y as u32,
            "grid": js_sys::Float32Array::from(&cs.grid[..]),
            "phaseGrid": js_sys::Int8Array::from(&cs.phase_grid[..]),
            "topEnvelopeFeet": js_sys::Float32Array::from(&cs.top_envelope_feet[..]),
            "maxTopFeet": cs.max_top_feet,
        })
    });
    set_prop(&root, "crossSection", &or_null(cross_section.transpose()?))?;

    // -- ground reflectivity raster (column max, or lowest echo) --
    let composite = if include_composite {
        let mosaic = match mosaic_product {
            1 => crate::mrms_render::MosaicProduct::Base,
            _ => crate::mrms_render::MosaicProduct::Composite,
        };
        crate::mrms_render::build_composite_surface(
            &vol_view,
            fb.footprint_x_milli() as f32 / 1000.0,
            fb.footprint_y_milli() as f32 / 1000.0,
            min_dbz_tenths,
            pm,
            mosaic,
        )
        .map_err(|e| JsValue::from_str(&e))?
    } else {
        None
    };
    let composite = composite.as_ref().map(|surface| -> Result<_, JsValue> {
        Ok(js_object! {
            "width": surface.width,
            "height": surface.height,
            "originXNm": surface.origin_x_nm,
            "originZNm": surface.origin_z_nm,
            "cellSizeXNm": surface.cell_size_x_nm,
            "cellSizeZNm": surface.cell_size_z_nm,
            "dbzTenths": js_sys::Int16Array::from(&surface.dbz_tenths[..]),
            "phaseCode": js_sys::Uint8Array::from(&surface.phase_code[..]),
            "filledCellCount": surface.filled_cell_count,
            "maxDbzTenths": surface.max_dbz_tenths,
        })
    });
    set_prop(&root, "composite", &or_null(composite.transpose()?))?;

    // -- volume payload — metadata read directly from the FB root. The raw
    //    positional/size columns are not emitted: rendering consumes the
    //    joined `renderVolume` columns instead.
    let lvc: Vec<u32> = fb
        .layer_voxel_counts()
        .map(|v| v.iter().collect())
        .unwrap_or_default();
    // Phase code — u8 column maps straight onto the FB buffer bytes. Kept at
    // full payload length so the worker's debug phase tally covers every
    // voxel, not just the rendered subset.
    let vp_obj = js_object! {
        "voxelCount": fb.brick_count(),
        "generatedAtMs": fb.generated_at_ms() as f64,
        "scanTimeMs": fb.scan_time_ms() as f64,
        "layerCount": fb.layer_count(),
        "layerVoxelCounts": js_sys::Uint32Array::from(&lvc[..]),
        "phaseCode": js_sys::Uint8Array::from(vol_view.phase.bytes()),
    };
    set_prop(&root, "volumePayload", &vp_obj.into())?;

    Ok(root.into())
}

/// Convert SoA echo-top column Vecs into a JS object with Float32Array views.
///
/// The footprint values are uniform (same for every cell), so we create
/// single-element arrays and let the JS side broadcast.
fn echo_top_soa_to_js(
    count: usize,
    x: &[f32],
    z: &[f32],
    y_base: &[f32],
    footprint_x_nm: f32,
    footprint_y_nm: f32,
) -> Result<JsValue, JsValue> {
    let obj = js_object! {
        "count": count as u32,
        "x": js_sys::Float32Array::from(x),
        "z": js_sys::Float32Array::from(z),
        "yBase": js_sys::Float32Array::from(y_base),
        "footprintXNm": footprint_x_nm as f64,
        "footprintYNm": footprint_y_nm as f64,
    };
    Ok(obj.into())
}

// ---------------------------------------------------------------------------
// MRMS Echo-Top — binary decode + prepare (single boundary crossing)
// ---------------------------------------------------------------------------

/// Decode an AVET binary echo-top payload and build prepared surfaces in one WASM call.
///
/// Returns `{ top18, top30, top50, summary }` where each top is an SoA object
/// with Float32Array x/z/yBase columns and scalar footprint values.
#[wasm_bindgen]
pub fn decode_and_prepare_echo_top(
    data: &[u8],
    apply_earth_curvature: bool,
    ref_lat: f64,
) -> Result<JsValue, JsValue> {
    // Verify FB root — no decode/copy for the prepare path
    let fb = flatbuffers::root::<crate::generated::EchoTops>(data)
        .map_err(|e| JsValue::from_str(&format!("AVET payload invalid: {e}")))?;

    // Zero-copy echo-top view for prepare. Column presence/length is
    // validated once here so the prepare loop is free of Option checks.
    let et_view =
        crate::mrms_preprocess::FbEchoTopView::new(&fb).map_err(|e| JsValue::from_str(&e))?;

    let s =
        crate::mrms_preprocess::prepare_echo_top_surfaces(&et_view, apply_earth_curvature, ref_lat);

    let fx = s.footprint_x_nm;
    let fy = s.footprint_y_nm;
    // Summary metadata — read directly from FB root (no owned decode).
    let summary_obj = js_object! {
        "sourceCellCount": fb.source_cell_count(),
        "maxTop18Feet": option_u16_to_js(fb.max_top18_feet()),
        "maxTop30Feet": option_u16_to_js(fb.max_top30_feet()),
        "maxTop50Feet": option_u16_to_js(fb.max_top50_feet()),
        "maxTop60Feet": option_u16_to_js(fb.max_top60_feet()),
    };
    let root = js_object! {
        "top18": echo_top_soa_to_js(s.count18, &s.x18, &s.z18, &s.y_base18, fx, fy)?,
        "top30": echo_top_soa_to_js(s.count30, &s.x30, &s.z30, &s.y_base30, fx, fy)?,
        "top50": echo_top_soa_to_js(s.count50, &s.x50, &s.z50, &s.y_base50, fx, fy)?,
        "summary": summary_obj,
    };

    Ok(root.into())
}

// ---------------------------------------------------------------------------
// Traffic Merge State (stateful)
// ---------------------------------------------------------------------------

/// Stateful traffic merge state held in WASM memory.
///
/// JS creates one instance and calls methods on it. The inner `TrafficState`
/// maintains the track map across calls.
#[wasm_bindgen]
pub struct WasmTrafficState {
    inner: crate::traffic_merge::TrafficState,
}

#[wasm_bindgen]
impl WasmTrafficState {
    /// Create a new empty traffic state.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            inner: crate::traffic_merge::TrafficState::new(),
        }
    }

    /// Number of active tracks.
    #[wasm_bindgen(getter)]
    pub fn track_count(&self) -> usize {
        self.inner.track_count()
    }

    /// Merge incoming traffic binary data + optional backfill history into the state.
    ///
    /// `data`: raw AVTR binary payload (current poll).
    /// `backfill_data`: raw AVTR binary payload (backfill history), or empty slice if none.
    /// `now_ms`: current timestamp in milliseconds.
    /// `history_minutes`: how many minutes of history to keep.
    /// `hide_ground`: whether to exclude ground aircraft.
    ///
    /// Returns a JS object with `{ trackCount, fetchedAtMs, source, error, trackedHexes, returnedHistoryHexes }`.
    pub fn merge(
        &mut self,
        data: &[u8],
        now_ms: f64,
        history_minutes: f64,
        hide_ground: bool,
        backfill_data: &[u8],
    ) -> Result<JsValue, JsValue> {
        let now_ms_i64 = now_ms as i64;

        // Verify and get a reference to the FB root — no decode/copy.
        let fb = flatbuffers::root::<crate::generated::TrafficPayload>(data)
            .map_err(|e| JsValue::from_str(&format!("AVTR payload invalid: {e}")))?;

        // Zero-copy aircraft view — reads directly from the FB buffer.
        let ac_view = crate::traffic_merge::FbAircraftView::new(&fb);

        // Backfill FB (if present).
        let backfill_fb = if !backfill_data.is_empty() {
            Some(
                flatbuffers::root::<crate::generated::TrafficPayload>(backfill_data)
                    .map_err(|e| JsValue::from_str(&format!("backfill AVTR invalid: {e}")))?,
            )
        } else {
            None
        };

        // History still needs owned Vecs for sort/dedup — collect from FB accessors.
        let backfill_history = crate::traffic_merge::collect_fb_history(&fb, backfill_fb.as_ref())
            .map_err(|error| JsValue::from_str(&error))?;

        // Collect tracked hexes directly from FB string vector (zero-copy &str).
        let mut tracked_set = std::collections::HashSet::new();
        let tracked_hexes = js_sys::Array::new();
        if let Some(hex_vec) = fb.ac_hex() {
            for i in 0..fb.aircraft_count() as usize {
                let hex = hex_vec.get(i);
                if !hex.is_empty() && tracked_set.insert(hex) {
                    tracked_hexes.push(&JsValue::from_str(hex));
                }
            }
        }

        // Collect returned history hexes from FB string vectors.
        let mut history_set = std::collections::HashSet::new();
        let returned_history_hexes = js_sys::Array::new();
        collect_fb_history_hexes(&fb, &mut history_set, &returned_history_hexes);
        if let Some(bfb) = backfill_fb.as_ref() {
            collect_fb_history_hexes(bfb, &mut history_set, &returned_history_hexes);
        }

        self.inner.merge(
            &ac_view,
            now_ms_i64,
            history_minutes,
            hide_ground,
            &backfill_history,
        );

        // Read metadata directly from FB.
        let error = if fb.flags() & 1 != 0 {
            fb.error()
        } else {
            None
        };
        let obj = js_object! {
            "trackCount": self.inner.track_count() as u32,
            "fetchedAtMs": fb.fetched_at_ms() as f64,
            "source": or_null(fb.source()),
            "error": or_null(error),
            "trackedHexes": tracked_hexes,
            "returnedHistoryHexes": returned_history_hexes,
        };

        Ok(obj.into())
    }

    /// Recompute tracks (trim history, hide ground, refresh timestamps).
    ///
    /// Returns `{ trackCount: number }`.
    pub fn recompute(
        &mut self,
        now_ms: f64,
        history_minutes: f64,
        hide_ground: bool,
    ) -> Result<JsValue, JsValue> {
        self.inner
            .recompute(now_ms as i64, history_minutes, hide_ground);

        Ok(js_object! { "trackCount": self.inner.track_count() as u32 }.into())
    }

    /// Build render-ready tracks projected to scene coordinates (SoA return).
    ///
    /// `airport_data`: flat Float64Array of `[lat, lon, elevation, ...]` triples.
    ///
    /// Returns a flat JS object with parallel typed arrays (SoA layout):
    /// `{ trackCount, markerPositions: Float32Array, headingDeg: Float32Array,
    ///    altitudeFeet: Float32Array, groundSpeedKt: Float32Array (NaN when unreported),
    ///    flags: Uint8Array, trailPointsFlat: Float32Array, trailOffsets: Uint32Array,
    ///    trailCounts: Uint32Array, hexes: string[], callsignLabels: (string|null)[],
    ///    hash: number }`
    ///
    /// `flags` bit layout: bit 0 = isCurrentlyPresent, bit 1 = isOnGround, bit 2 = valid non-1200 squawk.
    pub fn build_render_tracks(
        &self,
        ref_lat: f64,
        ref_lon: f64,
        airport_data: &[f64],
        vertical_scale: f64,
        apply_earth_curvature: bool,
        show_departed_trails: bool,
    ) -> Result<JsValue, JsValue> {
        // Unpack flat [lat, lon, elev, ...] triples into Vec<SceneAirport>.
        let mut airports: Vec<crate::traffic_merge::SceneAirport> =
            Vec::with_capacity(airport_data.len() / 3);
        let mut i = 0;
        while i + 2 < airport_data.len() {
            airports.push(crate::traffic_merge::SceneAirport {
                lat: airport_data[i],
                lon: airport_data[i + 1],
                elevation_feet: airport_data[i + 2],
            });
            i += 3;
        }

        let (render_tracks, hash) = self.inner.build_render_tracks(
            ref_lat,
            ref_lon,
            &airports,
            vertical_scale,
            apply_earth_curvature,
            show_departed_trails,
        );

        let track_count = render_tracks.len();
        let total_trail_points: usize = render_tracks.iter().map(|rt| rt.trail_points.len()).sum();

        // Build SoA parallel arrays
        let mut marker_positions = Vec::with_capacity(track_count * 3);
        let mut heading_deg = Vec::with_capacity(track_count);
        let mut altitude_feet = Vec::with_capacity(track_count);
        let mut ground_speed_kt = Vec::with_capacity(track_count);
        let mut flags = Vec::with_capacity(track_count);
        let mut trail_offsets: Vec<u32> = Vec::with_capacity(track_count);
        let mut trail_counts: Vec<u32> = Vec::with_capacity(track_count);
        let mut trail_points_flat = Vec::with_capacity(total_trail_points * 3);
        let hexes = js_sys::Array::new_with_length(track_count as u32);
        let callsign_labels = js_sys::Array::new_with_length(track_count as u32);

        let mut point_offset: u32 = 0;
        for (i, rt) in render_tracks.iter().enumerate() {
            marker_positions.push(rt.marker_position[0]);
            marker_positions.push(rt.marker_position[1]);
            marker_positions.push(rt.marker_position[2]);
            heading_deg.push(rt.heading_deg as f32);
            altitude_feet.push(rt.altitude_feet.map_or(f32::NAN, |v| v as f32));
            ground_speed_kt.push(rt.ground_speed_kt.map_or(f32::NAN, |v| v as f32));
            flags.push(
                (if rt.is_currently_present { 1u8 } else { 0 })
                    | (if rt.is_on_ground { 2u8 } else { 0 })
                    | (if rt.has_non_1200_squawk { 4u8 } else { 0 }),
            );
            trail_offsets.push(point_offset);
            trail_counts.push(rt.trail_points.len() as u32);

            for pt in &rt.trail_points {
                trail_points_flat.push(pt[0]);
                trail_points_flat.push(pt[1]);
                trail_points_flat.push(pt[2]);
            }
            point_offset += rt.trail_points.len() as u32;

            hexes.set(i as u32, JsValue::from_str(&rt.hex));
            callsign_labels.set(i as u32, or_null(rt.callsign_label.as_deref()));
        }

        let obj = js_object! {
            "trackCount": track_count as u32,
            "markerPositions": js_sys::Float32Array::from(&marker_positions[..]),
            "headingDeg": js_sys::Float32Array::from(&heading_deg[..]),
            "altitudeFeet": js_sys::Float32Array::from(&altitude_feet[..]),
            "groundSpeedKt": js_sys::Float32Array::from(&ground_speed_kt[..]),
            "flags": js_sys::Uint8Array::from(&flags[..]),
            "trailPointsFlat": js_sys::Float32Array::from(&trail_points_flat[..]),
            "trailOffsets": js_sys::Uint32Array::from(&trail_offsets[..]),
            "trailCounts": js_sys::Uint32Array::from(&trail_counts[..]),
            "hexes": hexes,
            "callsignLabels": callsign_labels,
            "hash": hash as f64,
        };

        Ok(obj.into())
    }

    /// Prune tracks after a fetch error.
    pub fn prune_for_error(&mut self, now_ms: f64, history_minutes: f64) {
        self.inner.prune_for_error(now_ms as i64, history_minutes);
    }
}

#[wasm_bindgen]
pub fn approach_path_resolve_altitudes(params: JsValue) -> Result<JsValue, JsValue> {
    let params: crate::approach_path::ResolveApproachAltitudesParams =
        serde_wasm_bindgen::from_value(params)
            .map_err(|error| js_err("failed to decode approach altitude params", error))?;
    let result = crate::approach_path::resolve_approach_altitudes(params);
    serde_wasm_bindgen::to_value(&result)
        .map_err(|error| js_err("failed to encode approach altitude result", error))
}

#[wasm_bindgen]
pub fn approach_path_compose_scene(params: JsValue) -> Result<JsValue, JsValue> {
    let params: crate::approach_path::ComposeApproachSceneParams =
        serde_wasm_bindgen::from_value(params)
            .map_err(|error| js_err("failed to decode approach scene compose params", error))?;
    let result = crate::approach_path::compose_approach_scene(params);
    serde_wasm_bindgen::to_value(&result)
        .map_err(|error| js_err("failed to encode composed approach scene", error))
}

#[wasm_bindgen]
pub fn approach_path_build_geometry(params: JsValue) -> Result<JsValue, JsValue> {
    let params: crate::approach_path::BuildPathGeometryParams =
        serde_wasm_bindgen::from_value(params)
            .map_err(|error| js_err("failed to decode approach geometry params", error))?;
    let result = crate::approach_path::build_path_geometry(params);
    serde_wasm_bindgen::to_value(&result)
        .map_err(|error| js_err("failed to encode approach geometry result", error))
}

#[wasm_bindgen]
pub fn approach_path_build_hold_protected_area(
    center_x: f64,
    center_z: f64,
    heading_deg: f64,
    leg_length_nm: f64,
    altitude_feet: f64,
    turn_direction: String,
    vertical_scale: f64,
) -> Result<JsValue, JsValue> {
    let result = crate::approach_path::build_hold_protected_area(
        center_x,
        center_z,
        heading_deg,
        leg_length_nm,
        altitude_feet,
        &turn_direction,
        vertical_scale,
    );
    serde_wasm_bindgen::to_value(&result)
        .map_err(|error| js_err("failed to encode hold protected area", error))
}

#[wasm_bindgen]
pub fn approach_path_resolve_hold_leg_length_nm(
    hold_distance_nm: Option<f64>,
    hold_time_minutes: Option<f64>,
    altitude_feet: f64,
) -> f64 {
    crate::approach_path::resolve_hold_leg_length_nm(
        hold_distance_nm,
        hold_time_minutes,
        altitude_feet,
    )
}

#[wasm_bindgen]
pub fn approach_path_build_hold_points(
    center_x: f64,
    center_z: f64,
    heading_deg: f64,
    hold_distance_nm: f64,
    altitude_feet: f64,
    turn_direction: String,
    vertical_scale: f64,
) -> Result<JsValue, JsValue> {
    let result = crate::approach_path::build_hold_geometry(
        center_x,
        center_z,
        heading_deg,
        hold_distance_nm,
        altitude_feet,
        &turn_direction,
        vertical_scale,
    );
    serde_wasm_bindgen::to_value(&result)
        .map_err(|error| js_err("failed to encode hold geometry result", error))
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/// Set a property on a JS object using `Reflect::set`.
fn set_prop(obj: &js_sys::Object, key: &str, value: &JsValue) -> Result<(), JsValue> {
    js_sys::Reflect::set(obj, &JsValue::from_str(key), value)?;
    Ok(())
}

/// Collect unique history hex codes from an FB payload into a set + JS array.
fn collect_fb_history_hexes<'a>(
    fb: &crate::generated::TrafficPayload<'a>,
    set: &mut std::collections::HashSet<&'a str>,
    js_array: &js_sys::Array,
) {
    let hg_count = fb.history_group_count() as usize;
    if let Some(hg_hex) = fb.hg_hex() {
        for i in 0..hg_count {
            let hex = hg_hex.get(i);
            if !hex.is_empty() && set.insert(hex) {
                js_array.push(&JsValue::from_str(hex));
            }
        }
    }
}

/// Convert u16 to JsValue (0 → null, otherwise f32).
fn option_u16_to_js(val: u16) -> JsValue {
    if val == 0 {
        JsValue::NULL
    } else {
        JsValue::from(val as f32)
    }
}

#[wasm_bindgen]
pub struct ProcedureFlight(crate::simulator::Flight);

#[wasm_bindgen]
impl ProcedureFlight {
    #[wasm_bindgen(js_name = missedClimb)]
    pub fn missed_climb(input: JsValue) -> Result<JsValue, JsValue> {
        let procedure: crate::simulator::Procedure =
            serde_wasm_bindgen::from_value(input).map_err(|e| js_err("Malformed procedure", e))?;
        let steps = procedure
            .missed_climb()
            .map_err(|e| js_err("Cannot fly missed climb", e))?;
        serde_wasm_bindgen::to_value(&steps).map_err(|e| js_err("Missed climb", e))
    }

    #[wasm_bindgen(constructor)]
    pub fn new(input: JsValue, altitude_ft: f64, speed_kt: f64) -> Result<Self, JsValue> {
        let procedure =
            serde_wasm_bindgen::from_value(input).map_err(|e| js_err("Malformed procedure", e))?;
        crate::simulator::Flight::new(&procedure, altitude_ft, speed_kt)
            .map(Self)
            .map_err(|e| js_err("Cannot fly procedure", e))
    }

    pub fn install(&mut self, unit: JsValue, approach: &str) -> Result<(), JsValue> {
        let unit =
            serde_wasm_bindgen::from_value(unit).map_err(|e| js_err("Invalid controller", e))?;
        self.0.install(unit, approach).map_err(JsValue::from)
    }

    pub fn control(&mut self, action: JsValue) -> Result<(), JsValue> {
        let action =
            serde_wasm_bindgen::from_value(action).map_err(|e| js_err("Invalid control", e))?;
        self.0.control(action).map_err(JsValue::from)
    }

    pub fn apply(&mut self, controls: JsValue) -> Result<(), JsValue> {
        let controls = serde_wasm_bindgen::from_value(controls)
            .map_err(|e| js_err("Malformed controls", e))?;
        self.0.apply(controls).map_err(JsValue::from)
    }

    pub fn step(&mut self) -> bool {
        self.0.step()
    }

    #[wasm_bindgen(getter,js_name=waitingToga)]
    pub fn waiting_toga(&self) -> bool {
        self.0.waiting_toga()
    }
    pub fn toga(&mut self) -> Result<(), JsValue> {
        self.0.toga().map_err(JsValue::from)
    }
    pub fn acknowledge(&mut self, index: usize) {
        self.0.acknowledge(index);
    }
    pub fn report(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.0.report()).map_err(|e| js_err("Flight report", e))
    }
    pub fn snapshot(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.0.snapshot()).map_err(|e| js_err("Flight snapshot", e))
    }
}
