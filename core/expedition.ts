import type { Course, Obstacle, Region, Sector } from './types.ts'

export const regions: Region[] = [
  'Alpine Valley',
  'Abandoned Quarry',
  'Frozen Summit',
  'Industrial Complex',
  'Volcanic Canyon',
  'The Citadel',
]

// Top endpoints and full lane width. Shared with the small practice courses.
type Segment = (
  x0: number,
  x1: number,
  y0?: number,
  y1?: number,
  kind?: Obstacle['kind'],
  depth?: number,
  z?: number,
  thickness?: number
) => Obstacle

// Mix neighboring seeds before drawing small discrete choices like sector order.
function generator(seed: number) {
  let state = seed
  return (low: number, high: number) => {
    state = (state + 0x6d2b79f5) >>> 0
    let n = Math.imul(state ^ (state >>> 15), state | 1)
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61)
    return low + (high - low) * (((n ^ (n >>> 14)) >>> 0) / 2 ** 32)
  }
}

export function expedition(course: Course, segment: Segment, holdout = false) {
  const random = generator(course.seed)
  // Separate streams let the same seed preserve sector order, gates and
  // familiar sight lines while combining mechanisms in the holdout.
  const timing = generator(course.seed ^ 0x27923759)
  const variation = generator(course.seed ^ 0x1c00260d)
  const side = () => (random(0, 1) < 0.5 ? -1 : 1)
  const sectors: Sector[] = []
  const widths: number[] = []
  course.sectors = sectors
  course.gateWidths = widths
  let start = 0
  function sector(name: string, description: string, z = 0, width = 7, exitZ = 0, exitWidth = 7) {
    start = sectors.length * 30
    sectors.push({ name, description, start, end: start + 30, region: regions[Math.floor(start / 120)] })
    // The caller samples the gate elevations after all colliders are built.
    course.checkpoints.push([start + 15, 0, z], [start + 30, 0, exitZ])
    widths.push(width, exitWidth)
  }
  function fork(side: number, first: string, second: string) {
    sectors.at(-1)!.choices = side < 0 ? [first, second] : [second, first]
  }
  function note(text: string) {
    sectors.at(-1)!.description += ' ' + text
  }
  function lane(
    a: number,
    b: number,
    low = 0,
    high = low,
    kind: Obstacle['kind'] = 'ground',
    width = 10,
    z = 0,
    thickness = 0.6
  ) {
    const slab = segment(start + a, start + b, low, high, kind, width, z, thickness)
    if (kind === 'grip') slab.friction = 1.65
    if (kind === 'ice') slab.friction = 0.055
    return slab
  }
  function wall(
    a: number,
    b: number,
    left: number,
    right: number,
    height: number,
    kind: Obstacle['kind'] = 'barrier'
  ) {
    return lane(a, b, height, height, kind, right - left, (left + right) / 2, height)
  }
  // A real opening between two solid walls, independent of checkpoint scoring.
  function aperture(x: number, center: number, width: number, height = 1.3) {
    wall(x - 0.52, x + 0.52, -5, center - width / 2, height)
    wall(x - 0.52, x + 0.52, center + width / 2, 5, height)
  }
  function shutter(x: number) {
    const period = random(4.2, 6.1)
    const phase = random(0, Math.PI * 2)
    const inner = 0.08
    const outer = random(2.14, 2.24)
    const center = (inner + outer) / 2 + 1.35
    for (const direction of [-1, 1]) {
      // Static housings prevent bypassing the opening at the outside edge.
      lane(x - 0.78, x + 0.78, 1.65, 1.65, 'barrier', 2.25, 3.875 * direction, 1.65)
      const slab = lane(x - 0.4, x + 0.4, 1.25, 1.25, 'slider', 2.7, center * direction, 1.25)
      slab.motion = { axis: [0, 0, direction], amplitude: (outer - inner) / 2, period, phase }
    }
  }
  function sweeper(x: number, reach: number, width: number) {
    const lintel = wall(x - 0.48, x + 0.48, -width / 2, width / 2, 1.45, 'slider')
    lintel.motion = {
      axis: [0, 0, 1],
      amplitude: reach,
      period: variation(3.8, 6.3),
      phase: variation(0, 2 * Math.PI),
    }
  }
  function retract(a: number, b: number, y: number, width: number, z: number, drop: number) {
    const deck = lane(a, b, y - drop / 2, y - drop / 2, 'platform', width, z)
    deck.motion = {
      cycle: 'drop',
      axis: [0, 1, 0],
      amplitude: drop / 2,
      period: timing(7.5, 10),
      phase: timing(0, 2 * Math.PI),
    }
  }
  // Reorder tests only within a difficulty band. Every pattern starts and
  // ends at grade so transitions do not rely on neighboring sector order.
  function band(patterns: (() => void)[]) {
    while (patterns.length) patterns.splice(Math.floor(random(0, patterns.length)), 1)[0]()
  }

  sector(
    'Hook Turn',
    'Brake into a sweeping right turn, clip the inner gate and move out for the exit.',
    0.8,
    5.2,
    -0.8,
    4.8
  )
  lane(-5, 30)
  aperture(17.7, 0.85, 5.15)
  aperture(27.8, -0.8, 5.05)
  // Two low shoulders punish a wide entry. Keep the launch pad flat.
  for (const side of [-1, 1]) lane(9, 10, 0.24, 0.24, 'bumper', 1.95, side * 4.025, 0.24)
  if (holdout) {
    sweeper(variation(10.8, 12.4), 2.45, 3)
    note('Time a sweeping divider on entry.')
  }

  band([
    () => {
      const line = side() * random(1.24, 1.62)
      sector(
        'Razorback',
        'Make the crest, hold the offset elevated spine and cross back on the descent.',
        line,
        3.45,
        -line,
        3.75
      )
      const crest = random(1.15, 1.6)
      lane(0, 2)
      lane(2, 8, 0, crest)
      lane(8, 13, crest, -0.35)
      lane(13, 19, -0.35, crest + 0.24, 'grip', 3.85, line)
      lane(19, 24, crest + 0.24, 0.1)
      lane(24, 27, 0.1, 0.62)
      lane(27, 30, 0.62, 0)
      aperture(28.9, -line, 4.1)
    },
    () => {
      const z = side() * random(1.95, 2.22)
      sector(
        'Devil’s Elbow',
        'Reverse steering between two offset gates on a tight hairpin.',
        z,
        3.5,
        -z,
        3.5
      )
      lane(0, 30)
      aperture(13.9, z, 4.4)
      aperture(28.9, -z, 4.4)
    },
    () => {
      sector(
        'Split Decision',
        'Climb in the open or pass under a low tunnel on the uneven shortcut. Merge by the gate.',
        0,
        8.6
      )
      lane(0, 5)
      const s = side(),
        h = random(1.0, 1.35)
      wall(5, 13, -0.5, 0.5, random(1.35, 1.6))
      lane(5, 9, 0, h, 'grip', 4.5, s * 2.75)
      lane(9, 13, h, 0, 'ground', 4.5, s * 2.75)
      for (let i = 0; i < 8; i++) {
        lane(5 + i, 6 + i, random(0.01, 0.13), undefined, 'step', 4.5, -s * 2.75)
      }
      const roof = timing(1.23, 1.48)
      lane(5.75, 12.25, roof + 0.33, undefined, 'barrier', 4.5, -s * 2.75, 0.33).roof = true
      wall(5.75, 12.25, -s * 4.83 - 0.17, -s * 4.83 + 0.17, roof)
      fork(s, 'Open climb', 'Low tunnel')
      lane(13, 18)
      lane(18, 21, 0, 0.48, 'ground')
      lane(21, 24, 0.48, 0, 'ground')
      lane(24, 30)
    },
  ])

  band([
    () => {
      const s = side()
      sector(
        'Black Ice',
        'Find traction as the two halves of the track trade grip.',
        1.8 * s,
        4,
        -1.8 * s,
        4
      )
      const lead = course.id === 'traverse' && start === 180 ? 5 : 3
      lane(0, lead)
      for (let i = 0; i < 4; i++) {
        const z = s * (i % 2 ? -2.5 : 2.5)
        const y0 = i % 2 ? 0.85 : 0
        const y1 = 0.85 - y0
        const enter = i === 0 ? lead : 3 + 6 * i
        lane(enter, 9 + 6 * i, y0, y1, 'ice', 5, z)
        lane(enter, 9 + 6 * i, y0, y1, 'grip', 5, -z)
      }
      lane(27, 30)
    },
    () => {
      sector(
        'Stair Factory',
        'Climb two flights with different riser heights and descend under control.'
      )
      const step = random(0.095, 0.142)
      const lead = course.id === 'traverse' && start === 180 ? 5 : 2
      lane(0, lead)
      for (let i = 0; i < 6; i++) lane(lead + i, lead + i + 1, step * (i + 1), undefined, 'step')
      lane(lead + 6, 14, 6 * step, 0)
      if (holdout) {
        lane(14, 17, 0, 0, 'ice')
        note('Brake before the icy landing.')
      } else lane(14, 17)
      lane(17, 22, 0, 7 * step, 'grip')
      for (let i = 0; i < 7; i++) lane(22 + i, 23 + i, step * (6 - i), undefined, 'step')
      lane(29, 30)
    },
    () => {
      const s = side()
      sector(
        'Boulder Alley',
        'Pick a line around scattered blocks and thread the rock cut.',
        1.75 * s,
        3.7
      )
      lane(0, 30)
      for (let i = 0; i < 4; i++) {
        const z = s * [-2.1, -1.35, -2.8, 2.9][i]
        // The near corner of a yawed rock can project back into the approach.
        const x = Math.max(
          course.id === 'traverse' && start === 180 ? 5.5 : 0,
          4 + i * 6.75 + random(-0.7, 0.7)
        )
        const w = random(1.0, 1.55)
        wall(x, x + random(1.65, 2.5), z - w, z + w, random(0.65, 1.75), 'rock')
      }
      aperture(14, 1.75 * s, 4.0, 1.8)
    },
  ])

  band([
    () => {
      const z = side() * random(1.2, 1.65)
      sector(
        'Skybridge',
        'Hold the narrow spine. Wait for the retracting deck after the gate or jump the break.',
        z,
        2.75
      )
      lane(0, 7)
      if (holdout) {
        // The wider direct lane has a one-shot overload release. A narrower
        // fixed bypass reaches the same cross-bank and checkpoint.
        const deck = lane(7, 11, 0, 0.47, 'platform', 2.9, z)
        deck.capacity = { kg: 14 }
        deck.motion = { cycle: 'collapse', axis: [0, -1, 0], amplitude: 3.4, period: 1 }
        lane(7, 11, 0, 0.47, 'beam', 2.05, -Math.sign(z) * 1.48)
        lane(11, 15.6, 0.47, 0.47, 'beam', 6.3)
        fork(z, '14 kg bridge', 'Fixed bypass')
        note('The broad entry span drops if the gross load exceeds 14 kg. The narrower bypass stays up.')
      } else {
        lane(7, 11, 0, 0.47, 'beam', 2.9, z)
        lane(11, 15.6, 0.47, 0.47, 'beam', 2.9, z)
      }
      // Keep the lowered deck above both fixed slab undersides. With longer
      // travel, a chassis can get wedged under a lip as the lift returns.
      retract(15.6, 18, 0.47, 2.9, z, 0.45)
      lane(18, 22, 0.47, 0, 'beam', 2.9, z)
      lane(22, 30)
    },
    () => {
      sector(
        'Shutters',
        'Read two door cycles as the road curves away and time each crossing.',
        0,
        4,
        0,
        4.5
      )
      if (holdout) {
        lane(0, 10)
        lane(10, 16, 0, 0, 'ice')
        lane(16, 30)
        note('Slide between the doors on ice.')
      } else lane(0, 30)
      shutter(random(6.5, 8.5))
      shutter(random(20, 23))
    },
    () => {
      const s = side()
      sector(
        'Elevator Hall',
        'Time the swaying lifts and compensate for sideways motion across the gaps.',
        s * 0.7,
        5
      )
      lane(0, 5)
      for (const x of [5, 18]) {
        const gap = random(0.13, 0.24)
        const deck = lane(x + gap, x + 7 - gap, 0, 0, 'platform', 3.6, s * (x === 5 ? 0.7 : -0.7))
        const rise = random(0.13, 0.21)
        const sway = Math.sign(deck.position[2]) * (x === 5 ? 0.75 : 1.2)
        const amplitude = Math.hypot(rise, sway)
        deck.motion = {
          axis: [0, rise / amplitude, sway / amplitude],
          amplitude,
          period: random(3.9, 5.5),
          phase: random(0, 2 * Math.PI),
        }
        lane(x + 7, x === 5 ? 18 : 30)
      }
    },
  ])

  const z = side() * random(1.98, 2.18)
  sector('Needle Slalom', 'Weave through three offset openings on a sweeping bend.', z, 3.2, -z, 3.2)
  lane(0, 30, 0, 0, 'grip')
  aperture(5, -z, 3.85)
  aperture(14.5, z, 3.65)
  aperture(26.8, -z, 3.65)

  const beam = side() * random(1.35, 1.68)
  sector(
    'Halfway Crossing',
    'Time the shutter and hold the narrow bridge through the halfway gate.',
    beam,
    2.45,
    -beam,
    2.9
  )
  lane(0, 9)
  shutter(4.5)
  lane(9, 13, 0, 0.75, 'beam', 2.55, beam)
  lane(13, 17, 0.75, 0.75, 'beam', 2.55, beam)
  lane(17, 21, 0.75, 0, 'beam', 2.55, beam)
  lane(21 + random(0.15, 0.25), 35, 0, 0, 'grip')
  aperture(29.2, -beam, 3.45)

  // The original run-out extends through x=365. Only the rest of the first
  // approach needs a collider. All later sectors meet at flat, dry seams.
  function approach(to: number) {
    const from = start === 360 ? 5 : 0
    if (to > from) lane(from, to)
  }
  function traverse(x: number, width: number, travel: number) {
    const block = wall(x - 0.64, x + 0.64, -width / 2, width / 2, 1.72, 'slider')
    block.motion = {
      axis: [0, 0, side()],
      amplitude: travel,
      period: random(4.1, 6.7),
      phase: random(0, Math.PI * 2),
    }
  }
  function rails(a: number, b: number, center: number, gauge: number, width: number) {
    // Clearance under the middle is real. The supports move apart on the
    // second span and begin at different distances from the landing.
    const lead = side()
    const stagger = random(0.24, 0.46)
    for (const s of [-1, 1]) {
      const z = center + (gauge * s) / 2
      lane(a + (s === lead ? 0 : stagger), b - (s === lead ? stagger : 0), 0, 0, 'beam', width, z)
    }
  }

  band([
    () => {
      const z = side() * random(1.3, 1.9)
      sector(
        'Launch Control',
        'Build speed on the run-up and land on an offset shelf beyond the break.',
        z,
        3.6,
        -z,
        3.1
      )
      const lip = random(9.5, 10.6)
      const gap = random(1.75, 2.35)
      const height = random(1.28, 1.55)
      approach(5)
      lane(5, lip, 0, height, 'grip')
      lane(lip + gap, 17, 0.46, 0.46, 'ground', 4.3, z)
      lane(17, 20, 0.46, 0)
      lane(20, 30)
      if (holdout) {
        sweeper(variation(22, 23.5), 2.75, 3.35)
        note('Find a line around a moving barrier on the run-out.')
      }
      aperture(28.8, -z, 3.4)
    },
    () => {
      const z = side() * random(1.45, 1.8)
      sector(
        'Great Stair',
        'Scale uneven tall steps, then choose a stepped descent or a smooth chute.',
        z,
        3.7
      )
      approach(6)
      let top = 0
      for (let i = 0; i < 5; i++) {
        top += random(0.23, 0.35)
        lane(6 + 1.4 * i, 6 + 1.4 * (i + 1), top, top, 'step')
      }
      lane(13, 18, top)
      const s = side()
      fork(s, 'Grip chute', 'Stair descent')
      wall(18, 25, -0.4, 0.4, top + 0.9)
      lane(18, 25, top, 0, 'grip', 4.6, 2.7 * s)
      for (let i = 0; i < 5; i++) {
        lane(18 + 1.4 * i, 18 + 1.4 * (i + 1), (top * (4 - i)) / 5, undefined, 'step', 4.6, -2.7 * s)
      }
      lane(25, 30)
    },
    () => {
      const z = side() * random(1.55, 2.12)
      sector(
        'High Pass',
        'Climb a steep face and hold a high offset ridge before descending.',
        z,
        2.8,
        -z,
        3.5
      )
      const summit = random(3.15, 3.82)
      approach(6)
      lane(6, 11, 0, summit, 'grip')
      lane(11, 17.5, summit, summit, 'beam', 3.35, z)
      lane(17.5, 24, summit, 0)
      lane(24, 30)
      aperture(29, -z, 3.7)
    },
  ])

  band([
    () => {
      const z = side() * random(2.06, 2.5)
      sector(
        'Ice Hairpins',
        'Set the heading on dry patches, then slide between opposing gates.',
        z,
        2.85,
        -z,
        2.85
      )
      const a = random(7.1, 8.2),
        b = random(15.9, 17.1)
      lane(0, a, 0, 0, 'grip')
      lane(a, 12.6, 0, 0, 'ice')
      lane(12.6, b, 0, 0, 'grip')
      lane(b, 23.5, 0, 0, 'ice')
      lane(23.5, 30, 0, 0, 'grip')
      aperture(6.1, -z, 3.5)
      aperture(14.4, z, 3.25)
      aperture(28, -z, 3.2)
    },
    () => {
      const z = side() * random(1.05, 1.5)
      sector(
        'Split Rails',
        'Support both sides over a central void and change line on the island.',
        z,
        2.65,
        -z,
        2.8
      )
      const gauge = random(1.12, 1.35)
      lane(0, 7.5)
      rails(7.5, 13.5, z, gauge, random(0.78, 0.95))
      if (holdout) {
        lane(13.5, 20, 0, 0, 'ice')
        note('The switching island is iced over.')
      } else lane(13.5, 20)
      rails(20, 27, -z, gauge + random(0.26, 0.43), random(0.75, 0.9))
      lane(27, 30)
    },
    () => {
      const z = side() * random(0.85, 1.32)
      sector(
        'Tidal Ferry',
        'Board a moving deck and leave on the correct side of the landing.',
        z,
        3.1,
        -z,
        3.1
      )
      lane(0, 6)
      for (const x of [6, 19]) {
        const gap = random(0.3, 0.48)
        const s = x === 6 ? 1 : -1
        const deck = lane(x + gap, x + 7 - gap, 0, 0, 'platform', random(2.55, 2.96), (s * z) / 2)
        const rise = random(0.12, 0.22)
        const travel = random(2.05, 2.62) * s
        const amplitude = Math.hypot(rise, travel)
        deck.motion = {
          axis: [0, rise / amplitude, travel / amplitude],
          amplitude,
          period: random(6.1, 8.1),
          phase: random(0, Math.PI * 2),
        }
        lane(x + 7, x === 6 ? 19 : 30)
      }
    },
  ])

  band([
    () => {
      const z = side() * random(2, 2.52)
      sector(
        'Cross Traffic',
        'Look for the wider side of each independently sweeping barricade.',
        z,
        3.05,
        -z,
        3.05
      )
      lane(0, 30)
      for (const x of [random(6.5, 8), random(21, 22.5)]) {
        traverse(x, random(4.5, 4.95), random(2.15, 2.46))
      }
      aperture(14.1, z, 3.35)
      aperture(29.1, -z, 3.3)
    },
    () => {
      const s = side()
      sector(
        'Risk Divide',
        'Pick the jump or climb the block field. Merge and climb onto a narrow descent.',
        0,
        8,
        s * 1.7,
        3.2
      )
      lane(0, 5)
      wall(5, 13, -0.55, 0.55, 2.4)
      fork(s, 'Long jump', 'Block climb')
      const gap = random(2.05, 2.7)
      lane(5, 9, 0, random(1.24, 1.55), 'grip', 4.45, s * 2.775)
      lane(9 + gap, 13, 0, 0, 'ground', 4.45, s * 2.775)
      const rise = random(0.26, 0.36)
      for (let i = 0; i < 6; i++) {
        const h = Math.min(i + 1, 6 - i) * rise
        lane(5 + (4 * i) / 3, 5 + (4 * (i + 1)) / 3, h, h, 'step', 4.45, -s * 2.775)
      }
      lane(13, 17)
      lane(17, 20, 0, 1.48, 'grip')
      lane(20, 26, 1.48, 0, 'beam', 2.62, s * 1.7)
      lane(26, 30)
    },
    () => {
      const z = side() * random(1.78, 2.1)
      sector(
        'Knife Edge',
        'Thread two narrow channels and change sides on the high landing.',
        z,
        2.52,
        -z,
        2.58
      )
      lane(0, 7)
      const summit = random(1.45, 1.92)
      lane(7, 13.8, 0, summit, 'beam', random(2.04, 2.38), z)
      if (holdout) {
        lane(13.8, 17, summit)
        lane(17, 20.5, summit, summit, 'ice')
        lane(20.5, 23, summit)
        note('Cut across a patch of ice before the descent.')
      } else lane(13.8, 23, summit)
      lane(23, 28, summit, 0, 'beam', random(1.94, 2.2), -z)
      lane(28, 30)
    },
  ])

  band([
    () => {
      const z = side() * random(1.55, 1.9)
      sector(
        'Pendulum',
        'Match a moving ledge, then find the opening in the descending route.',
        z,
        2.65,
        -z,
        2.75
      )
      lane(0, 5)
      lane(5, 8, 0, 1.1, 'grip')
      const deck = lane(8.36, 13.2, 1.1, 1.1, 'platform', 2.48, z / 2)
      const rise = random(0.24, 0.39),
        sway = random(1.45, 2.1)
      const amplitude = Math.hypot(rise, sway)
      deck.motion = {
        axis: [0, rise / amplitude, (side() * sway) / amplitude],
        amplitude,
        period: random(4.8, 6.4),
        phase: random(0, 2 * Math.PI),
      }
      lane(13.56, 17, 1.1)
      lane(17, 21, 1.1, 0, 'ice')
      lane(21, 30)
      traverse(23.8, 4.56, 2.42)
      aperture(29.3, -z, 3.1)
    },
    () => {
      const z = side() * random(1.55, 2.32)
      sector(
        'Double Jump',
        'Clear a long break, recover steering, and cross the next gap on the opposite side.',
        z,
        3.1,
        -z,
        3.1
      )
      lane(0, 5)
      lane(5, 10, 0, random(1.5, 1.8), 'grip')
      lane(10 + random(2.4, 2.95), 17, 0.35, 0.35, 'ground', 3.55, z)
      lane(17, 23, 0.35, 1.46, 'grip')
      lane(23 + random(1.85, 2.46), 28, 0, 0, 'ground', 3.5, -z)
      lane(28, 30)
    },
  ])

  const final = side() * random(1.24, 1.65)
  sector(
    'The Crown',
    'Jump onto the spine, brake for one last shutter and turn into the finish.',
    final,
    2.3,
    -final,
    2.54
  )
  lane(0, 5)
  lane(5, 10, 0, random(1.94, 2.53), 'grip')
  lane(10 + random(2.05, 2.8), 17, 0.58, 0.58, 'beam', random(2.12, 2.46), final)
  lane(17, 20, 0.58, 0)
  if (holdout) {
    lane(20, 24, 0, 0, 'grip')
    lane(24, 27, 0, 0, 'ice')
    lane(27, 35, 0, 0, 'grip')
    note('Hold the turn through ice beyond the shutter.')
  } else lane(20, 35, 0, 0, 'grip')
  shutter(23)
  aperture(29.1, -final, 2.92)
}
