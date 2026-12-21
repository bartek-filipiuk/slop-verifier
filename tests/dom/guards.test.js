// False alarms found by scanning established, human-designed sites (docs/false-positives.md, 2026-12),
// each next to the true positive it must not hide.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { verify } from '../../src/index.js'
import { browserSkip, ROOT, runCliAsync } from '../helpers.js'

const skip = await browserSkip()
const page = (body, css = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nowak locksmith</title><style>body { margin: 0; font-family: Georgia, serif; } ${css}</style></head><body>${body}</body></html>`
const filler = Array.from({ length: 12 }, (_, i) => `<p>Key number ${i} is cut while you wait.</p>`).join('')
const scan = async (body, css, extra = {}) => (await verify({ target: '-', html: page(body, css), cwd: ROOT, configPath: false, viewports: ['desktop'], ...extra })).report
const fired = (report) => report.findings.map((f) => f.rule)
const opts = { skip, timeout: 120000 }

/** Serves one HTML document on localhost while `run` executes. */
async function serve(html, run) {
  const server = createServer((_, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html) })
  await new Promise((resolve) => server.listen(0, 'localhost', () => resolve(undefined)))
  try { return await run(`http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/`) } finally { server.close() }
}

test('fonts: a widget button is not the page typeface; body text, an h1 accent and split cuts are', opts, async () => {
  const main = `<main><h1>Keys cut in Wola</h1>${filler}</main>`
  assert.deepEqual(fired(await scan(`${main}<button style="font-family: Inter">Accept</button><button style="font-family: Arial">Search</button>`)), [])
  assert.deepEqual(fired(await scan(main, 'p { font-family: Inter }')), ['banned-font'])
  assert.ok(fired(await scan(`<main><h1>Keys cut <em style="font-family: 'Instrument Serif'">today</em> in Wola</h1>${filler}</main>`)).includes('banned-font'))
  // 1 of 13 texts each is under the share, together they are not.
  const split = main.replace('<p>Key number 0', '<p style="font-family: Inter">Key number 0').replace('<p>Key number 1 ', '<p style="font-family: InterVariable">Key number 1 ')
  assert.deepEqual(fired(await scan(split)), ['banned-font'])
})

test('fonts: template staples are P2 and do not block; strict still blocks them', opts, async () => {
  const body = `<main><h1>Keys cut in Wola</h1>${filler}</main>`
  const report = await scan(body, 'h1 { font-family: Montserrat }')
  assert.deepEqual(report.findings.map((f) => `${f.severity} ${f.rule}`), ['P2 template-font'])
  assert.equal(report.summary.exitCode, 0)
  assert.equal((await scan(body, 'h1 { font-family: Montserrat }', { preset: 'strict' })).summary.exitCode, 2)
})

test('purple-gradient: pure and navy blue are not purple, indigo to violet is', opts, async () => {
  const grad = (a, b) => scan('<main><h1>Keys cut in Wola</h1><div class="g"></div></main>', `.g { height: 200px; background: linear-gradient(${a}, ${b}) }`)
  for (const [a, b] of [['#0000c8', '#0000ff'], ['#0e00a3', '#0800a3'], ['#1e40af', '#2563eb']]) assert.deepEqual(fired(await grad(a, b)), [], `${a} ${b}`)
  for (const [a, b] of [['#6366f1', '#8b5cf6'], ['#4f46e5', '#9333ea'], ['#a855f7', '#d946ef']]) assert.deepEqual(fired(await grad(a, b)), ['purple-gradient'], `${a} ${b}`)
})

test('cliche-copy: "welcome to", "unlock the" and "your journey" need a second phrase', opts, async () => {
  for (const h of ['Welcome to MoMA', 'The details that could unlock the mystery', 'Plan your journey']) assert.deepEqual(fired(await scan(`<main><h1>${h}</h1></main>`)), [], h)
  assert.deepEqual(fired(await scan('<main><h1>Transform your business</h1></main>')), ['cliche-copy'])
  assert.deepEqual(fired(await scan('<main><h1>Welcome to Acme</h1><h2>Start your journey</h2></main>')), ['cliche-copy'])
})

test('glassmorphism: a blurred round button is not a panel', opts, async () => {
  const glass = (w, h) => scan('<main><h1>Keys cut in Wola</h1><a class="g" href="/x">x</a></main>', `.g { display: block; width: ${w}px; height: ${h}px; backdrop-filter: blur(8px); background: rgba(0, 0, 0, .3) }`)
  assert.deepEqual(fired(await glass(48, 48)), [])
  assert.deepEqual(fired(await glass(400, 160)), ['glassmorphism'])
})

test('accent-word: a comment count in another face is data, a word is an accent', opts, async () => {
  const h2 = (x) => scan(`<main><h1>Keys cut in Wola</h1><h2>How to pick a good lock <span style="font-family: Verdana">${x}</span></h2></main>`)
  assert.deepEqual(fired(await h2('12')), [])
  assert.deepEqual(fired(await h2('fast')), ['accent-word'])
})

test('eyebrow-pill: a row of filter pills is navigation, a single badge is an eyebrow', opts, async () => {
  const css = '.p { display: inline-block; padding: 8px 20px; border: 1px solid; border-radius: 99px }'
  assert.deepEqual(fired(await scan('<main><div><a class="p" href="/a">Keys</a> <a class="p" href="/b">Locks</a> <a class="p" href="/c">Safes</a></div><h1>What we repair</h1></main>', css)), [])
  assert.deepEqual(fired(await scan('<main><span class="p">Now in beta</span><h1>What we repair</h1></main>', css)), ['eyebrow-pill'])
})

test('section-label: labels above every section fire, one label or news categories do not', opts, async () => {
  const css = '.l { font-size: 12px; letter-spacing: .1em; text-transform: uppercase; margin: 0 } h2 { font-size: 32px; margin: 4px 0 } .c { text-align: center } .c .l { display: inline-block }'
  const section = (i, label = true) => `<section>${label ? `<p class="l">0${i} / Part</p>` : ''}<h2>Section number ${i}</h2><p>Text.</p></section>`
  const report = await scan(`<main><h1>Keys cut in Wola</h1>${[1, 2, 3, 4].map((i) => section(i)).join('')}</main>`, css)
  assert.deepEqual(fired(report), ['section-label'])
  assert.match(report.findings[0].evidence[0].actual, /"01 \/ PART" above "Section number 1" \(4\/5 section headings/)
  assert.deepEqual(fired(await scan(`<main class="c"><h1>Keys cut in Wola</h1>${[1, 2, 3].map((i) => section(i)).join('')}</main>`, css)), ['section-label'], 'centred')
  assert.deepEqual(fired(await scan(`<main><h1>Keys cut in Wola</h1>${[1, 2, 3, 4].map((i) => section(i, i === 1)).join('')}</main>`, css)), [])
  assert.deepEqual(fired(await scan(`<main><h1>News</h1>${[1, 2, 3, 4].map((i) => `<article>${section(i)}</article>`).join('')}</main>`, css)), [])
})

test('a page that renders late is scanned after it renders', opts, async () => {
  const html = '<!doctype html><title>App</title><div id="r"></div><script>setTimeout(() => { r.innerHTML = \'<h1 style="font-family: Inter">Transform your business</h1>\' }, 1500)</script>'
  const { report } = await verify({ target: '-', html, cwd: ROOT, configPath: false, viewports: ['desktop'] })
  assert.deepEqual(fired(report), ['banned-font', 'cliche-copy'])
})

test('a script redirect is followed and the final page is scanned', opts, async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(req.url === '/final' ? page('<main><h1>Final page</h1></main>', 'h1 { font-family: Inter }') : page('<p>Moving</p><script>setTimeout(() => { location.href = "/final" }, 600)</script>'))
  })
  await new Promise((resolve) => server.listen(0, 'localhost', () => resolve(undefined)))
  try {
    const { report } = await verify({ target: `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/`, cwd: ROOT, configPath: false, viewports: ['desktop'] })
    assert.equal(report.errors, undefined)
    assert.deepEqual(fired(report), ['banned-font'])
  } finally { server.close() }
})

test('an empty page and a block screen exit 1, a thin page is scanned with a warning', opts, async () => {
  const empty = await serve('<!doctype html><title>App</title><div id="root"></div>', (url) => runCliAsync([url, '--no-config', '--viewports', 'desktop']))
  assert.equal(empty.code, 1); assert.match(empty.stderr, /rendered empty/)
  const blocked = await serve(page('<h1>Access to the website has been blocked</h1><p>Event ID: 0.8b79</p>'), (url) => runCliAsync([url, '--no-config', '--viewports', 'desktop']))
  assert.equal(blocked.code, 1); assert.match(blocked.stderr, /block or bot-check screen/)
  const thin = await serve(page('<h1>System maintenance</h1><p>We will be back.</p>'), (url) => runCliAsync([url, '--no-config', '--viewports', 'desktop']))
  assert.equal(thin.code, 0); assert.match(thin.stdout, /only \d+ characters of visible text/)
  // An article about the subject is not a block screen.
  const article = await serve(page(`<h1>Why access is denied</h1><p>Access denied errors explained.</p>${filler.repeat(4)}`), (url) => runCliAsync([url, '--no-config', '--viewports', 'desktop']))
  assert.equal(article.code, 0); assert.doesNotMatch(article.stdout, /characters of visible text/)
})
