import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { resolveOptions } from '../../src/config.js'
import { buildFindings } from '../../src/findings.js'
import { createMatcher, loadBanlist } from '../../src/fonts.js'
import { blankComments, chromeContext, fontFaces, googleFontFamilies, globToRegExp, LIMITS, parseColor, runSource, scanSource, stripDataUrls } from '../../src/runners/source.js'
import { fixture } from '../helpers.js'

const opts = resolveOptions()
const ctx = { rules: opts.rules, fonts: createMatcher(loadBanlist()) }
const rulesOf = (hits) => [...new Set(hits.map((h) => h.rule))].sort()

test('slop fixture: every source rule fires with file:line', async () => {
  const { hits, files } = await runSource([fixture('source/slop')], { ...ctx, root: fixture('source') })
  assert.equal(files, 4)
  assert.deepEqual(rulesOf(hits), ['banned-font', 'default-palette', 'fade-up-everywhere', 'glassmorphism', 'gradient-text', 'grey-font', 'purple-gradient', 'template-font'])
  const at = (rule) => hits.filter((h) => h.rule === rule).map((h) => `${h.file}:${h.line}`).sort()
  assert.deepEqual(at('banned-font'), ['slop/page.tsx:1', 'slop/theme.css:3', 'slop/theme.css:6'])
  assert.deepEqual(at('template-font'), ['slop/index.html:4', 'slop/page.tsx:2', 'slop/tailwind.config.js:5'])
  assert.ok(hits.some((h) => h.rule === 'grey-font' && /Inter Tight/.test(h.actual)), 'Inter Tight is grey, not banned')
  assert.ok(!hits.some((h) => h.rule === 'banned-font' && /Onest/.test(h.actual)))
})

test('clean fixture: fallback stacks, comments, Interstate, blurred header/nav/sticky CTA and warm gradients do not fire', async () => {
  const { hits } = await runSource([fixture('source/clean')], { ...ctx, root: fixture('source') })
  assert.deepEqual(hits, [])
})

test('regression: the website starter theme.css has no glassmorphism false positive', () => {
  const content = readFileSync(fixture('source/boilerplate-theme.css'), 'utf8')
  assert.match(content, /header \{[^}]*backdrop-filter: blur\(8px\)/)
  assert.match(content, /\.sticky-cta \{[^}]*backdrop-filter: blur\(8px\)/)
  const hits = scanSource([{ file: 'theme.css', content }], ctx)
  assert.deepEqual(hits.filter((h) => h.rule === 'glassmorphism'), [])
})

test('chromeContext: header, nav, [role=banner], .sticky-cta in CSS and markup', () => {
  const css = [
    'header {\n  position: sticky;\n  backdrop-filter: blur(8px);\n}',
    '.site > nav.main{backdrop-filter:blur(6px)}',
    '[role="banner"] .bar { backdrop-filter: blur(4px) }',
    '@media (min-width: 768px) { .sticky-cta { backdrop-filter: blur(8px); } }',
    '<header className="sticky top-0 backdrop-blur-md">',
    '<div className="sticky-cta backdrop-blur">',
    'dialog::backdrop{background:#20212099;backdrop-filter:blur(4px)}',
  ].join('\n')
  assert.equal(scanSource([{ file: 'chrome.css', content: css }], ctx).filter((h) => h.rule === 'glassmorphism').length, 0)
  const panels = '.hero-card { backdrop-filter: blur(16px) }\n.header-note, .card { backdrop-filter: blur(10px) }\n<div className="rounded-xl backdrop-blur-lg">'
  assert.equal(scanSource([{ file: 'panels.css', content: panels }], ctx).filter((h) => h.rule === 'glassmorphism').length, 3)
  assert.equal(chromeContext('.navbar-card{x:1}', 12), false)
})

test('reveal hooks only count in bulk (8+)', () => {
  const few = Array.from({ length: 7 }, () => '<div data-aos="fade-up"></div>').join('\n')
  assert.equal(scanSource([{ file: 'a.html', content: few }], ctx).length, 0)
  assert.equal(scanSource([{ file: 'a.html', content: `${few}\n<div class="reveal"></div>` }], ctx).length, 8)
})

test('Google Fonts URLs: css2 and legacy css with |', () => {
  assert.deepEqual(googleFontFamilies('https://fonts.googleapis.com/css2?family=Young+Serif&family=Space+Grotesk:wght@400;700&display=swap'), ['Young Serif', 'Space Grotesk'])
  assert.deepEqual(googleFontFamilies('https://fonts.googleapis.com/css?family=Lato:400|Open+Sans'), ['Lato', 'Open Sans'])
})

test('ignore.paths globs and path exceptions', async () => {
  assert.ok(globToRegExp('src/legacy/**').test('src/legacy/a/b.css'))
  assert.ok(!globToRegExp('*.css').test('a/b.css'))
  const { hits } = await runSource([fixture('source/slop')], { ...ctx, root: fixture('source'), ignore: ['*.tsx', 'tailwind.config.js'] })
  assert.ok(!hits.some((h) => h.file.endsWith('.tsx') || h.file.endsWith('tailwind.config.js')))
  const { findings, exceptions } = buildFindings({ rules: opts.rules, sourceHits: hits, exceptions: [{ rule: 'banned-font', path: 'slop/**', reason: 'Brand faces licensed by the client (brandbook 2.1)' }] })
  const f = findings.find((x) => x.rule === 'banned-font')
  assert.equal(f.status, 'accepted')
  assert.ok(f.evidence.every((e) => e.exception === 'Brand faces licensed by the client (brandbook 2.1)'))
  assert.equal(exceptions[0].matched, f.evidenceTotal)
})

test('oklch()/oklab() colours convert to the same sRGB Chromium paints (Tailwind v4 defaults)', () => {
  assert.deepEqual(parseColor('oklch(58.5% 0.233 277.117)'), [97, 95, 255, 1])
  assert.deepEqual(parseColor('oklch(0.558 0.288 302.321)'), [152, 16, 250, 1])
  assert.deepEqual(parseColor('oklch(98.7% 0.022 95.277)'), [255, 251, 235, 1])
  assert.deepEqual(parseColor('#4f46e5'), [79, 70, 229, 1])
  assert.deepEqual(parseColor('rgb(50% 0% 100%)'), [128, 0, 255, 1])
  assert.equal(parseColor('var(--x)'), null)
  // Hue units and alpha.
  for (const hue of ['277.117', '277.117deg', '0.7698turn', '4.8366rad', '307.908grad']) assert.deepEqual(parseColor(`oklch(58.5% 0.233 ${hue})`), [97, 95, 255, 1], hue)
  assert.deepEqual(parseColor('oklch(0.585 0.233 277.117 / 8%)'), [97, 95, 255, 0.08])
  assert.deepEqual(parseColor('rgba(99, 102, 241, 0.08)'), [99, 102, 241, 0.08])
})

test('Tailwind v4 / shadcn source: oklch gradient stops and an oklch --primary are caught like hex', () => {
  const v4 = [
    ':root { --primary: oklch(0.585 0.233 277.117); --radius: 0.625rem; }',
    '.hero { background-image: linear-gradient(to right in oklab, oklch(58.5% 0.233 277.117) 0%, oklch(55.8% 0.288 302.321) 100%); }',
    '.btn { background-color: oklch(0.511 0.262 276.966); }',
  ].join('\n')
  const hits = scanSource([{ file: 'globals.css', content: v4 }], ctx)
  assert.deepEqual(hits.map((h) => `${h.rule}:${h.line}`).sort(), ['default-palette:1', 'default-palette:3', 'purple-gradient:2'])
  const v3 = '.hero { background: linear-gradient(90deg, #6366f1, #9333ea) }\n.btn { background-color: #4f46e5 }'
  assert.deepEqual(scanSource([{ file: 'a.css', content: v3 }], ctx).map((h) => `${h.rule}:${h.line}`).sort(), ['default-palette:2', 'purple-gradient:1'])
})

test('source palette guard: shadcn neutral tokens, warm oklch gradients and other shades do not fire', () => {
  const css = [
    ':root { --primary: oklch(0.205 0 0); --accent: oklch(0.97 0 0); --brand: oklch(0.646 0.222 41.116); }',
    '.hero { background: linear-gradient(oklch(0.646 0.222 41.116), oklch(0.769 0.188 70.08)); }',
    '.link { color: oklch(0.457 0.24 277.023); background-color: #6366f2ff; }',
  ].join('\n')
  assert.deepEqual(scanSource([{ file: 'theme.css', content: css }], ctx).filter((h) => ['default-palette', 'purple-gradient'].includes(h.rule)), [])
})

test('source colour thresholds: alpha like the DOM side, maxDistance for near colours', () => {
  const rules = (css) => scanSource([{ file: 'a.css', content: css }], ctx).filter((h) => ['default-palette', 'purple-gradient'].includes(h.rule)).map((h) => `${h.rule}:${h.line}`)
  assert.deepEqual(rules([
    '.tint { background: rgba(99, 102, 241, 0.08); }',
    '.tint2 { background-color: oklch(0.585 0.233 277.117 / 8%); }',
    '.wash { background: linear-gradient(90deg, oklch(58.5% 0.233 277.117 / 0.05), oklch(55.8% 0.288 302.321 / 0.05)); }',
  ].join('\n')), [])
  assert.deepEqual(rules([
    '.solid { background: rgba(99, 102, 241, 0.9); }',
    '.grad { background: linear-gradient(90deg, oklch(58.5% 0.233 277.117 / 0.6), oklch(55.8% 0.288 302.321 / 0.6)); }',
    '.near { --brand: #6467f0; }',
    '.far { --brand: #6669f4; }',
  ].join('\n')).sort(), ['default-palette:1', 'default-palette:3', 'purple-gradient:2'])
})

test('Polish cliché stems: inflected forms match, negations and literal tailoring do not', () => {
  const patterns = opts.rules.find((r) => r.id === 'cliche-copy').params.patterns.map((p) => new RegExp(p, 'iu'))
  const hit = (t) => patterns.some((re) => re.test(t))
  for (const t of ['Najwyższa jakość', 'meble najwyższej jakości', 'Indywidualnego podejścia', 'Kompleksową obsługę', 'rozwiązania szyte na miarę', 'Szeroki wachlarz usług', 'spełnimy nawet najbardziej wygórowane oczekiwania', 'bezkonkurencyjne ceny']) assert.ok(hit(t), t)
  for (const t of ['nieprofesjonalną obsługę', 'niespełnione oczekiwania', 'zeszyt na miarę', 'Garnitur szyty na miarę w 3 tygodnie', 'Zasłony szyte na miarę', 'z niezaufanym partnerem']) assert.ok(!hit(t), t)
})

test('@font-face aliases: embedded font, local file, font file name; nothing read outside the scanned entry', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'slop-alias-'))
  mkdirSync(path.join(dir, 'site/fonts'), { recursive: true })
  // Neutral file names, so the local hit can only come from the name table.
  copyFileSync(fixture('fonts/manrope-vietnamese.woff2'), path.join(dir, 'site/fonts/brand.woff2'))
  copyFileSync(fixture('fonts/manrope-vietnamese.woff2'), path.join(dir, 'outside.woff2'))
  const ttf = readFileSync(fixture('fonts/dm-serif-display-latin-ext.ttf')).toString('base64')
  writeFileSync(path.join(dir, 'site/theme.css'), [
    '/* @font-face { font-family: Ghost; src: url(fonts/brand.woff2) } */',
    '@font-face {', '  font-family: "Brand";', '  src: url("fonts/brand.woff2") format("woff2");', '}',
    `@font-face { font-family: Quiet; src: url(data:font/ttf;base64,${ttf}) format("truetype"); }`,
    '@font-face { font-family: "Serif Body"; src: url(/static/cormorant-garamond-latin-400-normal.woff2) format("woff2"); }',
    '@font-face { font-family: Escape; src: url(../outside.woff2); }',
    '@font-face { font-family: "Inter"; src: url(fonts/brand.woff2); }',
    '@font-face { font-family: Broken; src: url(data:font/woff2;base64,d09GMgABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA); }',
    'body { font-family: Brand, serif; }',
  ].join('\n'))
  const { hits, files } = await runSource([path.join(dir, 'site')], { ...ctx, root: dir })
  assert.equal(files, 1)
  assert.deepEqual(hits.filter((h) => /-font$/.test(h.rule)).map((h) => `${h.rule} ${h.file}:${h.line} ${h.actual}`).sort(), [
    'banned-font site/theme.css:9 font-family: "Inter" → "Inter"',
    'grey-font site/theme.css:6 @font-face Quiet → DM Serif Display (from embedded font name table)',
    'template-font site/theme.css:2 @font-face Brand → Manrope (from name table of brand.woff2)',
    'template-font site/theme.css:7 @font-face Serif Body → Cormorant Garamond (from font file name cormorant-garamond-latin-400-normal.woff2)',
  ])
})

test('single-file export over 2 MB: data: payloads do not count, line numbers stay right, raw cap holds', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'slop-export-'))
  const img = 'QUJD'.repeat(400_000)
  writeFileSync(path.join(dir, 'export.html'), [
    '<!doctype html><html><head><style>',
    `.hero { background: url(data:image/webp;base64,${img}); }`,
    `.logo { background: url("data:image/png;base64,${img.slice(0, 700_000)}`,
    `${img.slice(0, 700_000)}"); }`,
    'body { font-family: "Space Grotesk", sans-serif; }',
    '</style></head><body></body></html>',
  ].join('\n'))
  const { hits, files, skipped } = await runSource([path.join(dir, 'export.html')], { ...ctx, root: dir })
  assert.deepEqual({ files, skipped }, { files: 1, skipped: 0 })
  assert.deepEqual(hits.filter((h) => h.rule === 'banned-font').map((h) => h.line), [5])
  assert.equal(stripDataUrls('a\nurl(data:image/png;base64,' + 'A'.repeat(70) + '\n' + 'B'.repeat(70) + ')\nb').split('\n').length, 4)
  // Text that is big without data: URLs is still skipped, and so is anything over the raw cap.
  writeFileSync(path.join(dir, 'big.css'), `.a { color: red; }\n`.repeat(Math.ceil(LIMITS.bytes / 18) + 10))
  writeFileSync(path.join(dir, 'huge.html'), `<img src="data:image/png;base64,${'A'.repeat(LIMITS.rawBytes + 10)}">`)
  const big = await runSource([path.join(dir, 'big.css'), path.join(dir, 'huge.html')], { ...ctx, root: dir })
  assert.deepEqual({ files: big.files, skipped: big.skipped }, { files: 0, skipped: 2 })
})

test('@font-face aliases: a readable name table is final; sibling families are not guessed as listed', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'slop-alias-guard-'))
  mkdirSync(path.join(dir, 'site/fonts'), { recursive: true })
  // Lilita One (not listed) stored under Inter's file names.
  copyFileSync(fixture('fonts/lilita-one-latin-ext.woff'), path.join(dir, 'site/fonts/inter.woff'))
  writeFileSync(path.join(dir, 'site/theme.css'), [
    '@font-face { font-family: Code; src: url(fonts/RobotoMono-Regular.woff) format("woff"), url(fonts/RobotoMono-Regular.ttf) format("truetype"); }',
    '@font-face { font-family: Code2; src: url(/fonts/RobotoMono-Regular.woff2) format("woff2"); }',
    '@font-face { font-family: Code3; src: url(https://cdn.jsdelivr.net/npm/@fontsource/roboto-mono@5/files/roboto-mono-latin-400-normal.woff2); }',
    '@font-face { font-family: Body; src: url(fonts/inter.woff) format("woff"), url(fonts/inter.ttf) format("truetype"); }',
    '@font-face { font-family: Body2; src: url(fonts/inter.ttf) format("truetype"), url(fonts/inter.woff) format("woff"); }',
    '@font-face { font-family: Var; src: url(fonts/Inter.var.woff2); }',
    '@font-face { font-family: Helper; src: url(fonts/inter-v13-latin-regular.woff2); }',
    '@font-face { font-family: Hashed; src: url(/_astro/space-grotesk-latin-wght-normal-BhU9QXUp.woff2); }',
  ].join('\n'))
  const { hits } = await runSource([path.join(dir, 'site')], { ...ctx, root: dir })
  assert.deepEqual(hits.filter((h) => /-font$/.test(h.rule)).map((h) => `${h.rule}:${h.line} ${h.actual}`), [
    'banned-font:6 @font-face Var → Inter (from font file name Inter.var.woff2)',
    'banned-font:7 @font-face Helper → Inter (from font file name inter-v13-latin-regular.woff2)',
    'banned-font:8 @font-face Hashed → Space Grotesk (from font file name space-grotesk-latin-wght-normal-BhU9QXUp.woff2)',
  ])
})

test('crafted input stays fast and never stops the scan: 16 MB payload, data: header floods, unclosed comments, huge @font-face', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'slop-crafted-'))
  writeFileSync(path.join(dir, 'export.html'), `<style>.a { background: url(data:image/png;base64,${'QUJD'.repeat(4_000_000)}); }\nbody { font-family: Inter; }</style>`)
  writeFileSync(path.join(dir, 'flood.css'), `${'data:a/b;k='.repeat(80_000)}\n.b { font-family: Poppins; }`)
  writeFileSync(path.join(dir, 'comments.css'), `${'/*x'.repeat(150_000)}\n.c { font-family: Lato; }`)
  writeFileSync(path.join(dir, 'face.css'), `@font-face { font-family: X; ${'url("'.repeat(20_000)}${'A'.repeat(70_000)} }\n.d { font-family: Roboto; }`)
  const started = Date.now()
  const { hits, files, skipped } = await runSource([dir], { ...ctx, root: dir })
  assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started} ms`)
  assert.deepEqual({ files, skipped }, { files: 4, skipped: 0 })
  // Unclosed comments are left as text (as before), so all four declarations are read.
  assert.deepEqual(hits.filter((h) => ['banned-font', 'template-font'].includes(h.rule)).map((h) => `${h.file}:${h.line}`).sort(), ['comments.css:2', 'export.html:2', 'face.css:2', 'flood.css:2'])
})

test('scripts are not read past 2 MB raw; HTML and CSS are, up to 20 MB', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'slop-raw-'))
  const payload = `data:image/png;base64,${'A'.repeat(3_000_000)}`
  writeFileSync(path.join(dir, 'bundle.js'), `const img = "${payload}"\nconst f = { fontFamily: 'Inter' }`)
  writeFileSync(path.join(dir, 'page.css'), `.a { background: url(${payload}) }\n.b { font-family: Inter }`)
  const { files, skipped } = await runSource([dir], { ...ctx, root: dir })
  assert.deepEqual({ files, skipped }, { files: 1, skipped: 1 })
})

test('blankComments and fontFaces: comments blanked with lines kept, data: payloads restored for src', () => {
  assert.equal(blankComments('a /* x\ny */ b <!-- c\n--> d /* open'), 'a     \n     b       \n    d /* open')
  const css = `/* @font-face { font-family: Ghost; src: url(a.woff) } */\n@font-face {\n  font-family: "A";\n  src: url("data:font/woff2;base64,${'B'.repeat(80)}") format("woff2"), url('b.woff') format("woff"), url(c.ttf);\n}`
  const faces = fontFaces(blankComments(css))
  assert.deepEqual(faces, [{ family: 'A', src: [`data:font/woff2;base64,${'B'.repeat(80)}`, 'b.woff', 'c.ttf'], line: 2 }])
})
