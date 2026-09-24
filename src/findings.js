/**
 * Raw hits (DOM groups + source hits) → grouped findings with stable ids, evidence and exceptions.
 */
import { createHash } from 'node:crypto'
import { globToRegExp } from './runners/source.js'
import { REPO_URL } from './meta.js'

export const findingId = (rule) => `SV-${createHash('sha1').update(rule).digest('hex').slice(0, 8)}`
export const docsUrl = (rule) => `${REPO_URL}/blob/main/docs/rules/${rule}.md`
const RANK = { P1: 1, P2: 2, P3: 3 }
const MAX_EVIDENCE = 40

/**
 * @param {{
 *   rules: import('./ruleset.js').EffectiveRule[],
 *   domGroups?: Array<{ url: string, viewport: string, hits: any[], ignored?: any[], screenshot?: string }>,
 *   sourceHits?: Array<{ rule: string, file: string, line: number, actual: string }>,
 *   exceptions?: Array<{ rule: string, selector?: string, path?: string, page?: string, reason: string }>,
 * }} input
 */
export function buildFindings({ rules, domGroups = [], sourceHits = [], exceptions = [] }) {
  const byId = new Map(rules.map((r) => [r.id, r]))
  const matched = exceptions.map(() => 0)
  const attrExceptions = new Map()
  const evidence = new Map()
  const push = (rule, item) => {
    const list = evidence.get(rule) ?? []
    evidence.set(rule, list)
    // Same element on several viewports → one evidence item listing the viewports.
    const twin = item.via === 'dom' && list.find((e) => e.via === 'dom' && e.url === item.url && e.selector === item.selector && e.actual === item.actual && e.exception === item.exception)
    if (twin) { if (!twin.viewport.split(', ').includes(item.viewport)) twin.viewport += `, ${item.viewport}`; return }
    list.push(item)
  }
  const ruleWide = (rule) => exceptions.findIndex((e) => e.rule === rule && !e.selector && !e.path && !e.page)
  const pathException = (rule, file) => exceptions.findIndex((e) => e.rule === rule && e.path && globToRegExp(e.path).test(file))

  for (const g of domGroups) {
    for (const h of g.hits) {
      if (!byId.get(h.rule)?.enabled) continue
      /** @type {Record<string, any>} */
      const item = { via: 'dom', url: g.url, viewport: g.viewport, selector: h.selector, ...(h.box ? { box: h.box } : {}), actual: String(h.actual).slice(0, 240), ...(g.screenshot ? { screenshot: g.screenshot } : {}) }
      const wide = ruleWide(h.rule)
      if (wide >= 0) { matched[wide]++; item.exception = exceptions[wide].reason }
      push(h.rule, item)
    }
    for (const h of g.ignored ?? []) {
      if (!byId.get(h.rule)?.enabled) continue
      let reason
      if (h.exception !== undefined) { matched[h.exception]++; reason = exceptions[h.exception].reason }
      else {
        reason = `data-slop-ignore on ${h.holder}`
        const key = `${h.rule}|${h.holder}`
        attrExceptions.set(key, { rule: h.rule, selector: h.holder, reason: 'data-slop-ignore attribute in the page', origin: 'data-slop-ignore', matched: (attrExceptions.get(key)?.matched ?? 0) + 1 })
      }
      push(h.rule, { via: 'dom', url: g.url, viewport: g.viewport, selector: h.selector, actual: String(h.actual ?? '').slice(0, 240), exception: reason })
    }
  }
  for (const h of sourceHits) {
    if (!byId.get(h.rule)?.enabled) continue
    const item = { via: 'source', file: h.file, line: h.line, actual: String(h.actual).slice(0, 240) }
    const ex = [pathException(h.rule, h.file), ruleWide(h.rule)].find((i) => i >= 0)
    if (ex !== undefined) { matched[ex]++; item.exception = exceptions[ex].reason }
    push(h.rule, item)
  }

  const findings = []
  for (const [ruleId, items] of evidence) {
    const rule = byId.get(ruleId)
    const open = items.filter((e) => !e.exception), accepted = items.filter((e) => e.exception)
    const related = rule.id.endsWith('-font') && open.some((e) => e.via === 'dom') ? open.filter((e) => e.via === 'source').map((e) => `${e.file}:${e.line}`).slice(0, 10) : []
    findings.push({
      id: findingId(rule.id), rule: rule.id, title: rule.title, severity: rule.severity, confidence: rule.confidence,
      why: rule.why, fix: rule.fix, detect: rule.detect, docs: docsUrl(rule.id),
      status: open.length ? 'open' : 'accepted',
      evidence: [...open, ...accepted].slice(0, MAX_EVIDENCE),
      evidenceTotal: items.length,
      ...(related.length ? { related } : {}),
    })
  }
  findings.sort((a, b) => (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1) || RANK[a.severity] - RANK[b.severity] || a.rule.localeCompare(b.rule))

  const exceptionList = [
    ...exceptions.map((e, i) => ({ rule: e.rule, ...(e.selector ? { selector: e.selector } : {}), ...(e.path ? { path: e.path } : {}), ...(e.page ? { page: e.page } : {}), reason: e.reason, origin: 'config', matched: matched[i] })),
    ...attrExceptions.values(),
  ]
  return { findings, exceptions: exceptionList }
}

/** Counts open findings per severity and decides the exit code. */
export function summarize(findings, failOn) {
  const open = findings.filter((f) => f.status === 'open')
  const count = (sev) => open.filter((f) => f.severity === sev).length
  const failing = failOn !== 'none' && open.some((f) => RANK[f.severity] <= RANK[failOn])
  return { P1: count('P1'), P2: count('P2'), P3: count('P3'), accepted: findings.length - open.length, exitCode: failing ? 2 : 0 }
}
