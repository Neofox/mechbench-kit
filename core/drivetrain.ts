import type { DriveCommand, Joint, Rules } from './types.ts'

export const defaultDrive = { ratio: 1, efficiency: 0.86, cooling: 1 }
export const ambient = 22
const capacity = 16 // joules per degree
const conductance = 0.48 // watts per degree at standard cooling
const stallLoss = 52 // winding loss at rated shaft torque

export type MotorState = { temperature: number; power: number; derating: number }

export function updateThermal(
  motor: MotorState,
  cooling: number,
  dt: number,
  electricity: number,
  mechanicalWork: number
) {
  // Exact integration for constant loss power over a physics tick.
  const k = conductance * cooling
  const heat = Math.max(0, electricity - mechanicalWork) / dt
  const approach = -Math.expm1((-k * dt) / capacity)
  motor.temperature += approach * (ambient + heat / k - motor.temperature)
  motor.derating = Math.max(0, Math.min(1, (110 - motor.temperature) / 40))
  motor.power = electricity / dt
}

// Largest fraction x in [0,1] for which linear*x + quadratic*x² <= budget.
// For an opposing spring impulse linear can be negative. Use the root form
// that avoids subtracting nearly equal numbers on either side of zero.
export function fraction(linear: number, quadratic: number, budget: number): number {
  if (linear + quadratic <= budget) return 1
  if (linear === 0) return Math.sqrt(budget / quadratic)
  const root = Math.hypot(linear, 2 * Math.sqrt(quadratic) * Math.sqrt(budget))
  if (linear < 0) return (root - linear) / (2 * quadratic)
  return (2 * budget) / (linear + root)
}

export interface Motion {
  position: number
  velocity: number
  inverse: number // inverse effective inertia (or inverse mass for a slider)
}

export function springStep(
  { stiffness, damping }: NonNullable<Joint['spring']>,
  { position: q, velocity: v, inverse: k }: Motion,
  stored: number,
  dt: number
) {
  // Implicit Euler for a single joint. Also account for actual signed work.
  // Only kinetic energy previously absorbed may be released. Position drift,
  // joint-stop corrections and an angle wrapping at ±π cannot fund a kick.
  const drag = damping + dt * stiffness
  let impulse = (-dt * (stiffness * q + drag * v)) / (1 + dt * k * drag)
  const available = Math.min(stored, 0.5 * stiffness * q * q)
  const scale = fraction(impulse * v, 0.5 * k * impulse * impulse, available)
  if (scale < 1) impulse *= scale
  const next = v + k * impulse
  const work = (impulse * (v + next)) / 2
  const remaining = available - work - damping * dt * next * next
  return { impulse, stored: Math.max(0, Math.min(remaining, 0.5 * stiffness * (q + dt * next) ** 2)) }
}

/** Request a signed output impulse. Torque commands are on the shaft.
 *  Position and velocity servos are in joint coordinates. */
export function motorDemand(
  joint: Joint,
  command: DriveCommand,
  { position, velocity, inverse }: Motion,
  derating: number,
  rules: Rules
) {
  const linear = joint.type === 'prismatic'
  const { ratio, efficiency } = joint.drive ?? defaultDrive
  const noLoad = (linear ? 14 : 40) / ratio
  let effort: number
  if ('torque' in command) effort = command.torque * ratio
  else {
    const request = 'velocity' in command ? command.velocity : (command.target - position) * 32
    const gain = Math.min((linear ? 30 : 5) * ratio * ratio, 1.2 / (inverse * rules.dt))
    effort = gain * (Math.max(-noLoad, Math.min(noLoad, request)) - velocity)
  }
  // Above no-load speed the actuator can brake, but cannot accelerate
  // further in that direction. Never set or clip a body's actual velocity.
  const reserve = Math.max(0, 1 - Math.max(0, Math.sign(effort) * velocity) / noLoad)
  const torque = Math.min(Math.abs(effort), rules.maxTorque * ratio * derating * reserve)
  const request = Math.sign(effort) * torque * rules.dt
  const losses = stallLoss * (torque / (rules.maxTorque * ratio)) ** 2 * rules.dt
  const linearCost = Math.abs(request) * (Math.abs(velocity) / efficiency + 0.1 / ratio)
  const self = 0.5 * inverse * request * request
  const limit = fraction(linearCost, self / efficiency + losses, rules.maxPower * rules.dt)
  return {
    impulse: request * limit,
    linearCost: linearCost * limit,
    losses: losses * limit * limit,
    self: self * limit * limit,
    efficiency,
  }
}
