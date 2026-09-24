/**
 * slop.config.{json,yaml,yml,mjs}: found from cwd upwards (or --config). Merge order:
 * preset → config file → CLI flags. Unknown rule ids are errors, so a typo never silences a rule.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse } from 'yaml'
import { assertValid } from './schema.js'
import { applyPreset, loadPreset, loadRuleset, PRESETS, resolveRuleId } from './ruleset.js'

export const CONFIG_NAMES = ['slop.config.json', 'slop.config.yaml', 'slop.config.yml', 'slop.config.mjs']
export const FAIL_ON = ['P1', 'P2', 'P3', 'none']

/**
 * @typedef {{ rule: string, selector?: string, path?: string, page?: string, reason: string }} ConfigException
 * @typedef {{ extends?: string, rules?: Record<string, any>, fonts?: any, ignore?: { selectors?: string[], paths?: string[] },
 *   exceptions?: ConfigException[], viewports?: string[], pages?: string[], failOn?: string }} Config
 * @typedef {{ preset?: string, failOn?: string, viewports?: string[], pages?: string[], rules?: Record<string, string> }} CliOverrides
 */

/** Walks up from `dir` looking for a config file. */
export function findConfig(dir = process.cwd()) {
  let current = path.resolve(dir)
  for (;;) {
    for (const name of CONFIG_NAMES) {
      const file = path.join(current, name)
      if (existsSync(file)) return file
    }
    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/** @returns {Promise<Config>} */
export async function readConfig(file) {
  let data
  if (file.endsWith('.mjs') || file.endsWith('.js')) data = (await import(pathToFileURL(path.resolve(file)).href)).default
  else if (file.endsWith('.json')) data = JSON.parse(readFileSync(file, 'utf8'))
  else data = parse(readFileSync(file, 'utf8'))
  data ??= {}
  assertValid('config', data, `Config ${file}`)
  return data
}

const severityOf = (value) => (typeof value === 'string' ? value : value?.severity)

/**
 * @param {{ config?: Config | null, configPath?: string | null, cli?: CliOverrides }} input
 */
export function resolveOptions({ config = null, configPath = null, cli = {} } = {}) {
  const cfg = config ?? {}
  let presetName = 'default'
  let ruleset
  const ext = cli.preset ?? cfg.extends
  if (ext && PRESETS.includes(ext)) { presetName = ext; ruleset = loadRuleset() }
  else if (ext) {
    const base = configPath ? path.dirname(configPath) : process.cwd()
    ruleset = loadRuleset(path.resolve(base, ext))
    presetName = `custom:${ext}`
  } else ruleset = loadRuleset()
  const preset = loadPreset(presetName.startsWith('custom:') ? 'default' : presetName)
  const rules = applyPreset(ruleset, preset)
  const byId = new Map(rules.map((r) => [r.id, r]))
  const need = (id, where) => {
    const canonical = resolveRuleId(rules, id)
    if (!canonical) {
      const err = /** @type {Error & { code?: string }} */ (new Error(`Unknown rule id "${id}" in ${where}. Known ids: ${rules.map((r) => r.id).join(', ')}`))
      err.code = 'SLOP_INVALID'
      throw err
    }
    return byId.get(canonical)
  }
  const applyRule = (rule, value) => {
    const sev = severityOf(value)
    if (sev === 'off') rule.enabled = false
    else if (sev === 'on') rule.enabled = true
    else if (sev) { rule.severity = sev; rule.enabled = true }
    if (value && typeof value === 'object' && value.params) rule.params = { ...rule.params, ...value.params }
  }
  for (const [id, value] of Object.entries(cfg.rules ?? {})) applyRule(need(id, 'config rules'), value)
  for (const [id, value] of Object.entries(cli.rules ?? {})) applyRule(need(id, '--rule'), value)
  for (const ex of cfg.exceptions ?? []) ex.rule = need(ex.rule, 'config exceptions').id

  const failOn = cli.failOn ?? cfg.failOn ?? preset.failOn ?? 'P1'
  if (!FAIL_ON.includes(failOn)) throw Object.assign(new Error(`--fail-on must be one of ${FAIL_ON.join(', ')}`), { code: 'SLOP_INVALID' })
  if (preset.lockFailOn && failOn === 'none') throw Object.assign(new Error(`Preset ${presetName} does not allow --fail-on none`), { code: 'SLOP_INVALID' })

  return {
    preset: presetName,
    rulesetVersion: ruleset.rulesetVersion,
    rules,
    failOn,
    viewports: cli.viewports ?? cfg.viewports ?? ['desktop', 'mobile'],
    pages: cli.pages ?? cfg.pages ?? ['/'],
    fonts: cfg.fonts ?? {},
    ignore: { selectors: cfg.ignore?.selectors ?? [], paths: cfg.ignore?.paths ?? [] },
    exceptions: cfg.exceptions ?? [],
    configPath,
  }
}

/**
 * Loads the config (explicit path, discovered, or none) and resolves options.
 * @param {{ configPath?: string | false, cwd?: string, cli?: CliOverrides }} [opts]
 */
export async function loadConfig({ configPath, cwd = process.cwd(), cli = {} } = {}) {
  const file = configPath === false ? null : configPath ? path.resolve(cwd, configPath) : findConfig(cwd)
  if (configPath && !existsSync(file)) throw Object.assign(new Error(`Config not found: ${configPath}`), { code: 'SLOP_INVALID' })
  const config = file ? await readConfig(file) : null
  return resolveOptions({ config, configPath: file, cli })
}
