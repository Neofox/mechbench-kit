import type { Rules } from './types.ts'

export const DEFAULT_RULES: Rules = {
  version: 'arena-1-tempest',
  dt: 1 / 120,
  solverIterations: 9,
  controlEvery: 4,
  recordEvery: 8,
  duration: 300,
  stallSeconds: 16,
  maxMass: 48,
  maxParts: 56,
  maxMotors: 24,
  maxSize: [5, 3, 3.4],
  maxTorque: 28,
  maxPower: 220,
  maxBatteryPower: 520,
  maxEngineering: 110,
  maxProbes: 16,
  energy: 24000,
  maxSpeed: 25,
  maxAngularSpeed: 80,
  maxSourceBytes: 32 * 1024,
  memoryBytes: 4 * 1024 * 1024,
  interruptBudget: 16,
}

export function validateRules(rules: Rules): void {
  if (!rules || typeof rules.version !== 'string' || !/^[a-zA-Z0-9._-]{1,64}$/.test(rules.version)) {
    throw Error('Invalid rules version')
  }
  for (const key of Object.keys(rules)) {
    if (!Object.hasOwn(DEFAULT_RULES, key)) throw Error('Unknown rules field ' + key)
  }
  for (const key of Object.keys(DEFAULT_RULES) as (keyof Rules)[]) {
    const value = rules[key]
    const standard = DEFAULT_RULES[key]
    if (typeof standard !== 'number') continue
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      (value <= 0 && !((key === 'maxMotors' || key === 'maxProbes') && value === 0))
    ) {
      throw Error('Invalid rule ' + key)
    }
    if (
      [
        'solverIterations',
        'controlEvery',
        'recordEvery',
        'maxParts',
        'maxMotors',
        'maxProbes',
        'maxSourceBytes',
        'memoryBytes',
        'interruptBudget',
      ].includes(key) &&
      !Number.isSafeInteger(value)
    ) {
      throw Error(key + ' must be an integer')
    }
  }
  if (
    !Array.isArray(rules.maxSize) ||
    rules.maxSize.length !== 3 ||
    !rules.maxSize.every((v) => Number.isFinite(v) && v >= 0.05 && v <= 50)
  )
    throw Error('Invalid rule maxSize')
  if (
    rules.dt < 1 / 1000 ||
    rules.dt > 1 / 30 ||
    rules.duration / rules.dt > 1e6 ||
    rules.duration < rules.dt ||
    rules.solverIterations > 100 ||
    rules.maxParts > 128 ||
    rules.maxProbes > 64 ||
    rules.memoryBytes < 1024 * 1024 ||
    rules.memoryBytes > 128 * 1024 * 1024 ||
    rules.interruptBudget > 10000
  ) {
    throw Error('Rules outside supported execution bounds')
  }
}
