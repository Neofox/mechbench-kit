import { Worker } from 'node:worker_threads'
import type { Commands, Observation, Rules, Submission } from './types.ts'

function invalid(): never {
  throw new Error('invalid_commands')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Independent host validation. The only input from guest JS is a bounded
 * JSON string; no guest object, callback, proxy or exception crosses over.
 */
function commandValidator({ creature }: Submission, rules: Rules) {
  const motors = new Map(creature.joints.filter((j) => j.motor).map((j) => [j.id, j]))
  const clutches = new Map(creature.transmissions?.map((t) => [t.id, t]))
  const pads = new Set(creature.parts.flatMap((p) => (p.pad ? [p.pad.id] : [])))
  return (json: string): Commands => {
    let output: unknown
    try {
      output = JSON.parse(json)
    } catch {
      return invalid()
    }
    if (!isRecord(output)) return invalid()
    for (const [id, command] of Object.entries(output)) {
      const joint = motors.get(id)
      if (!isRecord(command) || Object.keys(command).length !== 1) return invalid()
      const [[mode, value]] = Object.entries(command)
      if (typeof value !== 'number' || !Number.isFinite(value)) return invalid()
      if (mode === 'ratio') {
        const range = clutches.get(id)?.range
        if (!range || value < range[0] || value > range[1]) return invalid()
        continue
      }
      if (mode === 'grip') {
        if (!pads.has(id) || value < 0 || value > 1) return invalid()
        continue
      }
      if (joint?.hydraulic) {
        if (mode !== 'pressure' || Math.abs(value) > 1) return invalid()
        continue
      }
      if (mode === 'clutch' || mode === 'brake') {
        if (value < 0 || value > 1 || !(mode === 'clutch' ? clutches.has(id) : joint?.drive?.regen))
          return invalid()
        continue
      }
      if (!joint) return invalid()
      const slider = joint.type === 'prismatic'
      const limit =
        mode === 'torque'
          ? rules.maxTorque
          : mode === 'velocity'
            ? slider
              ? rules.maxSpeed
              : rules.maxAngularSpeed
            : mode === 'target'
              ? slider
                ? rules.maxSize[0]
                : Math.PI
              : -1
      if (Math.abs(value) > limit) return invalid()
    }
    return output as Commands
  }
}

export async function createController(submission: Submission, rules: Rules) {
  const validate = commandValidator(submission, rules)
  if (Buffer.byteLength(submission.controller) > rules.maxSourceBytes)
    throw new Error('controller_crash')

  // Only the trusted worker sees this fixed mailbox. A positive length
  // means success, negative values report failures, zero means waiting.
  const mailbox = new SharedArrayBuffer(4 + 32 * 1024)
  const status = new Int32Array(mailbox, 0, 1)
  const bytes = new Uint8Array(mailbox, 4)
  const worker = new Worker(new URL('./guest.ts', import.meta.url), {
    execArgv: ['--disable-warning=ExperimentalWarning'],
    resourceLimits: { maxOldGenerationSizeMb: 64 },
    workerData: { source: submission.controller, rules, mailbox },
  })

  let closed = false
  function dispose() {
    if (closed) return
    closed = true
    void worker.terminate()
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('host_timeout')), 5000)
      worker.once('message', (failure: string | null) => {
        clearTimeout(timer)
        if (failure) reject(new Error(failure))
        else resolve()
      })
      worker.on('error', () => {
        clearTimeout(timer)
        reject(new Error('controller_crash'))
      })
    })
  } catch (error) {
    dispose()
    throw error
  }

  return {
    dispose,
    step(obs: Observation): Commands {
      if (closed) throw new Error('controller_crash')
      try {
        Atomics.store(status, 0, 0)
        worker.postMessage(JSON.stringify(obs))
        // The deterministic interrupt budget ordinarily fires first. This
        // wall-clock fuse catches a hung native operation or crashed worker.
        Atomics.wait(status, 0, 0, 1000)
        const length = Atomics.load(status, 0)
        if (length === 0) throw new Error('host_timeout')
        if (length === -1) throw new Error('controller_timeout')
        if (length === -2) throw new Error('controller_crash')
        if (length < 1 || length > bytes.length) return invalid()
        return validate(Buffer.from(bytes.buffer, 4, length).toString('utf8'))
      } catch (error) {
        dispose()
        throw error
      }
    },
  }
}
