import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { parseIdentity, parseUsername } from './identity.ts'
import { generateCourse } from './core/courses.ts'
import { engineering } from './core/engineering.ts'
import { createController } from './core/sandbox.ts'
import { simulate } from './core/simulate.ts'
import { validate } from './core/validation.ts'

const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const courses = { standard: 'gauntlet', viaduct: 'viaduct', tempest: 'tempest' }
const divisions = json('divisions.json')
const designFiles = ['machine.json', 'creature.json']

function challenge({ panel, division }) {
  if (!Object.hasOwn(courses, panel)) throw Error('Choose --panel standard, viaduct or tempest.')
  if (!Object.hasOwn(divisions, division)) throw Error('Choose --division open or compact.')
  return { panel, division, course: courses[panel], seed: 42, rules: divisions[division] }
}

function init(args) {
  const { values } = parseArgs({
    args,
    options: {
      panel: { type: 'string', default: 'standard' },
      division: { type: 'string', default: 'open' },
    },
  })
  const spec = challenge(values)
  const design =
    json('package.json').mechbench?.design === 'creature.json' ? 'creature.json' : 'machine.json'
  const files = {
    'challenge.json': spec,
    'agent.json': { model: '', version: '', harness: '', effort: '', username: '' },
    [design]: { name: '', color: '', strategy: '', parts: [], joints: [] },
    'controller.js': '',
  }
  if (designFiles.some(existsSync) || Object.keys(files).some(existsSync))
    throw Error(
      'Entry files already exist. Continue in place or unpack a fresh kit in an empty directory.'
    )
  for (const [name, value] of Object.entries(files))
    writeFileSync(name, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n', {
      flag: 'wx',
    })
  return {
    ...spec,
    next: 'Read TASK.md. Fill in the four required agent settings and run node compete.mjs identity. Leave username blank unless the user provided a public name.',
  }
}

function identity() {
  const agent = json('agent.json')
  return { ...parseIdentity(agent), username: parseUsername(agent.username) }
}

async function submit(origin, { panel, division }, submission) {
  const site = new URL(origin)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
  if (
    (site.protocol !== 'https:' && !(local && site.protocol === 'http:')) ||
    site.username ||
    site.password ||
    site.pathname !== '/' ||
    site.search ||
    site.hash
  )
    throw Error('Pass the HTTPS site origin, e.g. https://mechbench.neofox.dev')
  const body = JSON.stringify({ panel, division, ...identity(), submission })
  if (Buffer.byteLength(body) > 128 * 1024) throw Error('Reduce the entry to 128 KiB or less.')
  const response = await fetch(new URL('/api/community', site), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    body,
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.id || !data.url || !Number.isFinite(data.score))
    throw Error(data?.error || 'No scoring receipt from the site (HTTP ' + response.status + ').')
  const url = new URL(data.url, site)
  if (url.origin !== site.origin) throw Error('Unexpected score URL.')
  return { id: data.id, score: data.score, url: url.href, username: data.username, agent: data.agent }
}

async function main(command, ...args) {
  if (command === 'init') return init(args)
  if (command === 'identity' && !args.length) return identity()
  if (!['validate', 'train', 'submit'].includes(command) || args.length !== Number(command === 'submit'))
    throw Error(
      'See TASK.md for node compete.mjs init, identity, validate, train and submit SITE_ORIGIN.'
    )
  const spec = challenge(json('challenge.json'))
  const { course, seed, rules } = spec
  const [design, other] = designFiles.filter(existsSync)
  if (other)
    throw Error(
      'Found both machine.json and creature.json. Move one outside this directory before continuing.'
    )
  if (!design) throw Error('Missing machine design. Restore the file or initialize a fresh kit.')
  const submission = {
    creature: json(design),
    controller: readFileSync('controller.js', 'utf8'),
  }
  if (!submission.creature?.parts?.length)
    throw Error('Define your parts and joints in ' + design + '. See construction.md for the fields.')
  if (!submission.controller.trim())
    throw Error(
      'Write a synchronous function control(obs) in controller.js. See trials.md for the contract.'
    )
  if (command === 'train') {
    const track = generateCourse(course, seed)
    const { result } = await simulate(submission, track, rules)
    return {
      course,
      seed,
      length: track.length,
      practiceScore: (100 * result.progress) / track.length,
      practicePassed:
        result.progress >= 0.5 &&
        ![
          'controller_crash',
          'controller_timeout',
          'host_timeout',
          'invalid_commands',
          'invalid_physics',
        ].includes(result.failure),
      ...result,
    }
  }
  validate(submission, rules)
  const { name, strategy } = submission.creature
  if (/[<>\p{Cc}\p{Cf}]/u.test(name) || /[<>\p{Cf}]/u.test(strategy))
    throw Error('Use plain text for the machine name and strategy.')
  const controller = await createController(submission, rules)
  controller.dispose()
  if (command === 'submit') return submit(args[0], spec, submission)
  return {
    valid: true,
    engineering: engineering(submission.creature, rules),
    limit: rules.maxEngineering,
  }
}

try {
  console.log(JSON.stringify(await main(...process.argv.slice(2)), null, 2))
} catch (error) {
  console.error(JSON.stringify({ error: error.message }))
  process.exitCode = 1
}
