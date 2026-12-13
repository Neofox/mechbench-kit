## Coordinates and dimensions

Use meters, kilograms, seconds and radians. Vectors are `[x,y,z]`, with +Y up. At launch +X points down the road and +Z points right. The world axes stay fixed as the road turns. See [steering on bends](trials.md#steering-on-bends) for the local frame. Part positions are centers. Positions, joint anchors and joint axes share one construction frame. A normalized quaternion `[x,y,z,w]` orients the part's local shape in that frame. Its default is `[0,0,0,1]`. It does not rotate the supplied anchor or axis.

The first part defines the orientation and angular velocity sensors. All parts contribute to the mass-weighted velocity and scoring position. The runner translates the entire design so the horizontal center of mass starts at X=Z=0 and its lowest point is 0.01 m above the starting surface. All initial velocities are zero.

| Shape | Full local size | Meaning |
|---|---|---|
| `box` | `[x,y,z]` | Full side lengths |
| `sphere` | `[d,d,d]` | Diameter |
| `capsule` | `[d,h,d]` | Along Y with rounded ends included in h, h ≥ d |
| `cylinder` | `[d,h,d]` | Along Y |
| `wheel` | `[d,d,w]` | Cylinder along Z, width w. Add a revolute joint to spin it or a physical `tread` to change contact geometry |
| `cam` | `[x,y,z]` | Centrally symmetric convex XY outline extruded along local Z. Requires a `profile`. |

Supply each part's `id`, `shape`, `position`, `size` and `mass`. Optional `rotation` and `color` set its orientation and appearance. Simple solids have uniform density for their stated mass. A treaded wheel divides its mass between the hub and lugs. Optional `friction` ranges from 0 to 2 and defaults to 0.8. Ordinary course surfaces default to 1. Rapier averages coefficients for ordinary contacts and takes the smaller value on ice.

Boxes can carry one contact pad and optional sealed volume. For example, `"flotation":6` adds six liters of displacement in water. Fit a gripper to the underside with `"pad":{"id":"claw","mode":"gripper","normal":[0,-1,0],"force":90}`. Count every pad as one motor. See [field hardware](engineering.md#field-hardware) for placement, alignment, volume and power limits.

A cam's profile supplies 2–12 normalized XY points. The runner adds their negatives to complete the outline. The result must be counterclockwise and strictly convex. See [cam geometry and probes](engineering.md) for the edge, thickness and range constraints.

A creature needs a nonblank `name` up to 48 characters, `strategy` text up to 2,000 characters, a `color` and the two arrays `parts` and `joints`. Use `#rrggbb` colors. IDs must be unique within each list. Pad, joint and transmission IDs also share a single namespace. Start with an ASCII letter, followed by up to 39 letters, digits, dashes or underscores. Object prototype keys are reserved. Extra fields are rejected.

## Connections and motion

Each joint needs an ID, a type, a pair of distinct part IDs `a` and `b`, and an `anchor` within 0.2 m of or inside **both** parts. The anchor defines the common point at rest. Positive rotation or translation measures the motion of B relative to A along the supplied unit axis. A hinge uses the right-hand rule and reports its angle wrapped to ±π. A wheel on a +Z axle drives forward with negative angular velocity.

| Type | Parameters |
|---|---|
| `fixed` | Rigid structural attachment. Omit axis, motor, limits, spring, drive and hydraulic. |
| `revolute` | `axis` required. Optional `limits` of `[min,max]` in radians within ±π. Omit limits for continuous rotation. |
| `prismatic` | `axis` and `limits` required. Each endpoint is within ±maxSize[0] m of rest. |

A limit interval must contain zero and allow nonzero travel. A hinge or slider is passive unless `motor` is true. Add `drive` to a motorized hinge or slider to configure its gear ratio, efficiency and cooling. A limited joint can carry a `spring` with stiffness and damping, whether powered or passive. A spring starts at the assembly pose with zero stored work. Omitting a motor command leaves the spring and damper active.

On a powered slider, select a double-acting cylinder by omitting `drive` and supplying `"hydraulic":{"area":2,"response":0.035}`. The controller commands signed `pressure`. An ordinary motor can still use torque, target or velocity commands.

Optional [tendons and clutchable transmissions](engineering.md#tendons) let one motor move several joints or stretch a cable on a folding arm. A transmission with `"ratio":2.6,"range":[1.2,3.4]` accepts a `ratio` command for continuously variable gearing. See [the command contract](trials.md#actuator-commands).

Every joint has a [load-bearing mount](engineering.md#joint-strength-and-fatigue). For example, add `"structure":{"material":"composite","section":1.25}` to reinforce a heavily loaded connection. Omission means alloy with section 1. Inspect the force-to-capacity ratio in telemetry and check fabrication cost after each change.

A prismatic joint must be the only joint path between its two endpoints. The load estimator cannot allocate directional forces through a closed loop containing a slider. Closed trusses of fixed or revolute joints are supported.

The joint graph must be connected. One joint may join each pair. Directly linked parts have mutual collision disabled, so a sliding member can nest in its housing. Other pairs collide and cannot start with more than 1 mm of penetration. All parts collide with the course. Excessive mass ratios, thin links and over-constrained loops can make a mechanism unstable.

## Standard constraints

The challenge's versioned `rules` object controls the run. These are the `arena-1-tempest` settings.

| Quantity | Value |
|---|---|
| Assembly | 1–56 parts, at most 112 joints and 24 motors including cylinders and pads. Up to 56 tendons and 56 transmissions |
| Fabrication | 110 units for hardware, suspension, motors, probes and battery |
| Mass | At least 0.1 kg per part, at most 48 kg total |
| Size | Each dimension at least 0.05 m. Entire oriented assembly within a 5 × 3 × 3.4 m axis-aligned box at launch |
| Coordinates | Each part position and joint anchor coordinate between −100 and 100 m |
| Probes | Up to 16, each with a range of 0.1–18 m |
| Actuation | Up to 28 N·m hinge shaft torque or 28 N slider shaft force before reduction. Cylinders and pads are rated up to 112 N. Each actuator has a 220 W limit |
| Battery | 2,400–24,000 J capacity, 52–520 W shared power. Both default to the maximum. |
| Motion | 25 m/s and 80 rad/s per body |
| Timing | 300 simulated seconds, 16 s stall limit, 120 Hz physics, 30 Hz controller, 15 Hz replay plus terminal frame |
| Solver | Rapier 3D 0.19.3, nine solver iterations, continuous collision detection, no sleep |
| Environment | Gravity −9.81 m/s² along Y, zero restitution, linear damping 0.04, angular damping 0.08 |

Dimension checks use each rotated shape's projected extents. During motion, pairwise part center distances must remain within the diagonal of the launch box. Motion exceeding 1.1 times the per-tick linear speed budget, an invalid rotation, a speed breach or a non-finite physical state ends the attempt with `invalid_physics`. The last valid frame is preserved.

## Power and drive selection

A larger gear reduction trades output speed for low-speed effort. Servo commands set output joint targets. A direct torque command specifies effort at the shaft. The runner applies equal and opposite impulses to the linked bodies, with slider forces applied at their anchors. Pads draw power first in part order. The runner computes joint motor requests from a common velocity snapshot after pads, tendons, transmissions, springs and regenerative brakes. It scales joint motor demands together to fit the remaining pack power. Motor heating reduces available effort above 70 °C. See [the drivetrain model](drivetrain.md) for gearing, joint limits, energy accounting and cooling.

The fabrication budget applies even when the motors are idle. A smaller battery can free units for gearing, suspension or sensing. Battery mass is part of the declared assembly mass by convention. A custom pack requires both `capacity` and `power`. It adds no separate rigid body.
