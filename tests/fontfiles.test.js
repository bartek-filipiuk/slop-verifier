// Font fixtures in tests/fixtures/fonts are small subsets from @fontsource (Manrope variable,
// Vietnamese subset; DM Serif Display, latin-ext subset; the .ttf is that .woff unwrapped with
// fontTools). Both are SIL OFL 1.1; the licences sit next to the files.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { classifyReal, dataUrlBytes, familyFromFontBytes, familyFromUrl, resolveAliases } from '../src/fontfiles.js'
import { createMatcher, loadBanlist } from '../src/fonts.js'
import { fixture } from './helpers.js'

const m = createMatcher(loadBanlist())
const font = (name) => readFileSync(fixture(`fonts/${name}`))
const families = [...m.bannedFamilies(), ...m.greyFamilies()]

test('name table: TTF, WOFF (zlib) and WOFF2 (brotli)', () => {
  assert.equal(familyFromFontBytes(font('dm-serif-display-latin-ext.ttf')), 'DM Serif Display')
  assert.equal(familyFromFontBytes(font('dm-serif-display-latin-ext.woff')), 'DM Serif Display')
  // The variable font's legacy family name carries the default instance; classifyReal drops it.
  assert.equal(familyFromFontBytes(font('manrope-vietnamese.woff2')), 'Manrope ExtraLight')
  assert.deepEqual(classifyReal('Manrope ExtraLight', m), { cls: 'banned', family: 'Manrope' })
  assert.deepEqual(classifyReal('Inter 18pt', m), { cls: 'banned', family: 'Inter' })
  assert.equal(classifyReal('Archivo', m), null)
})

test('malformed fonts return null instead of throwing', () => {
  const ttf = font('dm-serif-display-latin-ext.ttf'), woff2 = font('manrope-vietnamese.woff2'), woff = font('dm-serif-display-latin-ext.woff')
  const cases = [
    Buffer.alloc(0), Buffer.from('not a font at all, just some text that is long enough to pass the size check'),
    ttf.subarray(0, 200), woff.subarray(0, 300), woff2.subarray(0, 400), woff2.subarray(0, 60),
    Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(200, 0xff)]), Buffer.concat([Buffer.from('wOFF'), Buffer.alloc(200, 0xff)]),
    Buffer.concat([Buffer.from('ttcf'), Buffer.alloc(200, 0xff)]), Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(200, 0xff)]),
  ]
  // Corrupt the brotli stream and the zlib-compressed name table of otherwise valid files.
  const badStream = Buffer.from(woff2); badStream.fill(0x41, 80, 400); cases.push(badStream)
  const badWoff = Buffer.from(woff); badWoff.fill(0x41, woff.length - 600); cases.push(badWoff)
  for (const [i, c] of cases.entries()) assert.equal(familyFromFontBytes(c), null, `case ${i}`)
  assert.equal(dataUrlBytes('data:font/woff2,plain'), null)
})

test('font URLs: gstatic slug, fontsource, file names; whole words only', () => {
  const f = (u) => familyFromUrl(u, families)?.family ?? null
  assert.equal(f('https://fonts.gstatic.com/s/cormorantgaramond/v16/co3bmX5slCNuHLi8bLeY9MK7whWMhyjYqXtK.woff2'), 'Cormorant Garamond')
  assert.equal(f('https://fonts.gstatic.com/s/inter/v13/UcC73FwrK3iLTeHuS_fvQtMwCp50KnMa1ZL7.woff2'), 'Inter')
  assert.equal(f('/assets/cormorant-garamond-latin-400-normal.woff2'), 'Cormorant Garamond')
  assert.equal(f('https://cdn.jsdelivr.net/npm/@fontsource/dm-sans@5/files/x.woff2'), 'DM Sans')
  assert.equal(f('fonts/SpaceGrotesk-Bold.ttf'), 'Space Grotesk')
  assert.equal(f('fonts/InterTight-Regular.woff2?v=2'), 'Inter Tight')
  assert.equal(f('fonts/IBMPlexMono-Medium.woff'), 'IBM Plex Mono')
  assert.equal(f('fonts/inter-v12-latin-regular.woff2'), 'Inter')
  for (const u of ['fonts/interstate-regular.woff2', 'fonts/brand.woff2', 'fonts/international.woff2', 'fonts/inter.css', 'data:font/woff2;base64,AAAA']) assert.equal(f(u), null, u)
})

test('resolveAliases: embedded alias resolves, a listed or unlisted real family does not', () => {
  const data = (name) => `data:font/${name.split('.').pop()};base64,${font(name).toString('base64')}`
  const aliases = resolveAliases([
    { family: 'Garden', src: [data('manrope-vietnamese.woff2')] },
    { family: 'Quiet', src: [data('dm-serif-display-latin-ext.ttf')] },
    { family: 'Manrope', src: [data('manrope-vietnamese.woff2')] },
    { family: 'Broken', src: ['data:font/woff2;base64,AAAAAAAA'] },
    { family: 'Remote', src: ['https://cdn.example/fonts/Brand-Regular.woff2'] },
  ], m)
  assert.deepEqual([...aliases.keys()], ['garden', 'quiet'])
  assert.deepEqual(aliases.get('garden'), { alias: 'Garden', real: 'Manrope', via: 'embedded font name table', cls: 'banned' })
  assert.equal(aliases.get('quiet').cls, 'grey')
})
