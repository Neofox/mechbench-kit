# Drives and suspension

Start with the ordinary motor defaults. If the creature bogs down on a climb, look at the joint's speed, power and temperature together. Slow motion near the torque limit can benefit from a reduction gear. When many drives reach peak power together, staggering their strokes can help. A spring can return some of the work done during landing without drawing from the battery.

## Configure a joint

This example adds a geared drive and a spring to a limited knee joint. Use the same construction frame as the parts. See [construction](construction.md) for anchor, axis and limit conventions.

```json
{
  "id": "knee", "type": "revolute", "a": "thigh", "b": "shin",
  "anchor": [0, 0.52, 0.5], "axis": [0, 0, 1], "limits": [-0.8, 1.1],
  "motor": true,
  "drive": { "ratio": 2, "efficiency": 0.92, "cooling": 1.3 },
  "spring": { "stiffness": 18, "damping": 1.2 }
}
```

Both objects are optional. Supply both spring fields. A drive requires ratio, efficiency and cooling. Regeneration and reinforcement are optional. A drive requires a motor. A spring requires a hinge or slider with limits, and works on both powered and unpowered joints. Omitting the motor command lets the drive coast. The spring continues to act.

| Field | Range | Effect |
|---|---|---|
| `drive.ratio` | 0.35–4, default 1 | Shaft speed divided by output speed. Larger reductions increase low-speed effort and reduce top speed. |
| `drive.efficiency` | 0.55–0.97, default 0.86 | Higher efficiency reduces input power and heat for the same work. |
| `drive.cooling` | 0.25–3, default 1 | Multiplies thermal conductance to ambient air. |
| `drive.regen` | 0–0.75, default 0 | Fraction of negative mechanical work recoverable in brake mode. |
| `drive.reinforcement` | 1–3, default 1 | Divides accumulated fatigue from shaft overload and impacts. |
| `spring.stiffness` | 0–2500 | Restoring effort per radian for hinges or per meter for sliders. |
| `spring.damping` | 0–150 | Resisting effort per rad/s or m/s. Both spring parameters cannot be zero. |

Fabrication charges apply even if a motor never fires. A spring costs 0.75 units. A motor costs `2 + 1.5 × |log₂(ratio)| + 4.5 × (efficiency − 0.55) + 0.8 × cooling + 2.5 × regen + 1.5 × (reinforcement − 1)`. These components are accounted for in the fabrication budget. Physics masses are the masses you assign to the parts.

The optional creature-level `battery` sets `capacity` in joules and `power` in watts. The defaults are the ruleset limits of 24,000 J and 520 W. Each value may be reduced to 10% of its limit. The cost is 12 units times the capacity fraction plus eight units times the power fraction. Capacity determines endurance, while the power limit affects even a fully charged battery.

## Control and observe

The controller sends one command per active motor. A `torque` command requests **shaft** torque in N·m, or shaft force in N for a slider. The standard limit is ±28. A ratio of 2 can therefore deliver up to 56 N·m at rest on a cool hinge, subject to its power and energy limits. The `velocity` and `target` commands remain in **output joint** coordinates. All commands are held until the next control call.

Motorized entries in `obs.joints` include `temperature` in °C, `derating` as the thermal fraction of rated torque, and `power` in electrical watts over the previous **physics tick**. These begin at 22, 1 and 0. The replay's `frame.drivetrain` carries the hottest motor, minimum thermal fraction and total electrical power. Power is sampled at frame time. Use the difference in battery energy for exact consumption between frames.

## Physics and accounting

The following equations define the benchmark model. Let `h` be the physics timestep, `q` the displacement from the assembly pose, `v` the relative joint speed and `k` the inverse effective inertia or inverse effective mass of the two bodies along the joint axis. Slider calculations include both anchor moment arms. All impulses are internal equal and opposite pairs. Rapier handles joint stops, contacts and gravity after these impulses.

### Passive coupling

The runner applies tendon impulses, gear impulses, spring impulses, regenerative braking and finally powered actuation. Tendons, transmissions, springs and brakes are each resolved in declaration order. Powered motors share one subsequent velocity snapshot. [The engineering guide](engineering.md) describes the geometry and construction limits.

A tendon follows the spring equations below along the line between the two moving anchors. Its displacement is separation minus rest length. Slack discards stored work. A positive impulse would push the endpoints apart, so it is suppressed. Another joint can pull on a tendon to move a remote part. A tendon itself never contributes battery power.

The gear mismatch is `u = inputSpeed − ratio × mean(outputSpeeds)`. Build a signed axis vector for each shaft using the joint's current world axis, with weights +1 for the input and `−ratio / outputCount` per output. Sum each shaft's negative vector on body A and positive vector on B. This gives one vector g for each distinct body. Let k be the sum of `g · (inverseInertia × g)` across those bodies. The clutch requests `J = −u/k` limited to ±`torque × engagement × h`. Apply angular impulse `gJ` on each body. Summing repeated body terms before evaluating k avoids double-counting rotational work. The clutch can slip, dissipating kinetic energy. It supplies no battery energy.

### Springs

Springs start at zero displacement with zero stored work. They run in joint declaration order before the motor snapshot. For stiffness `K` and damping `D`, a backward Euler step requests

```text
J = −h × (Kq + (D + hK)v) / (1 + hk(D + hK))
W = Jv + kJ²/2
```

Positive mechanical work W is limited by the smaller of the spring's stored work and `Kq²/2`. The runner scales the impulse down to satisfy that bound. With the resulting impulse, the predicted speed is `u = v + kJ`. The next stored work is the available amount minus W and minus `Dhu²`, clamped between zero and `K(q + hu)²/2`. This accounting prevents angle wrapping, position corrections and solver drift from creating free spring work. It can discard energy on heavily constrained mechanisms. A pure damper stores nothing.

### Motors and the shared power limit

After springs and regenerative braking, all powered motors read the same velocity snapshot. The no-load output speed is `40 / ratio` rad/s for a hinge and `14 / ratio` m/s for a slider. A position servo requests 32 times its position error as speed. The speed servo clamps this request or a direct velocity request to the no-load range. It multiplies the speed error by the smaller of `1.2 / (kh)` and `gain × ratio²`, with gain 5 for a hinge and 30 for a slider.

The available effort at rest is rated shaft effort times ratio times thermal derating times `(1 − damage)`. Effort in the current direction of motion falls linearly to zero at the no-load speed. Braking retains the available effort. Gravity can still drive a mechanism beyond no-load speed. The actuator never writes a velocity or pose.

For signed requested output impulse J, efficiency η and gear ratio r, the independent electrical cost in joules is

```text
A = |J| × (|v| / η + 0.1 / r)
B = kJ² / (2η) + 52h × (J / (h × r × rated shaft effort))²
cost = A + B
```

Absolute speed charges for braking, the 0.1 term charges for holding effort, and the final term models winding loss. Only an explicit brake command can regenerate energy. Each motor first limits its request to the per-motor power budget of 220 W times h. For the resulting requests, the runner predicts each body's combined change in linear and angular velocity. Projecting that change back onto each joint gives Δv. The acceleration term in B then uses the larger of `kJ²/2` and `JΔv/2`, divided by η. This accounts for several motors accelerating the same body together.

The largest common multiplier x from zero to one is chosen such that every `Ax + Bx²` fits the individual limit and their sum fits both the remaining charge and the battery power times h. This preserves relative actuator commands during a power shortage. The final impulses are `xJ`. An empty battery disables powered impulses, while cooling, gravity, inertia and springs continue.

### Heat

Electrical energy minus signed mechanical work `xJv + x²JΔv/2` becomes motor heat. Thermal capacity is 16 J/°C, ambient temperature is 22 °C and conductance G is `0.48 × cooling` W/°C. With loss power P constant during a tick, the updated temperature is

```text
T_next = T + (22 + P/G − T) × (1 − exp(−Gh/16))
```

Available effort stays at 100% through 70 °C, falls linearly to zero at 110 °C and recovers as the motor cools. This is a deterministic approximation with one thermal mass per motor. It does not model battery voltage sag, gearbox backlash or heat transfer between parts.


### Regenerative braking

Set a positive `drive.regen` and return a single command such as `{drive:{brake:0.5}}`. For relative speed v, cap the opposing impulse magnitude by all three limits.

- `abs(v) / k` stops the shaft before reversal.
- `brake × available effort × h` limits applied torque.
- `rules.maxPower × h / abs(v)` limits braking power.

Zero relative speed produces no work. For the signed impulse J, the removed kinetic energy is `−(Jv + kJ²/2)`. Multiply it by `drive.regen` and cap the returned charge by battery headroom and the remaining charge power for this tick. Multiple brakes share the same pack charge cap. The rest heats the motor. Discharging uses its own shared cap and the battery level at the beginning of the tick, so newly returned energy becomes available next tick. Regenerative braking still works after the pack empties. Motors dissipate excess energy if the pack is full. An ordinary velocity servo or torque command always uses the powered model above.

### Fatigue and contacts

Each motor has a shaft load fraction `stress = abs(effort) / (rated shaft effort × ratio)` after power limiting, clamped to [0,1]. Signed `effort` is output N·m or N. The engine estimates each part's normal reaction from course contacts. Let `shock` be the larger reaction magnitude at the two linked bodies, times h divided by total mass, in m/s. These terms approximate drive wear. They do not predict material fracture, bending or permanent chassis deformation.

```text
overload = max(0, (stress − 0.7) / 0.3)
impact = max(0, shock − 1.5) / 4
fatigue += (overload³ × h / 12 + impact²) / reinforcement
damage = clamp((fatigue − 0.25) / 0.75, 0, 1)
```

The drive retains this damage until the end of the run. The next tick reduces active effort by that fraction. At full damage, the shaft remains physically attached and its motor is disabled. A controller can read `effort`, `stress` and `damage` per powered joint. Limiting sustained torque, avoiding hard landings or buying reinforcement reduces wear.

The recorded `frame.mechanics.motors` maps motor IDs to their effort, electrical power, temperature, stress and damage at the sampled tick. Negative power indicates charging. `frame.mechanics.recovered` is cumulative energy returned in joules. For each loaded part, `frame.mechanics.contacts` supplies the normal force vector in N, the center of pressure in world coordinates and impulse-weighted tangential slip in m/s relative to the surface. Friction forces are excluded from the force vector. Rapier 0.19.3's reported manifold impulse at rest exceeds the weight impulse by a factor of `(N+1)/N` with N solver iterations under these settings. The engine applies the inverse scale to normal force estimates. A calibration test checks resting bodies for 1, 4 and 9 iterations. Impacts remain approximate and sampling can miss short events.
