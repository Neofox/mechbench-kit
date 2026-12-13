import { projectRoad, roadSlab, shapeRoad } from './route.ts'
import { expedition } from './expedition.ts'
import { tempest } from './tempest.ts'
import { settlement, waterAt } from './weather.ts'
import { viaduct } from './viaduct.ts'
import type { Course, CourseId, Obstacle, SurfaceSample, Vec } from './types.ts'

export const courseNames: Record<CourseId, string> = {
  training: 'Training Grounds',
  hills: 'Rolling Hills',
  canyon: 'Rocky Canyon',
  mechanical: 'Mechanical Playground',
  gauntlet: 'The Gauntlet',
  traverse: 'The Traverse',
  precision: 'Precision Circuit',
  frontier: 'The Frontier',
  viaduct: 'Sunset Viaduct',
  tempest: 'Tempest Rift',
}
export const courseLengths: Record<CourseId, number> = {
  training: 30,
  hills: 40,
  canyon: 40,
  mechanical: 50,
  gauntlet: 720,
  traverse: 180,
  precision: 180,
  frontier: 180,
  viaduct: 240,
  tempest: 360,
}
export const sectionStarts = { traverse: 180, precision: 360, frontier: 540 } as const
export const trainingSeeds = [42, 73, 128] as const
export const gateWidth = 8

// The retracting bridge dwells at each stop. Ease into the end stops to avoid
// discontinuous velocity in the replay, probes and physics trajectory.
function motionWave(theta: number, drop: boolean, derivative = false) {
  if (!drop) return derivative ? Math.cos(theta) : Math.sin(theta)
  const u = theta / (2 * Math.PI)
  const f = u - Math.floor(u)
  if (f < 0.5) return derivative ? 0 : 1
  if (f >= 0.625 && f < 0.875) return derivative ? 0 : -1
  const sign = f < 0.625 ? 1 : -1
  const a = (f - (sign === 1 ? 0.5 : 0.875)) * 8 * Math.PI
  return sign * (derivative ? -4 * Math.sin(a) : Math.cos(a))
}

// One release per trial. Keep the timestamp in the replay so arbitrary seeks,
// including before the first contact, reconstruct the identical deck pose.
function collapse(o: Obstacle, t: number, derivative = false) {
  const at = o.capacity?.triggeredAt
  if (at === undefined || t <= at) return 0
  const duration = o.motion!.period
  const u = (t - at) / duration
  if (u >= 1) return derivative ? 0 : 1
  return derivative
    ? (Math.PI / (2 * duration)) * Math.sin(Math.PI * u)
    : 0.5 * (1 - Math.cos(Math.PI * u))
}

export function platformPosition(obstacle: Obstacle, t: number): Vec {
  const { position, motion } = obstacle
  if (obstacle.soil) return [position[0], position[1] - settlement(obstacle.soil, t), position[2]]
  if (!motion) return [...position]
  const displacement =
    motion.amplitude *
    (motion.cycle === 'collapse'
      ? collapse(obstacle, t)
      : motionWave((2 * Math.PI * t) / motion.period + (motion.phase ?? 0), motion.cycle === 'drop'))
  return position.map((value, i) => value + displacement * motion.axis[i]) as Vec
}

// Each axis is a local unit vector expressed in world coordinates. Computing
// the basis once lets both the ground scanner and mounted probes use the same
// yawed, sloped geometry as the physics world without importing Rapier.
type Box = { obstacle: Obstacle; axes: Vec[]; index: number }
const binSize = 5
const indices = new WeakMap<Obstacle[], { count: number; bins: Map<number, Map<number, Box[]>> }>()
function spatialBins({ obstacles }: Course) {
  const existing = indices.get(obstacles)
  if (existing?.count === obstacles.length) return existing.bins
  const bins = new Map<number, Map<number, Box[]>>()
  for (const [index, obstacle] of obstacles.entries()) {
    const [a, b, c, w] = obstacle.rotation
    const axes: Vec[] = [
      [1 - 2 * (b * b + c * c), 2 * (a * b + c * w), 2 * (a * c - b * w)],
      [2 * (a * b - c * w), 1 - 2 * (a * a + c * c), 2 * (b * c + a * w)],
      [2 * (a * c + b * w), 2 * (b * c - a * w), 1 - 2 * (a * a + b * b)],
    ]
    const box = { obstacle, axes, index }
    // Project all three half-extents and include the full motion envelope.
    const bounds = (k: number) => {
      const { size, motion, position } = obstacle
      let span = 1e-8 + (motion ? motion.amplitude * Math.abs(motion.axis[k]) : 0)
      for (let i = 0; i < 3; i++) span += (size[i] / 2) * Math.abs(axes[i][k])
      return [Math.floor((position[k] - span) / binSize), Math.floor((position[k] + span) / binSize)]
    }
    const [x0, x1] = bounds(0)
    const [z0, z1] = bounds(2)
    for (let i = x0; i <= x1; i++) {
      if (!bins.has(i)) bins.set(i, new Map())
      const column = bins.get(i)!
      for (let j = z0; j <= z1; j++) {
        if (!column.has(j)) column.set(j, [])
        column.get(j)!.push(box)
      }
    }
  }
  indices.set(obstacles, { count: obstacles.length, bins })
  return bins
}

// A ray can span several cells. Preserve collider order to break ties on
// shared faces consistently with the single-cell terrain scanner.
export function rayCandidates(course: Course, origin: Vec, direction: Vec, range: number) {
  const bins = spatialBins(course)
  const ends = (k: number) => {
    const a = Math.floor(origin[k] / binSize)
    const b = Math.floor((origin[k] + range * direction[k]) / binSize)
    return [Math.min(a, b), Math.max(a, b)]
  }
  const [x0, x1] = ends(0)
  const [z0, z1] = ends(2)
  if (x0 === x1 && z0 === z1) return bins.get(x0)?.get(z0) ?? []
  const seen = new Set<Box>()
  for (let x = x0; x <= x1; x++) {
    const column = bins.get(x)
    if (!column) continue
    for (let z = z0; z <= z1; z++) {
      const list = column.get(z)
      if (list) for (const box of list) seen.add(box)
    }
  }
  return [...seen].sort((a, b) => a.index - b.index)
}

export function surfaceVelocity(obstacle: Obstacle, t: number): Vec {
  const { motion } = obstacle
  if (obstacle.soil) return [0, -settlement(obstacle.soil, t, true), 0]
  if (!motion) return [0, 0, 0]
  const omega = (2 * Math.PI) / motion.period
  const speed =
    motion.cycle === 'collapse'
      ? motion.amplitude * collapse(obstacle, t, true)
      : omega *
        motion.amplitude *
        motionWave(omega * t + (motion.phase ?? 0), motion.cycle === 'drop', true)
  return motion.axis.map((v) => v * speed) as Vec
}

// Clip a world vertical line to all three local slabs. On a steep ramp the
// highest intersection may be an end face instead of the nominal top face.
export function terrainSample(
  course: Course,
  x: number,
  z: number,
  t: number,
  sHint?: number
): SurfaceSample | null {
  const candidates = spatialBins(course)
    .get(Math.floor(x / binSize))
    ?.get(Math.floor(z / binSize))
  if (!candidates) return null
  let surface = -Infinity
  let ceiling = Infinity
  let hit: Obstacle | undefined
  boxes: for (const { obstacle, axes } of candidates) {
    const [cx, cy, cz] =
      obstacle.motion || obstacle.soil ? platformPosition(obstacle, t) : obstacle.position
    const dx = x - cx,
      dz = z - cz
    let lo = -Infinity,
      hi = Infinity
    for (let i = 0; i < 3; i++) {
      const normal = axes[i]
      const offset = normal[0] * dx + normal[2] * dz
      const slope = normal[1]
      const half = obstacle.size[i] / 2
      if (Math.abs(slope) < 1e-12) {
        if (Math.abs(offset) > half + 1e-8) continue boxes
      } else {
        const a = (-half - offset) / slope,
          b = (half - offset) / slope
        lo = Math.max(lo, Math.min(a, b))
        hi = Math.min(hi, Math.max(a, b))
        if (lo > hi + 1e-8) continue boxes
      }
    }
    // A bridge is a ceiling from below. The lower road cannot provide
    // support for an upper-level gap. Physical ray probes still see both.
    if (
      obstacle.roof ||
      (obstacle.station !== undefined && sHint !== undefined && Math.abs(obstacle.station - sHint) > 32)
    ) {
      ceiling = Math.min(ceiling, cy + lo)
    } else if (surface < cy + hi) {
      surface = cy + hi
      hit = obstacle
    }
  }
  if (!hit) return null
  const sample: SurfaceSample = {
    height: surface,
    friction: hit.friction ?? 1,
    velocity: surfaceVelocity(hit, t),
  }
  if (ceiling > surface && ceiling < Infinity) sample.clearance = ceiling - surface
  if (hit.capacity) sample.capacityKg = hit.capacity.kg
  if (hit.soil) sample.soil = hit.soil.kind
  if (course.climate) {
    const level = waterAt(course, sHint ?? projectRoad(course, x, z).s)
    if (level !== undefined && level > surface) sample.waterDepth = level - surface
  }
  return sample
}

export function terrainHeight(
  course: Course,
  x: number,
  z: number,
  t: number,
  sHint?: number
): number | null {
  return terrainSample(course, x, z, t, sHint)?.height ?? null
}

export function generateCourse(id: CourseId, seed: number, holdout = false): Course {
  const course = shapeRoad(coursePlan(id, seed, holdout))
  if (course.route)
    for (const [i, gate] of course.checkpoints.entries()) {
      const height = terrainHeight(course, gate[0], gate[2], 0, (i + 1) * 15)
      if (height === null) throw Error('Gate lacks road support')
      gate[1] = height
    }
  return course
}

// Construct independent obstacle modules in road coordinates before bending the level stretches.
export function coursePlan(id: CourseId, seed: number, holdout = false): Course {
  if (!Object.hasOwn(courseNames, id)) throw new Error('Unknown course')
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new Error('Seed must be a uint32')
  }
  let state = seed
  function random(min: number, max: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return min + (max - min) * (state / 2 ** 32)
  }
  const width = 10,
    length = courseLengths[id]
  const obstacles: Obstacle[] = []
  const course: Course = {
    id,
    name: courseNames[id],
    seed,
    width,
    length,
    checkpoints: [],
    obstacles,
  }

  // Define floor pieces by their *top* endpoints. Shared endpoints avoid
  // tiny accidental ledges between a sloped box and a horizontal box.
  function segment(
    x0: number,
    x1: number,
    y0 = 0,
    y1 = y0,
    kind: Obstacle['kind'] = 'ground',
    depth = width,
    z = 0,
    thickness = 0.6
  ): Obstacle {
    const piece: Obstacle = {
      kind,
      ...roadSlab(x0, x1, y0, y1, depth, z, thickness),
    }
    obstacles.push(piece)
    return piece
  }

  function speedBump(x: number) {
    const h = random(0.055, 0.12)
    segment(x, x + 0.75, 0, h)
    segment(x + 0.75, x + 1.5, h, 0)
  }

  function hills(start: number, end: number, count: number) {
    let x = start,
      y = 0
    for (let i = 1; i <= count; i++) {
      const next = start + ((end - start) * i) / count
      const elevation = i === count ? 0 : i % 2 ? random(0.4, 1.25) : random(-0.42, 0.1)
      segment(x, next, y, elevation)
      x = next
      y = elevation
    }
  }

  function canyon(start: number, end: number) {
    let x = start,
      y = 0
    for (let i = 0; x < end; i++) {
      const next = end - x < 4.5 ? end : x + random(2, 3.5)
      const elevation = next === end ? 0 : random(-0.12, 0.45)
      segment(x, next, y, elevation)
      // Offset the narrowing corridor. Leave a traversable opening, but
      // penalize a creature that drifts into either bank of outcrops.
      const shift = random(-0.8, 0.8)
      const half = i % 3 === 1 ? 1.35 : random(1.6, 3.8)
      for (const side of [-1, 1]) {
        const depth = width / 2 - half - side * shift
        const top = Math.max(y, elevation) + random(0.3, 1.6)
        segment(
          x + 0.1,
          next - random(0.1, 0.75),
          top,
          top + random(-0.22, 0.22),
          'rock',
          depth,
          (side * (width - depth)) / 2,
          2.5
        )
      }
      x = next
      y = elevation
    }
  }

  function mechanical(start: number, difficulty: number) {
    const h = random(0.7, 1.05)
    const step = random(0.065, 0.105) * difficulty
    segment(start, start + 5, 0, h)
    for (let i = 0; i < 6; i++) {
      const y = h + Math.min(i + 1, 6 - i) * step
      segment(start + 5 + i, start + 6 + i, y, y, 'step')
    }
    segment(start + 11, start + 15, h, 0)
    const gap = random(0.12, 0.23) * difficulty
    segment(start + 15 + gap, start + 17)
    segment(start + 17, start + 24, 0, 0, 'beam', random(2.1, 2.6) / difficulty)
    segment(start + 24, start + 27)
    const platform = segment(start + 27 + gap, start + 33 - gap, 0, 0, 'platform', 4)
    platform.motion = { axis: [0, 1, 0], amplitude: 0.11 * difficulty, period: random(3, 5) }
    segment(start + 33, length + 5)
  }

  if (id === 'tempest') {
    tempest(course, segment, holdout)
    return course
  }
  if (
    id === 'gauntlet' ||
    id === 'traverse' ||
    id === 'precision' ||
    id === 'frontier' ||
    id === 'viaduct'
  ) {
    if (id === 'viaduct') viaduct(course, segment)
    else expedition(course, segment, holdout)
    if (id !== 'gauntlet' && id !== 'viaduct') {
      // Draw the whole layout before taking a section. Shorter events must
      // never change the random stream or the phase of a mechanism.
      const origin = sectionStarts[id]
      const end = origin + length
      const parts = obstacles.filter(
        (o) => o.position[0] > origin && (id === 'frontier' || o.position[0] < end)
      )
      obstacles.splice(0, obstacles.length, ...parts)
      for (const o of obstacles) o.position[0] -= origin
      course.checkpoints = course.checkpoints.slice(origin / 15, end / 15)
      for (const p of course.checkpoints) p[0] -= origin
      course.gateWidths = course.gateWidths!.slice(origin / 15, end / 15)
      course.sectors = course
        .sectors!.slice(origin / 30, end / 30)
        .map((s) => ({ ...s, start: s.start - origin, end: s.end - origin }))
      // The grip slab crossing the 360 m boundary belongs to The Traverse.
      // Recreate its first five metres when starting the Precision Circuit.
      if (id === 'precision') {
        segment(-5, 5, 0, 0, 'grip').friction = 1.65
        segment(length, length + 5)
      } else {
        segment(-5, 0)
      }
    }
    for (const checkpoint of course.checkpoints) {
      const height = terrainHeight(course, checkpoint[0], checkpoint[2], 0)
      if (height === null) throw new Error('Checkpoint without a surface')
      checkpoint[1] = height
    }
    return course
  }

  segment(-5, 7)
  switch (id) {
    case 'training':
      speedBump(7)
      segment(8.5, 18)
      speedBump(18)
      segment(19.5, length + 5)
      break
    case 'hills':
      hills(7, 37, 6)
      segment(37, length + 5)
      break
    case 'canyon':
      canyon(7, 37)
      segment(37, length + 5)
      break
    case 'mechanical':
      mechanical(7, 1)
      break
  }
  for (let x = 10; x <= length; x += 10) {
    course.checkpoints.push([x, terrainHeight(course, x, 0, 0) ?? 0, 0])
  }
  return course
}
