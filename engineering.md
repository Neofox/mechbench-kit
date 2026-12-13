## Fabrication budget

You have 110 units in addition to the mass, size and count limits in [construction](construction.md). Use `validate` to see the exact breakdown. In TypeScript call `engineering(creature, rules)` after validation. Component costs, sensor costs, supply and drive totals are rounded to three decimal places as defined in the engine.

| Category | Cost |
| --- | --- |
| Hardware | 1 per part, another 1 per cam, 0.25 per standard joint or the [chosen mount cost](#joint-strength-and-fatigue). A lugged wheel adds `0.5 + 0.15 × count` |
| Suspension | 0.75 per spring and damper assembly, 1 per tendon |
| Drive | Per motor, `2 + 1.5 × abs(log2(ratio)) + 4.5 × (efficiency − 0.55) + 0.8 × cooling + 2.5 × regen + 1.5 × (reinforcement − 1)` |
| Transmission | `1 + 0.5 × outputs.length + 0.5 × abs(log2(abs(ratio))) + torque / rules.maxTorque` |
| Variable reduction | Add `1 + log2(high / low)` to the transmission |
| Hydraulic cylinder | Add `1 + 0.25 × area² + 0.05 / response` to the default motor cost |
| Suction or gripper pad | `2 + 3 × force / (4 × rules.maxTorque)` per pad in the drive budget |
| Sealed volume | `1 + 0.4 × flotation` per sealed box in the hardware budget |
| Probes | `(0.75 + 0.06 × range) / (1 + 0.1 × latency + 0.2 × (interval − 1) + 3 × resolution)` per channel |
| Supply | `12 × capacity / rules.energy + 8 × power / rules.maxBatteryPower` |

A full battery provides 24,000 J and shares 520 W across all motors. A smaller pack frees fabrication units for more linkage, instrument coverage or more efficient motors. Set `creature.battery` to e.g. `{"capacity":18000,"power":390}`. Each value must be 10–100% of its ruleset maximum. Both default to the maximum. Battery mass is included in the declared assembly mass by convention. The runner charges fabrication cost and does not add a hidden rigid body.

## Field hardware

### Hydraulic cylinders and moving ballast

A powered prismatic joint can use a double-acting cylinder. Give it limits and an axis, omit `drive`, and choose a relative piston `area` of 1–4 and a pressure `response` time of 0.02–0.3 s.

```json
{"id":"ram","type":"prismatic","a":"stern","b":"bow","axis":[1,0,0],"anchor":[0,0.1,0],"limits":[-0.04,0.85],"motor":true,"hydraulic":{"area":2,"response":0.035}}
```

The only command on this channel is `pressure` from −1 to 1. For example, a feedback controller can aim for 30 cm of extension.

Pressure starts at zero and closes a fraction `1 − exp(−dt / response)` of the gap to the command per physics tick. A zero command ramps down. An omitted command or empty pack vents immediately. Read this filtered request in `obs.joints.ram.pressure` or `frame.mechanics.motors.ram.pressure`. Actual force also depends on power, speed, wear and heat. At full pressure the nominal stall force is `area × rules.maxTorque` N and no-load speed is `14 / area` m/s. Pump efficiency is 72%. The cylinder shares the motor count, 220 W per-actuator limit and battery with the other drives.

### Grippers and suction

Attach a single `pad` to a box. Give it an ID unique among all pads, joints and transmissions. Choose the local outward unit normal of a face, for example `[0,-1,0]` for the underside. Rate its force from 1 to `4 × rules.maxTorque` N. Each pad occupies one motor slot.

```json
{"id":"bow","shape":"box","position":[0.53,0.14,0],"size":[0.94,0.28,1.08],"mass":2.2,"friction":0.08,"pad":{"id":"seal","mode":"suction","normal":[0,-1,0],"force":106}}
```

Send `{seal:{grip:1}}` for full power. Grip `g` ranges from 0 to 1 and defaults to 0. The pad needs a Rapier contact on its chosen side with a static or moving course body, at most 1 mm apart. It uses the average point of the single eligible patch with the most contacts. Let `F` be the rated force capped by the active trial limit and multiplied by `g`.

| Mode | Contact conditions | Action before power limits |
| --- | --- | --- |
| `suction` | At least three points, opposing normals aligned within cosine ≥ 0.98 | Pulls into the surface at F. Ordinary friction resists slip. |
| `gripper` | At least one point, alignment ≥ 0.8, surface friction ≥ 0.3 | Pulls inward at 0.25 F and resists slip relative to the surface at up to 0.96 F, capped at the impulse needed to stop sliding. |

Both modes can slip or peel away. The runner charges `2g` W while commanded and another `0.14 × F` W while attached, plus a conservative estimate of linear and angular work at 72% efficiency. Pads draw first in part order and throttle to respect the per-actuator and shared power limits. An empty pack releases all pads. This contact model omits seal deformation, tooth flex and pad temperature.

Read `obs.pads.seal` or `frame.mechanics.pads.seal` for the last tick's `engaged`, actual `force` in N, `power` in W and world-space `point` when engaged. Total drive power includes pads.

### Flywheels and continuously variable gearing

To store kinetic energy, hinge a heavy smooth wheel through its center, fit a motor and couple it to a [transmission](#clutches-gear-trains-and-differentials). It starts at rest. Its axial inertia is `mass × radius² / 2`. Increasing either value consumes mass or clearance. Spin up with the clutch open, then engage to drive an axle.

```json
{"id":"front","input":"shaft","outputs":["fl","fr"],"torque":11,"ratio":2.6,"range":[1.2,3.4]}
```

Set a positive interval with `0.25 ≤ low < high ≤ 4` containing the initial ratio. Send `{front:{ratio:2.4}}` for a shift at up to 1.5 ratio units per second with the clutch engaged. Omitting the command holds the ratio at full engagement. A clutch command like `{front:{clutch:0}}` holds the ratio and controls torque transfer. Only one of these commands may be sent per transmission per call. Shifting changes the velocity constraint. The bounded clutch impulse dissipates slip energy. Shift control itself has no separate electrical cost.

With any variable transmission fitted, `obs.gearbox.front` and `frame.mechanics.gearbox.front` show the current `ratio` and `clutch` for that transmission. The same fields are available for every other transmission on the assembly.

### Flotation and flexible structures

Give a box extra sealed volume in liters with `"flotation":18`. The minimum is 0.1 L. The maximum is half its geometric volume or 30 L, whichever is smaller. A part with dimensions x, y, z in meters also displaces `min(0.25 × mass, 250 × x × y × z)` liters by default. Water applies drag and an upward force of `9.81 × total liters × submerged fraction` N per part. The submerged fraction uses the vertical span of the rotated shape. Read `obs.weather.waterLevel` relative to the creature center and `waterDepth` on terrain scan samples where available. A sealed hull alone cannot propel a floating creature.

Build a flexible beam by joining short sections with limited spring hinges. Each section has its own mass, collision shape and fatigue limits at its mounts.

## Joint strength and fatigue

A mount carries loads between parts, even when the joint has no motor. A landing can break a lightly built axle on impact. Smaller overloads gradually consume its fatigue life. You can spend fabrication units to strengthen a connection, split the load between multiple paths or slow down when damage accumulates.

Set `structure` on any fixed joint, hinge or slider. The following example gives the front-right wheel a polymer mount with a 72 N endurance limit.

```json
{"id":"fr","type":"revolute","a":"body","b":"wheel-fr","anchor":[0.67,0.39,0.59],"axis":[0,0,1],"motor":true,"structure":{"material":"polymer","section":0.3}}
```

Choose a `section` from 0.25 to 2, relative to the standard cross section. Omitting `structure` selects alloy with section 1. A specified structure needs both fields.

| Material | Endurance at section 1 | Relative stiffness | Base cost |
| --- | ---: | ---: | ---: |
| `polymer` | 240 N | 0.25 | 0.07 |
| `alloy` | 1,300 N | 1 | 0.25 |
| `composite` | 3,600 N | 2 | 1.5 |

Multiply endurance and stiffness by section. The mount contributes `base cost × (1 + section²) / 2` to hardware. Include the mass of the mount in your parts. The choice leaves their rigid shapes and declared masses unchanged. A motor's `drive.reinforcement` protects its shaft and bearings. Mount strength is independent of that setting.

### Reading the loads

Each entry in `obs.joints` includes `structure`. Fixed joints report zero position and velocity. Read the same values in a replay under `frame.mechanics.structure[jointId]`.

| Field | Meaning |
| --- | --- |
| `load` | Peak estimated connection force in newtons over the last 1/15 s, rounded to the nearest whole number of physics steps. This captures brief impacts between controller calls. |
| `capacity` | Endurance limit in newtons. The connection can carry this force indefinitely. |
| `damage` | Irreversible fatigue, from 0 at launch to 1 at rupture. Motor wear is reported separately as `obs.joints[id].damage`. |

The engine computes fatigue at **every physics step** from the instantaneous load F. It adds `2 × dt × max(0, F / capacity − 1)³` to damage, clamped at 1. A steady load at twice capacity consumes one full fatigue life in half a second. Holding a peak for display never adds extra damage.

At the first rupture the run ends with `structural_failure`, including in a mechanism with redundant paths. The last intact tick determines distance, gate and finish credit. Time and energy include the impact. The terminal frame preserves the impact pose. `result.fracture` gives the joint ID under `joint`, the **instantaneous** load, capacity and damage. When several connections rupture in one tick, the greatest load-to-capacity ratio is reported, with ties resolved by joint order. The simulation stops before separated parts could coast past a checkpoint.

### What the estimate measures

For each part, the runner estimates force from its momentum change divided by the timestep, then subtracts the measured normal force from course contacts and known external forces from pads, wind and water. It subtracts the assembly residual in proportion to each part's actual mass. This balances the system and cancels common acceleration from gravity or a mass-proportional disturbance. A supported chain therefore carries its downstream weight, while an assembly in uniform free fall reads zero.

For each world axis, the runner solves the weighted joint graph for forces that balance the parts. A tree has one load path. Loops share load by relative stiffness, minimizing the sum of squared connection forces divided by stiffness. The resulting vector magnitude drives fatigue. Relative stiffness affects this load split only. Rapier still enforces the rigid constraints.

A slider must be the only joint path between its endpoints. Remove the slider from the graph to check this rule. If the two endpoints are still connected through other joints, validation rejects the design. A freely moving slider cannot support force along its travel axis, so including one in the stiffness split could hide an overload. This rule covers passive, sprung and motorized sliders alike. Fixed and hinged trusses remain valid, and a slider may connect a truss to another assembly.

This is a benchmark approximation. It omits bending moments, torsion and local stress concentrations. Contact measurements estimate normal impulses. The model cannot separately resolve tire friction, self-contact or cable tension and attributes residual internal loads to the joint network. Material values are benchmark parameters.



## Shape a cam

A `cam` is a solid convex extrusion along part-local Z. Its `profile` is half of a counterclockwise outline in normalized XY. The engine appends the same points rotated 180 degrees about the origin. This centers the mass and avoids a shape offset exploit. Pass 2–12 points in the square from −1 to 1, touching both axes' extremes in absolute value. The complete polygon must be strictly convex, have no edge shorter than 5 mm and enclose a centered disk of radius 5 mm. Size gives full XYZ dimensions before rotation. The collider uses the same vertices as the renderer. A diamond, elongated rolling foot or faceted drum can share a drive axle. For example, this profile makes an eight-sided rolling element.

```json
{"id":"shoe","shape":"cam","size":[1,0.84,0.24],"position":[0,0.6,0],"mass":0.8,"profile":[[1,0],[0.75,0.75],[0,1],[-0.75,0.75]]}
```

## Shape a tread

A standard wheel uses a smooth physical cylinder. Add `tread` to place separate box colliders around a smaller hub. Every lug spans the wheel width. Wheel dimensions include the lug tips. The hub gets 80% of the mass and the lugs share 20%. The full outer cylinder reserves space at launch and bounds assembly size. Attachments must still reach the real hub or lugs. This example has a 0.38 m hub radius.

```json
{"id":"tire","shape":"wheel","position":[0.68,0.41,0.76],"size":[0.82,0.82,0.29],"mass":1,"friction":1.5,"tread":{"count":12,"depth":0.03,"width":0.1,"phase":0.065}}
```

Choose an integer `count` from 4 to 16. `depth` reduces the hub radius R by 0.008 m to 30% of R. `width` measures tangential thickness. It must be at least 0.008 m and leave room between adjacent roots. The optional `phase` rotates the pattern around local Z by −π to π radians from a first lug at +Y. The default is 0.

The lug's radial extent runs from `root = R − 1.15 × depth` to `tip = sqrt(R² − width² / 4)`. Require `width ≤ 1.9 × root × tan(π / count)` and `tip ≥ R − depth + 0.003`. This keeps every outer corner inside the declared wheel and gives at least 3 mm of usable tread. Call `wheelLugs(part)` for the exact local centers, angles and dimensions after validation.

## Suspension and transmission

Add `"spring":{"stiffness":550,"damping":9}` to a limited slider for passive suspension. A motor can also change the loaded position. Limited hinges accept torsion springs. Use `"drive":{"ratio":1.6,"efficiency":0.92,"cooling":1.3}` with a motor to trade speed for torque and invest in cooling. Read [the drivetrain model](drivetrain.md) before selecting ratios. A heavy design with large reduction ratios may be unable to accelerate fast enough to clear a wide gap.

A motorized hinge can fold a skid, and a powered prismatic joint can telescope a strut. Feedback from `obs.scan` and joint position can adjust extension during a climb or before an overhead opening. In particular, a scan sample's optional `clearance` measures the opening above its support surface.

### Tendons

A tendon routes tension between two distinct parts. Add entries like this to `creature.tendons`.

```json
{"a":"body","b":"skid","from":[0.85,0.43,0],"to":[1.5,0.58,0],"slack":0.012,"stiffness":55,"damping":1}
```

The two attachment points use the assembly frame and must lie inside or within 2 cm of their respective parts. They must start at least 1 cm apart. Rest length equals their initial separation plus `slack` (0–5 m), so preloading is impossible. Stiffness is 1–2500 N/m and damping 0–150 N·s/m. The cable pulls along its current straight line when extended. It goes slack on compression. A motor can tension it by moving an attachment. Cables have no independent mass, contacts or wrapping and cannot connect an otherwise disconnected assembly. The viewer colors extended cables amber.

### Clutches, gear trains and differentials

A transmission couples one revolute input joint to one or two distinct revolute outputs. The shaft identifiers are joint IDs. A one-output coupling acts as a gear. A second output makes an open differential. Multiple stages can share shafts. Both `transmissions` and `tendons` allow up to `rules.maxParts` entries each. The following entry in `creature.transmissions` drives a pair of wheels through a 1.8× reduction.

```json
{"id":"front","input":"drive","outputs":["fl","fr"],"ratio":1.8,"torque":13}
```

Choose a unique transmission ID distinct from every joint ID. The absolute ratio can range from 0.25 to 4. Negative ratios reverse the rotation. The clutch's input torque rating can range from 0.1 N·m to the ruleset's shaft limit. The gear acts passively. It dissipates slip energy and transfers motion in either direction, even when a motor is idle. Differential outputs receive equal gear torque but can rotate at different speeds.

The clutch engages fully by default. Send `{front:{clutch:0}}` to disengage and `{front:{clutch:0.5}}` for half the torque capacity. Set an optional positive `drive.regen` to permit regenerative braking. For example, `{drive:{brake:0.3},front:{clutch:1}}` requests braking at 30% of available effort with the front transmission engaged. Each command must contain exactly one number between 0 and 1. See [drivetrain physics](drivetrain.md) for energy accounting, mechanical damage and reinforcement.

## Body-mounted rangefinders

Declare up to 16 optional probes on the creature. Each uses a unique identifier, an existing part, a local unit direction and a range between 0.1 and 18 m. For example, put this entry in the creature's `probes` array to look along a part's local X axis.

```json
{"id":"ahead","part":"nose","direction":[1,0,0],"range":14}
```

The ray starts at the center of that part and rotates with it. Moving a joint can aim a sensor. The nearest course face within range returns `{distance,normal,velocity,friction}` under `obs.probes.ahead`. Distance is in meters, the outward normal and surface velocity are in world axes. No hit yields `null`. A start inside a surface yields zero distance and a zero normal. Probes ignore the assembly. A mounted sensor looks along a straight ray, while the [terrain scan](trials.md#steering-on-bends) follows the road. A probe can see a wall across a bend even when the lane ahead stays open. Combine the hit normal, motion and local road heading to distinguish a stationary barrier from a closing shutter. No global course map is provided.

### Precision, latency and sample rate

A default probe returns a fresh hit on every control call. Optional settings free up fabrication units in exchange for information loss.

| Field | Range | Meaning |
| --- | --- | --- |
| `resolution` | 0 or 0.001–0.5 m, at most the range | Round distance to the nearest increment and clamp to range. The default 0 preserves continuous distance. |
| `interval` | Integer 1–15 | Control calls between samples, starting at call 0. The default 1 samples every call. |
| `latency` | Integer 0–15 | Additional control calls before a sample becomes available. The default 0 has no delay. |

A channel holds the most recent delivered sample. Delayed probes return `null` until the first sample arrives. A miss is delayed exactly like a hit. Timing affects the whole reading, including its normal and surface velocity. A 30 Hz controller with `interval:2` and `latency:2` receives the launch reading at call 2 and its next change at call 4. The viewer draws rays from the current mount. Read the recorded training observation to recover the actual delayed value used by the controller.
