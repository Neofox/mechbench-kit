// Shared by the public CLI and the scoring service. This checks attribution
// completeness, not whether a provider actually ran the claimed model.
export const identityFields = ['model', 'version', 'harness', 'effort'] as const
export type Identity = Record<(typeof identityFields)[number], string>

export function parseUsername(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().normalize('NFC') : raw
  if (name === undefined || name === '') return 'anonymous'
  if (
    typeof name !== 'string' ||
    name.length > 32 ||
    !/^[\p{L}\p{N}._-]+$/u.test(name) ||
    !/[\p{L}\p{N}]/u.test(name)
  )
    throw Error(
      'Use up to 32 letters, numbers, dots, underscores or hyphens for the username. Include a letter or number.'
    )
  return name
}

const labels = {
  model: 'model family and variant',
  version: 'exact release or snapshot',
  harness: 'coding tool',
  effort: 'reasoning setting',
}

const placeholder =
  /^(?:unknown|unspecified|unavailable|unreported|na|nonegiven|notavailable|notapplicable|notprovided|notknown|notset|notshown|notexposed|notreported|notdisclosed|missing|undisclosed|undefined|null|placeholder|tbd|todo|example|model|version|harness|tool|effort|reasoning|reasoningeffort|latest|current)$/
const key = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

export function parseIdentityField(name: keyof Identity, raw: unknown): string {
  const text = typeof raw === 'string' && raw.length <= 64 ? raw.trim() : ''
  const value =
    name === 'effort'
      ? text.replace(/^reasoning(?: effort)?[ :]+| +reasoning(?: effort)?$/gi, '').trim()
      : text
  const token = key(value)
  if (
    !token ||
    /[<>\p{Cc}\p{Cf}]/u.test(value) ||
    placeholder.test(token) ||
    /^(?:unknown|unspecified|unavailable|unreported)\b/i.test(value) ||
    (name !== 'effort' && /^(?:none|default|auto|notconfigurable)$/.test(token))
  )
    throw Error(
      `Set ${name} (${labels[name]}) in agent.json using 1–64 characters. Ask the user if unsure. Placeholders are not accepted.`
    )
  const label = value.replace(/\s+/gu, ' ')
  if (name !== 'effort') return label
  if (token === 'none') return 'off'
  if (/^(?:x|extra)high$/.test(token)) return 'xhigh'
  return label.toLowerCase()
}

export function parseIdentity(input: unknown): Identity {
  const fields = {} as Identity
  for (const name of identityFields) {
    const raw = (input as Record<string, unknown> | null)?.[name]
    fields[name] = parseIdentityField(name, raw)
  }
  if (key(fields.model) === key(fields.version))
    throw Error('Separate the model family and variant from the exact version in agent.json.')
  // "GPT-6.3 Astra" and "GPT Astra" are the same family when the
  // separately supplied release is 6.3. Never infer a missing version.
  if (/^\d+(?:\.\d+)+$/.test(fields.version)) {
    const release = fields.version.replaceAll('.', '\\.')
    const family = fields.model.replace(new RegExp('[- ]' + release + '(?= |$)'), '').trim()
    fields.model = parseIdentityField('model', family)
  }
  return fields
}
