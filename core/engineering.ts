import { defaultDrive } from './drivetrain.ts'
import type { Creature, Joint, Part, Rules, Vec } from './types.ts'

/** Endurance in N, relative stiffness for parallel paths and cost at unit section. */
export const materials = {
  polymer: { endurance: 240, stiffness: 0.25, cost: 0.07 },
  alloy: { endurance: 1300, stiffness: 1, cost: 0.25 },
  composite: { endurance: 3600, stiffness: 2, cost: 1.5 },
} as const

export function connection(joint: Joint) {
  const { material, section } = joint.structure ?? { material: 'alloy', section: 1 }
  const spec = materials[material]
  return {
    capacity: spec.endurance * section,
    stiffness: spec.stiffness * section,
    cost: (spec.cost * (1 + section ** 2)) / 2,
  }
}

/** Cost in fabrication units. Independent of kinetic energy and mass. */
export function engineering(creature: Creature, rules: Rules) {
  const { parts, joints, probes = [], battery } = creature
  const round = (n: number) => Math.round(n * 1000) / 1000
  const hardware = round(
    parts.length +
      parts.filter((p) => p.shape === 'cam').length +
      parts.reduce((s, p) => s + (p.flotation ? 1 + 0.4 * p.flotation : 0), 0) +
      joints.reduce((sum, j) => sum + connection(j).cost, 0) +
      parts.reduce((sum, p) => sum + (p.tread ? 0.5 + p.tread.count * 0.15 : 0), 0)
  )
  const suspension = joints.filter((j) => j.spring).length * 0.75 + (creature.tendons?.length ?? 0)
  let motorCost = 0
  for (const j of joints) {
    if (!j.motor) continue
    const { ratio, efficiency, cooling } = j.drive ?? defaultDrive
    motorCost += 2 + Math.abs(Math.log2(ratio)) * 1.5 + (efficiency - 0.55) * 4.5 + cooling * 0.8
    if (j.hydraulic) motorCost += 1 + 0.25 * j.hydraulic.area ** 2 + 0.05 / j.hydraulic.response
    motorCost += 2.5 * (j.drive?.regen ?? 0) + 1.5 * ((j.drive?.reinforcement ?? 1) - 1)
  }
  for (const p of parts) if (p.pad) motorCost += 2 + (3 * p.pad.force) / (4 * rules.maxTorque)
  for (const t of creature.transmissions ?? [])
    motorCost +=
      1 +
      0.5 * t.outputs.length +
      0.5 * Math.abs(Math.log2(Math.abs(t.ratio))) +
      t.torque / rules.maxTorque +
      (t.range ? 1 + Math.log2(t.range[1] / t.range[0]) : 0)
  const motors = round(motorCost)
  const sensors = round(
    probes.reduce(
      (sum, p) =>
        sum +
        (0.75 + p.range * 0.06) /
          (1 + 0.1 * (p.latency ?? 0) + 0.2 * ((p.interval ?? 1) - 1) + 3 * (p.resolution ?? 0)),
      0
    )
  )
  const supply = battery
    ? round((12 * battery.capacity) / rules.energy + (8 * battery.power) / rules.maxBatteryPower)
    : 20
  return {
    hardware,
    suspension,
    motors,
    sensors,
    supply,
    total: round(hardware + suspension + motors + sensors + supply),
  }
}

/** The two outer corners touch the declared radius. The root overlaps
 * the hub to keep the lug attached through its full width. */
export function wheelLugs(part: Part) {
  const { count, depth, width, phase = 0 } = part.tread!
  const r = part.size[0] / 2
  const tip = Math.sqrt(r * r - (width * width) / 4)
  const root = r - depth * 1.15
  return Array.from({ length: count }, (_, i) => {
    const angle = phase + (2 * Math.PI * i) / count
    const distance = (tip + root) / 2
    return {
      angle,
      center: [-Math.sin(angle) * distance, Math.cos(angle) * distance, 0] as Vec,
      size: [width, tip - root, part.size[2]] as Vec,
    }
  })
}

/** Complete polygon, counterclockwise in local XY. Symmetry centers the rigid body at its origin. */
export function camOutline(part: Part) {
  const front = part.profile!.map(
    ([x, y]) => [(x * part.size[0]) / 2, (y * part.size[1]) / 2] as [number, number]
  )
  return [...front, ...front.map(([x, y]) => [-x, -y] as [number, number])]
}

export function camVertices(part: Part): Vec[] {
  const outline = camOutline(part)
  return [-1, 1].flatMap((s) => outline.map(([x, y]): Vec => [x, y, (s * part.size[2]) / 2]))
}
