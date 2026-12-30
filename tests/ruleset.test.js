import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { loadPreset, loadRuleset, loadSources, applyPreset } from '../src/ruleset.js'

const ruleset = loadRuleset()

test('ruleset: versioned, 36 rules, unique ids, complete fields', () => {
  assert.match(ruleset.rulesetVersion, /^\d{4}\.\d{2}$/)
  assert.equal(ruleset.rules.length, 36)
  const ids = ruleset.rules.map((r) => r.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const r of ruleset.rules) {
    for (const key of ['title', 'why', 'fix', 'detect']) assert.ok(r[key].length > 2, `${r.id}.${key}`)
    assert.ok(r.falsePositives.length >= 1, `${r.id} documents at least one known false positive`)
  }
})

test('severity table matches the design: banned-font is the only P1 by default', () => {
  const by = (sev) => ruleset.rules.filter((r) => r.severity === sev).map((r) => r.id).sort()
  assert.deepEqual(by('P1'), ['banned-font'])
  assert.deepEqual(by('P2'), ['accent-word', 'cliche-copy', 'default-palette', 'emoji-icon', 'eyebrow-pill', 'font-not-loaded', 'glassmorphism', 'gradient-text', 'icon-card-grid', 'placeholder-content', 'purple-gradient', 'section-label', 'system-font-only', 'template-font', 'trusted-by', 'unsourced-stat'])
  assert.equal(by('P3').length, 19)
})

test('every source key exists and every public source has an https URL', () => {
  const sources = loadSources()
  for (const r of ruleset.rules) for (const key of r.sources) assert.ok(sources[key], `${r.id} → ${key}`)
  for (const [key, s] of Object.entries(sources)) if (key !== 'OWN') assert.match(s.url, /^https:\/\//, key)
})

test('every rule has a generated doc page', () => {
  for (const r of ruleset.rules) assert.ok(existsSync(new URL(`../docs/rules/${r.id}.md`, import.meta.url)), r.id)
})

test('presets: strict promotes, relaxed keeps only P1 + high-confidence P2', () => {
  const strict = Object.fromEntries(applyPreset(ruleset, loadPreset('strict')).map((r) => [r.id, r]))
  for (const id of ['banned-font', 'template-font', 'system-font-only', 'default-palette', 'gradient-text']) assert.equal(strict[id].severity, 'P1', id)
  for (const id of ['purple-gradient', 'cliche-copy', 'section-label']) assert.equal(strict[id].severity, 'P2', id)
  assert.equal(strict['grey-font'].severity, 'P2')
  assert.equal(strict['cream-background'].severity, 'P2')
  const relaxed = applyPreset(ruleset, loadPreset('relaxed')).filter((r) => r.enabled).map((r) => r.id).sort()
  assert.deepEqual(relaxed, ['banned-font', 'default-palette', 'font-not-loaded', 'gradient-text', 'system-font-only'])
})
