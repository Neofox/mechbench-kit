import { platformPosition, rayCandidates, surfaceVelocity } from './courses.ts'
import type { Course, Obstacle, Vec, Pose, Probe, Observation } from './types.ts'

// Project the ray on the three local axes. The last entry plane supplies
// the outward world-space normal. Starting inside a solid gives a zero normal.
function intersection(origin: Vec, d: Vec, limit: number, box: Obstacle, axes: Vec[], t: number) {
  const [cx, cy, cz] = box.motion || box.soil ? platformPosition(box, t) : box.position
  let enter = 0,
    exit = limit
  let normal: Vec = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    const [x, y, z] = axes[i]
    const h = box.size[i] / 2
    const position = (origin[0] - cx) * x + (origin[1] - cy) * y + (origin[2] - cz) * z
    const speed = d[0] * x + d[1] * y + d[2] * z
    if (Math.abs(speed) < 1e-10) {
      if (Math.abs(position) > h + 1e-10) return
      continue
    }
    const a = (-h - position) / speed,
      b = (h - position) / speed
    if (Math.min(a, b) > enter) {
      enter = Math.min(a, b)
      const sign = -Math.sign(speed)
      normal = [sign * x, sign * y, sign * z]
    }
    exit = Math.min(exit, Math.max(a, b))
    if (enter > exit) return
  }
  return { distance: enter, normal }
}

export function readProbe(
  course: Course,
  probe: Probe,
  pose: Pose,
  t: number
): NonNullable<Observation['probes']>[string] {
  if (![t, probe.range, ...pose.position, ...pose.rotation, ...probe.direction].every(Number.isFinite))
    throw Error('Invalid probe input')
  const [x, y, z, w] = pose.rotation
  const [a, b, c] = probe.direction
  const u = 2 * (y * c - z * b),
    v = 2 * (z * a - x * c),
    h = 2 * (x * b - y * a)
  const d: Vec = [a + w * u + y * h - z * v, b + w * v + z * u - x * h, c + w * h + x * v - y * u]
  let best = probe.range,
    hit = null
  for (const { obstacle, axes } of rayCandidates(course, pose.position, d, probe.range)) {
    const found = intersection(pose.position, d, best, obstacle, axes, t)
    if (!found || (hit && found.distance >= best)) continue
    best = found.distance
    hit = { ...found, velocity: surfaceVelocity(obstacle, t), friction: obstacle.friction ?? 1 }
  }
  if (hit && probe.resolution)
    hit.distance = Math.min(probe.range, Math.round(hit.distance / probe.resolution) * probe.resolution)
  return hit
}

/** Per-run sample-and-hold. Delay is in control ticks and also delays a
 * miss, so controllers cannot infer a hit before the sample arrives. */
export function probeChannel(course: Course, probe: Probe) {
  const { interval = 1, latency = 0 } = probe
  type Sample = ReturnType<typeof readProbe>
  const queue: Sample[] = []
  let value: Sample = null,
    tick = 0
  return (pose: Pose, t: number) => {
    if (tick++ % interval === 0) value = readProbe(course, probe, pose, t)
    queue.push(value)
    return queue.length > latency ? queue.shift()! : null
  }
}
