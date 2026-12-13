import R from '@dimforge/rapier3d-compat'
import { camVertices, wheelLugs } from './engineering.ts'
import type { Part, Quat, Vec } from './types.ts'

await R.init()
export { R }

export const identity: Quat = [0, 0, 0, 1]
export const vec = ([x, y, z]: Vec) => ({ x, y, z })
export const arr = ({ x, y, z }: R.Vector): Vec => [x, y, z]
export const quat = ([x, y, z, w]: Quat) => ({ x, y, z, w })
export const xyzw = ({ x, y, z, w }: R.Rotation): Quat => [x, y, z, w]
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const inverse = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w]
export const length = (v: Vec) => Math.sqrt(dot(v, v))
export const unit = (v: Vec) => scale(v, 1 / (length(v) || 1))

export function rotate([x, y, z, w]: Quat, v: Vec): Vec {
  const q: Vec = [x, y, z]
  const t = scale(cross(q, v), 2)
  return add(v, add(scale(t, w), cross(q, t)))
}

export function multiply([x, y, z, w]: Quat, [a, b, c, d]: Quat): Quat {
  return [
    w * a + x * d + y * c - z * b,
    w * b + y * d + z * a - x * c,
    w * c + z * d + x * b - y * a,
    w * d - x * a - y * b - z * c,
  ]
}

export function collider(part: Part) {
  const [x, y, z] = scale(part.size, 0.5)
  const q = part.rotation ?? identity
  // Every body starts in the same basis so the joint axes are identical
  // in both local frames. A part's initial orientation lives on its collider.
  const shape = {
    cam: () => new R.ConvexPolyhedron(new Float32Array(camVertices(part).flat())),
    box: () => new R.Cuboid(x, y, z),
    sphere: () => new R.Ball(x),
    capsule: () => new R.Capsule(y - x, x),
    cylinder: () => new R.Cylinder(y, x),
    wheel: () => new R.Cylinder(z, x),
  }[part.shape]()
  const orientation = part.shape === 'wheel' ? multiply(q, [Math.SQRT1_2, 0, 0, Math.SQRT1_2]) : q
  return new R.ColliderDesc(shape)
    .setRotation(quat(orientation))
    .setMass(part.mass)
    .setFriction(part.friction ?? 0.8)
}

/** The validator uses the full outer wheel as a conservative envelope.
 * The solver uses gaps between physical teeth, with the same total mass. */
export function physicalShapes(part: Part) {
  if (!part.tread) return [collider(part)]
  const q = part.rotation ?? identity
  const hub = part.size[0] - 2 * part.tread.depth
  return [
    collider({ ...part, size: [hub, hub, part.size[2]], mass: part.mass * 0.8 }),
    ...wheelLugs(part).map(({ angle, center, size }) =>
      R.ColliderDesc.cuboid(...scale(size, 0.5))
        .setTranslation(...rotate(q, center))
        .setRotation(quat(multiply(q, [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)])))
        .setMass((part.mass * 0.2) / part.tread!.count)
        .setFriction(part.friction ?? 0.8)
    ),
  ]
}

// Support radius projected on a world axis, using the actual shape, not
// the corners of its enclosing box. Used for placement and dimension limits.
export function radius(part: Part, axis: Vec): number {
  const [a, b, c] = rotate(inverse(part.rotation ?? identity), axis).map(Math.abs)
  const [x, y, z] = scale(part.size, 0.5)
  switch (part.shape) {
    case 'cam': {
      const normal = rotate(inverse(part.rotation ?? identity), axis)
      return Math.max(...camVertices(part).map((p) => dot(p, normal)))
    }
    case 'box':
      return a * x + b * y + c * z
    case 'sphere':
      return x
    case 'capsule':
      return x + (y - x) * b
    case 'wheel':
      return x * Math.hypot(a, b) + z * c
    case 'cylinder':
      return x * Math.hypot(a, c) + y * b
  }
}

export function spawnOffset(parts: Part[]): Vec {
  let sum: Vec = [0, 0, 0],
    mass = 0,
    low = Infinity
  for (const p of parts) {
    mass += p.mass
    sum = add(sum, scale(p.position, p.mass))
    low = Math.min(low, p.position[1] - radius(p, [0, 1, 0]))
  }
  return [-sum[0] / mass, 0.01 - low, -sum[2] / mass]
}
