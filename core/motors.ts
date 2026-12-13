import {
  add,
  arr,
  cross,
  dot,
  identity,
  inverse,
  length,
  multiply,
  quat,
  R,
  rotate,
  scale,
  sub,
  vec,
  xyzw,
} from './rigid.ts'
import type { Commands, Joint, Rules, Vec, Tendon, Transmission, Mechanics } from './types.ts'
import {
  ambient,
  defaultDrive,
  fraction,
  motorDemand,
  springStep,
  updateThermal,
  type MotorState,
} from './drivetrain.ts'

export function connect(world: R.World, joint: Joint, a: R.RigidBody, b: R.RigidBody, anchor: Vec) {
  const localA = sub(anchor, arr(a.translation()))
  const localB = sub(anchor, arr(b.translation()))
  const data =
    joint.type === 'fixed'
      ? R.JointData.fixed(vec(localA), quat(identity), vec(localB), quat(identity))
      : R.JointData[joint.type](vec(localA), vec(localB), vec(joint.axis!))
  const link = world.createImpulseJoint(data, a, b, true)
  link.setContactsEnabled(false)
  if (joint.limits) (link as R.UnitImpulseJoint).setLimits(...joint.limits)
  const motor = joint.motor
    ? {
        ...(joint.hydraulic && { pressure: 0 }),
        temperature: ambient,
        power: 0,
        derating: 1,
        effort: 0,
        stress: 0,
        damage: 0,
      }
    : undefined
  return { joint, a, b, localA, localB, motor, stored: 0, fatigue: 0, recovered: 0 }
}

type Link = ReturnType<typeof connect>

function inspect({ joint, a, b, localA, localB }: Link) {
  const qa = xyzw(a.rotation()),
    qb = xyzw(b.rotation())
  const axis = rotate(qa, joint.axis ?? [0, 0, 1])
  const pa = add(arr(a.translation()), rotate(qa, localA))
  const pb = add(arr(b.translation()), rotate(qb, localB))
  if (joint.type === 'prismatic') {
    const velocity = dot(axis, sub(arr(b.velocityAtPoint(vec(pb))), arr(a.velocityAtPoint(vec(pa)))))
    return { position: dot(sub(pb, pa), axis), velocity, axis, pa, pb }
  }
  const [x, y, z, w] = multiply(inverse(qa), qb)
  const angle = 2 * Math.atan2(dot([x, y, z], joint.axis ?? [0, 0, 1]), w)
  const position = Math.atan2(Math.sin(angle), Math.cos(angle))
  const velocity = dot(axis, sub(arr(b.angvel()), arr(a.angvel())))
  return { position, velocity, axis, pa, pb }
}

export function jointStates(links: Link[], structure?: Mechanics['structure']) {
  return Object.fromEntries(
    links.map((link) => {
      const { position, velocity } =
        link.joint.type === 'fixed' ? { position: 0, velocity: 0 } : inspect(link)
      return [
        link.joint.id,
        { position, velocity, ...link.motor, structure: structure?.[link.joint.id] },
      ]
    })
  )
}

export function motorTelemetry(links: Link[]): MotorState {
  const result = { temperature: ambient, power: 0, derating: 1 }
  for (const { motor } of links)
    if (motor) {
      result.temperature = Math.max(result.temperature, motor.temperature)
      result.power += motor.power
      result.derating = Math.min(result.derating, motor.derating)
    }
  return result
}

export function mechanics(links: Link[], contacts: Mechanics['contacts']): Mechanics {
  const motors: Mechanics['motors'] = {}
  let recovered = 0
  for (const { joint, motor, recovered: charge } of links) {
    if (!motor) continue
    const { effort, power, temperature, damage, stress } = motor
    motors[joint.id] = {
      effort,
      power,
      temperature,
      damage,
      stress,
      ...(joint.hydraulic && { pressure: motor.pressure }),
    }
    recovered += charge
  }
  return { motors, contacts, recovered }
}

/** Fatigue of the output shaft and bearings. Count sustained high torque
 * and hard landings on either support. Damage stays for the whole trial.
 * Routine loads below the endurance limit do not accumulate wear. */
export function updateWear(links: Link[], contacts: Mechanics['contacts'], mass: number, dt: number) {
  for (const link of links) {
    const { joint, motor } = link
    if (!motor) continue
    let shock = 0
    for (const hit of contacts)
      if (hit.part === joint.a || hit.part === joint.b)
        shock = Math.max(shock, (length(hit.force) * dt) / mass)
    const load = Math.max(0, (motor.stress - 0.7) / 0.3)
    const wear = (load ** 3 * dt) / 12 + (Math.max(0, shock - 1.5) / 4) ** 2
    link.fatigue += wear / (joint.drive?.reinforcement ?? 1)
    motor.damage = Math.min(1, Math.max(0, (link.fatigue - 0.25) / 0.75))
  }
}

// Map a unit joint impulse to a body's linear and angular velocity changes.
// The same Jacobian projects a shared body's combined motion back onto
// each joint, so simultaneous impulses cannot hide extra acceleration work.
export function response(body: R.RigidBody, axis: Vec, point: Vec, linear: boolean) {
  const spin = linear ? cross(sub(point, arr(body.translation())), axis) : axis
  const [x, y, z] = spin
  const m = body.effectiveWorldInvInertia()
  const angular: Vec = [
    m.m11 * x + m.m12 * y + m.m13 * z,
    m.m12 * x + m.m22 * y + m.m23 * z,
    m.m13 * x + m.m23 * y + m.m33 * z,
  ]
  const translation: Vec = linear ? scale(axis, body.invMass()) : [0, 0, 0]
  return { body, spin, angular, translation, inverse: dot(spin, angular) + dot(axis, translation) }
}

function actuator(link: Link) {
  const state = inspect(link)
  const { axis, pa, pb } = state
  const linear = link.joint.type === 'prismatic'
  const a = response(link.a, axis, pa, linear)
  const b = response(link.b, axis, pb, linear)
  return { ...state, linear, a, b, inverse: a.inverse + b.inverse }
}

type Actuator = ReturnType<typeof actuator>
function apply({ a, b, axis, pa, pb, linear }: Actuator, impulse: number) {
  const push = scale(axis, impulse)
  if (linear) {
    a.body.applyImpulseAtPoint(vec(scale(push, -1)), vec(pa), true)
    b.body.applyImpulseAtPoint(vec(push), vec(pb), true)
  } else {
    a.body.applyTorqueImpulse(vec(scale(push, -1)), true)
    b.body.applyTorqueImpulse(vec(push), true)
  }
}

/** A passive tendon works on the instantaneous line of its two attachments.
 * The stored-work cap also applies to a folded or tangential cable. */
export function tendon(spec: Tendon, a: R.RigidBody, b: R.RigidBody, offset: Vec) {
  const from = sub(add(spec.from, offset), arr(a.translation()))
  const to = sub(add(spec.to, offset), arr(b.translation()))
  const rest = length(sub(spec.to, spec.from)) + spec.slack
  let stored = 0
  return (dt: number) => {
    const pa = add(arr(a.translation()), rotate(xyzw(a.rotation()), from))
    const pb = add(arr(b.translation()), rotate(xyzw(b.rotation()), to))
    const delta = sub(pb, pa)
    const distance = length(delta)
    if (distance <= rest) {
      stored = 0
      return 0
    }
    const axis = scale(delta, 1 / distance)
    const ra = response(a, axis, pa, true)
    const rb = response(b, axis, pb, true)
    const state = {
      a: ra,
      b: rb,
      axis,
      pa,
      pb,
      linear: true,
      inverse: ra.inverse + rb.inverse,
      position: distance - rest,
      velocity: dot(axis, sub(arr(b.velocityAtPoint(vec(pb))), arr(a.velocityAtPoint(vec(pa))))),
    }
    const step = springStep(spec, state, stored, dt)
    if (step.impulse >= 0) {
      stored = Math.min(stored, 0.5 * spec.stiffness * state.position ** 2)
      return 0
    }
    stored = step.stored
    apply(state, step.impulse)
    return -step.impulse / dt
  }
}

/** Velocity-matching clutch, equivalent to a friction-limited gear.
 * An open differential couples to average output speed, leaving the
 * difference free. Combine shared-body terms before solving the impulse. */
export function transmission(spec: Transmission, links: Link[]) {
  const shafts = [spec.input, ...spec.outputs].map((id, i) => ({
    link: links.find((l) => l.joint.id === id)!,
    weight: i === 0 ? 1 : -spec.ratio / spec.outputs.length,
  }))
  let ratio = spec.ratio
  return (commands: Commands, dt: number) => {
    const mode = commands[spec.id]
    // Only change the velocity constraint. A shift cannot alter pose or
    // directly spin up a wheel. The clutch then dissipates relative slip.
    if (spec.range && mode && 'ratio' in mode) {
      ratio += Math.max(-1.5 * dt, Math.min(1.5 * dt, mode.ratio - ratio))
      for (let i = 1; i < shafts.length; i++) shafts[i].weight = -ratio / spec.outputs.length
    }
    const engagement = mode && 'clutch' in mode ? mode.clutch : 1
    const status = { ratio, clutch: engagement }
    if (engagement === 0) return status
    const arms = new Map<R.RigidBody, Vec>()
    function include(body: R.RigidBody, v: Vec) {
      arms.set(body, add(arms.get(body) ?? [0, 0, 0], v))
    }
    for (const { link, weight } of shafts) {
      const axis = rotate(xyzw(link.a.rotation()), link.joint.axis!)
      include(link.a, scale(axis, -weight))
      include(link.b, scale(axis, weight))
    }
    let inverse = 0,
      speed = 0
    for (const [body, arm] of arms) {
      inverse += response(body, arm, [0, 0, 0], false).inverse
      speed += dot(arm, arr(body.angvel()))
    }
    if (inverse <= 1e-10) return status
    const limit = spec.torque * dt * engagement
    const impulse = Math.max(-limit, Math.min(limit, -speed / inverse))
    for (const [body, arm] of arms) body.applyTorqueImpulse(vec(scale(arm, impulse)), true)
    return status
  }
}

/** One fixed physics tick. Return battery energy consumed, in joules.
 *  Springs and thermal cooling still run when the battery is empty. */
export function stepDrivetrain(
  links: Link[],
  commands: Commands,
  rules: Rules,
  energy: number,
  auxiliaryWatts = 0
): number {
  const dt = rules.dt
  const maxPower = Math.max(0, rules.maxBatteryPower - auxiliaryWatts)
  for (const link of links) {
    const spring = link.joint.spring
    if (!spring) continue
    const state = actuator(link)
    const step = springStep(spring, state, link.stored, dt)
    link.stored = step.stored
    if (step.impulse) apply(state, step.impulse)
  }

  let returned = 0
  for (const link of links) {
    if (!link.motor) continue
    const command = commands[link.joint.id]
    const cooling = link.joint.drive?.cooling ?? defaultDrive.cooling
    const rating = rules.maxTorque * (link.joint.drive?.ratio ?? 1)
    const derating = link.motor.derating * (1 - link.motor.damage)
    link.motor.effort = link.motor.stress = 0
    if (link.joint.hydraulic) {
      const request = command && 'pressure' in command ? command.pressure : 0
      const current = link.motor.pressure ?? 0
      // Pressure follows the commanded valve opening with a first-order
      // time constant. Vent a disconnected cylinder without free thrust.
      link.motor.pressure =
        energy > 0 && command
          ? current + (request - current) * -Math.expm1(-dt / link.joint.hydraulic.response)
          : 0
    }
    if (command && 'brake' in command) {
      // Resolve brakes individually *before* any powered demands are
      // sampled. Never credit work beyond what this impulse removes.
      const state = actuator(link)
      const speed = Math.abs(state.velocity)
      let charge = 0,
        work = 0
      if (speed > 1e-7 && state.inverse > 0) {
        const magnitude = Math.min(
          speed / state.inverse,
          rating * derating * command.brake * dt,
          (rules.maxPower * dt) / speed
        )
        const impulse = -Math.sign(state.velocity) * magnitude
        apply(state, impulse)
        work = magnitude * (0.5 * magnitude * state.inverse - speed)
        charge = Math.max(
          0,
          Math.min(
            -work * (link.joint.drive?.regen ?? 0),
            rules.energy - energy - returned,
            maxPower * dt - returned
          )
        )
        link.motor.effort = impulse / dt
        link.motor.stress = Math.min(1, magnitude / (dt * rating))
      }
      link.recovered += charge
      returned += charge
      updateThermal(link.motor, cooling, dt, -charge, work)
    } else if (!command || 'clutch' in command || energy <= 0) {
      updateThermal(link.motor, cooling, dt, 0, 0)
    }
  }
  // Take a common velocity snapshot after braking. Predict changes in JS,
  // without mutating any Rapier body until the entire budget is resolved.
  const changes = new Map<R.RigidBody, { translation: Vec; angular: Vec }>()
  function predict(response: Actuator['a'], impulse: number) {
    const { body, translation, angular } = response
    const sum = changes.get(body) ?? { translation: [0, 0, 0], angular: [0, 0, 0] }
    sum.translation = add(sum.translation, scale(translation, impulse))
    sum.angular = add(sum.angular, scale(angular, impulse))
    changes.set(body, sum)
  }
  const pending = []
  for (const link of links) {
    const command = commands[link.joint.id]
    if (
      !link.motor ||
      !command ||
      'clutch' in command ||
      'brake' in command ||
      'ratio' in command ||
      'grip' in command ||
      energy <= 0
    )
      continue
    const cooling = link.joint.drive?.cooling ?? defaultDrive.cooling
    // Cylinder travel and force are inverse in piston area. A larger piston
    // spends the same bounded pump power on a slower, stronger stroke.
    const cylinder = link.joint.hydraulic
    const joint = cylinder
      ? { ...link.joint, drive: { ratio: cylinder.area, efficiency: 0.72, cooling } }
      : link.joint
    const rating = rules.maxTorque * (joint.drive?.ratio ?? 1)
    const state = actuator(link)
    const demand = motorDemand(
      joint,
      'pressure' in command ? { torque: (link.motor.pressure ?? 0) * rules.maxTorque } : command,
      state,
      link.motor.derating * (1 - link.motor.damage),
      rules
    )
    predict(state.a, -demand.impulse)
    predict(state.b, demand.impulse)
    pending.push({ state, demand, motor: link.motor, cooling, rating, quadratic: 0, mechanical: 0 })
  }
  let linear = 0,
    quadratic = 0,
    common = 1
  for (const p of pending) {
    const { state, demand } = p
    const project = (response: Actuator['a']) => {
      const dv = changes.get(response.body)!
      return dot(response.spin, dv.angular) + (state.linear ? dot(state.axis, dv.translation) : 0)
    }
    p.mechanical = 0.5 * demand.impulse * (project(state.b) - project(state.a))
    p.quadratic = Math.max(demand.self, p.mechanical) / demand.efficiency + demand.losses
    common = Math.min(common, fraction(demand.linearCost, p.quadratic, rules.maxPower * dt))
    linear += demand.linearCost
    quadratic += p.quadratic
  }

  // One scale factor preserves steering and gait under a shared power cap.
  const budget = Math.min(energy, maxPower * dt)
  common = Math.min(common, fraction(linear, quadratic, budget))
  for (const { state, demand, motor, cooling, quadratic, mechanical, rating } of pending) {
    const impulse = demand.impulse * common
    if (impulse) apply(state, impulse)
    const electricity = common * (demand.linearCost + common * quadratic)
    const work = impulse * state.velocity + mechanical * common * common
    motor.effort = impulse / dt
    motor.stress = Math.min(1, Math.abs(motor.effort) / rating)
    updateThermal(motor, cooling, dt, electricity, work)
  }
  return Math.min(budget, common * (linear + common * quadratic)) - returned
}
