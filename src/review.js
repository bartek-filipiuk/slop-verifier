/**
 * Review loop: a report becomes a review file where a person (or an agent) marks each open finding
 * `fix` or `keep`. Applying it turns every `keep` into a config exception with its reason and every
 * `fix` into a markdown checklist, so the next scan shows kept findings as accepted.
 */
import { isMap, isSeq, parseDocument, stringify } from 'yaml'
import { code, escapeMd } from './reporters/markdown.js'
import { assertValid } from './schema.js'

export const DECISIONS = ['fix', 'keep']
export const SCOPES = ['element', 'rule']
const MIN_REASON = 8

const pageOf = (url) => {
  try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:' ? u.pathname : undefined } catch { return undefined }
}

/** Distinct places of a finding: { page?, selector } for rendered pages, { path, line } for source files. */
function placesOf(finding) {
  const seen = new Set()
  const out = []
  for (const e of finding.evidence ?? []) {
    /** @type {{ path?: string, line?: number, page?: string, selector?: string }} */
    const place = e.via === 'source' || e.file ? { path: e.file, ...(e.line ? { line: e.line } : {}) } : { ...(pageOf(e.url) ? { page: pageOf(e.url) } : {}), selector: e.selector }
    if (!place.path && !place.selector) continue
    const key = JSON.stringify({ ...place, line: undefined })
    if (!seen.has(key)) { seen.add(key); out.push(place) }
  }
  return out
}

/** @param {any} report a report.json object @returns {string} the review file (YAML) */
export function reviewTemplate(report) {
  const open = (report.findings ?? []).filter((f) => f.status !== 'accepted')
  const doc = {
    target: report.target?.value ?? null,
    generatedAt: report.generatedAt ?? null,
    findings: open.map((f) => ({
      id: f.id,
      rule: f.rule,
      severity: f.severity,
      title: f.title,
      actual: (f.evidence ?? []).slice(0, 3).map((e) => e.actual),
      where: placesOf(f),
      decision: '',
      scope: 'element',
      reason: '',
    })),
  }
  const head = [
    '# slop-verifier review: set "decision" to fix or keep for each finding, then run',
    '#   slop-verifier review --apply <this file> [--config slop.config.yaml] [--todo fix.md]',
    `# keep needs a reason (${MIN_REASON}+ characters) and becomes an exception in the config.`,
    '# scope: element keeps only the places listed under "where"; rule keeps the whole rule for the project.',
    '# fix goes to a checklist. Findings left empty stay open and are counted as undecided.',
    '',
  ].join('\n')
  return head + stringify(doc, { lineWidth: 0 })
}

/**
 * @param {any} review parsed review file
 * @returns {{ exceptions: Array<Record<string, string>>, fix: any[], keep: any[], undecided: any[] }}
 */
export function readDecisions(review) {
  if (!review || !Array.isArray(review.findings)) throw invalid('review file has no "findings" list')
  const fix = [], keep = [], undecided = [], exceptions = []
  for (const f of review.findings) {
    const decision = String(f?.decision ?? '').trim().toLowerCase()
    const label = `${f?.id ?? '?'} (${f?.rule ?? '?'})`
    if (!decision) { undecided.push(f); continue }
    if (!DECISIONS.includes(decision)) throw invalid(`${label}: decision must be fix or keep, got "${f.decision}"`)
    if (typeof f.rule !== 'string' || !f.rule) throw invalid(`${label}: rule is missing`)
    if (decision === 'fix') { fix.push(f); continue }
    const reason = String(f.reason ?? '').trim()
    if (reason.length < MIN_REASON) throw invalid(`${label}: keep needs a reason of at least ${MIN_REASON} characters`)
    const scope = String(f.scope ?? 'element').trim()
    if (!SCOPES.includes(scope)) throw invalid(`${label}: scope must be element or rule, got "${f.scope}"`)
    const where = Array.isArray(f.where) ? f.where : []
    if (scope === 'rule') exceptions.push({ rule: f.rule, reason })
    else {
      if (!where.length) throw invalid(`${label}: scope element needs places under "where" (or use scope: rule)`)
      for (const w of where) {
        if (w?.selector) exceptions.push({ rule: f.rule, selector: String(w.selector), ...(w.page ? { page: String(w.page) } : {}), reason })
        else if (w?.path) exceptions.push({ rule: f.rule, path: String(w.path), reason })
        else throw invalid(`${label}: every place needs a selector or a path`)
      }
    }
    keep.push(f)
  }
  return { exceptions, fix, keep, undecided }
}

const sameException = (a, b) => a.rule === b.rule && (a.selector ?? '') === (b.selector ?? '') && (a.page ?? '') === (b.page ?? '') && (a.path ?? '') === (b.path ?? '')

/**
 * Adds exceptions to a config file's text, keeping its comments (YAML) or its shape (JSON).
 * Exceptions already present (same rule and place) are skipped, so applying twice changes nothing.
 * @param {string} text current file content ('' for a new file)
 * @param {'yaml' | 'json'} format
 * @param {Array<Record<string, string>>} exceptions
 * @returns {{ text: string, added: number }}
 */
export function addExceptions(text, format, exceptions) {
  if (format === 'json') {
    const data = text.trim() ? JSON.parse(text) : {}
    const list = (data.exceptions ??= [])
    const fresh = exceptions.filter((e, i) => !list.some((x) => sameException(x, e)) && exceptions.findIndex((y) => sameException(y, e)) === i)
    list.push(...fresh)
    assertValid('config', data, 'Config after review')
    return { text: `${JSON.stringify(data, null, 2)}\n`, added: fresh.length }
  }
  const doc = parseDocument(text || '{}\n')
  if (doc.errors.length) throw invalid(`config is not valid YAML: ${doc.errors[0].message}`)
  if (!isMap(doc.contents)) doc.contents = /** @type {any} */ (doc.createNode({}))
  let seq = doc.get('exceptions', true)
  if (!seq) { doc.set('exceptions', doc.createNode([])); seq = doc.get('exceptions', true) }
  if (!isSeq(seq)) throw invalid('"exceptions" in the config is not a list')
  const existing = seq.toJSON()
  const fresh = exceptions.filter((e, i) => !existing.some((x) => sameException(x, e)) && exceptions.findIndex((y) => sameException(y, e)) === i)
  for (const e of fresh) seq.add(doc.createNode(e))
  assertValid('config', doc.toJSON() ?? {}, 'Config after review')
  return { text: doc.toString({ lineWidth: 0 }), added: fresh.length }
}

/**
 * Page text, selectors and notes are data: every field goes into an inline code span or is escaped,
 * so a crafted page cannot add lines, links or instructions to the checklist an agent works through.
 * @param {any[]} fix findings marked fix @returns {string} markdown checklist
 */
export function fixChecklist(fix, target) {
  if (!fix.length) return ''
  const lines = [`# Slop to fix${target ? `: ${code(target)}` : ''}`, '']
  for (const f of fix) {
    lines.push(`- [ ] **${escapeMd(f.severity)} ${code(f.rule)}** ${escapeMd(f.title)}`.trim())
    for (const a of (Array.isArray(f.actual) ? f.actual : []).slice(0, 3)) lines.push(`  - found: ${code(a)}`)
    for (const w of (Array.isArray(f.where) ? f.where : []).slice(0, 5)) lines.push(`  - where: ${w?.path ? code(`${w.path}${w.line ? `:${w.line}` : ''}`) : `${w?.page ? `${code(w.page)} ` : ''}${code(w?.selector)}`}`)
    if (f.reason) lines.push(`  - note: ${escapeMd(f.reason)}`)
  }
  return `${lines.join('\n')}\n`
}

const invalid = (message) => Object.assign(new Error(`review: ${message}`), { code: 'SLOP_INVALID' })
