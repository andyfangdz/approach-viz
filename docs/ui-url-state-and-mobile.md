# UI, URL State, and Mobile

User-interface layout, URL-driven state, options panel, mobile adaptations, and PWA metadata.

## URL State

- Airport selection is encoded in the URL path: `/<AIRPORT>` or `/<AIRPORT>/<PROCEDURE_ID>`.
- For `/<AIRPORT>` without a procedure, if that airport appears in `DEFAULT_SELECTIONS`, one matching default approach from `DEFAULT_SELECTIONS` is applied. Explicit `/<AIRPORT>/<PROCEDURE_ID>` is always preserved.
- `KSBS / R32-Z` remains a configured default after FAA removal through a historical fallback. While a current FAA CIFP row exists it is preferred normally; when the fallback is active, selectors and the legend identify it as historical, decommissioned, training-only data and show the captured FAA cycle.
- `KCRQ / R24-X` is preserved from FAA cycle `251225` as a historical training option under the same current-CIFP-wins and labeling rules, but it is not a startup default.
- Surface mode is a query parameter: `?surface=terrain`, `?surface=satellite`, `?surface=map`, or `?surface=3dmap`. FAA plates are an overlay (`?plate=on`), not a surface mode. Legacy `?surface=plate` / `?surface=3dplate` migrate to terrain+plate and satellite+plate.
- Layer visibility is a query parameter: `?layers=-mrms,+echotops` (delta-from-defaults format). `+layerId` turns a default-off layer on; `-layerId` turns a default-on layer off. Omitting `?layers=` means use all defaults. URL layer state takes precedence over localStorage on page load.
- MRMS phase detection mode is a query parameter: `?phaseMode=thermo`. Default (`surface`) is omitted from URL. Values: `thermo` (thermodynamic per-altitude), `surface` (surface precip type for entire column).
- MRMS declutter mode is a query parameter: `?declutter=low`. Default (`all`) is omitted from URL. Values: `all`, `low`, `mid`, `high`.
- ADS-B traffic history duration is a query parameter: `?historyMin=10`. Default (`3`) is omitted from URL. Values: integer 1–30.
- ADS-B callsign label visibility is a query parameter: `?callsigns=1`. Default (`0` / off) is omitted from URL. Values: `0`, `1`.
- In the web TRACON view, the facility selector, Approach button and panel controls occupy a bottom strip. The scope legend starts collapsed. Swipe the display control bar horizontally on narrow screens.
- The TRACON radar view is a query parameter: `?view=tracon-2d` or `?view=tracon-3d`, written with the facility shown (`?tracon=N90`); the approach scene (default) omits both (`?view=scene` is accepted). Unknown facility IDs fall back to following the selected airport. See [TRACON scope](rendering-tracon-scope.md).
- `?phaseMode`, `?declutter`, `?historyMin`, `?callsigns`, `?view`, and `?tracon` all override localStorage on page load (same precedence as `?layers=`).

## Layers Panel

Independent layer toggles control visibility of major scene overlays. The layers panel opens from a stacked-layers FAB between the gear and recenter buttons (bottom-right). It is mutually exclusive with the options panel — opening one closes the other.

| Group         | Layer ID     | Label                | Default |
| ------------- | ------------ | -------------------- | ------- |
| _(ungrouped)_ | `approach`   | Approach             | on      |
| _(ungrouped)_ | `holdareas`  | Hold Protected Areas | off     |
| _(ungrouped)_ | `airspace`   | Airspace             | on      |
| _(ungrouped)_ | `adsb`       | ADS-B Traffic        | on      |
| _(ungrouped)_ | `obstacles`  | Obstacles            | off     |
| Weather       | `mrms`       | MRMS 3D Precip       | off     |
| Weather       | `mosaic`     | Surface Mosaic       | off     |
| Weather       | `probsevere` | ProbSevere           | on      |
| Weather       | `echotops`   | Echo Tops            | off     |
| Weather       | `slice`      | Vertical Slice       | off     |
| Weather       | `guides`     | Altitude Guides      | on      |

Layer state is persisted to both `localStorage` and the `?layers=` URL query parameter.

## Options Panel (Settings)

The options (gear) panel contains per-layer configuration controls organized into sections. Master on/off toggles for layers live in the Layers panel, not here. Sub-controls are disabled when their parent layer is off.

- **General**: `Camera Controls` (`OrbitControls`, `ArcballControls`, `MapControls`), `Vertical Scale` (1.0–15.0×, step 0.5×), `Terrain Radius` (20–80 NM, step 5, default 50), `Flatten Bathymetry` toggle, `Retina Rendering (2x)` toggle.
- **Approach**: `Use Parsed Climb Gradient When Available` (toggles between parsed FAA missed-climb requirements and standard climb-gradient behavior; defaults to parsed when available).
- **ADS-B Traffic**: `Hide Ground Traffic`, `Show Traffic Callsigns`, `Hide Ground Callsign Labels` (applies when callsigns are enabled), `Traffic History` (1–30 min, default 3), `Show Departed Traffic Trails` (controls whether non-current tracks remain rendered as trails inside the history window).
- **MRMS Weather**: `MRMS Phase Detection` (Thermodynamic/Surface Precip Type, default Surface Precip Type), `MRMS Declutter` (All/Low/Mid/High, also cycled with `V` key), `MRMS Threshold` (5–60 dBZ), `MRMS Opacity` (5–100%).
- **Vertical Slice**: `Slice Heading` (0–359°), `Slice Range` (30–140 NM).

All options-panel and layer values are held in one `OptionsState` object and persisted through `usePersistedOptions`. The pure `restoreOptions` function validates saved values, migrates legacy layer flags, and applies URL overrides last. Persistence starts only after hydration. Failed reads or writes are reported through console warnings; a failed read still permits URL overrides, and a failed write leaves in-memory controls usable.

### Last Selection Persistence

- On every airport/approach change, the selection is written to `localStorage` under key `'approach-viz:last-selection'` as `{ airportId, approachId }`.
- When visiting `/` (no airport/approach in URL), the server initially loads a random entry from `DEFAULT_SELECTIONS` (airport+approach pair). On mount, the client reads `'approach-viz:last-selection'` and, when valid, replaces the initial selection with the remembered value.
- Saved-selection restoration and user selections use the same request lifecycle. A newer request or route resync invalidates older results, so a slow restore cannot overwrite a user selection. Unmount also invalidates pending requests. Failed scene loads preserve the previous scene and expose an error.
- The URL is updated via `replaceState` to reflect the restored selection, making it shareable.

## Runtime Status and Debug UI

- When MRMS overlay polling is active, a top-right in-scene status chip (`Loading MRMS...`) appears beneath the navbar/selector region.
- MRMS vertical cross-section mode displays a bottom-center in-scene slice panel with a labeled altitude Y-axis, distance-vs-altitude intensity, and current direct echo-top maxima.
- MRMS echo tops can remain enabled even when `MRMS 3D Precip` is off, allowing top-height visualization without volumetric fill.
- A right-side debug FAB expands into a runtime diagnostics panel with current context plus browser worker availability (`Worker`), service-worker cache status (`supported`, `registered`, `controlling`, active state/scope, synced plate cache cycle), and MRMS/traffic telemetry (enabled/loading/stale/error, offload mode, worker transport mode telemetry (`transfer` for MRMS poll-and-prepare and traffic), traffic feed transport telemetry (`binary`/`json`), explicit traffic worker-error reason messages when worker offload fails, MRMS worker-failure stage/message/timestamp, voxel/track counts, phase mix, MRMS phase-source mode, aux age/timestamp telemetry, poll timestamps, backfill state, and stage timing telemetry in ms for poll/fetch/decode/prep/upload paths).
- In the debug panel, `Context` and `Traffic` sections are collapsed by default to keep the panel compact; `Procedure` and `MRMS` remain independently expandable.
- MRMS and traffic debug panel state is fed from scene overlays via callback props, so telemetry reflects the currently rendered overlay state rather than cached UI assumptions.

## Header and Selector Layout

- Airport/approach selectors use `react-select` searchable comboboxes.
- Airport dropdown options are ordered with `DEFAULT_SELECTIONS` airport IDs first (in configured order), then remaining airports alphabetically by ID.
- When selecting an airport from the dropdown, if that airport appears in `DEFAULT_SELECTIONS`, the selected approach defaults to one matching configured approach. Explicit approach selections made by the user are not overridden.
- Historical fallback options append `historical/decommissioned, training only` plus their source cycle to the approach label. The always-visible FAA disclaimer becomes a historical/decommissioned training-procedure warning, and the legend repeats that warning while stating that current FAA minimums and live plate metadata are not applied. When present, the fallback's own preserved historical plate remains available for training draping.
- Search query state is owned by `HeaderControls` (not `AppClient`) to keep high-frequency keystrokes local to the header and avoid scene re-renders.
- Selector-collapse toggle uses chevron icon states (up/down) with accessible show/hide labels.
- The `View` group switches between `Approach` (the approach scene) and `TRACON` (the radar scope). In TRACON view a `TRACON Facility` picker replaces the airport/approach pickers, and the surface, chart, and plate controls (approach scene only) are hidden. In TRACON view a STARS display control bar (DCB) runs across the top of the scope, holding the scope controls and the `VIEW 2D | 3D` switch; it scrolls horizontally on narrow screens, and the floating controls below it move down by its height. DCB settings are session-only (not in the URL or localStorage).
- Expanded selector controls render as an overlay panel (absolute-positioned beneath the header row), so opening selectors does not push/reflow the scene canvas.

## Camera and Scene Controls

- Bottom-right FAB stack (bottom to top): gear (options), layers, recenter. Recenter camera control is the topmost button in the stack.
- Scene labels (waypoints, holds, runway text, turn constraints, traffic callsigns, obstacles) are drawn inside the WebGL canvas, so selector/options/legend overlays remain above scene text.
- Bottom-right help panel is error-only; static drag/scroll interaction hints are not shown.

## Mobile Defaults (≤ 900 px)

- Selectors are collapsed by default.
- Legend content is collapsed by default.
- Viewport is locked to prevent scroll, zoom, and text selection outside form inputs, keeping the 3D scene full-screen on mobile devices.
- Floating legend/options/recenter controls use safe-area-aware elevated bottom offset (`env(safe-area-inset-bottom) + 68px`) to reduce iOS address-bar overlap.
- The expanded options panel also uses the same safe-area-aware bottom offset.
- Touch/drag interactions in the 3D scene suppress iOS text selection/callout overlays (`user-select: none`, `touch-action: none`), while selector text inputs remain editable.

## App Icons and PWA

- Web manifest at `/manifest.webmanifest` via `app/manifest.ts`.
- App icon assets: `app/favicon.ico`, `app/icon.png`, `app/apple-icon.png` (Next.js metadata file conventions).
- PWA install thumbnails: `public/icon-192.png` and `public/icon-512.png`.
- Theme color for browser chrome/PWA surfaces is configured in `app/layout.tsx` viewport metadata.
