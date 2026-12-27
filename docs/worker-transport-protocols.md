# Worker Transport Protocols

## Scope

This document defines client <-> worker communication for:

- Procedure simulation (`app/simulator/flight.worker.ts`)
- Picker filtering (`app/app-client/filter.worker.ts`)
- Approach-path compute (`app/scene/approach-path/approach.worker.ts`)
- MRMS poll/decode/prepare (`app/scene/nexrad/nexrad.worker.ts`)
- Traffic merge/render (`app/scene/traffic/traffic.worker.ts`)
- Chart tile streaming and 3D-map compositing (`app/scene/chart/chart-tiles.worker.ts`)
- Terrain, elevation sampling, and airspace geometry (`app/scene/geometry/scene-geometry.worker.ts`)
- Scene label atlases (`app/scene/labels/label-atlas.worker.ts`)
- HDR environment decode (`app/scene/environment/hdr.worker.ts`)

## Comlink Worker Client

All workers expose a typed class via `Comlink.expose()` on the worker side. Clients use `Comlink.wrap<T>()` to obtain a typed async proxy.

Most worker clients extend `ComlinkedWorkerClient<T>` (`app/scene/shared/comlinked-worker-client.ts`), which handles:

- Typed proxy via `Comlink.wrap<T>()`
- Per-call timeout with in-flight tracking
- Error mapping to `WorkerClientError` codes (`timeout`, `worker-error`, `message-error`, `terminated`, `cancelled`, `application`)
- In-flight tracking for `cancelAllPending()` and `dispose()`
- Worker `error`/`messageerror` event handling

The chart tiles worker uses `Comlink.wrap()` directly (no `ComlinkedWorkerClient`) since it creates per-use workers and doesn't need timeout/cancel/error-code tracking.

## Transport

All workers use `Comlink.transfer()` to zero-copy transfer typed arrays (`ArrayBuffer`, `ImageBitmap`) from worker to main thread. No SharedArrayBuffer or cross-origin isolation is required.

## Transport Matrix

| Pipeline                                                                  | Transport                | Transferables                                                                    | Failure Policy                                     |
| ------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------- |
| Procedure simulator                                                       | Comlink proxy + transfer | Aircraft pose in a Float64Array, structured instruments and findings             | Clear flight and dispose worker on failure         |
| Filter                                                                    | Comlink proxy            | No                                                                               | Dispose + recreate worker on failure               |
| Approach altitude/path/hold                                               | Comlink proxy + transfer | Path tube (positions/normals/uvs/index), dashed polyline; structured hold points | Dispose + recreate worker on failure               |
| MRMS `pollAndPrepare`                                                     | Comlink proxy + transfer | Volume payload, prepared volume, cross-section, echo-top SoA buffers             | Dispose + recreate worker on failure               |
| MRMS `rePrepare`                                                          | Comlink proxy + transfer | Prepared volume, cross-section buffers                                           | Dispose + recreate worker on failure               |
| Traffic (`reset`/`ingestBinary`/`ingestRuntime`/`recompute`/`pruneError`) | Comlink proxy + transfer | Marker positions, flags, trail segments, marker matrices, heading segments       | Transient errors surface without permanent disable |
| Chart tiles `streamTiles`                                                 | Comlink proxy + callback | Raw RGBA tile batches (`ChartTileBatch`) via `Comlink.transfer()` in callback    | Worker terminated on cleanup/cancel                |
| Chart tiles `composeChartTexture`                                         | Comlink proxy + transfer | One composited `ImageBitmap`                                                     | Worker terminated on cleanup/cancel                |
| Scene geometry (terrain, elevation, airspace)                             | Comlink proxy + transfer | Mesh/index buffers, heightfield + page max, drape mesh, airspace buffers         | Dispose + recreate worker on failure               |
| Label atlas `rasterize`                                                   | Comlink proxy + transfer | Premultiplied RGBA atlas + entry table                                           | Dispose + recreate worker on failure               |
| HDR environment `decode`                                                  | Comlink proxy + transfer | Half-float texels                                                                | One-shot worker; failure retried on remount        |

## Procedure Simulator

Each [flight](procedure-simulator.md) owns one worker and one WASM `ProcedureFlight`. The worker receives the airport reference, magnetic variation, waypoint list, optional transition, final and missed legs, TCH, procedure identifier and type, station and minima, radio data, channel spacing and DG selection, lesson and missed flags, starting altitude, speed and controller (unit and procedure type) in `start`. The worker installs the selected controller before the first snapshot. Optional `gpsInstalled` defaults to true. [GPS NAV](procedure-simulator-gps.md) adds `ToggleSource`, `OBS`, `Course` (magnetic degrees in OBS) and `Unsuspend` control events. The optional `gps` readout carries the active waypoint, bearing, distance, ETE, GPS needle, GP deviation, phase, service and OBS/SUSP status independently of the selected CDI source. The shared NAV 1 selector sends one `ToggleSource` event. The worker returns `gps.needle` as `needle` when GPS is selected and the tuned receiver needle otherwise. `nav2` always follows the second radio. Its `command` method accepts run, pause, rate, control (a key or a single numeric selector event), ack (message index), toga, read and end. The [aircraft profile](procedure-simulator-aircraft.md) defines the limits. Speed controls and measured `speedKt` use KIAS. The worker also reports `tasKt`, `maxKias` and optional level-flight `cruisePower` as [RPM, percent BHP]. Updates carry structured controls, panel annunciations and references, optional flight director commands, instruments, active leg guidance, a separate receiver needle (deviation and scale in degrees for radio or NM for GPS, optional flag and TO/FROM), altimeter setting, controller call with expected readback and instructor hint, passed fixes, findings and a transferred five-element `Float64Array` pose. Completion and end attach the Rust report, including controller log, grade, procedure, sampled MSL track and `missedCrossings`. Each restricted post-MAP crossing records its simulation time, zero-based index in the passed sequence, leg kind, published restriction, assigned and selected altitudes, measured altitude, physical result (`met`) and climb exception (`performanceLimited`). The index distinguishes a fix crossing from a subsequent hold at the same fix. No flight computation runs on the UI thread.

The selected receiver’s `service` and `deviationFt` describe the signal. On GPS the deviation comes from `gps.gpDeviationFt` even during VNAV. A missing value flags the KI 209A vertical input. The controller’s `panel.glide` identifies the available APR pitch mode, `panel.glideArmed` indicates arming and `controls.vertical` reports capture. A KAP 140 can therefore report GS while the receiver continues to report LPV.

The cockpit passes `radioData` (airport COM channels, runway and nearby CIFP stations), `narrow` and `dg` at startup. The worker passes `Radio: [index, input]` actions to Rust for tuning, swaps, ring steps, OBS, volume, ident, fine tuning and mic selection. Index 0 is the primary unit. `ToggleSource` changes NAV 1/GPS, `Dg` selects course coupling, and `Repeat` and `CheckIn` operate on the selected COM. Snapshot fields include `radios`, `idents`, the selected `needle`, independent `nav2` and the received `transmission` or instructor `briefing`. Channels use integer kHz. Calls include `khz`, `text` and `spoken`, with the same two strings on `readback` and optional `checkIn`. Only `text` appears on screen.

A 50 ms worker timer accumulates 100 ms simulation steps, retaining the remainder across pauses and rate changes. Each callback consumes at most 250 ms of wall time. Commands first settle elapsed time at the old settings. The Rust completion flag stops the batch and timer immediately. Only commands request full snapshots. While running the client schedules the next read 150 ms after a reply.

The client gives calls ten seconds and uses a monotonically increasing request number to discard superseded results. A rejected control edit leaves applied settings intact. Worker errors (including while paused), message failures and failed requests terminate the worker and clear its session. End reads a final paused snapshot and frees WASM before disposal. Reset and selection changes terminate the old worker even if initialization is pending.

## Traffic Runtime Wire Format

- Runtime endpoint `/v1/traffic/adsbx` accepts `format=binary` and emits `application/vnd.approach-viz.traffic.v4`.
- AVTR v4 uses FlatBuffers with parallel aircraft columns. The optional `ac_squawk` column holds four packed octal digits per aircraft (`uint16`, one digit per nibble, `0xffff` for missing). Older payloads without this column have unknown squawks. The runtime JSON field is a four-character string or `null`.
- Both runtime and direct fallback read the [tar1090 binCraft squawk](https://github.com/wiedehopf/tar1090/blob/master/html/formatter.js) at byte 32, little-endian, only when byte 76 has bit 2 set. A current report replaces or clears the cached code. SQLite adds a nullable `squawk` column on first open of an older database.
- Worker uses WASM to deserialize and merge/prune/project.
- Main thread only constructs URLs/backfill policy; worker performs network fetch + decode for `ingestRuntime`.

## Traffic Worker Protocol

### Files

- Client: `app/scene/traffic/traffic-worker-client.ts`
- Worker: `app/scene/traffic/traffic.worker.ts`
- Binary payload decode: handled by WASM (`FbAircraftView` + `collect_fb_history` in `crates/approach-viz-core/src/traffic_merge.rs`)

### Operations

- `reset()` — clear state
- `ingestBinary(payloadBuffer, historyPayloadBuffer, options)` — decode + merge binary payloads
- `ingestRuntime(primaryUrl, followupUrl, options)` — worker fetches + decodes runtime payloads
- `recompute(options)` — recompute render buffers from current state
- `pruneError(options)` — mark errored aircraft for pruning

All methods return `TrafficWorkerResult` with render buffers transferred via `Comlink.transfer()`. The worker expands the WASM render SoA into upload-ready draw buffers (`buildTrafficDrawBuffers` in `app/scene/traffic/traffic-draw-buffers.ts`): trail line segments, one translation matrix per current aircraft in `InstancedMesh` layout, heading-tick segments, and the active track indices callsign labels read. Client wraps result into `TrafficProcessResult` with typed array views.

WASM render flags use bit 0 for current presence, bit 1 for ground and bit 2 for a valid non-1200 squawk. The traffic worker combines bit 2 with flight ID availability in the TRACON `targetIdentity` buffer. The [scope](rendering-tracon-scope.md) uses it to choose the default data block.

## MRMS Worker Protocol

### Files

- Client: `app/scene/nexrad/nexrad-worker-client.ts`
- Worker: `app/scene/nexrad/nexrad.worker.ts`

### Operations

- `pollAndPrepare(options)` — fetch volume + echo-tops from runtime, decode via WASM, prepare volume/cross-section, return all data via `Comlink.transfer()`
- `rePrepare(options)` — re-decode cached volume buffer with new parameters (minDbz, phaseMode, declutterMode, cross-section settings)

Transfer lists include all typed array buffers from: volume payload (`xNm`, `zNm`, `dbz`, `spanX`, `spanY`, `phaseCode`), prepared volume (`validIndices`, `yBase`, `heightBase`, `correctedBottomFeet`, `correctedTopFeet`, `effectivePhaseCode`, `declutterIndices`), cross-section (`grid`, `phaseGrid`, `topEnvelopeFeet`), and echo-top SoA (`x`, `z`, `yBase` per threshold).

Singleton management: module-level `sharedClient` with `activePollPromise` guard to serialize concurrent polls.

## Approach Worker Protocol

### Files

- Client: `app/scene/approach-path/approach-worker-client.ts`
- Worker: `app/scene/approach-path/approach.worker.ts`

### Operations

- `resolveAltitudes(params)` — invokes the shared Rust WASM engine for altitude resolution, then `compose_approach_scene` for FAF-append / MAP-extension / hold listing
- `buildPathGeometry(params)` — invokes the shared Rust WASM engine for path geometry, splits the path at `dashedBelowY` (the minimums), sweeps the solid part into a `TubeGeometry`, and transfers the indexed tube buffers plus the dashed below-minimums polyline

- `buildHoldGeometry(params)` — resolves hold length, racetrack points, and optional protected rings in the worker and returns render-ready tuples. `HoldPattern.tsx` only renders that result; it does not initialize WASM on the main thread.

Failure policy: client disposes the current worker and recreates on next attempt.

## Filter Worker Protocol

### Files

- Client: `app/app-client/filter-worker-client.ts`
- Worker: `app/app-client/filter.worker.ts`

### Operation

- `filter(options, query)` — returns filtered `SelectOption[]`

Failure policy: client disposes the current worker and recreates on next attempt.

## Chart Tiles Worker Protocol

### Files

- Worker: `app/scene/chart/chart-tiles.worker.ts`
- Consumer: `app/scene/ChartMapSurface.tsx`

### Operations

- `streamTiles(params, onBatch)` — fetches tiles with a concurrency pool, decodes each to raw 256x256 straight-alpha RGBA on an `OffscreenCanvas`, and delivers `ChartTileBatch` (tile coordinates plus the tiles' pixels back to back) through a Comlink callback in batches of 8, or after 40 ms for a partial batch. Batches are delivered in order and awaited before the callback is released and `ChartStreamSummary` returned. The callback uses Comlink's remote type; checking `releaseProxy` with `in` is invalid because Comlink supplies it through a proxy getter.
- `composeChartTexture({ base, overlay })` — fetches the base range and optional TAC overlay and composites them on one `OffscreenCanvas`, drawn south-up so the returned `ImageBitmap` uploads with `flipY = false`.

Consumer creates per-use workers (not singleton). Two-pass preview+detail streaming for flat map mode. Workers are terminated on effect cleanup.

## Scene Geometry Worker Protocol

### Files

- Client: `app/scene/geometry/scene-geometry-client.ts`
- Worker: `app/scene/geometry/scene-geometry.worker.ts`
- Builders: `app/scene/terrain/terrain-mesh.ts`, `app/scene/terrain/terrarium.ts`, `app/scene/nexrad/nexrad-ground.ts`, `app/scene/nexrad/nexrad-drape.ts`, `app/scene/airspace/airspace-geometry.ts`

### Operations

- `buildTerrainMesh({ refLat, refLon, radiusNm })` — z10 Terrarium raster to positions, normals, triangle index, and a wireframe edge index over the same vertices; `null` when every tile failed.
- `loadElevation(raster)` — loads (or reuses) an elevation raster and reports `ready` / `unavailable`. The raster stays in the worker (LRU of 4; failed or empty loads are not cached); `useElevationRaster` holds the request as a handle.
- `buildGroundHeightfield(raster, grid, applyEarthCurvature, refLat)` — the volume's ground heightfield and per-page maximum.
- `buildMosaicDrape(raster, params)` — the surface mosaic's terrain-draped mesh.
- `buildAirspace(features, refLat, refLon, airportElevationFeet)` — extruded sector triangles and edge segments per feature, `null` for sectors without volume.

## Label Atlas Worker Protocol

- Client: `app/scene/labels/label-atlas-client.ts`; worker: `app/scene/labels/label-atlas.worker.ts`; layout math: `app/scene/labels/label-atlas.ts`.
- `rasterize(entries, pixelRatio)` — measures and draws every `(text, style)` entry (font, text-shadow glow, optional chip box) into one shelf-packed `OffscreenCanvas`, premultiplies it, and returns the pixels with a per-entry table of UVs and CSS size. `SceneLabels` requests a new atlas only when a label's text or style is missing from the current one.

## HDR Environment Worker Protocol

- `app/scene/environment/hdr.worker.ts` `decode(url)` fetches drei's `night` preset HDR and parses it with the same `RGBELoader`, returning half-float texels. `SceneEnvironment` suspends on it exactly as `<Environment preset="night">` did.

## Runtime and Debug Telemetry

Runtime debug panel fields currently expose:

- Worker availability: `Worker`
- MRMS: offload mode, decode transport (`transfer` / `worker-error`), prepare transport (`transfer` / `worker-error`), worker failure diagnostics
- Traffic: offload mode, feed transport (`binary` / `json`), worker transport (`transfer`), worker error reason, stage timings

These fields explain whether the active worker protocol is healthy and which transport path is in use.
