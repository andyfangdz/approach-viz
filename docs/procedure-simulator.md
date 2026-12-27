# Procedure simulator

Use **Fly procedure** in the Approach view for an airport and current CIFP procedure. The exercise runs in the browser. The visualization's live layers can still make their usual requests. Flight state never goes to the runtime.

## Try KTEB R06-Y

1. Open `/KTEB/R06-Y` and choose **Fly procedure**. Leave **Final segment only** selected. The briefing lists VINGS → LEESY → DANDY → TORBY on cycle 261224. The page always reads the installed database.
2. Choose **Start paused**. The default training setup is 3,000 ft MSL, 110 kt, calm wind, HDG and ALT. These editable starting values are synthetic. They do not represent a published descent or ATC clearance.
3. Select NAV and **Apply autopilot**, then **Run**. Change playback speed at any time. For an intercept exercise, start in HDG, turn 30° right for about 45 simulated seconds, then select NAV and apply again.
4. To practice a descent, set a lower ALT bug, select VS, enter a negative ft/min rate and apply. VS must point toward the new altitude. Capture switches back to ALT. The assigned altitude is an independent exercise target. Leaving it at 3,000 ft demonstrates the altitude findings.
5. **Pause** freezes simulation time. Hiding the page pauses it too. **Reset** starts another paused flight at 1× with the original route and starting values. **End session** stops the worker and removes the aircraft while retaining the last readings and findings. Closing the panel, selecting another procedure or leaving Approach view discards the session. There is no saved flight or replay.

White values are measured state. Blue values and modes show applied controls. Editing a field or selecting a mode only changes the draft until **Apply autopilot**. Heading, course and wind-from direction are magnetic. XTK is positive to the right of course. The magenta CDI moves toward the course, saturating at ±1 NM. The gold aircraft is independent of live traffic. Use the regular scene camera to pan or zoom if a transition starts outside the view.

## What can be flown

The simulator takes the current SQLite scene's final legs, optionally preceded by one transition. Historical training fixtures, reference-only options and TRACON are excluded. The flight uses the raw procedure legs, never the renderer's extended path, runway join, vertical profile or missed segment.

- An initial IF supplies the starting position. A repeated IF at a transition/final join must identify the same fix. TF uses the bearing between projected fixes. CF requires a published magnetic course and the airport's magnetic variation. The inbound line passes through the terminating fix.
- Only straight IF/TF/CF sequences are supported. Missing waypoints, invalid coordinates, courses, magnetic variation or ordering, discontinuous joins, consecutive fixes at most 0.3 NM apart and unsupported terminators fail explicitly. Lookup uses the shared airport-qualified ID followed by its enroute ID. The parser keeps airport records separate from airspace records and reads altitude bounds from the description field. Rebuild older databases with `npm run build-db`.
- The active fix can display a single altitude, lower bound or upper bound. Between-altitude restrictions need a second altitude absent from the contract and are rejected. Published restrictions are not graded.
- No arcs, holds, procedure turns, altitude-terminated legs, glidepath/GS, missed approach, terrain avoidance or landing. Flight ends on capture of the last sourced fix, which can be the FAF. This is a simplified training visualization. Do not use it for navigation.

## Model and findings

`crates/approach-viz-core/src/simulator/` owns conversion, the fixed 0.1-second point-mass model, magnetic conversion, guidance, capture, findings and scene coordinates. Rust computes in the airport's east/south NM plane. Speed is a single true airspeed in knots, changing by at most 2 kt/s. The model adds a constant wind vector. Turns take the shortest direction at up to 3°/s. HDG steers the bug. NAV steers toward a point up to 0.9 NM ahead along the course, with wind correction. LOC uses 0.5 NM lookahead without a radio model. After passing abeam outside capture range the controller steers back toward the fix. Sequencing requires entering the 0.3 NM radius in any mode.

ALT closes the altitude error at up to 1,200 ft/min. VS uses the requested rate until capture. Each of the following conditions generates one timestamped finding after five continuous simulation seconds. Recovery re-arms the check and retains the finding.

- Selected altitude differs from the assignment by more than 1 ft.
- Aircraft altitude differs from the assignment by more than 200 ft.
- Absolute cross-track error exceeds 0.5 NM, including intentional HDG vectors.

Changing the assignment restarts the two altitude checks. Findings record the active fix and measured deviation or target. No scripted controller, score or native UI is included.

## Implementation and verification

The browser binding `ProcedureFlight` exposes construction from a procedure and training altitude/speed, atomic `apply`, `step`, `snapshot` and `free`. A step returns true only when it captures the last fix. Further steps leave the final snapshot frozen without active guidance. The [worker protocol](worker-transport-protocols.md#procedure-simulator) describes timing and cleanup. The [coordinate guide](rendering-coordinate-system.md) covers the marker.

Run `cargo test -p approach-viz-core simulator`, rebuild with `npm run build:wasm` after Rust changes and run `npm run test:workers`. The web tests parse a small FAA cycle 261224 fixture and execute the committed public WASM, compare the package bytes, and exercise scheduling, stale responses and failed workers. No database or network is needed for those tests. Use `npm run dev` for the manual exercise above.
