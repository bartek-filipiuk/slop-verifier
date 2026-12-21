/**
 * Public API.
 *
 *   import { verify } from 'slop-verifier'
 *   const { report } = await verify({ target: 'https://example.com', src: ['./src'] })
 */
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from './config.js'
import { buildFindings, summarize } from './findings.js'
import { createMatcher, loadBanlist } from './fonts.js'
import { NAME, NOTICE, VERSION } from './meta.js'
import { runDom, VIEWPORTS } from './runners/dom.js'
import { runHtml } from './runners/html.js'
import { LIMITS, runSource } from './runners/source.js'
import { assertValid } from './schema.js'

export { loadConfig, resolveOptions, findConfig } from './config.js'
export { loadRuleset, loadPreset, applyPreset } from './ruleset.js'
export { loadBanlist, createMatcher, normalizeFamily } from './fonts.js'
export { toJson } from './reporters/json.js'
export { toMarkdown } from './reporters/markdown.js'
export { toSarif, toSarifObject } from './reporters/sarif.js'
export { diffReports } from './diff.js'
export { scoreRubric, loadRubric } from './rubric.js'
export { VERSION } from './meta.js'

/**
 * @param {string} target
 * @param {string} cwd
 * @returns {'url' | 'dir' | 'file' | 'stdin' | 'source-file'}
 */
export function detectTarget(target, cwd = process.cwd()) {
  if (target === '-') return 'stdin'
  if (/^https?:\/\//i.test(target)) return 'url'
  const abs = path.resolve(cwd, target)
  if (!existsSync(abs)) throw Object.assign(new Error(`Target not found: ${target}`), { code: 'SLOP_INVALID' })
  if (statSync(abs).isDirectory()) return 'dir'
  return /\.html?$/i.test(abs) ? 'file' : 'source-file'
}

/**
 * Runs a scan and returns the report (schemas/report.schema.json) plus the effective rules.
 * @param {{ target?: string, src?: string[], html?: string, cwd?: string, configPath?: string | false,
 *   preset?: string, failOn?: string, viewports?: string[], pages?: string[], rules?: Record<string, string>,
 *   allowPrivate?: boolean, timeout?: number, screenshotDir?: string | null }} opts
 */
export async function verify(opts = {}) {
  const cwd = opts.cwd ?? process.cwd()
  const cli = Object.fromEntries(Object.entries({ preset: opts.preset, failOn: opts.failOn, viewports: opts.viewports, pages: opts.pages, rules: opts.rules }).filter(([, v]) => v !== undefined))
  const options = await loadConfig({ configPath: opts.configPath, cwd, cli })
  const banlist = loadBanlist()
  const matcher = createMatcher(banlist, options.fonts)
  if (!opts.target && !opts.src?.length) throw Object.assign(new Error('Nothing to scan: give a URL, a directory, an .html file or --src'), { code: 'SLOP_INVALID' })
  const kind = opts.target ? detectTarget(opts.target, cwd) : 'dir'
  const srcEntries = [...(opts.src ?? [])]
  const domCommon = { viewports: options.viewports, rules: options.rules, matcher, ignoreSelectors: options.ignore.selectors, exceptions: options.exceptions, allowPrivate: !!opts.allowPrivate, timeout: opts.timeout, screenshotDir: opts.screenshotDir ?? null, version: VERSION }

  let dom = { groups: [], pages: [], errors: [], warnings: [] }
  let viewportsUsed = []
  if (kind === 'url') {
    dom = await runDom({ ...domCommon, target: { kind: 'url', value: opts.target }, pages: options.pages })
    viewportsUsed = options.viewports
  } else if (kind === 'file' || kind === 'stdin') {
    const res = await runHtml({ ...domCommon, ...(kind === 'file' ? { file: path.resolve(cwd, opts.target) } : { html: opts.html ?? '' }) })
    dom = res
    viewportsUsed = options.viewports
    srcEntries.push(...res.sourceFiles)
  } else if (opts.target) srcEntries.push(opts.target)

  let source = { hits: [], files: 0, skipped: 0 }
  if (srcEntries.length) source = await runSource(srcEntries, { rules: options.rules, fonts: matcher, ignore: options.ignore.paths, root: cwd })

  const { findings, exceptions } = buildFindings({ rules: options.rules, domGroups: dom.groups, sourceHits: source.hits, exceptions: options.exceptions })
  const summary = summarize(findings, options.failOn)
  const errors = [...dom.errors, ...(source.skipped ? [`${source.skipped} files skipped (over ${LIMITS.files} files, or over ${LIMITS.bytes / 1e6} MB per file without data: URL payloads, or over ${LIMITS.rawBytes / 1e6} MB raw HTML/CSS, or unreadable)`] : [])]
  const report = {
    schemaVersion: 1,
    tool: { name: NAME, version: VERSION, rulesetVersion: options.rulesetVersion, banlistVersion: banlist.version },
    generatedAt: new Date().toISOString(),
    notice: NOTICE,
    target: { kind: kind === 'source-file' ? 'dir' : kind, value: kind === 'stdin' ? 'stdin' : (opts.target ?? srcEntries.join(',')), ...(opts.src?.length ? { src: opts.src } : {}) },
    scope: {
      preset: options.preset,
      config: options.configPath ? path.relative(cwd, options.configPath) || path.basename(options.configPath) : null,
      failOn: options.failOn,
      viewports: viewportsUsed.map((v) => { const { name, width, height, colorScheme } = VIEWPORTS[v]; return { name, width, height, colorScheme } }),
      pages: dom.pages,
      files: source.files,
      rulesOff: options.rules.filter((r) => !r.enabled).map((r) => r.id),
      ignore: options.ignore,
    },
    summary,
    findings,
    exceptions,
    ...(errors.length ? { errors } : {}),
    ...(dom.warnings.length ? { warnings: dom.warnings } : {}),
  }
  assertValid('report', report, 'Report')
  return { report, rules: options.rules }
}
