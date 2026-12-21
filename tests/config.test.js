import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { findConfig, loadConfig, resolveOptions } from '../src/config.js'

const tmp = () => mkdtempSync(path.join(tmpdir(), 'slop-config-'))
const rule = (opts, id) => opts.rules.find((r) => r.id === id)

test('defaults: preset default, fail-on P1, desktop + mobile, page "/"', () => {
  const o = resolveOptions()
  assert.equal(o.preset, 'default')
  assert.equal(o.failOn, 'P1')
  assert.deepEqual(o.viewports, ['desktop', 'mobile'])
  assert.deepEqual(o.pages, ['/'])
  assert.ok(o.rules.every((r) => r.enabled))
})

test('merge order: preset → config → CLI', () => {
  const config = { extends: 'strict', rules: { 'cream-background': 'off', glassmorphism: { severity: 'P3' }, 'cliche-copy': { params: { extraPhrases: ['twój partner w biznesie'] } } }, failOn: 'P2' }
  const o = resolveOptions({ config, cli: { rules: { glassmorphism: 'P1' }, failOn: 'P1' } })
  assert.equal(o.preset, 'strict')
  assert.equal(rule(o, 'cream-background').enabled, false)
  assert.equal(rule(o, 'glassmorphism').severity, 'P1')
  assert.equal(rule(o, 'gradient-text').severity, 'P1')
  assert.deepEqual(rule(o, 'cliche-copy').params.extraPhrases, ['twój partner w biznesie'])
  assert.ok(rule(o, 'cliche-copy').params.patterns.length >= 1, 'params merge, not replace')
  assert.equal(o.failOn, 'P1')
})

test('unknown rule ids are errors, never silent', () => {
  assert.throws(() => resolveOptions({ config: { rules: { 'glass-morphism': 'off' } } }), /Unknown rule id "glass-morphism"/)
  assert.throws(() => resolveOptions({ cli: { rules: { nope: 'P1' } } }), /Unknown rule id "nope"/)
  assert.throws(() => resolveOptions({ config: { exceptions: [{ rule: 'nope', reason: 'a long enough reason' }] } }), /Unknown rule id/)
})

test('strict does not allow --fail-on none', () => {
  assert.throws(() => resolveOptions({ cli: { preset: 'strict', failOn: 'none' } }), /does not allow/)
  assert.equal(resolveOptions({ cli: { preset: 'default', failOn: 'none' } }).failOn, 'none')
})

test('config files: discovery upwards, yaml / json / mjs, schema validation', async () => {
  const dir = tmp()
  const nested = path.join(dir, 'a', 'b')
  mkdirSync(nested, { recursive: true })
  writeFileSync(path.join(dir, 'slop.config.yaml'), 'extends: relaxed\nexceptions:\n  - rule: accent-word\n    selector: "h1 em"\n    reason: "Italic is part of the brand identity"\n')
  assert.equal(findConfig(nested), path.join(dir, 'slop.config.yaml'))
  const o = await loadConfig({ cwd: nested })
  assert.equal(o.preset, 'relaxed')
  assert.equal(o.exceptions[0].rule, 'accent-word')

  const j = tmp()
  writeFileSync(path.join(j, 'slop.config.json'), JSON.stringify({ fonts: { banned: { add: ['Azeret Mono'] } }, viewports: ['desktop'] }))
  assert.deepEqual((await loadConfig({ cwd: j })).viewports, ['desktop'])

  const mj = tmp()
  writeFileSync(path.join(mj, 'slop.config.mjs'), 'export default { failOn: "P2", ignore: { selectors: ["#cookie-banner"] } }\n')
  const om = await loadConfig({ cwd: mj })
  assert.equal(om.failOn, 'P2')
  assert.deepEqual(om.ignore.selectors, ['#cookie-banner'])

  const bad = tmp()
  writeFileSync(path.join(bad, 'slop.config.json'), JSON.stringify({ rulez: {} }))
  await assert.rejects(loadConfig({ cwd: bad }), /unknown property/)
  const short = tmp()
  writeFileSync(path.join(short, 'slop.config.json'), JSON.stringify({ exceptions: [{ rule: 'accent-word', reason: 'ok' }] }))
  await assert.rejects(loadConfig({ cwd: short }), /shorter than 8/)
  assert.equal((await loadConfig({ cwd: nested, configPath: false })).preset, 'default')
})
