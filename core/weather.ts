import type { Course, Soil, Weather } from './types.ts'
import { roadPoint } from './route.ts'

export function waterAt(course: Course, s: number) {
  return course.climate?.water.find((w) => s >= w.start && s <= w.end)?.level
}

// Pure and seekable. A zone's signed wind is cross-road. Ease both ends
// to avoid discontinuities in the applied force as a body crosses a boundary.
export function weatherAt(course: Course, s: number, t: number): Weather {
  const zones = course.climate?.zones
  if (!zones?.length) return { sky: 'clear', intensity: 0, wind: [0, 0, 0], daylight: 1 }
  const zone = zones.find((z) => s < z.end) ?? zones.at(-1)!
  const ramp = Math.max(0, Math.min(1, (s - zone.start) / 4, (zone.end - s) / 4))
  const gust =
    zone.wind * (0.69 + 0.21 * Math.sin(zone.phase + t * 2.5) + 0.1 * Math.cos(t * 5.7 - zone.phase))
  const speed = gust * ramp * ramp * (3 - 2 * ramp)
  const a = roadPoint(course, s).angle
  const waterLevel = waterAt(course, s)
  return {
    sky: zone.sky,
    intensity: zone.intensity,
    wind: [-Math.sin(a) * speed, 0, Math.cos(a) * speed],
    daylight: 0.5 + 0.5 * Math.cos((2 * Math.PI * t) / 130 + 0.22 * Math.sin(zones[0].phase)),
    ...(waterLevel !== undefined && { waterLevel }),
  }
}

// Piecewise linear interpolation of the actual kinematic commands between
// physics ticks. Missing intervals are explicitly bracketed by flat keys.
export function settlement(soil: Soil, t: number, velocity = false) {
  const frames = soil.history
  if (!frames?.length || t < frames[0][0]) return 0
  let lo = 0,
    hi = frames.length
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1
    if (frames[mid][0] <= t) lo = mid
    else hi = mid
  }
  const [a, x] = frames[lo]
  if (velocity && Math.abs(t - a) < 1e-8) {
    if (!lo) return 0
    const [b, y] = frames[lo - 1]
    return (x - y) / (a - b)
  }
  if (velocity) return hi < frames.length ? (frames[hi][1] - x) / (frames[hi][0] - a) : 0
  if (hi === frames.length) return x
  return x + ((t - a) * (frames[hi][1] - x)) / (frames[hi][0] - a)
}
