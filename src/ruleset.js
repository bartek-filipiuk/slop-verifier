/**
 * Loads rules/core.yaml (or a custom ruleset), validates it and resolves presets.
 */
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { assertValid } from './schema.js'

const RULES_DIR = new URL('../rules/', import.meta.url)
export const PRESETS = ['default', 'strict', 'relaxed']
export const SEVERITIES = ['P1', 'P2', 'P3']

/**
 * @typedef {'P1' | 'P2' | 'P3'} Severity
 * @typedef {{ id: string, aliases?: string[], kind: string, severity: Severity, confidence: 'high' | 'medium' | 'low',
 *   title: string, why: string, fix: string, detect: string, sources: string[], params: Record<string, any>,
 *   implementation: { dom?: string, source?: string | { pattern: string, flags?: string, exemptChrome?: boolean, minCount?: number } },
 *   falsePositives: string[], since: string }} Rule
 * @typedef {{ rulesetVersion: string, rules: Rule[] }} Ruleset
 * @typedef {Rule & { enabled: boolean }} EffectiveRule
 */

const readYaml = (url) => parse(readFileSync(url, 'utf8'))

/** @returns {Record<string, { title: string, url?: string, opened: string }>} */
export function loadSources() {
  return readYaml(new URL('sources.yaml', RULES_DIR)).sources
}

/**
 * @param {string | URL} [file] path to a ruleset YAML; defaults to rules/core.yaml
 * @returns {Ruleset}
 */
export function loadRuleset(file = new URL('core.yaml', RULES_DIR)) {
  const data = readYaml(file)
  assertValid('ruleset', data, `Ruleset ${file}`)
  const sources = loadSources()
  const seen = new Set()
  for (const rule of data.rules) {
    for (const id of [rule.id, ...(rule.aliases ?? [])]) {
      if (seen.has(id)) throw new Error(`Ruleset: duplicate rule id "${id}"`)
      seen.add(id)
    }
    for (const key of rule.sources) if (!sources[key]) throw new Error(`Ruleset: rule ${rule.id} cites unknown source "${key}"`)
    const src = rule.implementation.source
    if (src && typeof src === 'object') {
      try { new RegExp(src.pattern, src.flags ?? 'g') } catch (e) { throw new Error(`Ruleset: rule ${rule.id} has an invalid pattern: ${e.message}`) }
    }
    if (rule.kind.includes('source') && !src) throw new Error(`Ruleset: rule ${rule.id} is kind ${rule.kind} but has no source implementation`)
    if (rule.kind.includes('dom') && !rule.implementation.dom) throw new Error(`Ruleset: rule ${rule.id} is kind ${rule.kind} but has no dom implementation`)
  }
  return data
}

/** @param {string} name */
export function loadPreset(name) {
  if (!PRESETS.includes(name)) throw new Error(`Unknown preset "${name}" (use ${PRESETS.join(', ')})`)
  return readYaml(new URL(`presets/${name}.yaml`, RULES_DIR))
}

/**
 * Applies a preset to the ruleset: severity map, per-rule overrides, then the filter.
 * @param {Ruleset} ruleset
 * @param {ReturnType<typeof loadPreset>} preset
 * @returns {EffectiveRule[]}
 */
export function applyPreset(ruleset, preset) {
  return ruleset.rules.map((rule) => {
    let severity = preset.severityMap?.[rule.severity] ?? rule.severity
    let enabled = true
    const o = preset.rules?.[rule.id]
    if (o?.severity === 'off') enabled = false
    else if (o?.severity) severity = o.severity
    if (preset.filter) {
      const { severities, confidence } = preset.filter
      if ((severities && !severities.includes(rule.severity)) || (confidence && rule.severity !== 'P1' && !confidence.includes(rule.confidence))) enabled = false
    }
    return { ...rule, params: { ...rule.params }, severity, enabled }
  })
}

/** Resolves an id or alias to the canonical id, or null. */
export function resolveRuleId(rules, id) {
  return rules.find((r) => r.id === id || r.aliases?.includes(id))?.id ?? null
}
