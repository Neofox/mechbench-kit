import { add, arr, length, radius, scale, sub, vec, type R } from './rigid.ts'
import { projectRoad } from './route.ts'
import { weatherAt } from './weather.ts'
import type { Course, Part, Mechanics, Pose, Vec } from './types.ts'

// Never carry wheel ruts between trials or mutate an organizer's course.
export function resetClimate(course: Course): Course {
  if (!course.climate) return course
  return {
    ...course,
    obstacles: course.obstacles.map((o) =>
      o.soil ? { ...o, soil: { kind: o.soil.kind, sink: o.soil.sink } } : o
    ),
  }
}

// A cell settles under the sum of the measured normal forces, at most
// 0.42 m/s. During unloading it holds its shape instead of springing up.
export function compactSoil(course: Course, loads: Mechanics['contacts'], t: number, dt: number) {
  const compressed = new Map<NonNullable<Course['obstacles'][number]['soil']>, number>()
  for (const {
    point: [x, y, z],
    force,
  } of loads) {
    if (force[1] <= 0) continue
    for (const o of course.obstacles) {
      if (!o.soil) continue
      const drop = o.soil.history?.at(-1)?.[1] ?? 0
      if (drop >= o.soil.sink || Math.abs(y - o.position[1] - o.size[1] / 2 + drop) > 0.07) continue
      // Only level slabs may carry soil. Convert world point to local
      // coordinates using the inverse yaw of the actual collider.
      const dx = x - o.position[0],
        dz = z - o.position[2]
      const [, b, , w] = o.rotation
      const c = 1 - 2 * b * b,
        sn = 2 * w * b
      if (
        Math.abs(dx * c - dz * sn) > o.size[0] / 2 + 1e-6 ||
        Math.abs(dx * sn + dz * c) > o.size[2] / 2 + 1e-6
      )
        continue
      compressed.set(o.soil, (compressed.get(o.soil) ?? 0) + force[1])
      break
    }
  }
  for (const [soil, load] of compressed) {
    const keys = (soil.history ??= [])
    const last = keys.at(-1)
    const before = last?.[1] ?? 0
    const resistance = { sand: 750, mud: 475, snow: 320 }[soil.kind]
    const after = Math.min(soil.sink, before + dt * Math.min(0.42, load / resistance))
    if (!last || t - last[0] > dt * 0.5) keys.push([t, before])
    keys.push([t + dt, after])
  }
}

// Implicit quadratic drag, with effective inverse mass at the submerged
// point. This cannot reverse the contact velocity or add mechanical energy
// in still fluid. A turning wheel or paddle can push against water.
function drag(body: R.RigidBody, offset: number, fluid: Vec, coefficient: number, dt: number): Vec {
  const point = body.translation()
  point.y -= offset
  const relative = sub(fluid, arr(body.velocityAtPoint(point)))
  const speed = length(relative)
  if (speed < 1e-8 || coefficient === 0) return [0, 0, 0]
  let inv = body.invMass()
  if (offset) {
    const x = (-offset * relative[2]) / speed,
      z = (offset * relative[0]) / speed
    const I = body.effectiveWorldInvInertia()
    inv += x * x * I.m11 + 2 * x * z * I.m13 + z * z * I.m33
  }
  const k = coefficient * speed
  const force = scale(relative, k / (1 + dt * k * inv))
  body.applyImpulseAtPoint(vec(scale(force, dt)), point, true)
  return force
}

export function createClimate(course: Course, parts: Part[], bodies: R.RigidBody[], dt: number) {
  if (!course.climate) return undefined
  const sections = parts.map(({ size: [x, y, z], mass, flotation = 0 }) => ({
    area: (x * y + x * z + y * z) / 3,
    displacement: Math.min(0.25 * mass, 250 * x * y * z) + flotation,
  }))
  const at = (p: Vec, t: number) => {
    const { s, z } = projectRoad(course, p[0], p[2])
    const w = weatherAt(course, s, t)
    if (w.waterLevel !== undefined) {
      if (Math.abs(z) > course.width / 2) delete w.waterLevel
      else w.waterLevel -= p[1]
    }
    return w
  }
  return {
    sense: at,
    step(t: number, poses: Pose[], loads: Mechanics['contacts']): Vec[] {
      compactSoil(course, loads, t, dt)
      return bodies.map((body, i) => {
        const { position, rotation } = poses[i]
        const { wind, waterLevel } = at(position, t)
        const { area, displacement } = sections[i]
        const r = waterLevel === undefined ? 1 : radius({ ...parts[i], rotation }, [0, 1, 0])
        const wet = waterLevel === undefined ? 0 : Math.max(0, Math.min(1, 0.5 + waterLevel / (2 * r)))
        const air = drag(body, 0, wind, 0.14 * area * (1 - wet), dt)
        if (!wet) return air
        const lift: Vec = [0, 9.81 * displacement * wet, 0]
        body.applyImpulse(vec(scale(lift, dt)), true)
        const water = drag(body, r * (1 - wet), [0, 0, 0], 42 * area * wet, dt)
        return add(air, add(water, lift))
      })
    },
  }
}
