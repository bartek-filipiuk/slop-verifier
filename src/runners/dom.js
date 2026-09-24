/**
 * DOM runner: renders pages in Playwright Chromium and runs src/browser/collect.js per viewport.
 * Playwright is an optional peer dependency; source-only scans never load it.
 */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { collect } from '../browser/collect.js'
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
 * exceptions / data-slop-ignore per font rule.
 * @param {any[]} fonts
 * @param {ReturnType<import('../fonts.js').createMatcher>} matcher
 * @param {Set<string>} enabled
 * @param {Array<{ rule: string }>} exceptions config exceptions (index = position)
 */
export function fontHits(fonts, matcher, enabled, exceptions = []) {
  const hits = [], ignored = []
  const covers = (attr, rule) => { const list = String(attr ?? '').split(',').map((x) => x.trim()).filter(Boolean); return !list.length || list.includes(rule) || list.includes('all') }
  for (const f of fonts) {
    const cls = matcher.classify(f.family)
    let rule = null
    if (cls === 'banned') rule = 'banned-font'
    else if (cls === 'grey') rule = 'grey-font'
    else if (cls === 'system') rule = f.heading || f.inMain ? 'system-font-only' : null
    else if (!f.loaded) rule = 'font-not-loaded'
    if (!rule || !enabled.has(rule)) continue
    const actual = rule === 'font-not-loaded'
      ? `"${f.family}" is declared first but not available in document.fonts`
      : `font-family starts with "${f.family}" (${f.elements} text element${f.elements === 1 ? '' : 's'})`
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
  const fontRules = ['banned-font', 'grey-font', 'system-font-only', 'font-not-loaded'].filter((r) => enabled.has(r))
  if (!domRules.length) return { groups: [], pages: [], errors: [] }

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
  const groups = [], errors = []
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
          try {
            if (target.kind === 'stdin') await page.setContent(target.html ?? '', { waitUntil: 'load', timeout })
            else {
              const response = await page.goto(href, { waitUntil: 'load', timeout })
              if (target.kind === 'url' && (!response || response.status() >= 400)) throw new Error(`HTTP ${response?.status()} for ${href}`)
            }
            await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]))
            const raw = await page.evaluate(collect, { ...baseArgs, exceptions: pageExceptions(href) })
            const f = fontHits(raw.fonts, matcher, new Set(fontRules), exceptions)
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
  return { groups, pages, errors }
}
