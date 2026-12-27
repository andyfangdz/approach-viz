# AGENTS.md

## Project

`approach-viz` visualizes FAA instrument approaches in 3D on the web with terrain, airspace, live ADS-B traffic, and MRMS weather.

- Web: Next.js 16 App Router, React Compiler, TypeScript, react-three-fiber, Three.js.
- Compute: Cargo workspace containing `approach-viz-core`, `approach-viz-runtime`, and `approach-viz-server-wasm`. Core is shared with the web client through WASM.
- Data/operations: SQLite, FAA CIFP/D-TPP/DOF/MVA charts, MRMS SNS/SQS, ADSB Exchange, Ubuntu ARM64 runtime on Windows Dev Kit, Cloudflare Tunnel/R2 (weather scan packs), Datadog instrumentation.

## Maintenance and Engineering Rules

- Update this file when commands, dependencies, architecture, or contracts change. Keep detailed behavior in the linked documentation; this file is an index, not a changelog.
- Update the relevant `docs/rendering-*.md` files for rendering changes.
- Fail loudly on broken required data or computation. Do not substitute invented values for sourced/computed values. Distinguish missing records from malformed input.
- Preserve current FAA precedence over historical training fixtures. Historical geometry must not acquire current minimums, vertical profiles, missed-climb instructions, or live plate matches.
- Keep domain policy in one owner. Approach geometry and traffic/weather computation belong in shared Rust. Approach-reference matching and enrichment run once during database generation.
- Worker transport uses Comlink transferables; cross-origin isolation and a Datadog intake relay are not required.
- Keep expensive web computation in workers. There is no synchronous fallback for approach geometry (including path tubes), MRMS prepare/decode, traffic processing and draw buffers, selector filtering, chart tile decode/compositing, terrain meshes, elevation sampling, airspace extrusion, label rasterization, or the HDR environment decode.
- The web canvas renders on demand. Code that changes the scene outside React props (instance uploads, uniforms, texture copies, material patches) calls `invalidate()`. In-scene text goes through `SceneLabels`, never drei `<Html>`, which re-projects every frame.
- Keep `.tmp/`, generated bindings, build output, and downloaded data out of formatting/lint scans.

## Commands

| Purpose                         | Command                                                           |
| ------------------------------- | ----------------------------------------------------------------- |
| Install                         | `npm install`                                                     |
| Download FAA/source data        | `npm run download-data`                                           |
| Build SQLite from local sources | `npm run build-db`                                                |
| Download and build data         | `npm run prepare-data`                                            |
| Web development                 | `npm run dev`                                                     |
| Web production build/start      | `npm run build` / `npm run start`                                 |
| Service worker                  | `npm run build:sw`                                                |
| Format/lint/types               | `npm run format:check` / `npm run lint` / `npm run typecheck`     |
| Web/data tests                  | `npm test`                                                        |
| Reference pipeline regressions  | `npm run test:references`                                         |
| Rust validation                 | `cargo check --workspace` / `cargo test --workspace`              |
| WASM build                      | `npm run build:wasm`                                              |
| Browser verification            | `agent-browser open http://localhost:3000` (browser skills)       |
| Live runtime integration        | `npm run test:integration:runtime`                                |
| Raymarch volume GPU smoke       | `npm run test:smoke:volume`                                       |
| Server WASM build (committed)   | `npm run build:wasm:server`                                       |
| Committed WASM matches source   | `npm run check:wasm`                                              |
| App browser smoke               | `npm run test:smoke:app`                                          |
| Scan pack equivalence           | `cargo run --release -p approach-viz-runtime --example scan_pack` |

`npm run build` refreshes source data. Use `npx next build` when validating against an already rebuilt local database. `npm test` includes parser, geometry, layers/options, MRMS, workers, routes, and database reference resolution; it does not run Rust or live-network tests.

Use the pinned Node 24 runtime with `better-sqlite3` 12.10.0. The previous 11.x binding crashed during statement cleanup on Node 24; reinstall dependencies after updating. Browser verification uses the globally installed `agent-browser` CLI, separate from application dependencies.

Anti-slop lint is also available as `npm run lint:anti-slop`. Its TypeScript plugin is loaded through `node --import tsx`; retain the pinned `git+https://` dependency/lockfile URL so CI can clone without SSH. Rules live in `.oxlintrc.json`.

WASM builds go through `scripts/wasm/build.sh`, which requires the exact rustc, `wasm-pack`, `wasm-bindgen` CLI release (the script downloads it into `.tmp/`; a `cargo install` build embeds different metadata) and binaryen (`wasm-opt`) versions in `scripts/wasm/toolchain.env` so the committed WASM is reproducible byte for byte; CI's `wasm-artifacts` job (`npm run check:wasm`) rebuilds both packages and fails when they differ from the commit. Binaryen older than 117 produces a broken externref artifact. See [validation](docs/validation.md#committed-wasm).

`npm run test:smoke:app` opens the built app (`next start` on the local database) in headless Chromium: the KSBS R32-Z approach scene and the N90 TRACON scope in 2D and 3D. It fails on page errors, console errors, same-origin error responses, or an unrendered canvas, and runs in CI's `app-smoke` job after `prepare-data`; live traffic/weather upstream failures are only warnings.

`npm run test:smoke:volume` renders the real `NexradVolumeRaymarch` over the shipped WASM decoder in headless Chromium (SwiftShader WebGL2) against `fixtures/mrms/kmia-20260907-volume.avmr` and fails on shader errors, on budget coarsening, or on a broken terrain-occlusion invariant; `--live <lat>,<lon>` uses current weather and `APPROACHVIZ_CHROMIUM_PATH` picks the browser. Run it after changing the volume prepare pass, its WASM fields, or the raymarch shader; it is not part of CI or `npm test`. See [validation](docs/validation.md).

The server WASM (`packages/approach-viz-server-wasm/`, from `crates/approach-viz-server-wasm`) is committed like the browser WASM because the Vercel build has no Rust toolchain; rebuild it after changing `mrms_query`, `mrms_pack`, `traffic_query`, or that crate. The `scan_pack` example takes a stored `*.avsn.zst` snapshot and proves pack-served queries byte-identical to the snapshot path. Route tests use `fixtures/server-wasm/`, kept current by core tests (`UPDATE_SERVER_FIXTURES=1`). See [runtime fallbacks](docs/runtime-fallbacks.md).

## Ownership and Contracts

- `scripts/` and `lib/`: data generation, parsers, SQLite and spatial access. `build-db` validates required reference JSON (including unique approach names per airport), resolves directly from source objects without an intermediate minima table, materializes `approach_options` with resolved reference metadata, enriches `approaches.data_json`, and publishes the completed database by rename. The web server consumes that database. Rebuild existing databases after schema changes.
- `fixtures/historical-approaches/`: SHA-256-validated `KSBS/R32-Z` (cycle `260806`) and `KCRQ/R24-X` (`251225`) JSON/PDF fixtures. Insert only when that exact procedure is absent from current CIFP. Preserve per-procedure waypoints and geo-referenced PDFs. Selectors/title/legend identify historical procedures as decommissioned and training-only. KSBS remains a configured web default; KCRQ does not become one.
- `app/actions-lib/`: server scene assembly reads resolved options/references; it does not rematch FAA metadata. Required database/schema/geoid failures propagate. Build-time matching helpers currently live alongside the action serialization types.
- `app/scene/geometry/`, `app/scene/labels/`, `app/scene/shared/async-shader-compiler.tsx`: the scene-geometry worker (terrain mesh, Terrarium rasters and all elevation sampling, airspace), the worker-rasterized label system, and async shader linking before first draw. See [performance](docs/rendering-performance.md) and [worker protocols](docs/worker-transport-protocols.md).
- `app/app-client/`: `useSceneSelection` owns selection requests and rejects superseded results, including saved-selection restores and route changes. `usePersistedOptions` owns one typed options object; `options-state.ts` handles validation, legacy migration, and URL precedence. Storage failures are reported without losing in-memory controls.
- `crates/approach-viz-core/src/simulator/` and `app/simulator/`: the [procedure simulator](docs/procedure-simulator.md) runs at `/simulator` for current CIFP procedures. Rust owns conversion, fixed-step guidance, ATC, recording and grades. The cockpit uses the georeferenced FAA plate. Only debrief can load the 3D replay. A dedicated Comlink worker owns each flight. Run `npm run test:workers` for shipped-WASM and session regressions. Rebuild SQLite for regional and terminal beacons, MAP identity, altitude bounds, runway threshold elevations and resolved TCH. Run `node scripts/sweep-simulator.mjs` against that database to verify final and missed sequencing through the terminating hold and check each stepped missed crossing. The WASM `ProcedureFlight.missedClimb` check also exercises the vertical model independently of lateral route support.
- `crates/approach-viz-core/src/approach_path/`: altitude resolution, path/hold geometry, protected areas, and scene composition. The web approach worker uses `compose_approach_scene`; transitions, missed-path extension, hold sizing, and absolute-MSL coordinate contracts are documented in the rendering guides.
- `services/runtime-rs/`: MRMS ingest/query and ADS-B cache/query. The binary calls the library’s `run()` entry point; service modules and their tests have one compilation owner. MRMS ingest runs one task per level that waits for NOAA publication and reduces decoded grids to sparse voxel inputs; PNG-packed GRIB2 decodes through an exact lookup path that must stay bit-identical to the `grib` crate, and a scan is published before it is persisted. Prove ingest optimizations with the one-shot profile's `Scan fingerprint` (unchanged before/after). Responses are gzip level 3 on the zlib-rs backend because compression, not payload construction, dominated query CPU; profile with `perf` before optimizing (`services/runtime-rs` release builds keep debug info). Traffic memory and SQLite advance independently but share merge/history-sampling policy; the writer merges against its committed mirror of SQLite rather than reading rows back. Memory remains live after a failed persistence transaction; later ingests retry persistence. Prove traffic store changes with `cargo bench --bench traffic_store` (fingerprints unchanged old vs new; `--legacy-schema` for the production schema). Startup must not free large tables: on the production volume that reads every page and exceeds the 60-second deploy health window.
- `crates/approach-viz-core/src/mrms_query/` and `mrms_pack.rs`: MRMS query validation, windowing, brick merging, AVMR/AVET encoding, and the R2 scan pack format. The runtime (in-memory snapshot) and the web weather route (packs in R2, through `crates/approach-viz-server-wasm`) both answer weather queries through this code and must stay byte-identical; tile and echo-top order are part of that contract.
- `crates/approach-viz-core/src/traffic_query.rs`: traffic query parsing, binCraft decoding, current-aircraft ranking, and AVTR encoding, shared by the runtime and the web traffic route's direct fallback. The fallback's selection must equal what the runtime store reports for a single poll (`direct_fallback_matches_a_store_holding_one_poll`); prove traffic refactors with the `traffic_store` bench fingerprints.
- `app/scene/tracon/`, `app/app-client/tracon/`, and `lib/tracon-facilities.ts`: the web TRACON view of a whole facility (N90, SCT, …) in STARS form. The FAA data has no TRACON boundaries, so a facility preset lists only its member airports; the scope center and range are computed from their positions, and a missing member is an error. It renders in the same canvas re-framed on the facility: 2D is a north-up orthographic scope, 3D the perspective camera. Video maps come from FAA data only: shoreline traced from Terrarium in the scene-geometry worker; runways, approach finals and fixes, navaids, STAR routes, and special use airspace from the CIFP; each preset's FAA MVA chart (AIXM, downloaded by `download-data` from the preset's `mvaChartId`); Class B/C/D. `build-db` parses them into `navaids`, `star_routes`, `restrictive_airspace`, and `mva_sectors`, and an unresolvable STAR fix or malformed chart fails the build. The video map geometry, STARS weather levels (computed in the MRMS worker), data-block text, and the DCB/SSA/compass-rose helpers are pure modules; target buffers are built in the traffic worker from the shared render tracks with the DCB's HISTORY/PTL values. The main thread chooses block kind (flight ID and squawk, altitude filter, selection and Quick Look), places leaders using the active text metrics (shortening or leaving off blocks that would overprint) and thins map labels per view. Scope settings, including brightness and ring placement, are session-only. The canvas and compass share the space between the DCB and bottom controls. See [TRACON scope](docs/rendering-tracon-scope.md).
- `app/scene/nexrad/` and `crates/approach-viz-core/src/mrms_render.rs`: the web reflectivity volume is one raymarched box over a sparse page table (one entry per `8^3`-texel page) and a pool of apron-padded bricks built in Rust (`build_volume_texture`); full source resolution up to `MAX_VOLUME_BRICKS = 8192`, whole-footprint coarsening past it, empty pages jumped per ray, terrain occlusion gated by a per-page ground maximum. See [volume rendering](docs/rendering-weather-volume.md).
- Runtime wire contracts: `/v1/weather/volume` uses AVMR v5; `/v1/weather/echo-tops` always returns AVET v3 (no JSON variant; `Accept` is ignored); `/v1/traffic/adsbx` uses JSON or AVTR v4 via `format=binary`, with an optional [squawk column](docs/worker-transport-protocols.md#traffic-runtime-wire-format). The legacy weather aliases `/v1/volume` and `/v1/echo-tops` were removed. With `RUNTIME_R2_*` configured (host env file `/etc/approach-viz-runtime/r2-publish.env`), each scan is published as an `AVSP` v1 scan pack plus `<prefix>/latest.json`; all four variables or none, and the manifest never moves backwards.
- Web weather proxies share an 8-second deadline covering every attempt and the body read. With `WEATHER_R2_*` set (all or none) they answer from R2 scan packs while the published scan is under 15 minutes old and fall back to the runtime, or the reverse when stale; malformed queries return 400, failure of every source 502, and deadline expiry 504. The web traffic proxy answers binary requests directly from ADS-B Exchange (current aircraft, no history) when the runtime fails or returns a 5xx. FAA PDF proxy limits and ETag semantics are documented separately.

## Operational Skills

Use the matching `.agents/skills/` runbook for runtime deployment, live validation, ingestion profiling, route profiling, and traffic stress testing. Production is `windows-dev-kit` (SSH user `andy`, port 2222), served at `https://approach-runtime.andyfang.app` by its dedicated Cloudflare Tunnel. Runtime deployment requires an explicit host and reuses its existing SQS configuration; `scripts/runtime/deploy_oci.sh` keeps its historical filename, discovers the remote user/group/home, loads host-only AWS/R2 env files, backs up the binary, and rolls back on failed health checks. Cloudflare is the default ingress mode; Funnel changes require explicit `RUNTIME_DEPLOY_EXPOSURE=tailscale-funnel`. See [runtime hosting and rollback](docs/runtime-hosting.md). The old OCI runtime is disabled; do not redeploy it or consume its retained queue concurrently.

For approach-path rendering changes, use `approach-plate-visual-check` to compare computed geometry against the official geo-referenced FAA plate. Its dump helper uses the same shared composition export as the clients.

SNS/SQS provisioning and audits use `python3 scripts/mrms/setup_sns_sqs.py`; `--audit-only` is read-only. Cleanup requires the explicit stale-subscription/queue flags. The script verifies the MRMS filter policy, and runtime acknowledgements use batch deletion.

## Documentation Index

- Architecture: [overview](docs/architecture-overview.md), [data/actions](docs/architecture-data-and-actions.md), [client/scene](docs/architecture-client-and-scene.md), [worker protocols](docs/worker-transport-protocols.md).
- Weather: [Rust pipeline](docs/mrms-rust-pipeline.md), [runtime hosting and rollback](docs/runtime-hosting.md), [runtime fallbacks (R2 packs, direct traffic)](docs/runtime-fallbacks.md), [phase methodology](docs/mrms-phase-methodology.md), [volume rendering](docs/rendering-weather-volume.md), [storm cells](docs/rendering-storm-cells.md).
- Geometry/rendering: [coordinates](docs/rendering-coordinate-system.md), [approaches](docs/rendering-approach-geometry.md), [TRACON scope](docs/rendering-tracon-scope.md), [surfaces](docs/rendering-surface-modes.md), [obstacles](docs/rendering-obstacles.md), [performance](docs/rendering-performance.md).
- Product/validation: [sources](docs/data-sources.md), [UI/URL/mobile](docs/ui-url-state-and-mobile.md), [validation](docs/validation.md).
- Decision rationale and deferred alternatives: `.agents/notes/`; these are not another source of current behavior.
