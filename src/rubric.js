/**
 * Manual rubric (rules/rubric.yaml): validates answers and scores them. The result is stored in
 * the report as `rubric`, marked with the assessor and date, because it is an assessment.
 */
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { assertValid } from './schema.js'

export function loadRubric() {
  return parse(readFileSync(new URL('../rules/rubric.yaml', import.meta.url), 'utf8'))
}

/** Empty answers file to fill in. */
export function rubricTemplate(rubric = loadRubric()) {
  return {
    assessor: 'human',
    date: new Date().toISOString().slice(0, 10),
    brief: true,
    scores: Object.fromEntries(rubric.dimensions.map((d) => [d.id, { score: 0, evidence: [], answers: Object.fromEntries(d.questions.map((q) => [q.id, ''])) }])),
    blockers: [],
  }
}

/**
 * @param {any} answers
 * @param {{ rubric?: any, report?: any }} [ctx]
 */
export function scoreRubric(answers, { rubric = loadRubric(), report = null } = {}) {
  assertValid('rubric-answers', answers, 'Rubric answers')
  const problems = []
  const ids = new Set(rubric.dimensions.map((d) => d.id))
  for (const key of Object.keys(answers.scores)) if (!ids.has(key)) problems.push(`unknown dimension "${key}"`)
  const dimensions = rubric.dimensions.map((d) => {
    const a = answers.scores[d.id]
    if (!a) { problems.push(`missing dimension "${d.id}"`); return null }
    const evidence = (a.evidence ?? []).map((e) => e.trim()).filter(Boolean)
    if (a.score === 2 && !evidence.length) problems.push(`"${d.id}" scores 2 without evidence (without evidence the maximum is 1)`)
    if (d.requiresBrief && !answers.brief && a.score > 1) problems.push(`"${d.id}" scores ${a.score} but there is no brief (maximum 1)`)
    return { id: d.id, title: d.title, score: a.score, evidence }
  })
  const knownBlockers = new Set(rubric.blockers.map((b) => b.id))
  for (const b of answers.blockers ?? []) if (!knownBlockers.has(b)) problems.push(`unknown blocker "${b}"`)
  if (problems.length) throw Object.assign(new Error(`Rubric answers are invalid:\n  ${problems.join('\n  ')}`), { code: 'SLOP_INVALID' })
  const blockers = new Set(answers.blockers ?? [])
  if (report?.findings?.some((f) => f.rule === 'banned-font' && f.status === 'open')) blockers.add('banned-font')
  const total = dimensions.reduce((sum, d) => sum + d.score, 0)
  return {
    assessor: answers.assessor,
    date: answers.date,
    brief: answers.brief,
    dimensions,
    total,
    max: rubric.max,
    threshold: rubric.threshold,
    blockers: [...blockers],
    pass: total >= rubric.threshold && blockers.size === 0,
    note: 'An assessment, not a measurement. It does not replace testing with users.',
  }
}
