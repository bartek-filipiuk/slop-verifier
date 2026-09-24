/**
 * A small JSON Schema validator for the subset used by schemas/*.schema.json (draft 2020-12
 * keywords: type, properties, required, additionalProperties, patternProperties, items, enum,
 * const, pattern, minimum, maximum, minItems, maxItems, minLength, maxLength, anyOf, oneOf, $ref
 * to local $defs). Enough for config/ruleset/report checks without a runtime dependency.
 */
import { readFileSync } from 'node:fs'

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v)
const matchesType = (v, t) => t === typeOf(v) || (t === 'number' && typeof v === 'number')

/**
 * @param {object} schema
 * @param {unknown} value
 * @returns {string[]} error messages (empty = valid)
 */
export function validate(schema, value) {
  const errors = []
  const resolve = (ref) => {
    if (!ref.startsWith('#/')) throw new Error(`Unsupported $ref ${ref}`)
    return ref.slice(2).split('/').reduce((node, key) => node?.[key], schema)
  }
  const walk = (s, v, path) => {
    if (s === true || s === undefined) return
    if (s === false) { errors.push(`${path}: not allowed`); return }
    if (s.$ref) return walk(resolve(s.$ref), v, path)
    if (s.type) {
      const types = Array.isArray(s.type) ? s.type : [s.type]
      if (!types.some((t) => matchesType(v, t))) { errors.push(`${path}: expected ${types.join('|')}, got ${typeOf(v)}`); return }
    }
    if (s.const !== undefined && JSON.stringify(s.const) !== JSON.stringify(v)) errors.push(`${path}: must be ${JSON.stringify(s.const)}`)
    if (s.enum && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) errors.push(`${path}: must be one of ${s.enum.map((e) => JSON.stringify(e)).join(', ')}`)
    if (typeof v === 'string') {
      if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) errors.push(`${path}: does not match ${s.pattern}`)
      if (s.minLength !== undefined && v.length < s.minLength) errors.push(`${path}: shorter than ${s.minLength}`)
      if (s.maxLength !== undefined && v.length > s.maxLength) errors.push(`${path}: longer than ${s.maxLength}`)
    }
    if (typeof v === 'number') {
      if (s.minimum !== undefined && v < s.minimum) errors.push(`${path}: below ${s.minimum}`)
      if (s.maximum !== undefined && v > s.maximum) errors.push(`${path}: above ${s.maximum}`)
    }
    if (Array.isArray(v)) {
      if (s.minItems !== undefined && v.length < s.minItems) errors.push(`${path}: fewer than ${s.minItems} items`)
      if (s.maxItems !== undefined && v.length > s.maxItems) errors.push(`${path}: more than ${s.maxItems} items`)
      if (s.items) v.forEach((item, i) => walk(s.items, item, `${path}[${i}]`))
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const key of s.required ?? []) if (!(key in v)) errors.push(`${path}: missing "${key}"`)
      for (const [key, child] of Object.entries(v)) {
        const p = `${path}.${key}`
        if (s.properties && key in s.properties) { walk(s.properties[key], child, p); continue }
        const pat = Object.entries(s.patternProperties ?? {}).find(([re]) => new RegExp(re, 'u').test(key))
        if (pat) { walk(pat[1], child, p); continue }
        if (s.additionalProperties === false) errors.push(`${p}: unknown property`)
        else if (s.additionalProperties && typeof s.additionalProperties === 'object') walk(s.additionalProperties, child, p)
      }
    }
    /** @type {Array<[string, (n: number) => boolean]>} */
    const combinators = [['anyOf', (n) => n >= 1], ['oneOf', (n) => n === 1]]
    for (const [kw, need] of combinators) {
      if (!s[kw]) continue
      const before = errors.length
      let ok = 0
      const collected = []
      for (const sub of s[kw]) {
        const saved = errors.splice(before)
        walk(sub, v, path)
        const errs = errors.splice(before)
        errors.push(...saved)
        if (!errs.length) ok++
        else collected.push(...errs)
      }
      if (!need(ok)) errors.push(`${path}: does not match ${kw} (${collected.slice(0, 3).join('; ')})`)
    }
  }
  walk(schema, value, '$')
  return errors
}

const cache = new Map()
/** @param {'report' | 'config' | 'ruleset' | 'rubric-answers'} name */
export function loadSchema(name) {
  if (!cache.has(name)) cache.set(name, JSON.parse(readFileSync(new URL(`../schemas/${name}.schema.json`, import.meta.url), 'utf8')))
  return cache.get(name)
}

/** Throws with all messages when invalid. */
export function assertValid(name, value, label = name) {
  const errors = validate(loadSchema(name), value)
  if (errors.length) {
    const err = /** @type {Error & { code?: string }} */ (new Error(`${label} is invalid:\n  ${errors.slice(0, 20).join('\n  ')}`))
    err.code = 'SLOP_INVALID'
    throw err
  }
}
