# Validation Expectations

Checklist for verifying parser, render, and data-logic changes.

## Automated Steps (Local)

Run the checks relevant to the change:

1. `npm run format:check` — verify repository formatting.
2. `npm run lint` — ESLint parse/lint checks.
3. `npm run typecheck` — TypeScript compile checks without emit.
4. `npm run build-db` — rebuild SQLite from local sources for data/schema changes. Use `npm run prepare-data` when intentionally refreshing source data.
5. `npm run test` — parser, geometry, layers/options, MRMS, workers, API routes, and reference-resolution tests. `npm run test:references` checks source validation and database materialization independently.
6. `npx next build` — validate the production build against the database just rebuilt. `npm run build` also downloads sources, so reserve it for a full data refresh/build.

`npm test` already includes the parser and geometry suites. Run those narrow commands while iterating; they need not be repeated after the full suite passes. Shared Rust/runtime changes also require `cargo check --workspace --all-targets` and `cargo test --workspace`.

Use the pinned Node 24 runtime with `better-sqlite3` 12.10.0. The earlier 11.10.0 binding could abort the test runner and production server in `Statement::~Statement()` / `RemoveEnvironmentCleanupHook`; changing test isolation only hid the symptom.

## CI Pipeline

CI (`.github/workflows/parser-tests.yml`) runs on every push/PR:

1. `npm run format:check`
2. `npm run lint`
3. `npm run typecheck`
4. `npm run test`
5. `npx next build` — uses `npx next build` (not `npm run build`) so this job does not trigger the FAA data download that `prepare-data` includes.

Separate jobs run alongside it:

- `rust-checks`: `cargo check --workspace` and `cargo test --workspace`.
- `wasm-artifacts`: `npm run check:wasm` (see [Committed WASM](#committed-wasm)).
- `app-smoke`: `npm run prepare-data`, `npx next build`, then `npm run test:smoke:app` against the runner's Google Chrome (see [App Smoke](#app-smoke-headless-browser)). Screenshots are uploaded as the `app-smoke-screenshots` artifact.

Runtime integration tests are intentionally excluded from CI (see below).

## Committed WASM

The browser WASM (`packages/approach-viz-core-wasm/`, `public/approach_viz_core_bg.wasm`) and the server WASM (`packages/approach-viz-server-wasm/`) are committed because Vercel builds have no Rust toolchain. `npm run build:wasm` and `npm run build:wasm:server` run `scripts/wasm/build.sh`, which builds with the rustc, wasm-pack, wasm-bindgen CLI and binaryen versions pinned in `scripts/wasm/toolchain.env` (it downloads the wasm-bindgen release binary into `.tmp/wasm-tools/` itself, because a `cargo install` build embeds different metadata) and remaps the cargo home and checkout paths out of panic strings. With those versions a build is byte-for-byte reproducible on any machine, and the script fails loudly when an installed version differs.

`npm run check:wasm` rebuilds both and fails if the result differs from what is committed, so a Rust change cannot ship without its rebuilt WASM. After changing anything the WASM is built from, rebuild both and commit the output. To bump the toolchain, change `toolchain.env`, rebuild, and prove the new build equivalent (run `npm test` and the smoke tests on it), since every byte changes.

## App Smoke (Headless Browser)

`npm run test:smoke:app` starts `next start` on the built app and the local database (`npm run prepare-data` and `npx next build` first; `--base-url <url>` tests a running server instead) and opens three pages in headless Chromium on SwiftShader WebGL:

1. `/KSBS/R32-Z`: the selectors and minimums must show the approach, and the canvas must show the final (`#00ff88`) and missed (`#ff4444`) path tubes over terrain.
2. `/?view=tracon-2d&tracon=N90`: the STARS DCB and system status area (`N90`) must appear, and the scope must draw its rings and video maps.
3. The same scope switched to 3D with the `VIEW 3D` button: the URL must change to `view=tracon-3d`, and at least half of the 2D scope's gray map pixels must move (moving traffic alone moves about an eighth).

Pixel counts come from screenshots with every DOM overlay hidden. Any uncaught page error, any `console.error` (worker, WASM and shader failures are logged that way), any same-origin error response or failed request fails the run; `/_vercel/` requests are ignored because only Vercel serves them. Traffic and weather are live, so their routes' 5xx answers and third-party errors are printed as warnings. Screenshots go to `.tmp/app-smoke/` (`--out <dir>`). The driver uses `playwright-core` (no bundled browser) for locators and clicks, and finds Chromium like the volume smoke below (`--chromium`, `APPROACHVIZ_CHROMIUM_PATH`, then `PATH`).

## Raymarch Volume GPU Smoke (Local Browser)

Use this after any change to the MRMS volume prepare pass (`crates/approach-viz-core/src/mrms_render.rs::build_volume_texture`), the WASM bridge fields it exposes, or the raymarch shader (`app/scene/nexrad/NexradVolumeRaymarch.tsx`):

1. `npm run build:wasm` — the smoke test renders through the WASM in `packages/approach-viz-core-wasm/`, so it must reflect the Rust you changed.
2. `npm run test:smoke:volume` — bundles `scripts/volume-smoke/harness.tsx` (the real `NexradVolumeRaymarch` in an R3F canvas), serves it locally, and drives headless Chromium on SwiftShader WebGL2 through five scenarios: a wide view with no terrain, a flat ground at 60,000 ft (must render zero pixels), a flat ground at 15,000 ft (must render fewer pixels than the wide view), a close-in view where a seam on an 8-texel page face would show, and a close-in camera under a 15,000 ft ground (zero pixels). Any browser console error or warning fails the run; three.js reports shader compile and link failures there. It also checks the page table and brick pool byte sizes against their reported layouts and that the payload rendered at full source resolution (`coarsen 1x`) inside the brick budget.
3. Look at the screenshots in `.tmp/volume-smoke/` — the coverage counts prove occlusion and compilation, not appearance.

Notes:

- Default input is `fixtures/mrms/kmia-20260907-volume.avmr`, a live AVMR v5 volume captured at KMIA (25.79, -80.29) so the result is repeatable; `--live <lat>,<lon>` fetches a current payload from the runtime and `--payload <file>` uses another capture. A payload with no echo fails loudly rather than passing an empty render.
- The browser is driven over the Chrome DevTools Protocol with Node's built-in WebSocket client, so no browser-automation package is needed. The driver uses `--chromium <path>` or `APPROACHVIZ_CHROMIUM_PATH`, else the first of `chromium`, `chromium-browser`, `google-chrome`, or `google-chrome-stable` on `PATH`, and fails loudly when none is found.
- Not part of CI or `npm run test`: it needs a browser with WebGL2 and takes about a minute on SwiftShader.

## Runtime Integration (Live Network)

Use this when validating deployed runtime service behavior end-to-end:

1. `npm run test:integration:runtime` — verifies traffic (`/v1/traffic/adsbx`, including `historyHexes`-scoped trail history behavior) and MRMS (`/v1/meta`, `/v1/weather/volume`) response structure against the configured runtime base URL.

Notes:

- This suite is intentionally separate from `npm run test` and CI because it requires live internet and upstream data availability.
- Override target host with `RUNTIME_INTEGRATION_BASE_URL` if needed.
- The `.agents/skills/runtime-validate-live` runbook provides an agent-assisted smoke-check workflow for post-deploy validation.
- The `.agents/skills/runtime-stress-traffic-live` runbook provides a reusable high-concurrency stress profile for `/v1/traffic/adsbx` with percentile and error-rate artifacts.

## Manual Spot-Checks

Use the `agent-browser` and `agent-browser-verify` skills against the running local server: open the page, take an interactive snapshot and screenshot, exercise relevant controls, and inspect `console` plus `errors`. Close the browser after verification. The former `test:smoke` command referenced absent files under `.tmp`; it and its unused Playwright test dependency have been removed.

After a successful build, visually verify at least one procedure exercising each of these features:

- RF leg(s)
- AF / DME arc leg(s)
- Hold leg(s)
- Missed approach with CA / DF / HM
- Glidepath inside FAF
- MRMS weather volume rendering (if runtime service is reachable)
- ProbSevere storm-cell overlay rendering (all in-range footprints, optional top caps/labels, movement vectors)
- Live ADS-B traffic overlay (if runtime service is reachable)
- Mobile viewport behavior: viewport is locked to prevent scroll, zoom, and text selection outside form inputs.

## Minima/Plate-Only Procedure Checks

- Verify at least one minima/plate-only procedure (e.g. `KPOU VOR-A`) appears in the selector list, shows minimums + plate, and indicates geometry is unavailable from CIFP.
- Verify the legend remains concise for these procedures (geometry-unavailable status shown in the minimums section, not as long legend copy).

## Simplification Regression Coverage

- Weather proxy tests exercise stalled bodies, a single deadline across the request and body read, 404 without legacy-path retry, query rejection, binary/header forwarding, and HTTP failure statuses.
- Options tests cover saved-state round trips, legacy layer migration, URL precedence, and malformed values.
- Reference pipeline tests cover malformed source data, non-positive circling matches, and SQLite enrichment of FAF VDA, minimums, plates, and missed-climb requirements. Rebuild from local sources before validating clients against the new `approach_options` table.
- Runtime traffic tests cover merge ordering, history thresholds, and an injected SQLite failure followed by persistence recovery while memory remains live.
- `cargo bench --bench traffic_store` (in `services/runtime-rs`) drives the real `TrafficStore` with a deterministic 8,000-aircraft fleet in simulated time and reports CPU per ingest, latency at 5-minute bucket rollovers, query latency, and fingerprints of the live and reloaded-from-SQLite state. Old and new builds must produce identical fingerprints. `--legacy-schema` reproduces the objects older releases left in production databases, `--warm 3700` crosses ring-slot recycling, and `--keep` then `--reuse` times startup on a populated database. Live and reloaded fingerprints differ slightly after a full hour because memory files points under the poll's bucket and SQLite under the point's own bucket; compare old against new builds, not live against reloaded.
- Runtime fallback changes (scan pack format, `mrms_query`, `traffic_query`, the server WASM) are checked with the `scan_pack` example, which proves 2,040 pack-served queries byte-identical to the snapshot path on a real scan and reports the peak heap of one pack query, and with the route tests in `npm run test:routes`, which serve `fixtures/server-wasm/` through the committed server WASM. Traffic refactors are also checked with the `traffic_store` bench fingerprints. See [runtime fallbacks](runtime-fallbacks.md#validation).
- Runtime MRMS tests cover the PNG-packed GRIB2 decoder against the `grib` crate bit for bit (8/16/24-bit samples, negative scale factors, bitmap fallback) and scan ingestion end to end over a local mirror of synthetic scans (`services/runtime-rs/src/weather/testkit.rs`, `pipeline_tests.rs`): dual-pol present/missing/stale/mismatched, missing and corrupt levels, levels stamped off the base level's second, tile grouping. Ingest optimizations are additionally checked on a real scan with the one-shot profile's `Scan fingerprint` (`runtime-profile-ingestion`), which must not change.
