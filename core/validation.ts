import { camOutline, engineering, materials } from './engineering.ts'
import { add, arr, collider, length, physicalShapes, radius, sub, vec } from './rigid.ts'
import { DEFAULT_RULES, validateRules } from './rules.ts'
import type { Rules, Submission, Vec } from './types.ts'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}

function fields(value: object, allowed: string[], label: string) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Expected ' + label)
  for (const key of Object.keys(value))
    check(allowed.includes(key), 'Unexpected field ' + label + '.' + key)
}

const tuple = (v: number[], size: number) =>
  Array.isArray(v) && v.length === size && v.every(Number.isFinite)
const normalized = (v: number[], size: number) => tuple(v, size) && Math.abs(Math.hypot(...v) - 1) < 1e-6
const hex = (v: string) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)
const id = (v: string) =>
  typeof v === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(v) && !(v in Object.prototype)
const coordinate = (v: Vec) => tuple(v, 3) && v.every((n) => Math.abs(n) <= 100)
const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi
const pair = (a: string, b: string) => (a < b ? a + ':' + b : b + ':' + a)
const axes: Vec[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

export function validate(submission: Submission, rules: Rules = DEFAULT_RULES): void {
  validateRules(rules)
  fields(submission, ['creature', 'controller'], 'submission')
  const { creature, controller } = submission
  check(
    typeof controller === 'string' &&
      controller.trim() &&
      Buffer.byteLength(controller) <= rules.maxSourceBytes,
    'Missing controller or controller exceeds source byte budget'
  )
  fields(
    creature,
    ['name', 'strategy', 'color', 'parts', 'joints', 'battery', 'probes', 'tendons', 'transmissions'],
    'creature'
  )
  const { name, strategy, color, parts, joints } = creature
  check(typeof name === 'string' && name.trim() && name.length <= 48, 'Invalid creature name')
  check(typeof strategy === 'string' && strategy.length <= 2000, 'Invalid strategy')
  check(hex(color), 'Expected #rrggbb color')
  check(Array.isArray(parts) && parts.length > 0 && parts.length <= rules.maxParts, 'Invalid part count')
  check(Array.isArray(joints) && joints.length <= rules.maxParts * 2, 'Invalid joint count')
  const byId = new Map<string, number>()
  const padIds = new Set<string>()
  let mass = 0
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  for (const [i, part] of parts.entries()) {
    fields(
      part,
      [
        'id',
        'shape',
        'size',
        'position',
        'rotation',
        'mass',
        'friction',
        'color',
        'profile',
        'tread',
        'flotation',
        'pad',
      ],
      'part'
    )
    check(id(part.id) && !byId.has(part.id), 'Invalid or duplicate part ID')
    byId.set(part.id, i)
    check(['box', 'sphere', 'capsule', 'cylinder', 'wheel', 'cam'].includes(part.shape), 'Unknown shape')
    check(part.color === undefined || hex(part.color), 'Invalid part color')
    check(coordinate(part.position), 'Invalid part position')
    check(part.rotation === undefined || normalized(part.rotation, 4), 'Expected normalized quaternion')
    check(Number.isFinite(part.mass) && part.mass >= 0.1, 'Invalid part mass')
    mass += part.mass
    check(
      part.friction === undefined ||
        (Number.isFinite(part.friction) && part.friction >= 0 && part.friction <= 2),
      'Invalid friction'
    )
    check(
      tuple(part.size, 3) && part.size.every((n) => n >= 0.05 && n <= 100),
      'Invalid part dimensions'
    )
    const [x, y, z] = part.size
    if (part.flotation !== undefined) {
      check(
        part.shape === 'box' && within(part.flotation, 0.1, Math.min(30, 500 * x * y * z)),
        'Invalid flotation volume'
      )
    }
    if (part.pad !== undefined) {
      fields(part.pad, ['id', 'mode', 'normal', 'force'], 'pad')
      const p = part.pad
      check(id(p.id) && !padIds.has(p.id), 'Invalid or duplicate pad ID')
      padIds.add(p.id)
      check(
        part.shape === 'box' &&
          (p.mode === 'gripper' || p.mode === 'suction') &&
          normalized(p.normal, 3) &&
          p.normal.filter((v) => v !== 0).length === 1,
        'Pad needs an outward box face normal'
      )
      check(within(p.force, 1, 4 * rules.maxTorque), 'Invalid pad force')
    }
    if (part.shape !== 'cam') check(part.profile === undefined, 'Profile requires a cam')
    if (part.tread !== undefined) {
      fields(part.tread, ['count', 'depth', 'width', 'phase'], 'tread')
      const { count, depth, width, phase = 0 } = part.tread
      const r = x / 2
      check(
        part.shape === 'wheel' && Number.isInteger(count) && within(count, 4, 16),
        'Invalid tread count or shape'
      )
      check(
        within(depth, 0.008, r * 0.3) &&
          within(width, 0.008, 2 * (r - 1.15 * depth) * Math.tan(Math.PI / count) * 0.95) &&
          Math.hypot(width / 2, r - depth + 0.003) <= r &&
          within(phase, -Math.PI, Math.PI),
        'Invalid tread dimensions or phase'
      )
    }
    switch (part.shape) {
      case 'cam': {
        const nodes = part.profile
        check(
          Array.isArray(nodes) &&
            nodes.length >= 2 &&
            nodes.length <= 12 &&
            nodes.every((point) => tuple(point, 2) && point.every((n) => Math.abs(n) <= 1)),
          'Invalid cam profile'
        )
        check(
          [0, 1].every((d) => nodes.some((p) => Math.abs(p[d]) === 1)),
          'Cam profile must span both axes'
        )
        // Each directed edge must support all other vertices strictly on its left.
        // This rejects concave, folded, repeated and almost collinear geometry.
        const polygon = camOutline(part)
        for (const [i, [ax, ay]] of polygon.entries()) {
          const j = (i + 1) % polygon.length
          const [bx, by] = polygon[j]
          check(
            Math.hypot(bx - ax, by - ay) >= 0.005 &&
              polygon.every(
                ([cx, cy], k) =>
                  i === k || j === k || (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 1e-6 * x * y
              ),
            'Cam must be strictly convex and counterclockwise'
          )
          check(
            (bx * ay - by * ax) ** 2 >= 0.005 ** 2 * ((bx - ax) ** 2 + (by - ay) ** 2),
            'Cam too thin'
          )
        }
        break
      }
      case 'sphere':
        check(x === y && y === z, 'Sphere must have equal diameters')
        break
      case 'wheel':
        check(x === y, 'Wheel must have equal X and Y diameters')
        break
      case 'cylinder':
        check(x === z, 'Cylinder must have equal X and Z diameters')
        break
      case 'capsule':
        check(x === z && y >= x, 'Invalid capsule proportions')
        break
    }
    axes.forEach((axis, d) => {
      const half = radius(part, axis)
      low[d] = Math.min(low[d], part.position[d] - half)
      high[d] = Math.max(high[d], part.position[d] + half)
    })
  }
  check(mass <= rules.maxMass, 'Total mass exceeds budget')
  check(
    high.every((v, i) => v - low[i] <= rules.maxSize[i] + 1e-8),
    'Assembly dimensions exceed budget'
  )
  if (creature.battery !== undefined) {
    fields(creature.battery, ['power', 'capacity'], 'battery')
    const { power, capacity } = creature.battery
    check(
      Number.isFinite(power) && power >= 0.1 * rules.maxBatteryPower && power <= rules.maxBatteryPower,
      'Invalid battery power'
    )
    check(
      Number.isFinite(capacity) && capacity >= 0.1 * rules.energy && capacity <= rules.energy,
      'Invalid battery capacity'
    )
  }
  if (creature.probes !== undefined) {
    check(
      Array.isArray(creature.probes) && creature.probes.length <= rules.maxProbes,
      'Invalid probe count'
    )
    const seen = new Set<string>()
    for (const probe of creature.probes) {
      fields(probe, ['id', 'direction', 'part', 'range', 'latency', 'resolution', 'interval'], 'probe')
      check(id(probe.id) && !seen.has(probe.id), 'Invalid or duplicate probe ID')
      seen.add(probe.id)
      check(byId.has(probe.part) && normalized(probe.direction, 3), 'Invalid probe mount')
      check(
        Number.isFinite(probe.range) && probe.range >= 0.1 && probe.range <= 18,
        'Invalid probe range'
      )
      const { latency = 0, resolution = 0, interval = 1 } = probe
      check(
        Number.isInteger(latency) &&
          within(latency, 0, 15) &&
          Number.isInteger(interval) &&
          within(interval, 1, 15) &&
          (resolution === 0 || within(resolution, 0.001, Math.min(0.5, probe.range))),
        'Invalid probe timing or resolution'
      )
    }
  }
  const shapes = parts.map(collider)
  // Use real surfaces for attachments, including the gaps between lugs.
  const surfaces = parts.map((part, i) => (part.tread ? physicalShapes(part) : [shapes[i]]))
  function attached(i: number, anchor: Vec, distance: number) {
    return surfaces[i].some((desc) => {
      const origin = add(parts[i].position, arr(desc.translation))
      const projection = desc.shape.projectPoint(vec(origin), desc.rotation, vec(anchor), true)
      return length(sub(anchor, arr(projection.point))) <= distance
    })
  }
  const links = new Set<string>(),
    jointIds = new Set(padIds)
  const adjacency = parts.map(() => [] as number[])
  let motors = padIds.size
  for (const joint of joints) {
    fields(
      joint,
      [
        'id',
        'type',
        'a',
        'b',
        'anchor',
        'axis',
        'limits',
        'motor',
        'spring',
        'drive',
        'structure',
        'hydraulic',
      ],
      'joint'
    )
    check(id(joint.id) && !jointIds.has(joint.id), 'Invalid or duplicate joint ID')
    jointIds.add(joint.id)
    check(['fixed', 'revolute', 'prismatic'].includes(joint.type), 'Unknown joint type')
    const a = byId.get(joint.a),
      b = byId.get(joint.b)
    check(a !== undefined && b !== undefined && a !== b, 'Invalid joint endpoints')
    const key = pair(joint.a, joint.b)
    check(!links.has(key), 'Duplicate connection')
    links.add(key)
    adjacency[a].push(b)
    adjacency[b].push(a)
    check(coordinate(joint.anchor), 'Invalid anchor')
    for (const i of [a, b])
      check(attached(i, joint.anchor, 0.2), 'Anchor too far from part ' + parts[i].id)
    check(joint.motor === undefined || typeof joint.motor === 'boolean', 'Invalid motor')
    if (joint.motor) motors++
    if (joint.structure !== undefined) {
      fields(joint.structure, ['material', 'section'], 'structure')
      const { material, section } = joint.structure
      check(
        typeof material === 'string' && Object.hasOwn(materials, material),
        'Invalid structural material'
      )
      check(within(section, 0.25, 2), 'Invalid structural section')
    }
    if (joint.spring !== undefined) {
      fields(joint.spring, ['stiffness', 'damping'], 'spring')
      check(joint.type !== 'fixed' && joint.limits, 'Spring requires a limited hinge or slider')
      const { stiffness, damping } = joint.spring
      check(
        Number.isFinite(stiffness) &&
          stiffness >= 0 &&
          stiffness <= 2500 &&
          Number.isFinite(damping) &&
          damping >= 0 &&
          damping <= 150 &&
          damping + stiffness > 0,
        'Invalid spring'
      )
    }
    if (joint.hydraulic !== undefined) {
      fields(joint.hydraulic, ['area', 'response'], 'hydraulic')
      const { area, response } = joint.hydraulic
      check(
        joint.type === 'prismatic' &&
          joint.motor &&
          joint.drive === undefined &&
          within(area, 1, 4) &&
          within(response, 0.02, 0.3),
        'Invalid hydraulic cylinder'
      )
    }
    if (joint.drive !== undefined) {
      check(joint.motor, 'Drive requires a motor')
      fields(joint.drive, ['ratio', 'efficiency', 'cooling', 'regen', 'reinforcement'], 'drive')
      const { ratio, efficiency, cooling, regen = 0, reinforcement = 1 } = joint.drive
      check(Number.isFinite(ratio) && ratio >= 0.35 && ratio <= 4, 'Invalid gear ratio')
      check(
        Number.isFinite(efficiency) && efficiency >= 0.55 && efficiency <= 0.97,
        'Invalid drive efficiency'
      )
      check(Number.isFinite(cooling) && cooling >= 0.25 && cooling <= 3, 'Invalid cooling')
      check(
        within(regen, 0, 0.75) && within(reinforcement, 1, 3),
        'Invalid regeneration or reinforcement'
      )
    }
    if (joint.type === 'fixed') {
      check(
        !joint.motor && joint.limits === undefined && joint.axis === undefined,
        'Fixed joints cannot have a motor, limits or axis'
      )
    } else {
      check(joint.axis && normalized(joint.axis, 3), 'Expected unit joint axis')
      const span = joint.type === 'revolute' ? Math.PI : rules.maxSize[0]
      check(joint.type !== 'prismatic' || joint.limits, 'Prismatic joints require travel limits')
      if (joint.limits !== undefined) {
        check(tuple(joint.limits, 2), 'Invalid limits')
        const [lo, hi] = joint.limits
        check(
          lo >= -span && lo <= 0 && hi >= 0 && hi <= span && hi > lo,
          'Limits must include rest and allow travel'
        )
      }
    }
  }
  check(motors <= rules.maxMotors, 'Motor count exceeds budget')
  if (creature.transmissions !== undefined) {
    check(
      Array.isArray(creature.transmissions) && creature.transmissions.length <= rules.maxParts,
      'Invalid transmission count'
    )
    const shafts = new Set(joints.filter((j) => j.type === 'revolute').map((j) => j.id))
    for (const t of creature.transmissions) {
      fields(t, ['id', 'input', 'outputs', 'ratio', 'torque', 'range'], 'transmission')
      check(id(t.id) && !jointIds.has(t.id), 'Invalid or duplicate transmission ID')
      jointIds.add(t.id)
      if (t.range !== undefined) {
        check(
          tuple(t.range, 2) &&
            t.range[0] >= 0.25 &&
            t.range[1] <= 4 &&
            t.range[0] < t.range[1] &&
            within(t.ratio, ...t.range),
          'Invalid variable transmission range'
        )
      }
      check(
        Array.isArray(t.outputs) &&
          within(t.outputs.length, 1, 2) &&
          shafts.has(t.input) &&
          t.outputs.every((s) => shafts.has(s)) &&
          new Set([t.input, ...t.outputs]).size === 1 + t.outputs.length,
        'Invalid transmission shafts'
      )
      check(
        Number.isFinite(t.ratio) &&
          within(Math.abs(t.ratio), 0.25, 4) &&
          within(t.torque, 0.1, rules.maxTorque),
        'Invalid transmission gearing or clutch rating'
      )
    }
  }
  if (creature.tendons !== undefined) {
    check(
      Array.isArray(creature.tendons) && creature.tendons.length <= rules.maxParts,
      'Invalid tendon count'
    )
    for (const t of creature.tendons) {
      fields(t, ['a', 'b', 'from', 'to', 'stiffness', 'damping', 'slack'], 'tendon')
      check(
        t.a !== t.b && byId.has(t.a) && byId.has(t.b) && coordinate(t.from) && coordinate(t.to),
        'Invalid tendon endpoints'
      )
      for (const [part, point] of [
        [t.a, t.from],
        [t.b, t.to],
      ] as const) {
        check(attached(byId.get(part)!, point, 0.02), 'Tendon anchor too far from part ' + part)
      }
      check(
        length(sub(t.to, t.from)) >= 0.01 &&
          within(t.slack, 0, 5) &&
          within(t.stiffness, 1, 2500) &&
          within(t.damping, 0, 150),
        'Invalid tendon parameters'
      )
    }
  }
  const cost = engineering(creature, rules)
  check(
    cost.total <= rules.maxEngineering,
    'Fabrication budget exceeded (' + cost.total + ' / ' + rules.maxEngineering + ')'
  )
  function reachable(start: number, omit?: number) {
    const reached = new Set([start])
    for (const i of reached)
      for (const j of adjacency[i]) {
        if ((i === start && j === omit) || (i === omit && j === start)) continue
        reached.add(j)
      }
    return reached
  }
  check(reachable(0).size === parts.length, 'Disconnected assembly')
  // Parallel stiffness assumes each branch can carry force along every axis.
  // A sliding bypass could otherwise absorb a fictitious axial load. Require
  // each slider to be the only joint path between its endpoints.
  if (joints.length >= parts.length)
    for (const joint of joints) {
      if (joint.type !== 'prismatic') continue
      const a = byId.get(joint.a)!
      const b = byId.get(joint.b)!
      check(!reachable(a, b).has(b), 'Prismatic joint cannot be in a closed loop: ' + joint.id)
    }
  // Linked pairs have internal contacts disabled. Everywhere else reject
  // stored collision energy before it can be released on the first step.
  for (let i = 0; i < parts.length; i++) {
    for (let j = 0; j < i; j++) {
      if (links.has(pair(parts[i].id, parts[j].id))) continue
      const contact = shapes[i].shape.contactShape(
        vec(parts[i].position),
        shapes[i].rotation,
        shapes[j].shape,
        vec(parts[j].position),
        shapes[j].rotation,
        0
      )
      check(
        !contact || contact.distance >= -0.001,
        'Overlapping parts ' + parts[i].id + ' and ' + parts[j].id
      )
    }
  }
}
