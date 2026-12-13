import type { Course, Obstacle, Region, Sector, Sky, Soil } from './types.ts'

type Slab = (
  x0: number,
  x1: number,
  y0?: number,
  y1?: number,
  kind?: Obstacle['kind'],
  width?: number,
  z?: number,
  thickness?: number
) => Obstacle

// Straight modules have interchangeable 30 m interfaces. The four curves
// alternate headings, keeping the whole track monotone along its initial X.
export const tempestBends = [
  [6, 28, 65],
  [92, 118, -104],
  [182, 208, 111],
  [271, 299, -115],
] as const

export function tempest(course: Course, slab: Slab, holdout: boolean) {
  let state = course.seed ^ (holdout ? 0xdbd2c146 : 0x64d23b7a)
  function unit() {
    state = (state + 0x9e3779b9) >>> 0
    let x = state
    x = Math.imul(x ^ (x >>> 16), 0x21f0aaad)
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97)
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296
  }
  const vary = (a: number, b: number) => a + (b - a) * unit()
  const sign = () => (unit() < 0.5 ? -1 : 1)
  const sectors: Sector[] = (course.sectors = [])
  const widths: number[] = (course.gateWidths = [])
  const climate: NonNullable<Course['climate']> = (course.climate = { zones: [], water: [] })
  const profile: [number, number][] = (course.elevation = [[0, 0]])
  let start = 0,
    level = 0
  function sector(
    name: string,
    description: string,
    region: Region,
    sky: Sky,
    wind: number,
    z: number,
    w: number,
    exit = 0,
    span = 5.4
  ) {
    start = sectors.length * 30
    sectors.push({ name, description, region, start, end: start + 30 })
    course.checkpoints.push([start + 15, 0, z], [start + 30, 0, exit])
    widths.push(w, span)
    climate.zones.push({
      start,
      end: start + 30,
      sky,
      intensity: sky === 'clear' ? 0 : vary(0.62, 1),
      wind: sign() * wind * vary(0.8, 1.12),
      phase: vary(0, Math.PI * 2),
    })
  }
  function rise(from: number, to: number, h: number) {
    if (profile.at(-1)![0] < start + from) profile.push([start + from, level])
    level += h
    profile.push([start + to, level])
  }
  function lane(
    a: number,
    b: number,
    y = 0,
    h = y,
    kind: Obstacle['kind'] = 'ground',
    width = 10,
    z = 0,
    depth = 0.6
  ) {
    const o = slab(start + a, start + b, y, h, kind, width, z, depth)
    if (kind === 'ice') o.friction = 0.055
    if (kind === 'grip') o.friction = 1.65
    return o
  }
  function aperture(x: number, z: number, width: number, h = 1.25) {
    for (const side of [-1, 1]) {
      const w = 5 - width / 2 - z * side
      if (w > 0) lane(x - 0.38, x + 0.38, h, h, 'barrier', w, side * (5 - w / 2), h)
    }
  }
  function fork(side: number, a: string, b: string) {
    sectors.at(-1)!.choices = side < 0 ? [a, b] : [b, a]
  }
  function surface(kind: Soil['kind'], a: number, b: number, z = 0, w = 10) {
    for (let d = a; d < b; d += 2) {
      const n = w === 10 ? 5 : 3
      for (let i = 0; i < n; i++) {
        const o = lane(d, Math.min(d + 2, b), 0, 0, 'ground', w / n, z + w * ((i + 0.5) / n - 0.5))
        o.soil = { kind, sink: vary(0.08, 0.14) * (holdout ? 1.3 : 1) }
        o.friction = { snow: 0.46, mud: 0.35, sand: 0.77 }[kind]
      }
    }
  }

  function storm() {
    const offset = sign() * vary(0.7, 1.25)
    sector(
      'Stormfront',
      'Track the first bend through driving rain and stay inside the offset gates.',
      'Alpine Valley',
      'rain',
      5,
      offset,
      5.7,
      -offset,
      5.3
    )
    lane(-5, 30).friction = 0.74
    aperture(14, offset, 5.8)
    aperture(27, -offset, 5.6)
  }
  function ford() {
    sector(
      'Flood Basin',
      'Descend into the flooded channel. Watch for drag as the water reaches the wheels.',
      'Alpine Valley',
      'rain',
      4,
      0,
      6.3
    )
    const depth = vary(0.43, 0.58) + (holdout ? 0.22 : 0)
    lane(0, 4)
    lane(4, 9, 0, -depth, 'grip')
    lane(9, 21, -depth, -depth, 'grip')
    lane(21, 26, -depth, 0, 'grip')
    lane(26, 30)
    climate.water.push({ start: start + 4, end: start + 26, level: level - 0.04 })
    if (holdout) aperture(23, sign() * 1.2, 4.9)
  }
  function mud() {
    const offset = sign() * vary(0.6, 1.1)
    sector(
      'Mire Steps',
      'Cross yielding mud tiles, then climb out of the valley before the next turn.',
      'Alpine Valley',
      holdout ? 'fog' : 'rain',
      5,
      offset,
      5.3
    )
    lane(0, 4)
    surface('mud', 4, 20)
    lane(20, 30, 0, 0, 'grip')
    rise(20, 30, vary(1.3, 2))
    aperture(12, offset, 5.5)
  }
  function dune() {
    const side = sign()
    sector(
      'Drift Divide',
      'Pick a raised climb for grip or carry speed across the sand.',
      'Abandoned Quarry',
      holdout ? 'rain' : 'clear',
      7,
      0,
      8.9
    )
    fork(side, 'Raised grip lane', 'Soft sand')
    lane(0, 4)
    lane(4, 10, 0, 0.95, 'grip', 4.65, 2.675 * side)
    lane(10, 18, 0.95, 0.95, 'grip', 4.65, 2.675 * side)
    lane(18, 24, 0.95, 0, 'grip', 4.65, 2.675 * side)
    lane(4, 24, 1.4, 1.4, 'barrier', 0.7, 0, 1.4)
    surface('sand', 4, 24, -2.675 * side, 4.65)
    lane(24, 30)
    // Keep the gate's vertical range referenced to the low lane.
    course.checkpoints.at(-2)![2] = -0.42 * side
  }
  function dust() {
    const z = sign() * vary(0.95, 1.55)
    sector(
      'Dusthook',
      'Cut across the arc to the far gate, then turn back against the crosswind.',
      'Abandoned Quarry',
      'fog',
      7,
      z,
      4.8,
      -z,
      4.8
    )
    lane(0, 30)
    aperture(14, z, 5.2)
    aperture(26, -z, 5.2)
  }
  function frost() {
    sector(
      'Glacier Wind',
      'Climb on ice against a crosswind. Use the grip strips to recover your line.',
      'Frozen Summit',
      'snow',
      holdout ? 13 : 10,
      0,
      5.3,
      sign() * 1.1,
      4.8
    )
    lane(0, 7, 0, 0, 'grip')
    lane(7, 14, 0, 0, 'ice')
    lane(14, 17, 0, 0, 'grip')
    lane(17, 24, 0, 0, 'ice')
    lane(24, 30, 0, 0, 'grip')
    rise(7, 24, vary(0.8, 1.45))
    if (holdout) aperture(21, sign() * 1.2, 4.8)
  }
  function summit() {
    const z = sign() * vary(0.9, 1.35)
    sector(
      'Whiteout',
      'Enter the snow-covered curve on a settled line. Brake before the outer gate.',
      'Frozen Summit',
      'snow',
      9,
      z,
      4.5,
      -z,
      4.2
    )
    lane(0, 30).friction = 0.53
    aperture(14, z, 5)
    aperture(28, -z, 4.7)
  }
  function stones() {
    sector(
      'Broken Fjord',
      'Link irregular stepping stones across the water. Avoid the gaps or climb back onto the rocks.',
      'Frozen Summit',
      holdout ? 'snow' : 'fog',
      6,
      0,
      4.2
    )
    lane(0, 3)
    climate.water.push({ start: start + 3, end: start + 27, level: level - 0.4 })
    lane(3, 27, -1.36, -1.36, 'ground')
    const phase = sign()
    for (let i = 0; i < 7; i++) {
      const x = 3 + (24 * i) / 7
      const width = vary(3.9, 5.1) - (holdout ? 0.6 : 0)
      const z = phase * (i % 2 === 0 ? -1 : 1) * vary(0.25, 0.8)
      const gap = holdout ? vary(0.18, 0.35) : vary(0.1, 0.22)
      const y = vary(-0.045, 0.055)
      const o = lane(x + gap / 2, x + 24 / 7 - gap / 2, y, y, 'rock', width, z, 1.22)
      if (holdout && i % 2 === 0)
        o.motion = { axis: [0, 0, 1], amplitude: 0.65, period: vary(3, 7), phase: vary(0, 6) }
    }
    lane(27, 30)
  }
  function tunnel() {
    sector(
      'Folding Press',
      'Lower your profile to clear the roof. Pull your limbs inward to clear the narrow die.',
      'Industrial Complex',
      'fog',
      3,
      0,
      3.6,
      0,
      4.2
    )
    lane(0, 4)
    surface('snow', 4, 10)
    lane(10, 30)
    const opening = vary(1.14, 1.35) - (holdout ? 0.31 : 0)
    lane(10.5, 16.5, opening + 0.31, opening + 0.31, 'barrier', 10, 0, 0.31).roof = true
    aperture(22, 0, holdout ? vary(1.62, 1.98) : vary(2.1, 2.7), 2.8)
    if (holdout) aperture(26, sign() * 0.65, 2.5)
  }
  function turn() {
    const offset = sign() * vary(1.2, 1.55)
    sector(
      'Foundry Turn',
      'Stay between the staggered walls on the tight return.',
      'Industrial Complex',
      holdout ? 'fog' : 'clear',
      6,
      offset,
      4.2,
      -offset,
      4.2
    )
    lane(0, 30)
    aperture(14, offset, 4.6)
    aperture(27, -offset, 4.4)
  }
  function release() {
    sector(
      'Double Drop',
      'Cross the load-rated deck before it descends. A moving recovery platform runs below the span.',
      'Industrial Complex',
      'rain',
      6,
      0,
      5.2
    )
    lane(0, 4)
    lane(4, 8, 0, 0, 'grip')
    const deck = lane(8, 13, 0, 0, 'platform', 5.5, 0, 0.18)
    deck.capacity = { kg: vary(10, 17) }
    deck.motion = {
      axis: [0, -1, 0],
      amplitude: 0.83,
      period: vary(1.4, 2.4),
      phase: 0,
      cycle: 'collapse',
    }
    const shuttle = lane(8, 18, -1.09, -1.09, 'platform', 6.6, 0, 0.27)
    shuttle.motion = { axis: [0, 0, 1], amplitude: 1.2, period: vary(4, 7), phase: vary(0, 6) }
    lane(18, 24, -1.09, 0, 'grip', 6.8)
    lane(24, 30)
  }
  function finish() {
    sector(
      'Storm Lock',
      'Descend toward the moving shutter. Wait for its widest opening.',
      'Volcanic Canyon',
      'rain',
      9,
      0,
      4.6,
      0,
      4.4
    )
    lane(0, 16, 0, 0, 'grip')
    rise(0, 16, -2.1)
    lane(16, 35)
    const phase = vary(0, 6),
      period = vary(4.2, 6)
    for (const side of [-1, 1]) {
      const gate = lane(22, 23, 1.7, 1.7, 'slider', 3.5, side * 3.12, 1.7)
      gate.motion = { axis: [0, 0, side], amplitude: holdout ? 1.26 : 1.05, period, phase }
    }
  }
  const sequence = [storm, ford, mud, dust, dune, frost, summit, stones, tunnel, turn, release, finish]
  function swap(a: number, b: number) {
    ;[sequence[a], sequence[b]] = [sequence[b], sequence[a]]
  }
  if (unit() < 0.5) swap(1, 2)
  if (holdout) {
    // Mix hazards previously separated by surface and region. Keep the
    // launch and the four curved intervals registered to their road spans.
    swap(4, 7)
    if (unit() < 0.5) swap(5, 8)
    if (unit() < 0.5) swap(8, 10)
    if (unit() < 0.5) swap(2, 4)
  }
  for (const build of sequence) build()
  profile.push([course.length, level])
}
