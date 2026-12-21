/**
 * DOM runner: renders pages in Playwright Chromium and runs src/browser/collect.js per viewport.
 * Playwright is an optional peer dependency; source-only scans never load it.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { collect } from '../browser/collect.js'
import { aliasEvidence, FONT_LIMITS, fontBudget, insideRoots, resolveAliases } from '../fontfiles.js'
import { FONT_RULE } from '../fonts.js'
import { blankComments, fontFaces, LIMITS } from './source.js'
import { createHostGuard, parseTargetUrl } from '../net.js'

export const VIEWPORTS = {
  desktop: { name: 'desktop', width: 1440, height: 900, colorScheme: 'light' },
  mobile: { name: 'mobile', width: 390, height: 844, colorScheme: 'light', isMobile: true },
  'desktop-dark': { name: 'desktop-dark', width: 1440, height: 900, colorScheme: 'dark' },
}

export async function loadPlaywright() {
  try {
    return await import('playwright')
  } catch {
    throw Object.assign(new Error('Rendering needs Playwright: npm i -D playwright && npx playwright install chromium (source scans work without it)'), { code: 'SLOP_INVALID' })
  }
}

/**
 * Classifies in-page font usage with the banlist matcher (Node side) and resolves config
 * exceptions / data-slop-ignore per font rule. List and system faces count only when the page leans
 * on them: used in an h1, or in at least `minShare` of the text elements or `minHeadingShare` of the
 * headings. One cookie-banner button in Roboto says nothing about the design.
 * @param {any[]} fonts
 * @param {ReturnType<import('../fonts.js').createMatcher>} matcher
 * @param {Map<string, Record<string, any>>} enabled font rule id → params
 * @param {Array<{ rule: string }>} exceptions config exceptions (index = position)
 * @param {Map<string, { alias: string, real: string, via: string, cls: 'banned' | 'template' | 'grey' }>} [aliases]
 *   @font-face aliases resolved to listed families (src/fontfiles.js), keyed by matcher.canon(alias)
 */
export function fontHits(fonts, matcher, enabled, exceptions = [], aliases = new Map()) {
  const hits = [], ignored = []
  const covers = (attr, rule) => { const list = String(attr ?? '').split(',').map((x) => x.trim()).filter(Boolean); return !list.length || list.includes(rule) || list.includes('all') }
  const faces = fonts.map((f) => {
    const own = matcher.classify(f.family)
    const alias = own ? null : aliases.get(matcher.canon(f.family))
    // One family can hide behind several names (a text cut and a display cut), so usage is summed.
    return { f, alias, cls: own ?? alias?.cls ?? null, real: matcher.canon(alias?.real ?? f.family) }
  })
  const sum = (list, key) => list.reduce((n, x) => n + (x.f[key] ?? 0), 0)
  const texts = sum(faces, 'elements'), headings = sum(faces, 'headings')
  const prominent = (real, { minShare = 0.1, minHeadingShare = 0.25 } = {}) => {
    const same = faces.filter((x) => x.real === real)
    return same.some((x) => x.f.h1) || sum(same, 'elements') >= texts * minShare || (headings > 0 && sum(same, 'headings') >= headings * minHeadingShare)
  }
  for (const { f, alias, cls, real } of faces) {
    let rule = FONT_RULE[cls] ?? null
    if (cls === 'system') rule = f.heading || f.inMain ? 'system-font-only' : null
    else if (!cls && !f.loaded) rule = 'font-not-loaded'
    if (!rule || !enabled.has(rule)) continue
    if (rule !== 'font-not-loaded' && !prominent(real, enabled.get(rule))) continue
    const actual = rule === 'font-not-loaded'
      ? `"${f.family}" is declared first but not available in document.fonts`
      : `font-family starts with "${f.family}" (${f.elements} text element${f.elements === 1 ? '' : 's'})${alias ? `; ${aliasEvidence(alias)}` : ''}`
    let open = null
    for (const v of f.variants) {
      const ex = v.ex.find((i) => exceptions[i]?.rule === rule)
      if (ex !== undefined) ignored.push({ rule, selector: v.selector, exception: ex, actual })
      else if (v.attr !== null && covers(v.attr, rule)) ignored.push({ rule, selector: v.selector, holder: v.holder, actual })
      else open ??= v
    }
    if (open) hits.push({ rule, selector: open.selector, box: open.box, actual })
  }
  return { hits, ignored }
}

/** "/oferta" matches "/oferta" and "/oferta/"; a trailing "*" matches a prefix. */
export const pathMatches = (pathname, pattern) => pattern.endsWith('*') ? pathname.startsWith(pattern.slice(0, -1)) : pathname.replace(/\/$/, '') === pattern.replace(/\/$/, '')

const realRoot = (dir) => { try { return realpathSync(dir) } catch { return dir } }

/**
 * @font-face rules of local stylesheets the page could not read through CSSOM (a file:// page treats
 * its linked sheets as cross-origin). Only files inside `roots`; src URLs resolved against the sheet.
 * @param {string[]} hrefs
 * @param {string[]} roots
 */
export function localSheetFaces(hrefs, roots) {
  const faces = []
  for (const href of hrefs) {
    if (!/^file:/i.test(href)) continue
    let file
    try { file = insideRoots(fileURLToPath(href.replace(/[?#].*$/, '')), roots, LIMITS.rawBytes) } catch { file = null }
    if (!file) continue
    let text
    try { text = blankComments(readFileSync(file, 'utf8')) } catch { continue }
    for (const f of fontFaces(text)) {
      const src = f.src.flatMap((u) => { try { return [/^data:/i.test(u) ? u : new URL(u, href).href] } catch { return [] } })
      faces.push({ family: f.family, src })
    }
  }
  return faces
}

const FONT_WAIT_MS = 5000
const SETTLE_MS = 4000
/** Below this much visible text the page is probably not the page that was asked for. */
const THIN_TEXT = 500

/**
 * Waits until the text on the page stops changing: at most 1.5 s on a page that has content, up to
 * SETTLE_MS while a scripted page is still nearly empty (client-side rendering after `load`).
 * Returns what a person would see there: amount of text, media, and whether it reads like a block
 * or bot-check screen.
 * @param {import('playwright').Page} page
 */
async function settle(page) {
  const read = () => page.evaluate(() => ({
    text: `${document.title} ${document.body?.innerText ?? ''}`.trim(), chars: (document.body?.innerText ?? '').trim().length,
    media: !!document.querySelector('img, svg, canvas, video, iframe, picture'), scripted: document.scripts.length > 0,
  }))
  // A script redirect destroys the page context mid-read: wait for the next page and read that one.
  const probe = () => read().catch(async () => { await page.waitForLoadState('load'); return read() })
  const start = Date.now()
  let last = await probe(), same = 0
  while (last.scripted) {
    const spent = Date.now() - start, thin = last.chars < THIN_TEXT
    if (spent >= (thin ? SETTLE_MS : 1500) || (!thin && same >= 2)) break
    await page.waitForTimeout(250)
    const now = await probe()
    same = now.chars === last.chars ? same + 1 : 0
    last = now
  }
  return { chars: last.chars, media: last.media, blocked: last.chars < 1000 && BLOCK_SCREEN.test(last.text) }
}
const BLOCK_SCREEN = /\baccess (to .{1,60} )?(has been |is |was )?(denied|blocked)|verify(ing)? (that )?you are (a )?human|performing security verification|checking your browser|just a moment\.\.\.|\brequest (has been |was )?blocked|enable javascript and cookies to continue/i

const slug = (s) => s.replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 80) || 'page'

/**
 * @param {{ target: { kind: 'url' | 'file' | 'stdin', value: string, html?: string }, pages?: string[], viewports: string[],
 *   rules: import('../ruleset.js').EffectiveRule[], matcher: any, ignoreSelectors?: string[], allowPrivate?: boolean,
 *   exceptions?: Array<{ rule: string, selector?: string, page?: string, reason: string }>,
 *   timeout?: number, screenshotDir?: string | null, version: string }} opts
 */
export async function runDom(opts) {
  const { target, viewports, rules, matcher, ignoreSelectors = [], exceptions = [], allowPrivate = false, timeout = 45000, screenshotDir = null, version } = opts
  const domRules = rules.filter((r) => r.enabled && r.kind.includes('dom'))
  const enabled = new Set(domRules.map((r) => r.id))
  const baseArgs = { rules: Object.fromEntries(domRules.map((r) => [r.id, r.params])), max: 400, ignoreSelectors }
  // Selector exceptions are matched in the page (el.closest), optionally limited to one page path.
  const pageExceptions = (href) => exceptions
    .map((e, index) => ({ ...e, index }))
    .filter((e) => e.selector && (!e.page || href === 'stdin:' || pathMatches(new URL(href).pathname, e.page)))
    .map(({ index, rule, selector }) => ({ index, rule, selector }))
  const fontRules = new Map(domRules.filter((r) => [...Object.values(FONT_RULE), 'system-font-only', 'font-not-loaded'].includes(r.id)).map((r) => [r.id, r.params]))
  if (!domRules.length) return { groups: [], pages: [], errors: [], warnings: [] }

  let base = null
  const pages = []
  if (target.kind === 'url') {
    base = parseTargetUrl(target.value)
    for (const p of opts.pages?.length ? opts.pages : ['/']) {
      // "/" means the target URL itself; other paths resolve against it ("kontakt/", "/oferta").
      const u = new URL(p, base)
      if (u.origin !== base.origin) throw Object.assign(new Error(`Page ${p} is on another origin than ${base.origin}`), { code: 'SLOP_INVALID' })
      pages.push(p === '/' ? base.href : u.href)
    }
  } else if (target.kind === 'file') pages.push(pathToFileURL(path.resolve(target.value)).href)
  else pages.push('stdin:')

  const allowLocalhost = base?.hostname === 'localhost'
  const guard = createHostGuard({ allowPrivate, allowLocalhost })
  if (base && !(await guard(base.hostname))) {
    throw Object.assign(new Error(`${base.hostname} resolves to a private, loopback or unresolvable address; pass --allow-private to scan it`), { code: 'SLOP_INVALID' })
  }

  const { chromium } = await loadPlaywright()
  const browser = await chromium.launch({ headless: true })
  const groups = [], errors = [], warnings = new Map()
  const aliasCache = new Map()
  const budget = fontBudget()
  const userAgent = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version()} Safari/537.36 slop-verifier/${version}`
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true })
  try {
    for (const name of viewports) {
      const vp = VIEWPORTS[name]
      if (!vp) throw Object.assign(new Error(`Unknown viewport "${name}" (use ${Object.keys(VIEWPORTS).join(', ')})`), { code: 'SLOP_INVALID' })
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile: !!vp.isMobile, hasTouch: !!vp.isMobile,
        colorScheme: vp.colorScheme, reducedMotion: 'reduce', locale: 'pl-PL', serviceWorkers: 'block', userAgent,
      })
      await context.route('**/*', async (route) => {
        const u = new URL(route.request().url())
        if (!/^https?:$/.test(u.protocol)) return route.continue()
        if (await guard(u.hostname)) return route.continue()
        return route.abort('blockedbyclient')
      })
      try {
        for (const href of pages) {
          const page = await context.newPage()
          // Font files the page loads over the network, kept for the @font-face alias check; only on
          // the first viewport of each page, at most 40, only with a declared size under the cap
          // (checked again on the body; a chunked response without one is left to the URL guess),
          // and never waited for longer than FONT_WAIT_MS.
          const firstVisit = !aliasCache.has(href)
          const fontBodies = new Map(), pending = []
          if (firstVisit) {
            page.on('response', (res) => {
              const declared = Number(res.headers()['content-length'])
              if (res.request().resourceType() !== 'font' || pending.length >= 40 || !(declared > 0 && declared <= FONT_LIMITS.fontBytes)) return
              pending.push(res.body().then((b) => { if (b.length <= declared) fontBodies.set(res.url(), b) }, () => {}))
            })
          }
          try {
            if (target.kind === 'stdin') await page.setContent(target.html ?? '', { waitUntil: 'load', timeout })
            else {
              const response = await page.goto(href, { waitUntil: 'load', timeout })
              if (target.kind === 'url' && (!response || response.status() >= 400)) throw new Error(`HTTP ${response?.status()} for ${href}`)
            }
            await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]))
            // An empty or blocked page has nothing to judge: that is a failed render, not "no rule fired".
            const seen = await settle(page)
            if (target.kind === 'url' && seen.blocked) throw new Error('the server answered with a block or bot-check screen, not the page')
            if (!seen.chars && !seen.media) throw new Error('the page rendered empty')
            if (seen.chars < THIN_TEXT && !warnings.has(href)) warnings.set(href, `${target.kind === 'stdin' ? 'stdin' : href}: only ${seen.chars} characters of visible text. Check that the real page rendered (not a maintenance, consent or login screen) before reading "no rule fired" as a result.`)
            const raw = await page.evaluate(collect, { ...baseArgs, exceptions: pageExceptions(href), faces: firstVisit })
            if (firstVisit) {
              let timer
              await Promise.race([Promise.all(pending), new Promise((resolve) => { timer = setTimeout(resolve, FONT_WAIT_MS) })])
              clearTimeout(timer)
              const baseDir = target.kind === 'file' ? path.dirname(path.resolve(target.value)) : undefined
              const roots = baseDir ? [realRoot(baseDir)] : []
              const faces = [...(raw.faces ?? []), ...localSheetFaces(raw.unreadSheets ?? [], roots)]
              aliasCache.set(href, resolveAliases(faces, matcher, { bodies: new Map(fontBodies), baseDir, roots, budget }))
            }
            const f = fontHits(raw.fonts, matcher, fontRules, exceptions, aliasCache.get(href))
            let screenshot
            if (screenshotDir) {
              screenshot = path.join(screenshotDir, `${slug(target.kind === 'stdin' ? 'stdin' : href)}-${vp.name}.jpg`)
              await page.screenshot({ path: screenshot, type: 'jpeg', quality: 70 })
            }
            groups.push({ url: target.kind === 'stdin' ? 'stdin:' : page.url(), viewport: `${vp.name} ${vp.width}x${vp.height}`, hits: [...f.hits, ...raw.hits], ignored: [...f.ignored, ...raw.ignored], screenshot })
          } catch (error) {
            errors.push(`${href} @ ${vp.name}: ${error.message.split('\n')[0]}`)
          } finally { await page.close() }
        }
      } finally { await context.close() }
    }
  } finally { await browser.close() }
  return { groups, pages, errors, warnings: [...warnings.values()] }
}
