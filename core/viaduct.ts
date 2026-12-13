import type { Course, Obstacle } from './types.ts'

// Station in, station out, signed turn in degrees. The climb is split
// between the two straights so every bank of turn tiles stays level.
export const viaductBends = [
  [52.5, 75, 90],
  [75, 97.5, 90],
  [112.5, 135, 90],
  [170, 207.5, -135],
] as const

type Segment = (
  from: number,
  to: number,
  low?: number,
  high?: number,
  kind?: Obstacle['kind'],
  width?: number,
  offset?: number,
  thickness?: number
) => Obstacle

export function viaduct(course: Course, slab: Segment) {
  // At the first hairpin the road points west, 2R north of its approach.
  // The third quarter-turn puts the spine on x=37.5-R, pointing south.
  const r = 45 / Math.PI
  course.crossing = { lower: 37.5 - r, upper: 135 + r }
  course.elevation = [
    [0, 0],
    [30, 0],
    [52.5, 4],
    [97.5, 4],
    [112.5, 7.5],
    [207.5, 7.5],
    [225, 3],
    [234, 0],
    [240, 0],
  ]
  let state = course.seed ^ 0x77c7ac37
  function unit() {
    state = (state + 0x9e3779b9) >>> 0
    let x = state
    x = Math.imul(x ^ (x >>> 16), 0x21f0aaad)
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97)
    return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32
  }
  const line = (lo: number, hi: number) => (unit() < 0.5 ? -1 : 1) * (lo + unit() * (hi - lo))
  course.sectors = []
  course.gateWidths = []
  function sector(name: string, description: string, z1: number, w1: number, z2: number, w2: number) {
    const start = course.sectors!.length * 30
    course.sectors!.push({ name, description, start, end: start + 30, region: 'Sunset Strait' })
    course.checkpoints.push([start + 15, 0, z1], [start + 30, 0, z2])
    course.gateWidths!.push(w1, w2)
  }
  function opening(x: number, z: number, w: number) {
    for (const [a, b] of [
      [-5, z - w / 2],
      [z + w / 2, 5],
    ]) {
      slab(x - 0.44, x + 0.44, 1.04, 1.04, 'barrier', b - a, (a + b) / 2, 1.04)
    }
  }

  const approach = line(0.45, 1.1)
  sector(
    'Low Water',
    'Hold a line under the bridge. You will return above this stretch.',
    approach,
    5.6,
    0,
    6
  )
  slab(-5, 30)
  opening(12.8, approach, 5.8)

  const apex = line(1.1, 1.7)
  sector(
    'Breakwater',
    'Build momentum on the first climb and steer into the long return bend.',
    0,
    5.6,
    apex,
    4.8
  )
  slab(30, 52.5, 0, 0, 'grip')
  slab(52.5, 97.5)
  opening(59, apex, 5.2)

  sector(
    'Turbine Loop',
    'Follow the hairpin and switch lanes before the second ascent.',
    -apex,
    4.8,
    apex,
    4.5
  )
  opening(74, -apex, 5.2)
  opening(89, apex, 5)

  sector(
    'High Tide',
    'Drive the short steep ramp and straighten into the bridge approach.',
    0,
    5,
    -apex,
    4.5
  )
  slab(97.5, 112.5, 0, 0, 'grip')
  slab(112.5, 135)
  opening(119, -apex, 4.8)

  sector('Skyline', 'Line up between the pillars and cross above the opening straight.', 0, 5, 0, 4.2)
  slab(135, 140, 0, 0, 'grip')
  slab(140, 159, 0, 0, 'beam', 5.6 + unit() * 0.7)
  slab(159, 170, 0, 0, 'grip')

  const exit = line(1.35, 1.8)
  sector('Cable Run', 'Leave the span and brake for the left switchback.', exit, 4.25, -exit, 4.1)
  opening(164, exit, 4.6)
  slab(170, 207.5)
  opening(179, -exit, 4.5)

  sector('Sea Wall', 'Steer through the staggered gaps before the downhill split.', exit, 4.2, 0, 4.5)
  opening(194, exit, 4.55)
  opening(205, 0, 4.6)

  const slick = unit() < 0.5 ? -1 : 1
  sector(
    'Floodgate',
    'Choose a braking surface on the descent and time the sliding gate at sea level.',
    0,
    5.5,
    0,
    4.4
  )
  course.sectors.at(-1)!.choices = slick > 0 ? ['Grip lane', 'Ice lane'] : ['Ice lane', 'Grip lane']
  slab(207.5, 225, 0, 0, 'ice', 5, slick * 2.5).friction = 0.055
  slab(207.5, 225, 0, 0, 'grip', 5, -slick * 2.5)
  slab(225, 234, 0, 0, 'grip')
  slab(234, 245)
  const phase = unit() * 2 * Math.PI,
    period = 4.6 + unit() * 1.2
  for (const side of [-1, 1]) {
    const gate = slab(236.3, 237.2, 1.32, 1.32, 'slider', 3.5, side * 3.18, 1.32)
    gate.motion = { axis: [0, 0, side], amplitude: 1.02, period, phase }
  }

  for (const surface of course.obstacles) if (surface.kind === 'grip') surface.friction = 1.65
}
