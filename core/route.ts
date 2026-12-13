import type { Course, Obstacle, Quat, RoadSpan, Sector, Vec } from './types.ts'
import { tempestBends } from './tempest.ts'
import { viaductBends } from './viaduct.ts'

// Drawn in horizontal station coordinates. A grade starts and ends on the
// top edges of existing straight slabs. Turns and moving decks stay level.
// Each triple is a local interval and the total rise (negative for descent).
const grades: Record<string, [number, number, number][]> = {
  Razorback: [[2, 27, 2.5]],
  'Split Decision': [[13, 30, 2]],
  'Black Ice': [[9, 27, -0.45]],
  'Stair Factory': [[14, 22, 1.15]],
  Skybridge: [
    [0, 7, 1.4],
    [22, 30, 1.6],
  ],
  'Elevator Hall': [[12, 18, 1.2]],
  'Halfway Crossing': [
    [9, 13, 0.72],
    [17, 21, 0.72],
  ],
  'Launch Control': [[17, 20, -0.55]],
  'Great Stair': [[18, 25, -1.25]],
  'High Pass': [[17.5, 24, -0.78]],
  'Split Rails': [
    [0, 7.5, -1.5],
    [13.5, 20, -1.3],
    [27, 30, -0.6],
  ],
  'Tidal Ferry': [
    [0, 6, -1.2],
    [13, 19, -1.2],
    [26, 30, -0.8],
  ],
  'Risk Divide': [[20, 26, 0.96]],
  'Knife Edge': [
    [7, 13.8, 1.1],
    [13.8, 23, 1.76],
    [23, 28, 0.95],
  ],
  Pendulum: [[17, 21, 0.8]],
  'The Crown': [[17, 20, 0.48]],
}

function profile(sectors: Sector[]) {
  const points: [number, number][] = [[0, 0]]
  let level = 0
  for (const { name, start } of sectors) {
    for (const [from, to, climb] of grades[name] ?? []) {
      if (points.at(-1)![0] < start + from) points.push([start + from, level])
      level += climb
      points.push([start + to, level])
    }
  }
  const finish = sectors.at(-1)!.end
  if (points.at(-1)![0] < finish) points.push([finish, level])
  return points
}

/** Local datum (meters above the start) before obstacle heights are added. */
export function roadElevation(course: Course, s: number) {
  const path = course.elevation
  if (!path?.length || s <= path[0][0]) return path?.[0]?.[1] ?? 0
  let a = 0,
    b = path.length - 1
  if (s >= path[b][0]) return path[b][1]
  while (b - a > 1) {
    const m = (a + b) >> 1
    if (s >= path[m][0]) a = m
    else b = m
  }
  const [from, y0] = path[a],
    [to, y1] = path[b]
  return y0 + ((s - from) / (to - from)) * (y1 - y0)
}

// Define floor pieces by their *top* endpoints to avoid tiny accidental
// ledges where sloped slabs meet horizontal slabs.
export function roadSlab(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  depth: number,
  z: number,
  thickness: number
) {
  const angle = Math.atan2(y1 - y0, x1 - x0)
  return {
    position: [
      (x0 + x1 + Math.sin(angle) * thickness) / 2,
      (y0 + y1 - Math.cos(angle) * thickness) / 2,
      z,
    ] as Vec,
    size: [Math.hypot(x1 - x0, y1 - y0), thickness, depth] as Vec,
    rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)] as Quat,
  }
}

// Recover the top endpoints in plan coordinates, then lift each separately
// to preserve step heights, jumps, moving clearances and exact shared seams.
function grade(road: Course, slab: Obstacle): Obstacle {
  const {
    position: [x, y, z],
    size: [length, thickness, depth],
    rotation: [, , q, w],
  } = slab
  const cos = 1 - 2 * q * q,
    sin = 2 * q * w
  const center = x - (sin * thickness) / 2
  const x0 = center - (cos * length) / 2,
    x1 = center + (cos * length) / 2
  const a = roadElevation(road, x0),
    b = roadElevation(road, x1)
  if (Math.abs(a - b) < 1e-10) return { ...slab, position: [x, y + a, z] }
  const top = y + (cos * thickness) / 2
  return {
    ...slab,
    ...roadSlab(x0, x1, top - (sin * length) / 2 + a, top + (sin * length) / 2 + b, depth, z, thickness),
  }
}

// Each bend lies on level, full-width pavement. Leave ramps and jumps rigid.
// [entry, exit, signed degrees] measured from each sector's start.
const turns: Record<string, [number, number, number]> = {
  'Hook Turn': [6, 29, 78],
  'Devil’s Elbow': [1, 29, -137],
  'Boulder Alley': [5, 29, 111],
  Shutters: [1, 29, -119],
  'Needle Slalom': [1, 29, 132],
  'Launch Control': [20, 30, -33],
  'Great Stair': [25, 30, -16],
  'High Pass': [24, 30, -19],
  'Ice Hairpins': [1, 29, 137],
  'Cross Traffic': [5, 29, -109],
  'The Crown': [20, 30, 34],
}

function along(span: RoadSpan, s: number) {
  const d = s - span.start,
    a = span.angle,
    k = span.curvature
  if (!k) return { x: span.x + d * Math.cos(a), z: span.z + d * Math.sin(a), angle: a }
  const angle = a + d * k
  return {
    x: span.x + (Math.sin(angle) - Math.sin(a)) / k,
    z: span.z + (Math.cos(a) - Math.cos(angle)) / k,
    angle,
  }
}

function path(course: Course) {
  const spans: RoadSpan[] = []
  let pos = { x: 0, z: 0, angle: 0 },
    start = 0
  function add(end: number, degrees = 0) {
    if (end <= start) return
    const span = { start, end, ...pos, curvature: (degrees * Math.PI) / 180 / (end - start) }
    spans.push(span)
    pos = along(span, end)
    start = end
  }
  if (course.id === 'viaduct' || course.id === 'tempest') {
    const bends = course.id === 'viaduct' ? viaductBends : tempestBends
    const mirror = course.id === 'tempest' && course.seed % 2 === 1 ? -1 : 1
    for (const [a, b, degrees] of bends) {
      add(a)
      add(b, degrees * mirror)
    }
  } else {
    for (const sector of course.sectors!) {
      const bend = turns[sector.name]
      if (!bend) continue
      const [a, b, degrees] = bend
      add(sector.start + a)
      add(sector.start + b, degrees)
    }
  }
  add(course.length + 5)
  return spans
}

/** Center-line distance and signed right offset to the horizontal world plane. */
export function roadPoint(course: Course, s: number, z = 0) {
  const route = course.route
  if (!route?.length) return { x: s, z, angle: 0 }
  let lo = 0,
    hi = route.length - 1
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (s > route[m].end) lo = m + 1
    else hi = m
  }
  const p = along(route[lo], s)
  return { x: p.x - z * Math.sin(p.angle), z: p.z + z * Math.cos(p.angle), angle: p.angle }
}

/** Project to the nearest point on a finite line or circular arc.
 * Angles are measured from +X toward +Z. Extend the start/finish tangents.
 * On stacked routes the previous station disambiguates coincident decks. */
export function projectRoad(
  course: Course,
  x: number,
  z: number,
  sHint?: number
): { s: number; z: number; angle: number } {
  const route = course.route
  if (!route?.length) return { s: x, z, angle: 0 }
  let best = Infinity,
    station = 0,
    offset = 0,
    angle = 0
  for (let i = 0; i < route.length; i++) {
    const span = route[i],
      k = span.curvature,
      a = span.angle
    const dx = x - span.x,
      dz = z - span.z,
      c = Math.cos(a),
      sn = Math.sin(a)
    const forward = dx * c + dz * sn,
      side = dz * c - dx * sn
    let d = forward
    if (k) {
      // Atan2 gives a signed shortest angle. A projection behind the
      // beginning of an arc may be closer to its other endpoint.
      d = Math.atan2(k * forward, 1 - k * side) / k
      if (d < 0 && d + Math.PI / Math.abs(k) < (span.end - span.start) / 2) d = span.end - span.start
    }
    if (i > 0) d = Math.max(0, d)
    if (i < route.length - 1) d = Math.min(span.end - span.start, d)
    // The underpass and bridge are 126 m apart along the same road. Search
    // the current neighborhood, even when the other deck is closer in XZ.
    if (course.crossing && sHint !== undefined && Math.abs(span.start + d - sHint) > 32) continue
    const p = along(span, span.start + d)
    const u = x - p.x,
      v = z - p.z,
      dd = u * u + v * v
    if (dd < best) {
      best = dd
      station = span.start + d
      offset = v * Math.cos(p.angle) - u * Math.sin(p.angle)
      angle = p.angle
    }
  }
  if (!Number.isFinite(best) && sHint !== undefined) return projectRoad(course, x, z)
  return { s: station, z: offset, angle }
}

const rotate = (v: Vec, a: number): Vec => [
  v[0] * Math.cos(a) - v[2] * Math.sin(a),
  v[1],
  v[0] * Math.sin(a) + v[2] * Math.cos(a),
]
function place(course: Course, o: Obstacle): Obstacle {
  const [s, y, z] = o.position
  const p = roadPoint(course, s, z)
  // Existing slope is about local Z. Apply world yaw after that slope.
  const sn = Math.sin(-p.angle / 2),
    c = Math.cos(-p.angle / 2),
    [, , q, w] = o.rotation
  const rotation: Quat = [sn * q, sn * w, c * q, c * w]
  const placed: Obstacle = { ...o, position: [p.x, y, p.z], rotation }
  if (course.crossing) placed.station = s
  if (o.motion) placed.motion = { ...o.motion, axis: rotate(o.motion.axis, p.angle) }
  return placed
}

/** Bake the local construction plan to physical world boxes once. The
 * viewer, sensors and Rapier all consume these exact same poses. */
export function shapeRoad(course: Course): Course {
  if (!course.sectors?.length) return course
  const route = path(course)
  const road: Course = {
    ...course,
    route,
    elevation: course.elevation ?? profile(course.sectors),
    obstacles: [],
    checkpoints: [],
  }
  for (const [s, y, z] of course.checkpoints) {
    const p = roadPoint(road, s, z)
    road.checkpoints.push([p.x, y + roadElevation(road, s), p.z])
  }
  for (const slab of course.obstacles) {
    const o = grade(road, slab)
    const x = o.position[0],
      start = x - o.size[0] / 2,
      end = x + o.size[0] / 2
    if (
      o.size[2] !== course.width ||
      o.rotation[2] !== 0 ||
      !route.some((span) => span.curvature && span.start < end && span.end > start)
    ) {
      road.obstacles.push(place(road, o))
      continue
    }
    for (const span of route) {
      const from = span.start === 0 ? start : Math.max(start, span.start)
      const to = Math.min(end, span.end)
      if (to <= from) continue
      const k = Math.abs(span.curvature)
      const count = k ? Math.ceil((to - from) / 1.6) : 1
      const ds = (to - from) / count
      // Overlap at the inside edge. The outer corners meet on the radial
      // seam, so even the widest legal track has continuous support.
      const len = k ? 2 * (1 / k + course.width / 2) * Math.tan((k * ds) / 2) : ds
      for (let i = 0; i < count; i++) {
        road.obstacles.push(
          place(road, {
            ...o,
            position: [from + ds * (i + 0.5), o.position[1], 0],
            size: [len, o.size[1], o.size[2]],
          })
        )
      }
    }
  }
  return road
}
