# Data Sources

External data feeds and their ingestion paths.

## CIFP (Coded Instrument Flight Procedures)

- Source: FAA digital products download page (latest archive URL scraped at download time).
- Contains waypoint/leg/altitude geometry for instrument approaches, parsed into SQLite at `build-db` time.
- Current CIFP is the primary source of build-time approach geometry. Two intentional historical exceptions preserve decommissioned procedures for education and training: `KSBS / R32-Z` at `fixtures/historical-approaches/ksbs-r32-z.cifp-260806.json` from FAA CIFP cycle `260806`, and the non-RNP `KCRQ / R24-X` (`RNAV (GPS) X RWY 24`) at `fixtures/historical-approaches/kcrq-r24-x.cifp-251225.json` from cycle `251225`.
- `build-db` uses a historical fixture only when the same airport/procedure ID is absent from the current CIFP, so a current FAA record always wins. Each fixture includes hashes of its exact captured procedure JSON and waypoint rows plus preserved plate metadata; fixture loading validates the PDF byte count, SHA-256, PDF header, and `/GPTS` + `/LPTS` markers.
- Historical fallback rows are stored in `approaches` with `source = historical`, their captured `source_cycle`, and approach-specific preserved waypoint JSON. Scene payloads expose that provenance. Historical geometry is not matched to current minimums, missed-instruction, vertical-profile, or live plate metadata; an exact airport/procedure/source-cycle fixture lookup supplies only its preserved historical plate metadata.

## Simulator radios

`download-data` fetches the APT and FRQ CSV archives from the [FAA 28-day NASR subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/Aero_Data/NASR_Subscription/2026-12-24/) for the CIFP effective date. `lib/cifp/radios.ts` uses `csv-parse` to join `APT_BASE.csv` airport IDs and ICAO identifiers to the serviced facilities in `FRQ.csv`. Missing inputs, invalid headers and mismatched cycles fail database generation. `com_channels` retains primary VHF approach (APCH/P), local control (LCL/P), ATIS and D-ATIS records, including sector text and radio call names.

`nav_stations` stores CIFP localizer and VOR facilities with integer kHz, station variation, beam width, glideslope data and VOR service class as applicable. Rebuild with `npm run prepare-data` when upgrading. See [receiver selection and service limits](procedure-simulator.md#guidance-and-limits).

## Airspace Overlays

- Source: `drnic/faa-airspace-data` GitHub repository (`class_b`, `class_c`, `class_d` GeoJSON).
- Downloaded at `download-data` time and loaded into SQLite for scene-data assembly.

## Minimum Vectoring Altitude Charts

- Source: FAA MVA charts in AIXM 5.1, `https://aeronav.faa.gov/MVA_Charts/aixm/<chart>.xml` (index at the FAA MVA/MIA charts page). The TRACON view uses each facility preset's 3 NM (`FUS3`) chart, named by `mvaChartId` in `lib/tracon-facilities.ts`.
- Charts are revised individually rather than on the CIFP cycle; `download-data` takes the current file and validates that it is an AIXM airspace message. `build-db` parses every sector (polygon with holes, minimum altitude in feet MSL) into `mva_sectors` and records each chart's edition (e.g. `N90_MVA_FUS3_2025_v1`) in `metadata.mva_chart_editions`. A missing or malformed chart fails the build.

## TRACON Video Map Records (CIFP)

- `build-db` also reads VOR and NDB navaids (`navaids`), STAR routes with resolved fix positions (`star_routes`), and restrictive (special use) airspace boundaries (`restrictive_airspace` plus an R-tree) from the same CIFP file, for the TRACON video maps. See [TRACON scope](rendering-tracon-scope.md#video-map-scope-geometryts-shorelinets-traconscopetsx).

## Published Obstacles (FAA Digital Obstacle File)

- Source: FAA daily Digital Obstacle File `https://aeronav.faa.gov/Obst_Data/DAILY_DOF_DAT.ZIP` (fixed-width `DOF.DAT`).
- Downloaded at `download-data` time (header + record-count validated) and parsed by `lib/dof/parser.ts`, which throws on malformed coordinates/heights instead of fabricating values (negative AMSL heights for below-sea-level records are supported); records without a published AMSL height are skipped with a logged count (they cannot be placed vertically without inventing a ground elevation).
- `build-db` loads all parsed records (~647k) into an `obstacles` table plus an `obstacle_rtree` spatial index; the DOF currency date and loaded row count are stored in `metadata`.
- Obstacles are fetched on demand (not in the base scene payload) through the `loadObstaclesAction` server action, parameterized by range (5–80 NM, default 30) and minimum height AGL (0–2,000 ft, default 200 ft — the sectional charting threshold). Obstacles penetrating the FAA TPP 67:1 plan-view charting surface from the runway centerlines are always included regardless of the threshold (`lib/obstacles/plate-significance.ts`). Responses are capped at 2,500 (`MAX_SCENE_OBSTACLES`; charting-surface penetrators kept first, then tallest by AMSL) and carry the uncapped `totalCount` so truncation is surfaced in the UI rather than silent.

## Approach Minimums (MDA/DA)

- Source: `ammaraskar/faa-instrument-approach-db` GitHub release asset `approaches.json`.
- Provides per-approach MDA/DA, visibility, and vertical-profile data (VDA, TCH).
- Also provides official `missed_instructions` text used to parse published missed-climb requirements (`minimum climb of X feet per NM to Y`) for missed-approach vertical-profile rendering when available.
- Matched to CIFP procedures by runway + type-family scoring (see `docs/architecture-data-and-actions.md`).

## FAA Approach Plates (PDF)

- Live source: `aeronav.faa.gov/d-tpp/<cycle>/<plate_file>`.
- `lib/dtpp-cycle.ts` resolves YYMMDD AIRAC effective dates to ordinal YYCC directories (261224 → 2613) for database plate matches, the proxy and service-worker caches. Already numbered directories are preserved.
- Preserved historical source: exact geo-referenced PDF bytes in `fixtures/historical-approaches/plates/`, identified and hash-validated by the adjacent schema-v2 historical fixtures and explicitly included in Next server output tracing. The clients continue extracting `/GPTS` and `/LPTS` from those real PDF bytes; no georeference coordinates are copied into JSON.
- Served through same-origin route `app/api/faa-plate/route.ts` to avoid browser CORS. Exact preserved cycle/filename keys are resolved locally before the route attempts a live FAA fetch.
- The proxy returns a strong `ETag` computed as `"sha256-<hex>"` over the served PDF bytes (not the upstream CDN's validator, which varies by edge), forwards `Last-Modified`, and answers a weak-comparison `If-None-Match` match with `304 Not Modified` so revalidation does not re-send the full plate.
- Plate metadata (`cycle`, `plateFile`) is resolved server-side and included in scene payloads, from current approach-db matching for current/external selections or from the preserved fixture for a historical selection.
- Client service worker caching stores plate responses in D-TPP-cycle-scoped caches. Plate requests, including preserved historical cycles, never trigger eviction; older cycle caches are purged only when the app reports a new official active `dtppCycle`.

## Terrain Elevation Tiles

- Source: Terrarium PNG tiles from `https://elevation-tiles-prod.s3.amazonaws.com/terrarium`.
- Used by Terrain wireframe surface mode (default 50 NM radius, adjustable 20–80 NM).
- Client service worker applies cache-first caching with non-blocking writes and bounded cache size for Terrarium tile requests.

## Google 3D Tiles (Satellite/3D Plate Surfaces)

- Source: Google Maps 3D Tiles API `https://tile.googleapis.com/v1/3dtiles/*`.
- Used by `Satellite` and `3D Plate` surface modes for curved photoreal terrain.
- Google 3D tile requests rely on browser-native HTTP caching (no custom service-worker tile caching).

## Live ADS-B Traffic

- Source: ADSB Exchange tar1090 `binCraft+zstd` feed (`/re-api/?binCraft&zstd&box=...`).
- Fetched/decoded by the Rust runtime service (`services/runtime-rs`) endpoint `/v1/traffic/adsbx`; Next.js route `app/api/traffic/adsbx/route.ts` proxies it and, when the runtime is down, fetches the same feed for the request's box directly (current aircraft only; see [runtime fallbacks](runtime-fallbacks.md#traffic)).
- Runtime traffic endpoint can emit JSON (default) or compact binary wire payloads (`format=binary`, `application/vnd.approach-viz.traffic.v4`) for browser worker ingestion.
- Runtime continuously polls ADS-B Exchange at 1 Hz across four US regions (CONUS, Alaska, Hawaii, Puerto Rico/USVI). Queries are served from memory (current tracks plus a 12-bucket history ring with a 0.5° presence grid); a disk-backed SQLite store (`RUNTIME_STORAGE_DIR/traffic-store.db`) persists the same state for restart recovery.
- SQLite holds live per-aircraft state in `traffic_tracks` and one hour of history points in a fixed 12-slot ring of 5-minute tables (`traffic_points_ring_s<slot>`). Point tables have no secondary indexes: nothing queries them except the startup load, which reads in rowid (insertion, per-aircraft timestamp) order.
- One writer thread owns the SQLite connection. It keeps a mirror of the persisted track rows, merges each snapshot against that mirror instead of reading tracks back, skips rows whose merged state is unchanged, and advances the mirror only after the transaction commits. Transient lock errors retry the SQLite transaction only; the memory merge runs once per snapshot.
- Startup drops the maintenance earlier releases attached: the triggers that kept `R*Tree` mirrors of tracks and points current, the track `R*Tree`, and the extra track indexes. These are schema-only or track-sized changes, so startup stays fast. Freeing a large table reads every page of it, which on the production volume took longer than the 60-second deploy health window. Each ring slot's legacy `R*Tree` and time/hex indexes are dropped when the slot is next recycled. Expired slots are recycled by dropping and recreating their table, which also replaces the older `AUTOINCREMENT` definition, so all 12 slots are clean within an hour. Pre-ring `traffic_points`/`traffic_points_p*` tables and `traffic_partitions` are neither written nor read and are left for an offline cleanup (drop them with the service stopped, then `VACUUM`). Freed pages stay in the file's freelist and are reused.
- Retention is enforced in the ingest loop by reassigning expired ring slots as buckets roll forward and pruning stale live-track rows.
- WAL maintenance runs in a low-priority background writer task: periodic `wal_checkpoint(PASSIVE)` plus cooldown-gated `wal_checkpoint(TRUNCATE)` only when WAL size is above threshold.
- Primary host override: `RUNTIME_ADSBX_TAR1090_BASE_URL` (legacy alias: `ADSBX_TAR1090_BASE_URL`); optional comma-separated fallback hosts: `RUNTIME_ADSBX_TAR1090_FALLBACK_BASE_URLS` (legacy alias: `ADSBX_TAR1090_FALLBACK_BASE_URLS`).

## MRMS 3D Volumetric Weather

- Source: NOAA MRMS AWS open data bucket `s3://noaa-mrms-pds` (`CONUS/MergedReflectivityQC_<height_km>` products).
- Ingestion is event-driven in the Rust runtime service (`services/runtime-rs`) running on OCI: SNS topic `NewMRMSObject` publishes to SQS, and the service ingests complete scans once per timestamp instead of per-client poll.
- The service fetches/decode-checks all reflectivity levels (`00.50..19.00 km`) plus level-matched dual-pol products (`MergedZdr_<level>`, `MergedRhoHV_<level>`), decodes GRIB2 (structure through the Rust `grib` crate, PNG-packed samples through an exact lookup-table/arithmetic path), computes phase-coded voxels, ingests direct echo-top products (`EchoTop_18_00.50`, `EchoTop_30_00.50`, `EchoTop_50_00.50`, `EchoTop_60_00.50`), and stores compact zstd-compressed snapshots.
- Phase resolution is thermodynamic-first and incorporates `PrecipFlag_00.00`, `Model_0degC_Height_00.50`, `Model_WetBulbTemp_00.50`, `Model_SurfaceTemp_00.50`, `BrightBandTopHeight_00.00`, `BrightBandBottomHeight_00.00`, and `RadarQualityIndex_00.00`; dual-pol (`Zdr`/`RhoHV`) acts as a weighted correction layer rather than a hard first-pass classifier.
- Dual-pol fields are fetched for the same timestamp and altitude slice as reflectivity when available. When dual-pol is sparse/lagging beyond 5 minutes ingest switches to latest available dual-pol timestamps, flags fallback in debug telemetry, and down-weights stale corrections to prevent cycle-mismatch artifacts.
- NOAA publishes a scan in waves (base level, then most levels ~30 s later, the highest ~95 s after the key timestamp), so the ingest waits per object for up to a 180 s publication window and pending timestamps are ingested newest-first. On ~8% of scans some reflectivity levels are stamped 1-6 s off the base level's, so a level's file is found by exact key or, failing that, the neighbor stamped within 10 s. Dual-pol products publish every 5 minutes with one stamp for all levels.
- Query responses are served as compact binary payloads (`application/vnd.approach-viz.mrms.v5`) containing pre-filtered voxel subsets around request origin (`lat/lon/minDbz/maxRangeNm`); merged-brick span records reduce client draw load.
- Echo-top responses are always AVET binary (`application/vnd.approach-viz.echo-tops.v3`); there is no JSON variant.
- The Next.js routes `app/api/weather/nexrad/route.ts` and `app/api/weather/nexrad/echo-tops/route.ts` proxy to the Rust runtime endpoints; the app's MRMS worker decodes binary reflectivity and binary AVET echo-top payloads directly.
- Snapshot storage is bounded to `5 GB` (oldest scans pruned first) to fit the OCI host disk budget.

## MRMS ProbSevere Storm Cells

- Source: NOAA MRMS ProbSevere object feed `https://mrms.ncep.noaa.gov/ProbSevere/PROBSEVERE/` (`MRMS_PROBSEVERE_*.json`).
- Next.js route `app/api/weather/nexrad/prob-severe/route.ts` fetches the latest ProbSevere JSON object list, normalizes feature polygons/metadata, and returns range-filtered storm cells around request origin (`lat/lon/maxRangeNm`).
- Normalized response includes polygon geometry, centroid, optional top height derived with `REF20` -> `REF10` -> `EchoTop_50` fallback (nullable when unavailable), and `MOTION_EAST`/`MOTION_SOUTH` vector components for movement-direction rendering.
- Route output keeps all in-range features; missing top metrics do not remove cells from the response.

## Airport Coverage

- The airport/approach selectors expose all airports present in parsed FAA CIFP data (not a curated list).
- Selectors use `react-select` searchable comboboxes.
- Selector data merges current CIFP procedures, the conditional historical training fallbacks, and minima/plate-only procedures that lack CIFP geometry. Historical and external-only options both carry explicit source labels; external-only entries still display minimums and plates while indicating geometry is unavailable.
