# Cessna 172S procedure trainer

The [aircraft profile](../crates/approach-viz-core/src/simulator/aircraft.json) supplies Rust, the briefing, both instrument panels and the sweep. The [Rust reader](../crates/approach-viz-core/src/simulator/aircraft.rs) embeds the file in WASM. Replace the data together and rebuild the browser WASM when changing aircraft. The tables describe one weight, configuration and atmosphere. This point mass is for procedure practice only.

## Airspeed indicator

The [Cessna Model 172S POH and FAA-approved AFM for N552SP, Figures 2-1 and 2-2](https://www.efcokc.com/planes/552SPPOH.pdf#page=48) supplies the limits. [Section 7](https://www.efcokc.com/planes/552SPPOH.pdf#page=216) confirms the markings. All values below are **KIAS**.

| Marking  |   Range | Meaning                    |
| -------- | ------: | -------------------------- |
| White    |   40–85 | VSO to VFE with full flaps |
| Green    |  48–129 | VS1 clean to VNO           |
| Yellow   | 129–163 | Caution range above VNO    |
| Red line |     163 | VNE                        |

VFE at 10° is 110 KIAS. The white arc still ends at 85. The stall markings are indicated speeds at maximum weight. The specifications on page iv give calibrated speeds instead.

The [Plane4You photo of 172S SP-CMW](https://www.plane4you.eu/public/upload/offer/980/images/49719/cessna-172s-sp-cmw-for-sale-by-plane4you-aircraft-sales-center-83.jpg) and a [front-on 172 ASI close-up](https://global.discourse-cdn.com/infiniteflight/original/3X/5/8/58684b33e70246ad99f2d9a29320be1d7fc9a3f3.JPG) show 40 through 200, labels every 20 and ticks every 5. The white arc sits outside green. The photo-based angles in `dialDegrees` run clockwise from twelve o'clock, one per label. The needle, ticks and arcs interpolate between the same angles. The G5-style tape uses the same limits on a linear scale and clips to the current speed window. The manual TAS correction wheel is omitted.

## Power and flight performance

- **Assumptions.** Fixed 2,550 lb, flaps up, standard temperature, pressure altitude equal to MSL. No fuel burn, density variation due to weather, propeller dynamics, stall simulation or bank penalty. A clean instrument missed starts at TOGA. The [Section 4 balked landing](https://www.efcokc.com/planes/552SPPOH.pdf#page=101) with flaps extended is a different configuration.
- **Approach.** The default 70 KIAS is the midpoint of the [65–75 KIAS clean normal landing range](https://www.efcokc.com/planes/552SPPOH.pdf#page=101). It is a training choice for the whole approach. The POH gives 60–70 with flaps down. The trainer keeps the pilot's selection through the MAP.
- **Airspeed conversion.** [Figure 5-1](https://www.efcokc.com/planes/552SPPOH.pdf#page=129) gives clean KCAS at 50 through 160 KIAS in 10 kt increments. Interpolate, approximate equivalent speed by calibrated speed at low Mach, then [divide by the square root of the density ratio](https://www.uwyo.edu/atsc/directory/faculty/french-research/class_materials/lutze_airspeed.pdf#page=14). The standard troposphere factor for altitude in feet is `(1 − 0.00000687559 × ft)^−2.12794`. Motion, wind correction, turn bank and flight-path angle use true speed. The ASI and speed bug stay indicated.
- **Cruise.** [Figure 5-8, both sheets](https://www.efcokc.com/planes/552SPPOH.pdf#page=139) gives standard-day [KTAS, RPM, percent BHP] triples for lean cruise every 2,000 ft from 2,000 to 12,000. At 2,000 ft, 2,400 RPM gives 64% and 110 KTAS. Level flight holds zero vertical speed. The readout interpolates power at the current TAS between adjacent speed rows and then between altitudes, only where the table brackets the inputs. [Section 4](https://www.efcokc.com/planes/552SPPOH.pdf#page=100) lists 2,100–2,700 RPM and recommends at most 75% for cruise. Some table points exceed that recommendation.
- **Climb.** Use [Figure 5-7](https://www.efcokc.com/planes/552SPPOH.pdf#page=138), the standard-temperature companion to [Figure 5-6](https://www.efcokc.com/planes/552SPPOH.pdf#page=137). Full throttle, mixture leaned above 3,000 ft for maximum RPM. The rows are [Vy KIAS, ft/min] from sea level through 12,000 ft. Interpolate rates linearly and round interpolated Vy to whole knots. Below sea level use the sea-level row. TOGA selects Vy, with the existing 2 kt/s speed response. Grading independently integrates the ideal Vy rate toward the assignment even if the pilot changes the bug. Nominal climb-leg length integrates true speed and climb rate in 50 ft slices. To 10,000 ft this gives 19.7 min and 25.82 NM. The POH's separate cumulative columns give 20 min and 27 NM.
- **Descent.** Section 4 leaves power to the pilot. Use reduced power with a 500 ft/min ALT descent, tapering for capture. VS and GS can descend at up to 800 ft/min. A 3° path at 70 kt groundspeed needs about 372 ft/min. The 500 and 800 figures are trainer choices informed by the [Section 3 emergency cloud descent example at 70–80 KIAS](https://www.efcokc.com/planes/552SPPOH.pdf#page=77). They are neither normal descent requirements nor aircraft limits. No descent RPM is inferred.
- **Turns.** All modes limit heading change to 3°/s. See the [POH 60-second reversal](https://www.efcokc.com/planes/552SPPOH.pdf#page=76) and [FAA Instrument Flying Handbook, p. 7-19](https://www.faa.gov/sites/faa.gov/files/pilots/FAA-H-8083-15B.pdf#page=180). Coordinated bank follows `atan(TAS × angular rate / g)` in SI units. After a climb, a course or heading intercept must still have a forward intersection after the nominal standard-rate turn at Vy.

| Pressure altitude (ft) |   0 | 1,000 | 2,000 | 3,000 | 4,000 | 5,000 | 6,000 | 7,000 | 8,000 | 9,000 | 10,000 | 11,000 | 12,000 |
| ---------------------- | --: | ----: | ----: | ----: | ----: | ----: | ----: | ----: | ----: | ----: | -----: | -----: | -----: |
| Vy (KIAS)              |  74 |    73 |    73 |    73 |    73 |    73 |    73 |    73 |    72 |    72 |     72 |     72 |     72 |
| Climb (ft/min)         | 730 |   695 |   655 |   620 |   600 |   550 |   505 |   455 |   410 |   360 |    315 |    265 |    220 |

## Target handling

Rust rejects invalid starting values and out-of-range numeric entries without changing the flight. Panel wheel and VS adjustments stop at the available limits. The minimum selected speed is 65 KIAS. The maximum is the fastest tabulated level cruise at that altitude converted to KIAS and rounded down, using the 2,000 ft row below that altitude. It is deliberately more conservative than the structural VNO marking. The highest supported altitude is the last climb row, 12,000 ft, even though the [published service ceiling](https://www.efcokc.com/planes/552SPPOH.pdf#page=8) is 14,000 ft. Setup rejects higher targets and restrictions without extrapolating the tables.

Headless VS accepts −800 through +730 ft/min. Applying VS also checks direction and the available climb at the selected speed and current altitude. Off Vy the point mass estimates the fraction of full climb as `max(0, 1 − ((IAS − Vy) / (maxIAS − Vy))²)`, using the unrounded cruise bound. This smooth reduction is a modeling assumption. Each tick caps actual vertical speed in every mode at the current capability, including during speed changes. The speed bug decreases if the cruise bound drops below it during a climb. A steep GS or short leg may therefore produce a real deviation in the exercise.

## Sweep on cycle 261224

This historical comparison predates the [receiver and chart matching changes](procedure-simulator.md#grading-and-verification). The same 10,166 current procedures were tested before and after. Completion requires sequencing the missed through the hold. The original sweep counted violations only on stepped procedures. For the all-route comparison, both WASM builds were also scored over every restricted missed crossing, including repeated hold restrictions.

| Measure                          | Previous 110 kt, 1,200 ft/min | 172S 70 KIAS, then Vy |
| -------------------------------- | ----------------------------: | --------------------: |
| Completed                        |                         9,829 |                 9,744 |
| With validated descent geometry  |                         7,608 |                 7,562 |
| All restricted missed crossings  |                        28,881 |                28,646 |
| All violations beyond 100 ft     |                            50 |                   180 |
| Stepped procedures completed     |                         9,003 |                 8,941 |
| Stepped crossings graded         |                        27,079 |                26,890 |
| Stepped violations beyond 100 ft |                            29 |                   134 |

With [GPS NAV sequencing](procedure-simulator-gps.md#regression-check), 179 crossings remain performance-limited. In the original aircraft comparison, all 180 shortfalls (134 on stepped procedures) were beyond the model’s full-power Vy climb at crossing time. None incurred a pilot crossing penalty. The run had no timeouts. Setup rejected 99 routes above the performance table. Changed climb distances and turn radii also changed which intercepts and short legs were supported. Of 9,301 stepped routes, 9,229 passed the vertical-only check, 71 exceeded the table and KMHV/R30 lacked an altitude at MEDGE.

Replaying the original 29 by procedure and leg sequence gave 26 repeat shortfalls, one within tolerance and two outside the profile. The smallest repeat deficit was 367 ft at KLGD/NDB-B. Even crediting an extra 0.3 NM for early fix capture at 70 kt and 730 ft/min adds only 188 ft. PAYA/L11 crossed YAK at 2,320 ft against 2,400, within the 100 ft grading tolerance but still below the published minimum. KAXX/R17 and KEGE/RNV-D start above 12,000 ft and require missed targets of 14,000 and 14,600 ft respectively. The sweep cannot grade those two. These results describe the modeled path, weight, timing and atmosphere. They cannot establish real-world procedure feasibility or obstacle clearance.
