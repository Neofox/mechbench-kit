import { fraction } from './drivetrain.ts'
import { response } from './motors.ts'
import { add, arr, dot, length, rotate, scale, sub, vec, xyzw, type R } from './rigid.ts'
import type { Auxiliaries, Commands, Part, Rules, Vec } from './types.ts'

type Contact = { point: Vec; normal: Vec; ground: R.RigidBody; count: number }

/** Only an actual manifold on the declared box face can close the pad.
 * Average points within one face, never across separate bodies. */
function contact(world: R.World, body: R.RigidBody, pad: NonNullable<Part['pad']>): Contact | undefined {
  const shape = body.collider(0)
  const orientation = xyzw(shape.rotation())
  const outward = rotate(orientation, pad.normal)
  let best: Contact | undefined
  world.contactPairsWith(shape, (other) => {
    const ground = other.parent()
    if (!ground || ground.isDynamic() || (pad.mode === 'gripper' && other.friction() < 0.3)) return
    world.contactPair(shape, other, (m, flipped) => {
      const normal = scale(arr(m.normal()), flipped ? 1 : -1)
      if (dot(normal, outward) > (pad.mode === 'suction' ? -0.98 : -0.8)) return
      let point: Vec = [0, 0, 0]
      let count = 0
      for (let k = 0; k < m.numContacts(); k++) {
        if (m.contactDist(k) > 0.001) continue
        const local = flipped ? m.localContactPoint2(k) : m.localContactPoint1(k)
        if (!local || dot(arr(local), pad.normal) <= 0) continue
        point = add(point, arr(local))
        count++
      }
      if (count > (best?.count ?? 0))
        best = {
          point: add(arr(shape.translation()), rotate(orientation, scale(point, 1 / count))),
          normal,
          ground,
          count,
        }
    })
  })
  // A suction seal needs a face patch. A single tooth can engage a gripper.
  return best && (pad.mode === 'gripper' || best.count >= 3) ? best : undefined
}

/** Pads are local actuators. Force and work are charged before the main
 * motor pass, in declared part order, without moving or fixing any pose. */
export function createPads(world: R.World, parts: Part[], bodies: R.RigidBody[], rules: Rules) {
  const devices = parts.flatMap((p, i) => (p.pad ? [{ pad: p.pad, body: bodies[i], i }] : []))
  if (!devices.length) return
  const idle = () =>
    Object.fromEntries(devices.map(({ pad }) => [pad.id, { engaged: false, force: 0, power: 0 }]))
  const { dt } = rules
  function step(commands: Commands, energy: number, external: Vec[]) {
    const pads: NonNullable<Auxiliaries['pads']> = idle()
    const supply = Math.min(energy, rules.maxBatteryPower * dt)
    let spent = 0
    for (const { pad, body, i } of devices) {
      const mode = commands[pad.id]
      if (!mode || !('grip' in mode) || mode.grip <= 0 || spent >= supply) continue
      const budget = Math.min(supply - spent, rules.maxPower * dt)
      const patch = contact(world, body, pad)
      const rating = Math.min(pad.force, 4 * rules.maxTorque) * mode.grip
      const holding = dt * (mode.grip * 2 + (patch ? 0.14 * rating : 0))
      if (!patch) {
        const cost = Math.min(holding, budget)
        pads[pad.id].power = cost / dt
        spent += cost
        continue
      }
      const { point, normal, ground } = patch
      const v = arr(body.velocityAtPoint(vec(point)))
      const relative = sub(v, arr(ground.velocityAtPoint(vec(point))))
      let push = scale(normal, -rating * dt)
      if (pad.mode === 'gripper') {
        // Oppose tangential slip in the material frame. Limit friction to
        // the impulse that cancels slip. Preserve a small closing force.
        const tangent = sub(relative, scale(normal, dot(relative, normal)))
        const slip = length(tangent)
        push = scale(push, 0.25)
        if (slip > 1e-8) {
          const axis = scale(tangent, 1 / slip)
          const inverse = response(body, axis, point, true).inverse
          const impulse = Math.min(rating * 0.96 * dt, slip / inverse)
          push = sub(push, scale(axis, impulse))
        }
      }
      // The response for the full (non-unit) impulse includes both
      // translational and angular kinetic work about the center of mass.
      const quadratic = (0.5 * response(body, push, point, true).inverse) / 0.72
      const linear = holding + Math.max(0, dot(v, push)) / 0.72
      const throttle = fraction(linear, quadratic, budget)
      const cost = Math.min(budget, throttle * (linear + throttle * quadratic))
      const impulse = scale(push, throttle)
      const force = scale(impulse, 1 / dt)
      body.applyImpulseAtPoint(vec(impulse), vec(point), true)
      external[i] = add(external[i] ?? [0, 0, 0], force)
      spent += cost
      pads[pad.id] = { engaged: true, point, force: length(force), power: cost / dt }
    }
    return { pads, spent: Math.min(spent, supply) }
  }
  return { step, idle }
}
