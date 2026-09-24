import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRubric, rubricTemplate, scoreRubric } from '../src/rubric.js'

const rubric = loadRubric()
const answers = (over = {}) => {
  const a = rubricTemplate(rubric)
  for (const d of rubric.dimensions) a.scores[d.id] = { score: 2, evidence: [`evidence for ${d.id}`] }
  return { ...a, assessor: 'agent:claude-opus', ...over }
}

test('rubric: 8 dimensions, 2-3 questions each, own threshold', () => {
  assert.equal(rubric.dimensions.length, 8)
  for (const d of rubric.dimensions) assert.ok(d.questions.length >= 2 && d.questions.length <= 3, d.id)
  assert.equal(rubric.max, 16)
  assert.equal(rubric.threshold, 12)
})

test('scoring: total, threshold, blockers override the sum', () => {
  const r = scoreRubric(answers())
  assert.equal(r.total, 16)
  assert.equal(r.pass, true)
  const blocked = scoreRubric(answers({ blockers: ['fabricated-proof'] }))
  assert.equal(blocked.pass, false)
  const withFont = scoreRubric(answers(), { report: { findings: [{ rule: 'banned-font', status: 'open' }] } })
  assert.deepEqual(withFont.blockers, ['banned-font'])
  assert.equal(withFont.pass, false)
})

test('validation: 2 needs evidence, no brief caps context/truth at 1, unknown ids fail', () => {
  const a = answers()
  a.scores.hierarchy = { score: 2, evidence: [] }
  assert.throws(() => scoreRubric(a), /without evidence/)
  assert.throws(() => scoreRubric(answers({ brief: false })), /no brief/)
  const b = answers()
  b.scores.vibes = { score: 1 }
  assert.throws(() => scoreRubric(b), /unknown dimension/)
  assert.throws(() => scoreRubric(answers({ blockers: ['ugly'] })), /unknown blocker/)
  assert.throws(() => scoreRubric(answers({ assessor: 'robot' })), /assessor/)
  const c = answers()
  delete c.scores.truth
  assert.throws(() => scoreRubric(c), /missing dimension "truth"/)
})
