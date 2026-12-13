import { projectRoad, roadElevation, roadPoint } from './route.ts'
import { courseLengths, gateWidth } from './courses.ts'
import type { Course, CourseId, Result, Vec } from './types.ts'

export const evaluationWeights = { gauntlet: 0.7, traverse: 0.1, precision: 0.1, frontier: 0.1 } as const

type Standing = Pick<Result, 'progress' | 'checkpoints' | 'completed' | 'failure'>

/** Feed world center of mass once per physics tick, never a chosen body tip. */
export function createTracker(course: Course, start: Vec) {
  let previous = [...start] as Vec
  let last = projectRoad(course, start[0], start[2], 0).s
  const gates = course.checkpoints.map(([x, y, z], i) => {
    const s = course.route ? (i + 1) * 15 : x
    const a = roadPoint(course, s).angle
    return { s, x, y, z, c: Math.cos(a), sn: Math.sin(a) }
  })
  let progress = 0,
    checkpoints = 0
  let failure: string | null = null
  const completed = () => checkpoints === course.checkpoints.length
  function snapshot(): Standing {
    return { progress, checkpoints, completed: completed(), failure }
  }

  function step(position: Vec): Standing {
    if (failure || completed()) return snapshot()
    const [x, y, z] = position
    const [px, py, pz] = previous
    if (![x, y, z, px, py, pz].every(Number.isFinite) || Math.hypot(x - px, y - py, z - pz) > 2) {
      failure = 'invalid_physics'
      return snapshot()
    }
    const point = projectRoad(course, x, z, last)
    const clearance = y - roadElevation(course, point.s)
    const g = gates[checkpoints]
    // The minimum bend radius is over 11 m, so a 2 m move in the
    // five-metre corridor cannot span 4 m of center-line distance.
    if (!Number.isFinite(point.s + point.z) || Math.abs(point.s - last) > 4) {
      failure = 'invalid_physics'
    } else if (
      point.s < -5 ||
      Math.abs(point.z) > course.width / 2 + 1e-8 ||
      clearance < -1.5 ||
      clearance > 10 ||
      // Separate the valid vertical envelopes through the crossing. No
      // jumping onto, or dropping through, the other deck for credit.
      (course.crossing && Math.abs(point.s - course.crossing.lower) < 7 && clearance > 5.5)
    ) {
      failure = 'out_of_bounds'
    } else if (point.s >= g.s - 1e-9) {
      // Intersect the swept center of mass with the actual oriented gate plane.
      const before = (px - g.x) * g.c + (pz - g.z) * g.sn
      const after = (x - g.x) * g.c + (z - g.z) * g.sn
      const u = Math.min(1, -before / (after - before))
      const gateY = py + u * (y - py)
      const side = (pz + u * (z - pz) - g.z) * g.c - (px + u * (x - px) - g.x) * g.sn
      if (
        before >= 0 ||
        after < -1e-8 ||
        !(u >= 0) ||
        Math.abs(side) > (course.gateWidths?.[checkpoints] ?? gateWidth) / 2 + 1e-8 ||
        gateY < g.y - 0.2 ||
        gateY > g.y + 4
      ) {
        failure = 'missed_checkpoint'
      } else checkpoints++
    }
    if (!failure) {
      last = point.s
      progress = completed() ? course.length : Math.max(progress, Math.min(last, course.length))
      previous = [x, y, z]
    }
    return snapshot()
  }
  return { step, station: () => last }
}

export function aggregate(runs: readonly { result: Result; course: CourseId }[]) {
  const count = runs.length
  const fractions = runs.map(({ result, course }) => result.progress / courseLengths[course])
  const mean = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0) / (numbers.length || 1)
  // One trial per course and seed in the official panel. A single-course
  // view and unscored practice selections use ordinary arithmetic means.
  const official = runs.every((r) => Object.hasOwn(evaluationWeights, r.course))
  const counts = new Map<CourseId, number>()
  for (const { course } of runs) counts.set(course, (counts.get(course) ?? 0) + 1)
  const weights = runs.map(({ course }) =>
    official && counts.size > 1
      ? (evaluationWeights[course as keyof typeof evaluationWeights] * 10) / counts.get(course)!
      : 1
  )
  const totalWeight = weights.reduce((a, b) => a + b, 0)
  const weighted = (values: number[]) =>
    values.reduce((sum, x, i) => sum + x * weights[i], 0) / (totalWeight || 1)
  const progress = weighted(fractions)
  const completions = runs.filter(({ result }) => result.completed)
  return {
    count,
    progress,
    variance: weighted(fractions.map((p) => (p - progress) ** 2)),
    completionRate: completions.length / (count || 1),
    meanCompletionTime: completions.length ? mean(completions.map(({ result }) => result.time)) : null,
    meanEnergyUsed: mean(runs.map(({ result }) => result.energyUsed)),
    failures: runs.filter(({ result }) => result.failure !== null).length,
    controllerFailures: runs.filter(
      ({ result }) => result.failure?.startsWith('controller_') || result.failure === 'invalid_commands'
    ).length,
  }
}

export type Aggregate = ReturnType<typeof aggregate>

/** Best first. Only score attempts with identical rules, budgets and seed panels together. */
export function compareAggregates(a: Aggregate, b: Aggregate): number {
  return (
    b.progress - a.progress ||
    b.completionRate - a.completionRate ||
    (a.meanCompletionTime ?? Infinity) - (b.meanCompletionTime ?? Infinity) ||
    a.controllerFailures - b.controllerFailures ||
    a.meanEnergyUsed - b.meanEnergyUsed ||
    a.variance - b.variance
  )
}
