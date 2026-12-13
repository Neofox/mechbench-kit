import { projectRoad, roadPoint } from './route.ts'
import {
  add,
  arr,
  dot,
  physicalShapes,
  identity,
  length,
  multiply,
  quat,
  R,
  rotate,
  scale,
  spawnOffset,
  sub,
  unit,
  vec,
  xyzw,
} from './rigid.ts'
import { createPads } from './adhesion.ts'
import { createClimate, resetClimate } from './climate.ts'
import { createStructure } from './structure.ts'
import { probeChannel } from './probes.ts'
import {
  stepDrivetrain,
  motorTelemetry,
  connect,
  jointStates,
  mechanics,
  updateWear,
  transmission,
  tendon,
} from './motors.ts'
import { scanForward, scanLateral } from './sensors.ts'
import { DEFAULT_RULES } from './rules.ts'
import { validate } from './validation.ts'
import { createTracker } from './scoring.ts'
import { createController } from './sandbox.ts'
import { gateWidth, platformPosition, terrainHeight, terrainSample } from './courses.ts'
import type {
  Auxiliaries,
  Commands,
  Course,
  Frame,
  Mechanics,
  Observation,
  Obstacle,
  Pose,
  Replay,
  Rules,
  Submission,
  Vec,
} from './types.ts'

function landscape(world: R.World, course: Course) {
  const platforms: { body: R.RigidBody; obstacle: Obstacle }[] = []
  for (const obstacle of course.obstacles) {
    const base =
      obstacle.motion || obstacle.soil
        ? R.RigidBodyDesc.kinematicPositionBased()
        : R.RigidBodyDesc.fixed()
    const body = world.createRigidBody(
      base.setTranslation(...platformPosition(obstacle, 0)).setRotation(quat(obstacle.rotation))
    )
    const surface = R.ColliderDesc.cuboid(...scale(obstacle.size, 0.5)).setFriction(
      obstacle.friction ?? 1
    )
    // On ice it is the surface, not the wheel compound, that limits traction.
    if (obstacle.kind === 'ice') surface.setFrictionCombineRule(R.CoefficientCombineRule.Min)
    world.createCollider(surface, body)
    if (obstacle.motion || obstacle.soil) platforms.push({ body, obstacle })
  }
  return platforms
}

function contacts(
  world: R.World,
  bodies: R.RigidBody[],
  ids: string[],
  dt: number,
  overloaded: Map<number, NonNullable<Obstacle['capacity']>>,
  time: number
) {
  const loads: Mechanics['contacts'] = []
  let invalidContact = false
  // Under a steady load, Rapier 0.19.3 manifold impulses read (N+1)/N
  // times the actual weight impulse with N iterations. Calibrate this
  // estimate against a resting mass. Transient loads remain approximate.
  const iterations = world.numSolverIterations
  const forceScale = iterations / ((iterations + 1) * dt)
  const idsTouching = ids.filter((part, i) => {
    let touching = false
    const body = bodies[i]
    let weight = 0,
      slip = 0
    let point: Vec = [0, 0, 0],
      force: Vec = [0, 0, 0]
    for (let j = 0; j < body.numColliders(); j++) {
      const shape = body.collider(j)
      world.contactPairsWith(shape, (other) => {
        const ground = other.parent()
        if (!ground || ground.isDynamic()) return
        world.contactPair(shape, other, (manifold, flipped) => {
          for (let k = 0; k < manifold.numContacts(); k++) {
            const separation = manifold.contactDist(k)
            const impulse = manifold.contactImpulse(k)
            if (!Number.isFinite(separation) || !Number.isFinite(impulse)) {
              invalidContact = true
              continue
            }
            if (separation <= 0.002) touching = true
            if (impulse <= 0) continue
            const local = flipped ? manifold.localContactPoint2(k) : manifold.localContactPoint1(k)
            if (!local) continue
            const position = add(arr(shape.translation()), rotate(xyzw(shape.rotation()), arr(local)))
            const normal = scale(arr(manifold.normal()), flipped ? 1 : -1)
            // Trip only on load-bearing contact from above. A flyover or
            // side impact must not release the deck for an overweight entrant.
            if (overloaded.size && normal[1] > 0.5) {
              const release = overloaded.get(ground.handle)
              if (release) {
                release.triggeredAt = time
                overloaded.delete(ground.handle)
              }
            }
            const relative = sub(
              arr(body.velocityAtPoint(vec(position))),
              arr(ground.velocityAtPoint(vec(position)))
            )
            const tangent = sub(relative, scale(normal, dot(normal, relative)))
            weight += impulse
            force = add(force, scale(normal, impulse * forceScale))
            point = add(point, scale(position, impulse))
            slip += length(tangent) * impulse
          }
        })
      })
    }
    if (weight > 0) loads.push({ part, point: scale(point, 1 / weight), force, slip: slip / weight })
    return touching
  })
  return { touching: idsTouching, loads, invalidContact }
}

export async function simulate(
  submission: Submission,
  course: Course,
  rules: Rules = DEFAULT_RULES,
  onFrame?: (frame: Frame) => void,
  onControl?: (obs: Observation, commands: Commands | null) => void
): Promise<Replay> {
  validate(submission, rules)
  course = resetClimate(course)
  // Isolate per-entrant releases and reset timestamps even when a caller
  // repeats a trial from its exported course object.
  if (course.obstacles.some((o) => o.capacity)) {
    course = {
      ...course,
      obstacles: course.obstacles.map((o) =>
        o.capacity ? { ...o, capacity: { kg: o.capacity.kg } } : o
      ),
    }
  }
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  let controller: Awaited<ReturnType<typeof createController>> | undefined
  try {
    world.timestep = rules.dt
    world.numSolverIterations = rules.solverIterations
    const disturbance = course.disturbance
    const platforms = landscape(world, course)
    const { creature } = submission
    const { parts, joints } = creature
    const offset = spawnOffset(parts)
    const ids = parts.map((p) => p.id)
    const bodies = parts.map((part) => {
      const desc = R.RigidBodyDesc.dynamic()
        .setTranslation(...add(part.position, offset))
        .setLinearDamping(0.04)
        .setAngularDamping(0.08)
        .setCanSleep(false)
        .setCcdEnabled(true)
      const body = world.createRigidBody(desc)
      for (const shape of physicalShapes(
        disturbance ? { ...part, mass: part.mass * disturbance.mass } : part
      ))
        world.createCollider(shape, body)
      return body
    })
    const links = joints.map((j) =>
      connect(world, j, bodies[ids.indexOf(j.a)], bodies[ids.indexOf(j.b)], add(j.anchor, offset))
    )
    const assess = createStructure(creature, rules.dt, disturbance?.mass)
    const velocities: Vec[] = []
    const cables =
      creature.tendons?.map((t) =>
        tendon(t, bodies[ids.indexOf(t.a)], bodies[ids.indexOf(t.b)], offset)
      ) ?? []
    const gears = creature.transmissions?.map((t) => transmission(t, links)) ?? []
    const variable = creature.transmissions?.some((g) => g.range)
    let gearbox: Auxiliaries['gearbox'] = variable
      ? Object.fromEntries(creature.transmissions!.map((g) => [g.id, { ratio: g.ratio, clutch: 1 }]))
      : undefined
    const supply = creature.battery
    const capacity = supply?.capacity ?? rules.energy
    const limits = {
      ...rules,
      energy: capacity,
      maxBatteryPower: supply?.power ?? rules.maxBatteryPower,
      maxTorque: rules.maxTorque * (disturbance?.torque ?? 1),
    }
    const probes = (creature.probes ?? []).map((p) => ({
      id: p.id,
      read: probeChannel(course, p),
      index: ids.indexOf(p.part),
    }))
    const mass = parts.reduce((s, p) => s + p.mass, 0)
    const climate = createClimate(course, parts, bodies, rules.dt)
    let external: Vec[] | undefined
    const pads = createPads(world, parts, bodies, limits)
    let padState: Auxiliaries['pads'] = pads?.idle()
    let padPower = 0
    const overloaded = new Map<number, NonNullable<Obstacle['capacity']>>()
    for (const { body, obstacle } of platforms) {
      if (obstacle.capacity && mass * (disturbance?.mass ?? 1) > obstacle.capacity.kg + 1e-9)
        overloaded.set(body.handle, obstacle.capacity)
    }
    const diameter = Math.hypot(...rules.maxSize)
    const frames: Frame[] = []
    let energy = capacity
    let commands: Commands = {}
    let result: Replay['result'] = {
      time: 0,
      energyUsed: 0,
      completed: false,
      progress: 0,
      checkpoints: 0,
      failure: null,
    }
    const splits: NonNullable<Replay['result']['sectors']> = []
    if (course.sectors?.length) splits.push({ name: course.sectors[0].name, entered: 0 })
    let tracker: ReturnType<typeof createTracker> | undefined
    let previous: Frame | undefined
    const publish = (frame: Frame) => {
      frames.push(frame)
      onFrame?.(structuredClone(frame))
    }
    let lastAdvance = 0,
      anchorProgress = 0
    const ticks = Math.floor(rules.duration / rules.dt)
    for (let tick = 0; tick <= ticks; tick++) {
      const t = tick * rules.dt
      let center: Vec = [0, 0, 0],
        velocity: Vec = [0, 0, 0]
      let invalid = !Number.isFinite(energy)
      const poses = bodies.map((body, i): Pose => {
        const position = arr(body.translation())
        const rotation = multiply(xyzw(body.rotation()), parts[i].rotation ?? identity)
        const v = arr(body.linvel()),
          w = arr(body.angvel())
        velocities[i] = v
        const portion = parts[i].mass / mass
        center = add(center, scale(position, portion))
        velocity = add(velocity, scale(v, portion))
        if (!(
          length(v) <= rules.maxSpeed &&
          length(w) <= rules.maxAngularSpeed &&
          Math.abs(Math.hypot(...rotation) - 1) < 0.001 &&
          (!previous ||
            length(sub(previous.poses[i].position, position)) <= 1.1 * rules.maxSpeed * rules.dt)
        ))
          invalid = true
        return { position, rotation }
      })
      // A legal spawn may subsequently unfold or rotate. Reject separated
      // part centers beyond the launch envelope diagonal in any direction.
      if (
        invalid ||
        poses.some(({ position }, i) =>
          poses.some((other, j) => j < i && !(length(sub(position, other.position)) <= diameter))
        )
      ) {
        result.failure = 'invalid_physics'
        if (previous && frames.at(-1) !== previous) publish(previous)
        break
      }
      const { touching, loads, invalidContact } = contacts(world, bodies, ids, rules.dt, overloaded, t)
      const assessment = !invalidContact && assess(velocities, loads, external)
      if (!assessment) {
        result.failure = 'invalid_physics'
        if (previous && frames.at(-1) !== previous) publish(previous)
        break
      }
      const { structure, fracture } = assessment
      tracker ??= createTracker(course, center)
      // Rupture ends the attempt before this tick can earn distance or a gate.
      const standing = fracture
        ? { ...result, fracture, failure: 'structural_failure' }
        : tracker.step(center)
      result = { ...standing, time: t, energyUsed: capacity - energy }
      if (course.sectors?.length) {
        const current = course.sectors[splits.length - 1]
        if (standing.progress >= current.end) {
          splits.at(-1)!.exited = t
          const next = course.sectors[splits.length]
          if (next) splits.push({ name: next.name, entered: t })
        }
        result.sectors = splits
      }
      // No gate or score credit for rocking repeatedly over the same patch.
      if (result.progress >= anchorProgress + 0.5) {
        lastAdvance = tick
        anchorProgress = result.progress
      }
      if (
        !result.completed &&
        !result.failure &&
        (tick - lastAdvance) * rules.dt >= rules.stallSeconds
      ) {
        result.failure = energy < 1e-9 ? 'energy_depleted' : 'stalled'
      }
      if (!result.completed && !result.failure && tick === ticks)
        result.failure = energy < 1e-9 ? 'energy_depleted' : 'time_limit'
      const control = tick % rules.controlEvery === 0
      const record = tick % rules.recordEvery === 0
      let end = result.completed || !!result.failure
      updateWear(links, loads, mass * (disturbance?.mass ?? 1), rules.dt)
      const weather = climate?.sense(center, t)
      const telemetry = motorTelemetry(links)
      telemetry.power += padPower
      const auxiliary = { ...(gearbox && { gearbox }), ...(padState && { pads: padState }) }
      previous = {
        ...(weather && { weather }),
        ...(course.crossing && { station: tracker.station() }),
        mechanics: { ...mechanics(links, loads), structure, ...auxiliary },
        drivetrain: telemetry,
        t,
        poses,
        energy,
        progress: result.progress,
        checkpoints: result.checkpoints,
        speed: length(velocity),
        contacts: touching,
      }
      if (control && !end) {
        const { s, z, angle } = projectRoad(course, center[0], center[2], tracker.station())
        const obs: Observation = {
          ...(weather && { weather }),
          ...auxiliary,
          ...(course.route && {
            track: { angle, offset: z, ahead: scanForward.map((d) => roadPoint(course, s + d).angle) },
          }),
          time: t,
          dt: rules.dt * rules.controlEvery,
          orientation: poses[0].rotation,
          velocity,
          angularVelocity: arr(bodies[0].angvel()),
          joints: jointStates(links, structure),
          contacts: touching,
          probes: Object.fromEntries(probes.map(({ id, read, index }) => [id, read(poses[index], t)])),
          energy,
          terrain: [0, 0.5, 1, 2, 3].map((d) => {
            const p = roadPoint(course, s + d, z)
            const y = terrainHeight(course, p.x, p.z, t, s + d)
            return y === null ? null : y - center[1]
          }),
          gates: course.checkpoints.slice(result.checkpoints, result.checkpoints + 2).map((gate, i) => ({
            offset: sub(gate, center),
            width: course.gateWidths?.[result.checkpoints + i] ?? gateWidth,
          })),
          scan: scanForward.map((x) =>
            scanLateral.map((dz) => {
              const p = roadPoint(course, s + x, z + dz)
              const surface = terrainSample(course, p.x, p.z, t, s + x)
              return surface && { ...surface, height: surface.height - center[1] }
            })
          ),
          direction: unit(sub(course.checkpoints[result.checkpoints], center)),
        }
        try {
          controller ??= await createController(submission, rules)
          commands = controller.step(obs)
        } catch (error) {
          result.failure =
            error instanceof Error &&
            ['invalid_commands', 'controller_timeout', 'host_timeout'].includes(error.message)
              ? error.message
              : 'controller_crash'
          end = true
        }
        onControl?.(structuredClone(obs), end ? null : structuredClone(commands))
      }
      if (record || end) publish(previous)
      if (end) break
      external = climate?.step(t, poses, loads)
      for (const { body, obstacle } of platforms)
        body.setNextKinematicTranslation(vec(platformPosition(obstacle, t + rules.dt)))
      for (const cable of cables) cable(rules.dt)
      if (variable)
        gearbox = Object.fromEntries(
          gears.map((gear, i) => [creature.transmissions![i].id, gear(commands, rules.dt)])
        )
      else for (const gear of gears) gear(commands, rules.dt)
      if (pads) {
        const state = pads.step(commands, energy, (external ??= []))
        padState = state.pads
        padPower = state.spent / rules.dt
        energy -= state.spent
      }
      energy = Math.max(
        0,
        Math.min(capacity, energy - stepDrivetrain(links, commands, limits, energy, padPower))
      )
      // The impulse is mass proportional, applied once, transverse to the local road.
      if (disturbance && tick === Math.round(disturbance.at / rules.dt)) {
        const { angle } = projectRoad(course, center[0], center[2], tracker.station())
        for (const body of bodies) {
          const impulse = body.mass() * disturbance.lateral
          body.applyImpulse({ x: -Math.sin(angle) * impulse, y: 0, z: Math.cos(angle) * impulse }, true)
        }
      }
      world.step()
    }
    return { creature, course, rules, frames, result }
  } finally {
    controller?.dispose()
    world.free()
  }
}
