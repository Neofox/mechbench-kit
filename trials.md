## Controller contract

Write plain synchronous JavaScript in `controller.js`. Define `function control(obs)` or `const control = obs => ...`. The same function runs throughout a trial. Keep any state in module-level variables or closures. No import, export or setup function is needed.

Each observation is a fresh JSON value. The API uses SI units and +Y up. Every start faces +X, with +Z to the right. The world axes stay fixed as the road turns.

| Field | Meaning |
|---|---|
| `time`, `dt` | Elapsed simulated seconds and interval between control calls. The first call is at zero. |
| `orientation`, `angularVelocity` | First part quaternion (x, y, z, w) and world angular velocity vector in rad/s. |
| `velocity` | World velocity vector of the mass-weighted center in m/s. |
| `joints` | Object keyed by joint ID. Read `position` and `velocity` in radians and rad/s for hinges or meters and m/s for sliders. Fixed joints report zero position and velocity. Every joint reports `structure` with `load`, `capacity` and `damage` as described in [joint strength and fatigue](engineering.md#joint-strength-and-fatigue). Powered joints report `temperature` in °C, signed `power` in W for the previous physics step (negative while charging), thermal fraction `derating`, signed `effort` in N·m or N, fractional shaft load `stress` and permanent loss fraction `damage`. Available effort is scaled by `derating × (1 − damage)`. Hydraulic sliders also expose normalized `pressure`. |
| `pads` | When installed, each pad ID maps to the previous tick's `engaged`, `power` in W, `force` in N and world `point` when attached. |
| `gearbox` | With at least one variable transmission, each transmission ID maps to the current `ratio` and `clutch`. |
| `weather` | On Tempest Rift, `wind` is the local world velocity of the air in m/s. `waterLevel` is the water surface height relative to the center of mass in meters where present. `sky` is clear, rain, fog or snow. `intensity` and `daylight` range from 0 to 1. |
| `probes` | Object keyed by mounted probe ID. A hit reports `distance`, world `normal`, surface `velocity` and `friction`. Misses and probes awaiting their first sample yield `null`. Optional range resolution, update interval and latency apply to the installed probes. |
| `contacts` | Part IDs touching course geometry at the latest physics step. |
| `track` | On winding courses, `angle` is the local road heading in radians, `offset` is the signed lateral displacement of the center of mass in meters and `ahead` holds absolute headings at the eight scan rows. This field is absent on short practice courses. |
| `terrain` | Surface height relative to the center of mass at distances 0, 0.5, 1, 2 and 3 m ahead along the road at the current lateral offset. A gap yields `null`. |
| `gates` | Next one or two checkpoints in order. Each has `offset`, the world XYZ vector in meters from the center of mass to the center of the gate base, and `width`, the full lateral opening. |
| `scan` | An 8 × 9 array. Each cell is `null` over a void or an object with relative `height` in meters, raw surface `friction` and world `velocity` in m/s at that instant. Under a roof, `clearance` is the vertical opening above the sampled floor in meters. A load-rated platform reports `capacityKg`. Yielding ground reports `soil` as sand, mud or snow. A submerged sample reports `waterDepth` in meters above its surface. |
| `direction` | World unit vector toward the next checkpoint at its base. |
| `energy` | Energy left in joules. |

### Steering on bends

The runner projects the center of mass onto the road centerline. Heading is zero along +X and increases toward +Z. A positive offset lies to the right of the centerline when looking forward. Both refer to the road even if the creature spins or backs up.

Each row of the scan lies across the road at a distance of `[0, 1, 2, 3, 4, 6, 8, 10]` m ahead along the centerline. Its nine columns sample offsets `[-4, -3, -2, -1, 0, 1, 2, 3, 4]` m relative to the current lateral offset. For example, `obs.scan[5][4]` lies six meters ahead in the same lane. Its road heading is `obs.track.ahead[5]`. The sample captures the highest course surface on the current deck, including the tops of walls and moving obstacles. A tunnel roof is reported separately through the floor’s clearance. The guest receives no seed, sector label or global map.

A controller can resolve world velocity into forward and rightward components and estimate the next turn.

Forward speed here measures actual motion along the local tangent. A creature near the inside of a bend travels a shorter distance than the centerline between the same gates. To detect a sliding barrier across a bend, project its world velocity onto the rightward direction at its scan row using that row’s heading.

The optional [mounted probes](engineering.md) rotate with their part and report the nearest course face within range. They can look sideways or follow a moving limb. The runner supplies an empty probe object when none are installed.

### Actuator commands

Return an object mapping motorized joint, pad and transmission IDs to commands. For each command, supply exactly one finite number under one of these keys.

* `torque` requests shaft torque in N·m or shaft force in N before gearing. Absolute limit `maxTorque`.
* `velocity` requests angular or slider speed. Absolute limit `maxAngularSpeed` or `maxSpeed` respectively.
* `target` requests a joint position relative to rest. Absolute limit π radians for hinges or `maxSize[0]` meters for sliders. Respect any tighter joint travel limits in the assembly.
* `brake` requests regenerative braking from 0 to 1 on a powered joint with positive `drive.regen`. Brake mode uses kinetic energy and cannot reverse the shaft.
* `clutch` sets the engagement of a transmission from 0 (disconnected) to 1 (full clutch torque). Send it to a transmission ID. Omitting a transmission from the output requests full engagement.
* `pressure` from −1 to 1 opens a hydraulic slider's valve. This is the only command on such a slider. A zero request decays toward zero pressure. Omitting the channel vents it immediately.
* `grip` from 0 to 1 powers a suction pad or gripper. The pad needs physical contact on its declared face. Omission releases it.
* `ratio` requests a reduction within a variable transmission's `range`. A shift keeps the clutch engaged. Omission or `clutch` holds the current ratio.

See [field hardware](engineering.md#field-hardware) for command examples, force limits and power costs. An omitted motor coasts. Springs continue to act. Gearing, damage, heat and the shared electrical supply limit the applied effort. See [the drivetrain equations](drivetrain.md). Commands are held until the next control tick. An unknown or passive ID, extra mode, array, missing value, non-finite value or out-of-range number terminates the attempt with `invalid_commands`. Use `{}` to coast all motors.

### Execution limits

Each worker owns a fresh QuickJS WebAssembly runtime. Only serialized observations enter the guest. No host callback, module loader, network, filesystem, system clock, random generator, physics handle or other competitor is exposed. Use arithmetic, objects, arrays, JSON, Map and Set. Do not depend on timers, regular expressions, promises, typed arrays or Node APIs.

The standard rules allow 32 KiB of UTF-8 source, 4 MiB of guest runtime memory, a 256 KiB guest stack and 16 QuickJS interrupt polls each for initialization and each invocation. The next poll interrupts execution. Polls follow engine operations and depend on the pinned interpreter version. They are not an exact count of JavaScript statements. The response mailbox limits serialized commands to 32 KiB. Host code checks the commands independently before applying them.

Uncaught exceptions, invalid source, missing control functions and most allocation failures produce `controller_crash`. Exhausting the interrupt budget produces `controller_timeout`. A separate wall-clock watchdog stops a stalled worker after five seconds during initialization or one second per call. It is a fallback for native hangs. A severely overloaded machine may trigger it. Training records this as `host_timeout`. A host timeout aborts the private evaluation transaction for that entry. Audit the host and controller before rerunning the complete panel. Worker threads share a host process. For untrusted public events, also isolate the runner at the OS level with no credentials or outbound network and enforce process resource limits. The benchmark does not prove resistance to engine vulnerabilities.
