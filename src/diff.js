/**
 * Compares two reports: new, fixed, kept and accepted evidence, keyed by rule + location. DOM evidence
 * is keyed by page path and selector; source evidence by file and matched text (line numbers shift).
 * Accepted = open before, still there after but covered by an exception: kept on purpose, not fixed.
 */
const RANK = { P1: 1, P2: 2, P3: 3 }

function entries(report, accepted = false) {
  const map = new Map()
  for (const f of report.findings ?? []) {
    for (const e of f.evidence) {
      if (!e.exception === accepted) continue
      let where
      if (e.via === 'source') where = `${e.file}`
      else { try { where = new URL(e.url).pathname } catch { where = e.url } }
      const key = e.via === 'source' ? `${f.rule}|source|${where}|${e.actual}` : `${f.rule}|dom|${where}|${e.selector}`
      if (!map.has(key)) map.set(key, { rule: f.rule, severity: f.severity, via: e.via, where: e.via === 'source' ? `${e.file}:${e.line}` : `${where} ${e.selector}`, actual: e.actual, ...(e.exception ? { reason: e.exception } : {}) })
    }
  }
  return map
}

export function diffReports(before, after) {
  const a = entries(before), b = entries(after), bAccepted = entries(after, true)
  const sort = (list) => list.sort((x, y) => RANK[x.severity] - RANK[y.severity] || x.rule.localeCompare(y.rule))
  const added = sort([...b].filter(([k]) => !a.has(k)).map(([, v]) => v))
  const fixed = sort([...a].filter(([k]) => !b.has(k) && !bAccepted.has(k)).map(([, v]) => v))
  const accepted = sort([...bAccepted].filter(([k]) => a.has(k)).map(([, v]) => v))
  const kept = sort([...b].filter(([k]) => a.has(k)).map(([, v]) => v))
  const summary = (r) => r.summary ? `P1 ${r.summary.P1} · P2 ${r.summary.P2} · P3 ${r.summary.P3}` : ''
  return { before: summary(before), after: summary(after), new: added, fixed, kept, accepted }
}

export function diffToMarkdown(d) {
  const esc = (s) => String(s).replace(/[\r\n]+/g, ' ').replace(/`/g, 'ˋ')
  const L = ['# slop-verifier diff', '', `Before: ${d.before}  `, `After: ${d.after}`, '']
  for (const [title, list] of [['New', d.new], ['Fixed', d.fixed], ['Kept', d.kept], ['Accepted by an exception', d.accepted ?? []]]) {
    if (title.startsWith('Accepted') && !list.length) continue
    L.push(`## ${title} (${list.length})`, '')
    for (const e of list.slice(0, 50)) L.push(`- ${e.severity} \`${e.rule}\` · \`${esc(e.where)}\` — \`${esc(e.actual)}\`${e.reason ? ` (${esc(e.reason)})` : ''}`)
    if (list.length > 50) L.push(`- … ${list.length - 50} more`)
    L.push('')
  }
  return `${L.join('\n').trimEnd()}\n`
}
