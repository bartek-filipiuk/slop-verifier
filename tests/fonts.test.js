import test from 'node:test'
import assert from 'node:assert/strict'
import { createMatcher, firstFamily, loadBanlist, normalizeFamily } from '../src/fonts.js'

const list = loadBanlist()
const m = createMatcher(list)

test('banlist: dated, versioned, no family on two lists', () => {
  assert.match(list.version, /^\d{4}\.\d{2}/)
  assert.match(list.date, /^\d{4}-\d{2}-\d{2}$/)
  const all = [...list.banned, ...list.template, ...list.grey].map((b) => normalizeFamily(b.family))
  assert.equal(new Set(all).size, all.length)
  assert.deepEqual(list.banned.map((b) => b.family), ['Inter', 'Space Grotesk', 'Geist', 'Instrument Serif', 'Syne', 'Fraunces'])
  for (const b of [...list.banned, ...list.template]) assert.ok(['ai-signature', 'template', 'own-overuse'].includes(b.group), b.family)
})

test('whole-name matching: Inter is banned, Inter Tight and Geist Mono are grey, Interstate is neither', () => {
  assert.equal(m.classify('Inter'), 'banned')
  assert.equal(m.classify('Inter Tight'), 'grey')
  assert.equal(m.classify('Geist'), 'banned')
  assert.equal(m.classify('Geist Mono'), 'grey')
  assert.equal(m.classify('Interstate'), null)
  assert.equal(m.classify('DM Serif Display'), 'grey')
  assert.equal(m.classify('DM Sans'), 'template')
  assert.equal(m.classify('Roboto'), 'template')
})

test('normalisation: quotes, +, case, whitespace, Variable suffix, next/font hashed names, aliases', () => {
  for (const name of ['"Space Grotesk"', "'space grotesk'", 'Space+Grotesk', '  Space   Grotesk ', 'Space Grotesk Variable', '__Space_Grotesk_5d6a1c', '__Space_Grotesk_Fallback_5d6a1c']) {
    assert.equal(m.classify(name), 'banned', name)
  }
  assert.equal(m.classify('InterVariable'), 'banned')
  assert.equal(m.classify('Helvetica Neue'), 'system')
  assert.equal(m.classify('Arial'), 'system')
  assert.equal(m.classify('ui-monospace'), null)
})

test('config overrides add and remove families', () => {
  const custom = createMatcher(list, { banned: { add: ['Azeret Mono'], remove: ['Manrope'] }, grey: { add: ['Tanker'] } })
  assert.equal(custom.classify('Azeret Mono'), 'banned')
  assert.equal(custom.classify('Manrope'), null, 'banned.remove also clears template faces')
  assert.equal(createMatcher(list, { banned: { add: ['Manrope'] } }).classify('Manrope'), 'banned', 'banned.add promotes a template face')
  assert.equal(custom.classify('Tanker'), 'grey')
})

test('firstFamily takes the first entry of a stack', () => {
  assert.equal(firstFamily('"Inter", system-ui, sans-serif'), 'Inter')
  assert.equal(firstFamily("'Space Grotesk',serif"), 'Space Grotesk')
  assert.equal(firstFamily('var(--font-x), Arial'), 'var(--font-x)')
})
