/**
 * Compares two reports: new, fixed and kept evidence, keyed by rule + location. DOM evidence is
 * keyed by page path and selector; source evidence by file and matched text (line numbers shift).
 */
const RANK = { P1: 1, P2: 2, P3: 3 }

function entries(report) {
  const map = new Map()
  for (const f of report.findings ?? []) {
    for (const e of f.evidence) {
      if (e.exception) continue
      let where
      if (e.via === 'source') where = `${e.file}`
      else { try { where = new URL(e.url).pathname } catch { where = e.url } }
      const key = e.via === 'source' ? `${f.rule}|source|${where}|${e.actual}` : `${f.rule}|dom|${where}|${e.selector}`
      if (!map.has(key)) map.set(key, { rule: f.rule, severity: f.severity, via: e.via, where: e.via === 'source' ? `${e.file}:${e.line}` : `${where} ${e.selector}`, actual: e.actual })
    }
  }
  return map
}

export function diffReports(before, after) {
  const a = entries(before), b = entries(after)
  const sort = (list) => list.sort((x, y) => RANK[x.severity] - RANK[y.severity] || x.rule.localeCompare(y.rule))
  const added = sort([...b].filter(([k]) => !a.has(k)).map(([, v]) => v))
  const fixed = sort([...a].filter(([k]) => !b.has(k)).map(([, v]) => v))
  const kept = sort([...b].filter(([k]) => a.has(k)).map(([, v]) => v))
  const summary = (r) => r.summary ? `P1 ${r.summary.P1} · P2 ${r.summary.P2} · P3 ${r.summary.P3}` : ''
  return { before: summary(before), after: summary(after), new: added, fixed, kept }
}

export function diffToMarkdown(d) {
  const esc = (s) => String(s).replace(/[\r\n]+/g, ' ').replace(/`/g, 'ˋ')
  const L = ['# slop-verifier diff', '', `Before: ${d.before}  `, `After: ${d.after}`, '']
  for (const [title, list] of [['New', d.new], ['Fixed', d.fixed], ['Kept', d.kept]]) {
    L.push(`## ${title} (${list.length})`, '')
    for (const e of list.slice(0, 50)) L.push(`- ${e.severity} \`${e.rule}\` · \`${esc(e.where)}\` — \`${esc(e.actual)}\``)
    if (list.length > 50) L.push(`- … ${list.length - 50} more`)
    L.push('')
  }
  return `${L.join('\n').trimEnd()}\n`
}
