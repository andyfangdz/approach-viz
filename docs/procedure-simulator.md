# Procedure simulator

Choose **Fly procedure** from a current CIFP approach or open `/simulator?airport=KTEB&procedure=I06-Z`. Historical and reference-only procedures are excluded. The page uses the installed SQLite selection, FAA PDF proxy and plan-view georeference. Zoom to read the plate. GPS ownship shows position and ground track within the plan viewport. A missing plate or invalid georeference produces an error. Training only. Never use this for navigation.

## Exercise

Choose a transition or final, initial altitude and speed, then **Start paused**. Choose Six-pack or Glass at any time. The HSI rotates with magnetic heading. Magenta shows course and lateral deviation (full scale 1 NM). Bank comes from turn rate, pitch from flight-path angle. The point mass has one airspeed, coordinated turns, constant wind and no engine, radio, landing or terrain model.

Acknowledge each call within 15 simulated seconds. Acknowledgement and **Apply autopilot** are independent. Initially maintain the assigned heading, altitude and speed. At 25 seconds set the instructed heading 20 degrees right. At 50 seconds select NAV or LOC to intercept. Keep speed and altitude selected, with mode and bug checks after 20 seconds. HDG follows the magnetic bug, NAV and LOC steer toward the active course with wind correction. VS must point toward the selected altitude and captures ALT. Pause freezes all deadlines. Hiding the tab pauses playback.

Rust advances by 0.1 seconds and records positions every second plus the endpoint. Sustained altitude errors above 200 ft, an incorrect selected altitude or cross-track errors above 0.5 NM after clearance produce findings after five seconds. Debrief awards up to 20 points each for time within lateral and vertical (100 ft) tolerance, 10 for altitude compliance, 15 each for timely replies and control compliance, and 20 for completing the route. Early termination retains the recording. Blue shows actual track and pink the procedure. Only the debrief can import the optional 3D scene. Drag the time slider to inspect the flight. **New flight** discards it.

## Verification

See [worker transport](worker-transport-protocols.md#procedure-simulator). Run `cargo test -p approach-viz-core simulator`, `npm run build:wasm` and `npm run test:workers` to exercise the model and shipped bindings.
