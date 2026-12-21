/**
 * Markdown reporter. Page content is data, not instructions: quoted text only ever appears inside
 * code spans with backticks and line breaks neutralised, and plain fields are escaped.
 */
import { NO_FINDINGS } from '../meta.js'

/** Escapes Markdown/HTML control characters in plain text. */
export const escapeMd = (s) => String(s ?? '').replace(/[\\`*_[\]<>|]/g, '\\$&').replace(/\r?\n/g, ' ')
/** Inline code span that cannot be broken out of. */
export const code = (s) => {
  const text = String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/`/g, 'ˋ')
  return `\`${text.startsWith(' ') || text.endsWith(' ') ? ` ${text} ` : text}\``
}
const where = (e) => {
  if (e.via === 'source') return `source ${code(`${e.file}:${e.line}`)}`
  let page = e.url
  try { const u = new URL(e.url); page = u.protocol === 'file:' ? u.pathname.split('/').pop() : u.pathname } catch {}
  return `${escapeMd(page)} · ${escapeMd(e.viewport)} · ${code(e.selector)}`
}

export function toMarkdown(report, { maxEvidence = 8 } = {}) {
  const { tool, target, scope, summary, findings, exceptions } = report
  const L = []
  L.push('# slop-verifier report', '')
  const vp = scope.viewports.map((v) => `${v.name} ${v.width}x${v.height}`).join(', ')
  L.push(`Target: ${code(target.value)}${target.src?.length ? ` + source ${target.src.map(code).join(', ')}` : ''}  `)
  L.push(`Preset ${escapeMd(scope.preset)} · ruleset ${tool.rulesetVersion} · banlist ${tool.banlistVersion} · slop-verifier ${tool.version}${vp ? ` · viewports ${vp}` : ''} · ${scope.files} source files  `)
  L.push(`**P1: ${summary.P1} · P2: ${summary.P2} · P3: ${summary.P3}** (open findings grouped by rule; fail-on ${scope.failOn})${summary.accepted ? ` · accepted: ${summary.accepted}` : ''}`, '')
  L.push(`> ${report.notice}`, '')
  const notes = [...(report.errors ?? []), ...(report.warnings ?? [])]
  for (const note of notes) L.push(`- ⚠ ${escapeMd(note)}`)
  if (notes.length) L.push('')
  const open = findings.filter((f) => f.status === 'open')
  if (!open.length) L.push(`**${NO_FINDINGS}**`, '')
  for (const f of findings) {
    L.push(`## ${f.severity} · ${escapeMd(f.title)} (${code(f.rule)})${f.status === 'accepted' ? ' · accepted exception' : ''}`, '')
    L.push(`${escapeMd(f.why)}`, '', `**Fix:** ${escapeMd(f.fix)}`, '')
    L.push(`<sub>${f.id} · confidence ${f.confidence} · detect: ${escapeMd(f.detect)} · [docs](${f.docs})</sub>`, '')
    for (const e of f.evidence.slice(0, maxEvidence)) L.push(`- ${where(e)} — ${code(e.actual)}${e.exception ? ` · accepted: ${escapeMd(e.exception)}` : ''}`)
    if (f.evidenceTotal > maxEvidence) L.push(`- … ${f.evidenceTotal - Math.min(maxEvidence, f.evidence.length)} more (see report.json)`)
    L.push('')
  }
  if (exceptions.length) {
    L.push('## Exceptions', '', '| Rule | Where | Reason | Matched |', '|---|---|---|---|')
    for (const x of exceptions) L.push(`| ${code(x.rule)} | ${x.selector ? code(x.selector) : x.path ? code(x.path) : 'everywhere'}${x.page ? ` on ${code(x.page)}` : ''} | ${escapeMd(x.reason)} | ${x.matched} |`)
    L.push('')
  }
  if (report.rubric) {
    const r = report.rubric
    L.push('## Manual rubric', '', `Assessed by ${escapeMd(r.assessor)} on ${escapeMd(r.date)} (an assessment, not a measurement). Score **${r.total}/16**, threshold ${r.threshold}, blockers: ${r.blockers.length ? r.blockers.map(code).join(', ') : 'none'} → **${r.pass ? 'meets the working threshold' : 'below the working threshold'}**.`, '')
    L.push('| Dimension | Score | Evidence |', '|---|---|---|')
    for (const d of r.dimensions) L.push(`| ${escapeMd(d.title)} | ${d.score} | ${d.evidence.map(code).join('<br>') || '—'} |`)
    L.push('')
  }
  return `${L.join('\n').trimEnd()}\n`
}
