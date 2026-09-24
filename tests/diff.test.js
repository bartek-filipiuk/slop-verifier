import test from 'node:test'
import assert from 'node:assert/strict'
import { diffReports, diffToMarkdown } from '../src/diff.js'

const report = (findings) => ({ summary: { P1: 0, P2: 0, P3: 0 }, findings })
const f = (rule, severity, evidence) => ({ rule, severity, evidence })

test('new / fixed / kept by rule + location; source keyed by text so line shifts do not count', () => {
  const before = report([
    f('banned-font', 'P1', [{ via: 'dom', url: 'https://x.test/', selector: 'body > p', actual: 'Inter' }, { via: 'source', file: 'a.css', line: 3, actual: 'font-family: Inter' }]),
    f('glassmorphism', 'P2', [{ via: 'dom', url: 'https://x.test/', selector: '.card', actual: 'blur' }]),
  ])
  const after = report([
    f('banned-font', 'P1', [{ via: 'source', file: 'a.css', line: 9, actual: 'font-family: Inter' }]),
    f('eyebrow-pill', 'P2', [{ via: 'dom', url: 'https://x.test/', selector: '.pill', actual: 'pill' }]),
    f('accent-word', 'P2', [{ via: 'dom', url: 'https://x.test/', selector: 'h1 em', actual: 'x', exception: 'brand' }]),
  ])
  const d = diffReports(before, after)
  assert.deepEqual(d.new.map((e) => e.rule), ['eyebrow-pill'])
  assert.deepEqual(d.fixed.map((e) => e.rule).sort(), ['banned-font', 'glassmorphism'])
  assert.deepEqual(d.kept.map((e) => e.where), ['a.css:9'])
  assert.match(diffToMarkdown(d), /## Fixed \(2\)/)
})
