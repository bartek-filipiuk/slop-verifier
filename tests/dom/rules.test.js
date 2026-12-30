import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { verify } from '../../src/index.js'
import { loadRuleset } from '../../src/ruleset.js'
import { browserSkip, fixture, ROOT } from '../helpers.js'

const skip = await browserSkip()
const scan = (file, extra = {}) => verify({ target: fixture(`dom/${file}`), cwd: ROOT, configPath: false, viewports: ['desktop'], ...extra })
const domOnly = (report, rule) => report.findings.filter((f) => f.rule === rule).flatMap((f) => f.evidence.filter((e) => e.via === 'dom'))

test('slop.html: every DOM rule fires', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('slop.html')
  const fired = new Set(report.findings.filter((f) => f.evidence.some((e) => e.via === 'dom')).map((f) => f.rule))
  const domRules = loadRuleset().rules.filter((r) => r.kind.includes('dom')).map((r) => r.id)
  assert.equal(domRules.length, 36)
  for (const id of domRules) assert.ok(fired.has(id), `expected ${id}; fired: ${[...fired].join(', ')}`)
  assert.equal(report.findings[0].rule, 'banned-font')
  assert.equal(report.summary.exitCode, 2)
  const e = domOnly(report, 'banned-font')[0]
  assert.match(e.actual, /"Inter"/)
  assert.ok(e.box && e.selector && e.viewport === 'desktop 1440x900')
})

test('clean.html: no P1/P2 (and nothing at all)', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('clean.html')
  assert.deepEqual(report.findings.filter((f) => f.severity !== 'P3').map((f) => f.rule), [])
  assert.equal(report.findings.length, 0)
})

test('new-rules-guard.html: code blocks, prices, sentences, trailing dots, dated feeds and English pages do not fire the 2026.12 heuristics', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('new-rules-guard.html')
  const fresh = ['terminal-costume', 'status-dot-badge', 'stat-strip', 'rule-of-three', 'tag-chips', 'placeholder-content', 'english-slogan']
  assert.deepEqual(report.findings.filter((f) => fresh.includes(f.rule)).map((f) => `${f.rule}: ${f.evidence[0].actual}`), [])
})

test('header-blur.html: blurred header, nav, banner and sticky CTA are not glassmorphism', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('header-blur.html')
  assert.equal(report.findings.filter((f) => f.rule === 'glassmorphism').length, 0)
})

test('pl-copy.html: Polish dashes, phone numbers, postcodes and "wg Google 2026" sources do not fire', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('pl-copy.html')
  assert.deepEqual(report.findings.map((f) => f.rule), [])
})

test('data-slop-ignore, config exceptions and ignore.selectors are applied and reported', { skip, timeout: 120000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'slop-ignore-'))
  const cfg = path.join(dir, 'slop.config.json')
  writeFileSync(cfg, JSON.stringify({
    ignore: { selectors: ['#cookie-banner'] },
    exceptions: [{ rule: 'cliche-copy', selector: 'h2', reason: 'Quoted from the client brief, kept on purpose' }],
  }))
  const { report } = await verify({ target: fixture('dom/ignore.html'), cwd: ROOT, configPath: cfg, viewports: ['desktop'] })
  const dom = (rule) => domOnly(report, rule)
  assert.ok(dom('purple-gradient').every((e) => /data-slop-ignore/.test(e.exception)) && dom('purple-gradient').length === 1)
  assert.ok(dom('banned-font').every((e) => /data-slop-ignore/.test(e.exception)) && dom('banned-font').length === 1)
  assert.equal(report.findings.find((f) => f.rule === 'cliche-copy').status, 'accepted')
  assert.equal(report.findings.find((f) => f.rule === 'generic-cta'), undefined, 'ignore.selectors skips the cookie banner')
  const ex = report.exceptions.find((e) => e.rule === 'cliche-copy')
  assert.equal(ex.matched, 1)
  assert.ok(report.exceptions.some((e) => e.origin === 'data-slop-ignore' && e.rule === 'purple-gradient'))
})

test('mobile viewport and stdin HTML', { skip, timeout: 120000 }, async () => {
  const { report } = await verify({ target: '-', html: '<!doctype html><html><body style="font-family: Inter, sans-serif"><main><h1>Hej</h1></main></body></html>', cwd: ROOT, configPath: false, viewports: ['mobile'] })
  assert.equal(report.target.kind, 'stdin')
  assert.deepEqual(report.scope.viewports.map((v) => v.name), ['mobile'])
  assert.equal(report.findings[0].rule, 'banned-font')
})

test('colors-hex.html and colors-oklch.html: the same page in Tailwind v3 hex and v4 oklch gives the same findings', { skip, timeout: 120000 }, async () => {
  const fired = async (file) => {
    const { report } = await scan(file)
    return report.findings.filter((f) => f.evidence.some((e) => e.via === 'dom')).map((f) => f.rule).sort()
  }
  const hex = await fired('colors-hex.html')
  assert.deepEqual(hex, ['cream-background', 'default-palette', 'glassmorphism', 'neon-glow', 'purple-gradient'])
  assert.deepEqual(await fired('colors-oklch.html'), hex)
  const { report } = await scan('colors-oklch.html')
  const palette = domOnly(report, 'default-palette').map((e) => e.actual)
  assert.ok(palette.some((a) => /oklch\(.+\) = rgb\(97, 95, 255\)/.test(a)), palette.join(' | '))
  assert.ok(!palette.some((a) => /21\.6|0\.216/.test(a)), 'stone text on the price-list link is not a palette hit')
})

test('colors-edge.html: default-palette matches within maxDistance and reads alpha from the value', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('colors-edge.html')
  const hit = new Set(domOnly(report, 'default-palette').map((e) => e.selector))
  assert.ok(hit.has('#near'), 'distance ~1.7 matches')
  assert.ok(!hit.has('#far'), 'distance ~5.2 does not')
  assert.ok(hit.has('#alpha-in'), 'alpha 0.501 is above the 0.5 threshold')
  // The colour is painted opaque, so a translucent value keeps its exact channels.
  assert.match(domOnly(report, 'default-palette').find((e) => e.selector === '#alpha-in').actual, /= rgb\(97, 95, 255\)$/)
  assert.ok(!hit.has('#alpha-out'), 'alpha 0.499 is not')
})

test('cliche-pl.html: inflected Polish clichés in headings, title and meta; body text needs 3 different phrases', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('cliche-pl.html')
  const ev = domOnly(report, 'cliche-copy').filter((e) => e.viewport.startsWith('desktop')).map((e) => e.actual)
  for (const re of [/"Najwyższa jakość" in "Najwyższa jakość"/, /"Indywidualnego podejścia"/, /"Kompleksowa obsługa"/, /in title .*"Kompleksowe Rozwiązania"|"Kompleksowe Rozwiązania" in title/, /"najwyższej jakości" in meta description/]) {
    assert.ok(ev.some((a) => re.test(a)), `${re} not in ${ev.join(' | ')}`)
  }
  // Only 2 phrases in body text, but 3 more in headings/title/meta: the page total decides.
  assert.ok(ev.some((a) => /"szeroką gamę".*\(5 different stock phrases/.test(a)), ev.join(' | '))
  assert.ok(ev.some((a) => /"pełną satysfakcję"/.test(a)), ev.join(' | '))
  assert.ok(!ev.some((a) => /Zaufany partner|konkurencyjne/i.test(a)), 'blockquote is not scanned')
})

for (const [file, what] of [
  ['cliche-pl-guard.html', 'one stock phrase in body text, quotes and English copy'],
  ['cliche-pl-quotes.html', 'q inside p, blockquote inside a div, text in quotation marks, a tailor\'s "szyty na miarę"'],
  ['cliche-pl-reviews.html', 'review, testimonial and opinion blocks and cite'],
  ['cliche-pl-reviews-id.html', 'a reviews section marked only by id, and „…“ »…« ‚…’ quotation marks'],
]) {
  test(`${file}: ${what} stay silent`, { skip, timeout: 120000 }, async () => {
    const { report } = await scan(file)
    assert.deepEqual(report.findings.filter((f) => f.rule === 'cliche-copy').flatMap((f) => f.evidence.map((e) => e.actual)), [])
  })
}

test('a "preview" class on body does not silence the page text', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('cliche-pl-preview-body.html')
  // The first paragraph is the lead under h1 and is always checked; the second one is body text.
  const where = report.findings.filter((f) => f.rule === 'cliche-copy').flatMap((f) => f.evidence.map((e) => e.selector))
  assert.ok(where.some((sel) => sel.endsWith('p:nth-of-type(2)')), `body text must still be read, got ${JSON.stringify(where)}`)
})

test('one noisy rule cannot use up the hit budget of the others', { skip, timeout: 120000 }, async () => {
  const rows = Array.from({ length: 140 }, (_, i) => `<tr><td>Funkcja ${i}</td><td>✅</td><td>❌</td><td>✅</td></tr>`).join('')
  const html = `<!doctype html><html lang="pl"><body style="font-family: Georgia, serif"><main><h1>Pakiety</h1><table>${rows}</table><h2>Najwyższa jakość</h2><a href="/x">Dowiedz się więcej</a></main></body></html>`
  const { report } = await verify({ target: '-', html, cwd: ROOT, configPath: false, viewports: ['desktop'] })
  const rules = report.findings.map((f) => f.rule)
  for (const id of ['emoji-icon', 'cliche-copy', 'generic-cta']) assert.ok(rules.includes(id), `${id} missing: ${rules.join(', ')}`)
  assert.equal(report.findings.find((f) => f.rule === 'emoji-icon').evidenceTotal, 40)
})

test('emoji.html: emoji in a div logo, a pill and at the end of a heading; emoji and icon-font cards are icon cards', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('emoji.html')
  const emoji = domOnly(report, 'emoji-icon').map((e) => e.actual)
  for (const t of ['✨ Stolarnia Dąb', '🚀 Nowa pracownia 2026', 'Gotowe? 🎉', '⭐', '❤️']) assert.ok(emoji.some((a) => a.includes(JSON.stringify(t))), `${t} not in ${emoji.join(' | ')}`)
  const grids = domOnly(report, 'icon-card-grid').map((e) => e.selector)
  assert.ok(grids.some((s) => s.includes('#emoji-cards')), grids.join(' | '))
  assert.ok(grids.some((s) => s.includes('#font-cards')), grids.join(' | '))
})

test('emoji-guard.html: arrows, black stars, inline or trailing emoji in text, ©️ ™️ and rating-star cards do not fire', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('emoji-guard.html')
  assert.deepEqual(domOnly(report, 'icon-card-grid'), [])
  const emoji = domOnly(report, 'emoji-icon').map((e) => e.actual)
  assert.deepEqual(emoji.filter((a) => !a.includes('"⭐"')), [], 'only the rating-star spans themselves count as emoji icons')
})

test('eyebrow-chrome.html: a phone pill in the header, a nav pill and an e-mail pill are not eyebrows', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('eyebrow-chrome.html')
  assert.deepEqual(report.findings.filter((f) => f.rule === 'eyebrow-pill').flatMap((f) => f.evidence.map((e) => `${e.selector} ${e.actual}`)), [])
})

test('eyebrow-hero-header.html: a pill above the H1 still counts when the hero is the header', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('eyebrow-hero-header.html')
  const ev = domOnly(report, 'eyebrow-pill')
  assert.equal(ev.length, 1)
  assert.match(ev[0].selector, /span$/)
  assert.match(ev[0].actual, /"Now in beta"/)
})

test('eyebrow-section-header.html: a header inside the H1\'s own section is not site chrome', { skip, timeout: 120000 }, async () => {
  const { report } = await scan('eyebrow-section-header.html')
  const ev = domOnly(report, 'eyebrow-pill')
  assert.equal(ev.length, 1)
  assert.match(ev[0].actual, /"Now in beta"/)
})

test('@font-face aliases: embedded and local font files resolve to their real family', { skip, timeout: 120000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'slop-alias-dom-'))
  mkdirSync(path.join(dir, 'fonts')); mkdirSync(path.join(dir, 'css'))
  copyFileSync(fixture('fonts/dm-serif-display-latin-ext.woff'), path.join(dir, 'fonts/quiet.woff'))
  const woff2 = readFileSync(fixture('fonts/manrope-vietnamese.woff2')).toString('base64')
  writeFileSync(path.join(dir, 'css/site.css'), '@font-face { font-family: Quiet; src: url(../fonts/quiet.woff) format("woff"); }\nh2 { font-family: Quiet, serif; }\n')
  writeFileSync(path.join(dir, 'index.html'), [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Alias</title>',
    '<link rel="stylesheet" href="css/site.css">',
    `<style>@font-face { font-family: 'Garden'; src: url(data:font/woff2;base64,${woff2}) format('woff2'); }`,
    'body { font-family: Garden, Georgia, serif; }</style></head>',
    '<body><main><h1>Garden studio</h1><h2>Services</h2><p>Body copy.</p></main></body></html>',
  ].join('\n'))
  const { report } = await verify({ target: path.join(dir, 'index.html'), cwd: dir, configPath: false, viewports: ['desktop'] })
  const banned = domOnly(report, 'template-font').map((e) => e.actual)
  assert.ok(banned.some((a) => /"Garden" .*; Garden → Manrope \(from embedded font name table\)/.test(a)), banned.join(' | '))
  const grey = domOnly(report, 'grey-font').map((e) => e.actual)
  assert.ok(grey.some((a) => /Quiet → DM Serif Display \(from name table of quiet\.woff\)/.test(a)), grey.join(' | '))
  assert.equal(report.findings.find((f) => f.rule === 'font-not-loaded'), undefined, 'an alias that resolves is not reported as not loaded')
  const src = report.findings.flatMap((f) => f.evidence.filter((e) => e.via === 'source').map((e) => `${f.rule} ${e.file}:${e.line} ${e.actual}`))
  assert.ok(src.includes('grey-font css/site.css:1 @font-face Quiet → DM Serif Display (from name table of quiet.woff)'), src.join(' | '))
  assert.ok(src.includes('template-font index.html:3 @font-face Garden → Manrope (from embedded font name table)'), src.join(' | '))
})

test('@font-face alias over HTTP: the font response the browser loaded is read, not guessed from the URL', { skip, timeout: 120000 }, async () => {
  const font = readFileSync(fixture('fonts/dm-serif-display-latin-ext.woff'))
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Alias</title><style>@font-face { font-family: House; src: url(/assets/brand.woff) format("woff"); } h1 { font-family: House, serif; }</style></head><body><main><h1>House face</h1></main></body></html>'
  const server = createServer((req, res) => {
    if (req.url === '/assets/brand.woff') { res.writeHead(200, { 'content-type': 'font/woff', 'content-length': font.length }); res.end(font) } else { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html) }
  })
  await new Promise((resolve) => server.listen(0, 'localhost', () => resolve(undefined)))
  try {
    const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port
    const { report } = await verify({ target: `http://localhost:${port}/`, cwd: ROOT, configPath: false, viewports: ['desktop'] })
    const grey = domOnly(report, 'grey-font').map((e) => e.actual)
    assert.ok(grey.some((a) => /"House" .*; House → DM Serif Display \(from name table of brand\.woff\)/.test(a)), grey.join(' | '))
  } finally { server.close() }
})
