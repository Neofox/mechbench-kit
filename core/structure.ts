import { connection } from './engineering.ts'
import type { Creature, JointLoad, Mechanics, Result, Vec } from './types.ts'

/**
 * Invert the weighted graph Laplacian once for each assembly. Pinning one
 * potential removes the arbitrary common offset. Validation guarantees a
 * connected graph with strictly positive stiffness, so all pivots are positive.
 */
function influence(count: number, edges: { a: number; b: number; stiffness: number }[]) {
  const rows = Array.from({ length: count }, (_, i) => {
    const row = new Float64Array(count * 2)
    row[count + i] = 1
    return row
  })
  for (const { a, b, stiffness } of edges) {
    rows[a][a] += stiffness
    rows[b][b] += stiffness
    rows[a][b] -= stiffness
    rows[b][a] -= stiffness
  }
  rows[0][0] += 1
  for (let i = 0; i < count; i++) {
    const pivot = rows[i][i]
    for (let k = i; k < count * 2; k++) rows[i][k] /= pivot
    for (const row of rows) {
      if (row === rows[i] || !row[i]) continue
      const factor = row[i]
      for (let k = i; k < count * 2; k++) row[k] -= factor * rows[i][k]
    }
  }
  return rows.map((row) => row.subarray(count))
}

/**
 * Estimate joint reactions from measured changes in momentum and external
 * support impulses. A tree has a unique load path. For loops use the
 * minimum elastic energy solution (parallel paths share load by stiffness).
 * No impulses or changes to the physics world are applied by this estimator.
 */
export function createStructure({ parts, joints }: Creature, dt: number, massScale = 1) {
  const ids = new Map(parts.map((p, i) => [p.id, i]))
  const masses = parts.map((p) => p.mass * massScale)
  const total = masses.reduce((a, b) => a + b)
  const edges = joints.map((joint) => ({
    id: joint.id,
    a: ids.get(joint.a)!,
    b: ids.get(joint.b)!,
    ...connection(joint),
  }))
  const potentials = influence(parts.length, edges)
  // A short rolling peak exposes impacts between samples. Keep this tied
  // to physics time so dense and sparse replays coincide at shared ticks.
  const horizon = Math.max(1, Math.round(1 / (15 * dt)))
  let slot = 0
  const links = edges.map(({ a, b, id, capacity, stiffness }) => {
    const flow = masses.map((_, i) => stiffness * (potentials[a][i] - potentials[b][i]))
    // Center by mass so gravity, free fall and uniform lateral kicks cancel.
    // This also balances the residual from unmeasured tangential contacts.
    const mean = masses.reduce((s, m, i) => s + m * flow[i], 0) / total
    const weights = flow.map((v) => v - mean)
    return { id, capacity, weights, damage: 0, history: new Float64Array(horizon) }
  })
  const previous = new Float64Array(parts.length * 3)
  const forces = new Float64Array(parts.length * 3)
  return (velocities: Vec[], contacts: Mechanics['contacts'], external?: Vec[]) => {
    for (let i = 0; i < parts.length; i++) {
      for (let axis = 0; axis < 3; axis++) {
        const k = i * 3 + axis
        const v = velocities[i][axis]
        forces[k] = (masses[i] * (v - previous[k])) / dt - (external?.[i]?.[axis] ?? 0)
        previous[k] = v
      }
    }
    for (const hit of contacts) {
      const index = ids.get(hit.part)
      if (index === undefined || !hit.point.every(Number.isFinite) || !Number.isFinite(hit.slip))
        return null
      const k = index * 3
      for (let axis = 0; axis < 3; axis++) forces[k + axis] -= hit.force[axis]
    }
    if (!forces.every(Number.isFinite)) return null
    const structure: Record<string, JointLoad> = {}
    let fracture: Result['fracture']
    for (const link of links) {
      const { id, weights, capacity } = link
      let x = 0,
        y = 0,
        z = 0
      for (let i = 0; i < weights.length; i++) {
        x += weights[i] * forces[i * 3]
        y += weights[i] * forces[i * 3 + 1]
        z += weights[i] * forces[i * 3 + 2]
      }
      const load = Math.hypot(x, y, z)
      if (!Number.isFinite(load)) return null
      const overload = Math.max(0, load / capacity - 1)
      link.damage = Math.min(1, link.damage + 2 * dt * overload ** 3)
      link.history[slot] = load
      let peak = load
      for (const sample of link.history) peak = Math.max(peak, sample)
      structure[id] = { load: peak, capacity, damage: link.damage }
      if (link.damage === 1 && (!fracture || load / capacity > fracture.load / fracture.capacity))
        fracture = { joint: id, load, capacity, damage: 1 }
    }
    slot = (slot + 1) % horizon
    return { structure, fracture }
  }
}
