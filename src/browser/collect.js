/**
 * Runs inside the page via `page.evaluate(collect, args)`. Must stay self-contained: no imports,
 * no closures over module scope. Thresholds come from the ruleset params in `args.rules`.
 *
 * Returns raw hits; font classification (banlist, grey list, system faces) happens in Node so the
 * banlist logic lives in one place (src/fonts.js).
 *
 * @param {{ rules: Record<string, Record<string, any>>, max: number, ignoreSelectors: string[],
 *   exceptions?: Array<{ index: number, rule: string, selector: string }>, faces?: boolean }} args
 */
export function collect(args) {
  const P = args.rules
  const on = (id) => Object.prototype.hasOwnProperty.call(P, id)
  const hits = []
  const ignored = []
  const ignoreSelectors = (args.ignoreSelectors || []).filter((s) => { try { document.querySelector(s); return true } catch { return false } })
  const norm = (s) => String(s || '').toLowerCase().replace(/["']/g, '').replace(/\s+/g, ' ').trim()
  const sel = (el) => {
    const parts = []
    for (let e = el; e && e.nodeType === 1 && e !== document.documentElement && parts.length < 8; e = e.parentElement) {
      if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { parts.unshift('#' + CSS.escape(e.id)); break }
      const tag = e.tagName.toLowerCase(), p = e.parentElement
      const same = p ? [...p.children].filter((c) => c.tagName === e.tagName) : []
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag)
    }
    return parts.join(' > ') || 'html'
  }
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x + scrollX), y: Math.round(r.y + scrollY), width: Math.round(r.width), height: Math.round(r.height) } }
  const skipped = (el) => el && ignoreSelectors.some((s) => el.closest(s))
  const ignoreAttr = (el, rule) => {
    const holder = el && el.closest && el.closest('[data-slop-ignore]')
    if (!holder) return null
    const list = holder.getAttribute('data-slop-ignore').split(',').map((x) => x.trim()).filter(Boolean)
    return !list.length || list.includes(rule) || list.includes('all') ? sel(holder) : null
  }
  const exceptions = (args.exceptions || []).filter((e) => { try { document.querySelector(e.selector); return true } catch { return false } })
  const exceptionFor = (el, rule) => { const e = exceptions.find((x) => x.rule === rule && el && el.closest(x.selector)); return e ? e.index : null }
  // Per-rule cap (the report keeps 40 evidence items per finding anyway), so one noisy rule, such as
  // emoji in a 400-cell comparison table, cannot use up the shared budget and hide the other rules.
  const perRule = new Map()
  const add = (rule, el, actual) => {
    if (skipped(el)) return
    const ex = exceptionFor(el, rule)
    if (ex !== null) { ignored.push({ rule, selector: el ? sel(el) : 'html', exception: ex, actual: String(actual).slice(0, 240) }); return }
    const holder = ignoreAttr(el, rule)
    if (holder) { ignored.push({ rule, selector: el ? sel(el) : 'html', holder, actual: String(actual).slice(0, 240) }); return }
    if ((perRule.get(rule) || 0) >= 40) return
    perRule.set(rule, (perRule.get(rule) || 0) + 1)
    if (hits.length < args.max) hits.push({ rule, selector: el ? sel(el) : 'html', box: el ? box(el) : undefined, actual: String(actual).slice(0, 240) })
  }
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (!el.checkVisibility || el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true }) !== false) }
  const radiusPx = (v, r) => String(v).trim().endsWith('%') ? parseFloat(v) / 100 * Math.min(r.width, r.height) : parseFloat(v) || 0
  const text = (el) => (el.innerText || '').replace(/\s+/g, ' ').trim()
  const directText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
  const alpha = (v) => v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : +v
  // Computed colours keep the author's colour space (Tailwind v4 and shadcn give oklch(), color-mix()
  // gives oklab() or color(srgb ...)), so every colour function is converted to sRGB by painting it on
  // a 1x1 canvas: the browser does the maths and the gamut clipping exactly as it does on screen.
  let paint = null
  try { paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true }) } catch { paint = null }
  const colorCache = new Map()
  const toRgb = (c) => {
    const m = /^rgba?\(([\d.]+),?\s*([\d.]+),?\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\)$/.exec(c)
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: alpha(m[4]) }
    if (!paint) return null
    if (!colorCache.has(c)) {
      // Paint the opaque colour so low alpha does not cost channel precision; alpha comes from the value.
      const a = /^(?!color-mix)([\s\S]*?)\s*\/\s*([\d.]+%?)\s*\)$/i.exec(c)
      let out = null
      try {
        paint.fillStyle = '#010203'
        paint.fillStyle = a ? `${a[1]})` : c
        if (paint.fillStyle !== '#010203') {
          paint.clearRect(0, 0, 1, 1); paint.fillRect(0, 0, 1, 1)
          const d = paint.getImageData(0, 0, 1, 1).data
          out = { r: d[0], g: d[1], b: d[2], a: a ? alpha(a[2]) : Math.round(d[3] / 2.55) / 100 }
        }
      } catch { out = null }
      colorCache.set(c, out)
    }
    return colorCache.get(c)
  }
  /** Colour functions in a computed value, outermost only (a color-mix() is one colour). */
  const colorTokens = (s) => {
    const str = String(s), out = [], re = /\b(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch|color-mix|color)\(/gi
    for (let m; (m = re.exec(str));) {
      let i = m.index + m[0].length - 1
      for (let depth = 0; i < str.length; i++) if (str[i] === '(') depth++; else if (str[i] === ')' && !--depth) break
      out.push(str.slice(m.index, i + 1))
      re.lastIndex = i + 1
    }
    return out
  }
  const rgbList = (s) => colorTokens(s).map(toRgb).filter(Boolean)
  const hsl = ({ r, g, b }) => {
    r /= 255; g /= 255; b /= 255
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
    if (!d) return { h: 0, s: 0, l }
    const s = d / (1 - Math.abs(2 * l - 1))
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    return { h: (h * 60 + 360) % 360, s, l }
  }
  const hexRgb = (hex) => { const h = hex.replace('#', ''); const f = h.length === 3 ? h.replace(/./g, '$&$&') : h; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) }
  // OKLCH hue, same maths as oklchHue() in src/runners/source.js: tells pure blue (264) from indigo (277).
  const oklchHue = ({ r, g, b }) => {
    const [R, G, B] = [r, g, b].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
    return (Math.atan2(0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s) * 180 / Math.PI + 360) % 360
  }
  const saturated = (c) => { const x = hsl(c); return c.a > 0.2 && x.s > 0.5 && x.l > 0.2 && x.l < 0.85 }
  const main = document.querySelector('main')

  const all = [...document.body.querySelectorAll('*')].slice(0, 8000).filter((el) => el instanceof HTMLElement && !/^(SCRIPT|STYLE|NOSCRIPT|META|LINK|TEMPLATE)$/.test(el.tagName) && !el.closest('nextjs-portal') && !skipped(el))
  const fonts = new Map()
  let reveal = 0
  const glows = [], cards = []
  const pg = P['purple-gradient'] || {}
  const violet = (c) => { const x = hsl(c), h = oklchHue(c); return c.a > 0.15 && x.s > (pg.minSaturation ?? 0.35) && x.l > 0.15 && x.l < 0.85 && h >= (pg.hueMin ?? 270) && h <= (pg.hueMax ?? 325) }
  const dp = P['default-palette'] || {}
  const palette = (dp.colors || []).map(hexRgb)
  const inPalette = (c) => palette.some(([r, g, b]) => Math.hypot(c.r - r, c.g - g, c.b - b) <= (dp.maxDistance ?? 0))

  for (const el of all) {
    if (!visible(el)) continue
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (directText(el)) {
      const raw = s.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '')
      const key = norm(raw)
      const heading = /^H[1-3]$/.test(el.tagName)
      let f = fonts.get(key)
      if (!f) { f = { family: raw, heading: false, h1: false, inMain: false, weight: s.fontWeight, elements: 0, headings: 0, variants: {} }; fonts.set(key, f) }
      f.elements++
      if (heading) f.heading = true
      if (el.closest('h1')) f.h1 = true
      if (el.closest('h1,h2,h3')) f.headings++
      if (main && main.contains(el)) f.inMain = true
      // Exceptions and data-slop-ignore are resolved in Node once the family is classified, so keep
      // the first element for every distinct (exceptions, ignore attribute) combination.
      const ex = exceptions.filter((x) => el.closest(x.selector)).map((x) => x.index)
      const holderEl = el.closest('[data-slop-ignore]')
      const attr = holderEl ? holderEl.getAttribute('data-slop-ignore') : null
      const vkey = `${ex.join(',')}|${attr === null ? '-' : attr}`
      if (!f.variants[vkey] && Object.keys(f.variants).length < 12) f.variants[vkey] = { ex, attr, holder: holderEl ? sel(holderEl) : null, selector: sel(el), box: box(el) }
    }
    const bg = s.backgroundImage
    if (bg && bg.includes('gradient')) {
      if (on('purple-gradient')) {
        const stops = rgbList(bg)
        if (stops.filter(violet).length >= (pg.minStops ?? 2)) add('purple-gradient', el, `background-image: ${bg.slice(0, 160)}`)
      }
      const clip = /** @type {any} */ (s).webkitBackgroundClip || s.backgroundClip
      if (on('gradient-text') && clip === 'text' && text(el)) add('gradient-text', el, `background-clip: text; ${bg.slice(0, 120)}`)
    }
    if (on('glassmorphism')) {
      const g = P.glassmorphism
      const bf = s.backdropFilter || /** @type {any} */ (s).webkitBackdropFilter
      if (bf && /blur\(/.test(bf) && r.width >= (g.minWidth ?? 160) && r.height >= (g.minHeight ?? 80) && r.width < innerWidth * (g.maxWidthRatio ?? 0.85) && !el.closest('header, nav, [role=banner], .sticky-cta') && rgbList(s.backgroundColor).some((c) => c.a > 0 && c.a < (g.maxAlpha ?? 0.9))) add('glassmorphism', el, `backdrop-filter: ${bf}; background: ${s.backgroundColor}`)
    }
    if (on('gradient-blob')) {
      const b = P['gradient-blob']
      const blur = /blur\(([\d.]+)px/.exec(s.filter)
      if ((s.position === 'absolute' || s.position === 'fixed') && r.width >= (b.minSize ?? 160) && r.height >= (b.minSize ?? 160) && !text(el) && !el.querySelector('img,video,picture,canvas') && ((blur && +blur[1] >= (b.minBlur ?? 24)) || /radial-gradient/.test(bg)) && radiusPx(s.borderTopLeftRadius, r) >= Math.min(r.width, r.height) * 0.3) add('gradient-blob', el, `${Math.round(r.width)}x${Math.round(r.height)}px; filter: ${s.filter}; ${bg.slice(0, 80)}`)
    }
    const cls = typeof el.className === 'string' ? el.className : ''
    if (el.hasAttribute('data-aos') || el.hasAttribute('data-reveal') || /(^|\s)(fade-?up|fade-?in-?up|reveal|animate-on-scroll|aos-\S+)(\s|$)/i.test(cls)) reveal++
    if (on('neon-glow')) {
      for (const shadow of [s.boxShadow, s.textShadow]) {
        if (!shadow || shadow === 'none') continue
        for (const part of shadow.split(/,(?![^(]*\))/)) {
          const c = rgbList(part)[0], blur = [...colorTokens(part).reduce((p, t) => p.replace(t, ''), part).matchAll(/(-?[\d.]+)px/g)].map((m) => +m[1])[2] || 0
          if (c && saturated(c) && blur >= (P['neon-glow'].minBlur ?? 16)) { glows.push(el); break }
        }
      }
    }
    if (s.boxShadow !== 'none' && r.width >= 120 && r.height >= 80 && !['HTML', 'BODY', 'MAIN', 'HEADER', 'FOOTER', 'NAV'].includes(el.tagName)) cards.push({ el, key: `${s.borderTopLeftRadius}|${s.boxShadow}` })
    if (on('default-palette') && el.matches('a, button, [role=button], h1, h2, h3')) {
      for (const [prop, value] of [['background', s.backgroundColor], ['color', s.color]]) {
        const c = rgbList(value)[0]
        if (c && c.a > 0.5 && inPalette(c)) { add('default-palette', el, `${prop}: ${value}${/^rgba?\(/.test(value) ? '' : ` = rgb(${c.r}, ${c.g}, ${c.b})`}`); break }
      }
    }
  }

  const fontList = []
  for (const f of fonts.values()) {
    const generic = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|math|emoji|fangsong|-apple-system|blinkmacsystemfont)$/i.test(f.family)
    let loaded = true
    try { if (!generic && document.fonts) loaded = document.fonts.check(`${f.weight || 400} 16px "${f.family.replace(/"/g, '')}"`, (P['font-not-loaded'] || {}).sample || 'a') } catch { loaded = true }
    fontList.push({ family: f.family, heading: f.heading, h1: f.h1, inMain: f.inMain, elements: f.elements, headings: f.headings, loaded, variants: Object.values(f.variants) })
  }

  // @font-face rules (family + absolute src URLs), so Node can read the real family from the font
  // file when the declared name is an alias ("Garden" → Cormorant Garamond). Embedded data: URLs are
  // passed whole up to a size budget. Cross-origin sheets (every linked sheet of a file:// page) are
  // unreadable here; their URLs go back to Node, which reads local ones from disk.
  const faces = [], unreadSheets = []
  if (args.faces) {
    let budget = 40e6
    const walkRules = (rules, base, depth) => {
      for (const rule of rules) {
        if (faces.length >= 200) return
        if (rule instanceof CSSFontFaceRule) {
          const family = rule.style.getPropertyValue('font-family').trim().replace(/^["']|["']$/g, '')
          const src = []
          for (const m of rule.style.getPropertyValue('src').matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/g)) {
            let u = m[2]
            if (/^data:/i.test(u)) { if (u.length > Math.min(budget, 14e6)) continue; budget -= u.length } else { try { u = new URL(u, base).href } catch { continue } }
            if (src.length < 8) src.push(u)
          }
          if (family && src.length) faces.push({ family, src })
        } else if (/** @type {any} */ (rule).styleSheet && depth < 4) {
          const sheet = /** @type {any} */ (rule).styleSheet
          try { walkRules(sheet.cssRules, sheet.href || base, depth + 1) } catch { /* cross-origin */ }
        } else if (/** @type {any} */ (rule).cssRules && depth < 8) walkRules(/** @type {any} */ (rule).cssRules, base, depth + 1)
      }
    }
    for (const sheet of document.styleSheets) {
      try { walkRules(sheet.cssRules, sheet.href || document.baseURI, 0) } catch { if (sheet.href && unreadSheets.length < 20) unreadSheets.push(sheet.href) }
    }
  }

  // Emoji_Presentation (or a pictograph forced to emoji with VS16) only: the wider Extended_Pictographic
  // class also covers arrows and stars (↗ ★) that are ordinary typography.
  // ©️ ®️ ™️ are legal marks, not icons, even with VS16.
  const emoji = /^\s*(?![©®™])(\p{Emoji_Presentation}|\p{Extended_Pictographic}️|\p{Regional_Indicator})/u
  const emojiEnd = /(?![©®™])(\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)\s*$/u
  // The first or last piece of content of an element, when that piece is the element's own text node.
  const edgeText = (el, last) => {
    const kids = [...el.childNodes].filter((n) => (n.nodeType === 3 ? n.textContent : n.nodeType === 1 ? /** @type {HTMLElement} */ (n).innerText || '' : '').trim())
    const n = kids[last ? kids.length - 1 : 0]
    return n && n.nodeType === 3 ? n.textContent : ''
  }
  if (on('emoji-icon')) {
    // Any element that owns the emoji: a div logo, a pill, a card icon, a heading or CTA ending in one.
    const maxLen = P['emoji-icon'].maxTextLength ?? 140
    for (const el of all) {
      if (!directText(el) || !visible(el)) continue
      const t = text(el)
      if (t && t.length < maxLen && (emoji.test(edgeText(el)) || (el.matches('h1,h2,h3,h4,a,button,[role=button]') && emojiEnd.test(edgeText(el, true))))) add('emoji-icon', el, `text: ${JSON.stringify(t.slice(0, 60))}`)
    }
  }
  if (on('sparkle-icon')) {
    for (const el of document.body.querySelectorAll('h1,h2,h3,h4,li,button,a,dt,summary,span,p,small,[class*=icon]')) {
      if (!visible(el) || el.closest('nextjs-portal')) continue
      const t = text(el)
      if (/✨|🌟|⭐️?\s*$/u.test(t) && t.length < 80 && ![...el.children].some((c) => text(c) === t)) add('sparkle-icon', el, `text: ${JSON.stringify(t.slice(0, 40))}`)
    }
    for (const el of document.querySelectorAll('svg[class*=sparkle], [data-lucide*=sparkle], .lucide-sparkles, .lucide-sparkle')) if (visible(el)) add('sparkle-icon', el, `class: ${el.getAttribute('class') || el.getAttribute('data-lucide')}`)
  }

  const h1 = [...document.querySelectorAll('h1')].find(visible)
  if (on('cliche-copy')) {
    const c = P['cliche-copy']
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // One entry = one phrase (Polish stems cover the inflected forms), so the body-text threshold
    // counts different phrases, not repetitions of the same one.
    const strong = [...(c.patterns || []), ...(c.extraPhrases || []).map(esc)]
    // Weak phrases ("Welcome to GOV.UK", "Plan your journey") are ordinary words on their own: they
    // count only next to another phrase, and never towards the body-text threshold.
    const phrases = [...strong, ...(c.weakPatterns || [])].map((p) => new RegExp(p, 'iu'))
    const weak = (f) => f.i >= strong.length
    // Matches sorted left to right; the reported phrase runs to the end of its last word (stems are partial).
    const find = (t) => phrases.map((re, i) => ({ i, m: re.exec(t) })).filter((x) => x.m)
      .map(({ i, m }) => ({ i, at: m.index, phrase: m[0] + /^\p{L}*/u.exec(t.slice(m.index + m[0].length))[0] })).sort((a, b) => a.at - b.at)
    const clean = (t) => String(t).replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim()
    // Long texts (title, meta, paragraphs) are quoted as a window around the match.
    const excerpt = (t, at) => JSON.stringify(t.length <= 90 ? t : `${at > 30 ? '…' : ''}${t.slice(Math.max(0, at - 30), at + 60)}${at + 60 < t.length ? '…' : ''}`)
    const targets = [...document.querySelectorAll('h1,h2,h3')].filter(visible).map((el) => ({ el, t: clean(text(el)), where: '' }))
    if (h1) { const lead = h1.parentElement && h1.parentElement.querySelector('p'); if (lead) targets.push({ el: lead, t: clean(text(lead)), where: '' }) }
    const title = document.querySelector('title'), meta = document.querySelector('meta[name=description i]')
    if (title) targets.push({ el: title, t: clean(document.title), where: 'title ' })
    if (meta) targets.push({ el: meta, t: clean(meta.getAttribute('content') || ''), where: 'meta description ' })
    const used = new Set()
    const matches = targets.map((x) => ({ ...x, found: find(x.t) }))
    const alone = new Set(matches.flatMap((x) => x.found.map((f) => f.i))).size < 2
    for (const { el, t, where, found: matched } of matches) {
      const found = alone ? matched.filter((f) => !weak(f)) : matched
      for (const f of found) used.add(f.i)
      if (found.length) add('cliche-copy', el, `"${found[0].phrase}" in ${where}${excerpt(t, found[0].at)}`)
    }
    // Body text: each phrase once, at its first element; phrases already reported above are not repeated.
    // Other people's words do not count: headings (handled above), quotes, citations, review and
    // testimonial blocks, and anything between quotation marks.
    // Review markers match class or id, but never on html/body/main: a "preview-mode" body class
    // must not silence the whole page.
    const reviewMarks = ['review', 'testimonial', 'opini', 'referenc', 'recenz']
      .flatMap((w) => [`[class*=${w} i]`, `[id*=${w} i]`]).map((sel) => `:not(html,body,main)${sel}`).join(',')
    const quoted = `h1,h2,h3,blockquote,q,cite,${reviewMarks},script,style,noscript,template`
    const shown = new Map()
    const ownText = (el) => {
      const parts = [], walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const parent = n.parentElement
        if (!parent || parent.closest(quoted)) continue
        if (!shown.has(parent)) shown.set(parent, visible(parent))
        if (shown.get(parent)) parts.push(n.textContent)
      }
      return clean(parts.join(' ').replace(/„[^„“”"]*[“”"]|“[^“”]*”|"[^"]*"|«[^«»]*»|»[^»«]*«|‚[^‚‘’]*[‘’]/g, ' '))
    }
    const body = new Map()
    for (const el of all) {
      if (!directText(el) || el.closest(quoted) || targets.some((x) => x.el === el) || !visible(el)) continue
      const t = ownText(el)
      for (const f of find(t)) if (!weak(f) && !used.has(f.i) && !body.has(f.i)) body.set(f.i, { el, phrase: f.phrase, t, at: f.at })
    }
    const distinct = used.size + body.size
    if (distinct >= (c.minBodyPhrases ?? 3)) for (const { el, phrase, t, at } of body.values()) add('cliche-copy', el, `"${phrase}" in ${excerpt(t, at)} (${distinct} different stock phrases on the page)`)
  }

  if (on('eyebrow-pill') && h1) {
    const e = P['eyebrow-pill']
    const hr = h1.getBoundingClientRect()
    const isPill = (el, r = el.getBoundingClientRect()) => {
      if (r.height < (e.minHeight ?? 16) || r.height > (e.maxHeight ?? 56) || r.width < 40 || r.width > 600) return false
      const s = getComputedStyle(el)
      return (rgbList(s.backgroundColor).some((c) => c.a > 0.05) || parseFloat(s.borderTopWidth) > 0) && parseFloat(s.borderTopLeftRadius) >= r.height / 2 - 1
    }
    const candidates = [...document.body.querySelectorAll('span,div,p,a,small,strong,em,b,button')]
    // Three or more pills in one row are tabs, filters or a category bar, not a badge.
    const inPillRow = (el, r) => {
      const row = candidates.filter((x) => { const q = x.getBoundingClientRect(); return Math.abs(q.top - r.top) <= 4 && Math.abs(q.height - r.height) <= 4 && isPill(x, q) && visible(x) })
      return row.filter((x) => !row.some((y) => y !== x && y.contains(x))).length >= (e.rowSize ?? 3)
    }
    for (const el of candidates) {
      if (el.tagName === 'BUTTON' || el.contains(h1) || h1.contains(el) || !visible(el)) continue
      // Site chrome above the hero (a phone or e-mail button in the header bar) is not an eyebrow.
      // A header is chrome only outside the H1's own section or article (and never when it holds
      // the H1): <section class="hero"><header><span>New</span></header><h1> is still checked.
      // Contact links are never eyebrows.
      const chrome = el.closest('header, nav, [role=banner]')
      const heroBlock = chrome && chrome.parentElement && chrome.parentElement.closest('section, article')
      const isChrome = chrome && !chrome.contains(h1) && !(chrome.matches('header') && heroBlock && heroBlock.contains(h1))
      if (isChrome || el.closest('a[href^="tel:" i], a[href^="mailto:" i]')) continue
      const r = el.getBoundingClientRect(), t = text(el)
      if (!t || t.split(' ').length > (e.maxWords ?? 6)) continue
      if (r.bottom > hr.top + 2 || hr.top - r.bottom > (e.maxGap ?? 220) || r.right < hr.left || r.left > hr.right) continue
      if (isPill(el, r) && !inPillRow(el, r)) { add('eyebrow-pill', el, `${Math.round(r.width)}x${Math.round(r.height)}px radius ${getComputedStyle(el).borderTopLeftRadius}; ${JSON.stringify(t)}`); break }
    }
  }

  if (on('section-label')) {
    const l = P['section-label']
    // Headings of list items, cards and articles are left out: a category above a news title is
    // information, a label above every page section is a template.
    const heads = [...document.querySelectorAll('h1,h2')].filter((h) => visible(h) && !h.closest('nav, li, a, article') && !skipped(h))
    const labels = heads.length < (l.minCount ?? 3) ? [] : all.filter((el) => {
      if (!directText(el) || el.closest('nav, h1, h2, h3') || !visible(el)) return false
      const t = text(el), s = getComputedStyle(el), size = parseFloat(s.fontSize)
      return t.length <= (l.maxLength ?? 50) && /\p{L}{2}/u.test(t) && (s.textTransform === 'uppercase' || t === t.toUpperCase()) && size <= (l.maxFontSize ?? 16) && (parseFloat(s.letterSpacing) || 0) >= size * (l.minTracking ?? 0.02)
    })
    const found = []
    for (const h of heads) {
      const hr = h.getBoundingClientRect(), size = parseFloat(getComputedStyle(h).fontSize)
      const label = labels.find((el) => {
        const r = el.getBoundingClientRect()
        const aligned = Math.abs(r.left - hr.left) < 40 || Math.abs(r.left + r.width / 2 - hr.left - hr.width / 2) < 40
        return aligned && r.bottom <= hr.top + 4 && hr.top - r.bottom < (l.maxGap ?? 60) && parseFloat(getComputedStyle(el).fontSize) < size * 0.6
      })
      if (label) found.push({ h, label })
    }
    if (found.length >= (l.minCount ?? 3) && found.length / heads.length >= (l.share ?? 0.5)) {
      for (const { h, label } of found) add('section-label', label, `${JSON.stringify(text(label))} above ${JSON.stringify(text(h).slice(0, 60))} (${found.length}/${heads.length} section headings have one)`)
    }
  }

  if (on('accent-word')) {
    const maxWords = P['accent-word'].maxWords ?? 3
    for (const h of document.querySelectorAll('h1,h2')) {
      if (!visible(h)) continue
      const hs = getComputedStyle(h)
      for (const child of h.querySelectorAll('em,i,span,strong,mark')) {
        const cs = getComputedStyle(child), words = text(child).split(' ').filter(Boolean).length
        // A comment count or a price set apart in the heading is data, not an accent word.
        if (!words || !/\p{L}/u.test(text(child)) || words > maxWords || text(h).split(' ').length < words + 2) continue
        if ((cs.fontStyle === 'italic' && hs.fontStyle !== 'italic') || norm(cs.fontFamily.split(',')[0]) !== norm(hs.fontFamily.split(',')[0])) { add('accent-word', child, `"${text(child)}" font-style: ${cs.fontStyle}; family: ${cs.fontFamily.split(',')[0]}`); break }
      }
    }
  }

  if (on('icon-card-grid')) {
    const g = P['icon-card-grid']
    const parents = new Set()
    // An icon is an svg, an image in an icon wrapper, an icon-font glyph (Font Awesome, Bootstrap Icons,
    // Material Icons/Symbols) or an element holding a single emoji. Glyphs are measured by their text.
    const singleEmoji = /^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:\p{Emoji_Modifier}|\uFE0F|\u200D(?:\p{Emoji_Presentation}|\p{Extended_Pictographic})\uFE0F?)*$/u
    const fontIcon = /(^|\s)(fa[srlbdt]?|fa-[\w-]+|bi|bi-[\w-]+|material-icons[\w-]*|material-symbols-[\w-]+)(\s|$)/
    const glyph = (el) => !el.children.length && (/^(I|SPAN)$/.test(el.tagName) && fontIcon.test(el.getAttribute('class') || '') ? 'font' : el.textContent.length <= 16 && singleEmoji.test(el.textContent.trim()) ? 'emoji' : '')
    const isIcon = (el) => el.matches('svg, [class*=icon] img') || (el instanceof HTMLElement && !!glyph(el))
    const iconRect = (el) => {
      if (el instanceof HTMLElement && el.textContent.trim()) { const range = document.createRange(); range.selectNodeContents(el); const r = range.getBoundingClientRect(); if (r.width) return r }
      return el.getBoundingClientRect()
    }
    for (const icon of document.body.querySelectorAll('*')) {
      if (!isIcon(icon) || skipped(icon)) continue
      const r = iconRect(icon); if (!r.width || r.width > (g.maxIconSize ?? 72) || r.height > (g.maxIconSize ?? 72)) continue
      let card = icon.parentElement
      for (let i = 0; card && i < 4 && !card.querySelector('h3,h4,[class*=title]'); i++) card = card.parentElement
      if (card && card.parentElement) parents.add(card.parentElement)
    }
    for (const p of parents) {
      // A card opens with the icon (icon before the heading, not inside it: accordion chevrons and
      // trailing arrows do not count), and the cards sit side by side (at least two share a row).
      const iconOf = (c) => [...c.querySelectorAll('*')].find(isIcon)
      const leadingIcon = (c) => {
        const icon = iconOf(c), h = c.querySelector('h3,h4,[class*=title]')
        return icon && h && c.querySelector('p') && !h.contains(icon) && !!(h.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_PRECEDING)
      }
      const kids = [...p.children].filter((c) => visible(c) && leadingIcon(c))
      const same = kids.filter((c) => c.className === (kids[0] && kids[0].className))
      const widths = same.map((c) => Math.round(c.getBoundingClientRect().width))
      const tops = same.map((c) => Math.round(c.getBoundingClientRect().top))
      const sideBySide = tops.some((t, i) => tops.some((u, j) => i !== j && Math.abs(t - u) <= 4))
      // A star on every card is a rating (review cards), not an icon system; ⭐ among other emoji is an icon.
      if (same.length && same.every((c) => /^[⭐★☆🌟]/u.test((iconOf(c)?.textContent || '').trim()))) continue
      if (same.length >= (g.minCards ?? 3) && sideBySide && Math.max(...widths) - Math.min(...widths) <= (g.widthTolerance ?? 8)) add('icon-card-grid', p, `${same.length} identical icon cards (${widths[0]}px wide)`)
    }
  }

  if (on('uniform-radius-shadow')) {
    const u = P['uniform-radius-shadow']
    if (cards.length >= (u.minCards ?? 6)) {
      const counts = new Map(); for (const c of cards) counts.set(c.key, (counts.get(c.key) || 0) + 1)
      const [key, n] = [...counts].sort((a, b) => b[1] - a[1])[0]
      if (n / cards.length >= (u.share ?? 0.85) && parseFloat(key) >= (u.minRadius ?? 12)) add('uniform-radius-shadow', cards.find((c) => c.key === key).el, `${n}/${cards.length} shadowed boxes share radius ${key.split('|')[0]}; shadow ${key.split('|')[1].slice(0, 80)}`)
    }
  }

  if (on('trusted-by')) {
    const phrases = new RegExp(P['trusted-by'].phrases, 'i')
    for (const h of document.querySelectorAll('h2,h3,p,span')) {
      const t = text(h)
      if (t.length > 60 || !phrases.test(t) || !visible(h)) continue
      const section = h.closest('section') || h.parentElement
      const logos = section ? section.querySelectorAll('img, svg').length : 0
      const detail = section ? /\b(19|20)\d{2}\b|realizacj|projekt|project|case stud|https?:/i.test(text(section).replace(t, '')) || section.querySelector('a[href^=http]') : false
      if (!detail) add('trusted-by', h, `${JSON.stringify(t)}; ${logos} logos/images, no project/date/link`)
    }
  }

  if (on('unsourced-stat')) {
    const u = P['unsourced-stat']
    const stats = []
    for (const el of all) {
      if (!directText(el) || !visible(el)) continue
      const t = text(el)
      const m = /^[~≈]?\s*\d[\d\s.,]*\s*(\+|%|k\+?|tys\.?\+?|mln\+?|\/7|\/5|h|lat\+?|years?\+?)?$/i.exec(t)
      if (t.length > 12 || !m || !/[+%k]|tys|lat|year|\/|\d{3,}/i.test(t)) continue
      // Phone numbers, postcodes and other long digit groups without a unit are not stats.
      if (!m[1] && t.replace(/\D/g, '').length >= 7) continue
      if (parseFloat(getComputedStyle(el).fontSize) < (u.minFontSize ?? 28)) continue
      const block = el.closest('section') || el.parentElement
      if (block && /(źródło|wg |według|dane z|stan na|source|according to|as of|google|opinii|reviews|\b20\d{2}\b)/i.test(text(block))) continue
      stats.push(el)
    }
    if (stats.length >= (u.minCount ?? 2)) for (const el of stats.slice(0, 6)) add('unsourced-stat', el, `${JSON.stringify(text(el))} at ${getComputedStyle(el).fontSize}, no source or date in the section`)
  }

  if (main && (on('uniform-rhythm') || on('centered-everything'))) {
    let sections = [...main.children]
    while (sections.length === 1) sections = [...sections[0].children]
    sections = sections.flatMap((e) => getComputedStyle(e).display === 'contents' ? [...e.children] : [e]).filter(visible)
    if (on('uniform-rhythm')) {
      const u = P['uniform-rhythm']
      const pads = sections.map((e) => { const s = getComputedStyle(e); return `${s.paddingTop}/${s.paddingBottom}` })
      const counts = new Map(); for (const p of pads) counts.set(p, (counts.get(p) || 0) + 1)
      const top = [...counts].sort((a, b) => b[1] - a[1])[0]
      if (sections.length >= (u.minSections ?? 5) && top && top[1] === sections.length && parseFloat(top[0]) >= (u.minPadding ?? 64)) add('uniform-rhythm', main, `${sections.length}/${sections.length} sections share padding ${top[0]}`)
    }
    if (on('centered-everything')) {
      const c = P['centered-everything']
      const hs = [...main.querySelectorAll('h1,h2,h3')].filter(visible)
      const centered = hs.filter((h) => getComputedStyle(h).textAlign === 'center')
      if (hs.length >= (c.minHeadings ?? 6) && centered.length / hs.length >= (c.share ?? 0.75)) add('centered-everything', main, `${centered.length}/${hs.length} headings centred`)
    }
  }

  if (on('generic-cta')) {
    const g = P['generic-cta']
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(g.extraLabels && g.extraLabels.length ? `${g.pattern}|^(${g.extraLabels.map(esc).join('|')})$` : g.pattern, 'iu')
    for (const el of document.body.querySelectorAll('a, button, [role=button]')) {
      const t = text(el).replace(/[→›»>]+\s*$/, '').trim()
      if (t && re.test(t) && visible(el)) add('generic-cta', el, `label: ${JSON.stringify(t)}`)
    }
  }

  if (on('cream-background')) {
    const c0 = P['cream-background']
    for (const el of [document.body, document.documentElement, main].filter(Boolean)) {
      const c = rgbList(getComputedStyle(el).backgroundColor)[0]
      if (c && c.a > 0.9 && c.r >= c.g && c.g >= c.b && c.r - c.b >= (c0.minDiff ?? 6) && c.r - c.b <= (c0.maxDiff ?? 48) && c.r > (c0.minRed ?? 225)) { add('cream-background', el, `background: rgb(${c.r}, ${c.g}, ${c.b})`); break }
    }
  }

  let stripes = 0
  const avatars = []
  for (const el of all) {
    if (!(on('accent-stripe-card') || on('bento-grid') || on('initial-avatars')) || !visible(el)) continue
    const s = getComputedStyle(el), r = el.getBoundingClientRect()
    if (on('accent-stripe-card')) {
      const sides = ['Top', 'Right', 'Bottom', 'Left'].map((k) => parseFloat(s[`border${k}Width`]) || 0)
      const max = Math.max(...sides), rest = sides.filter((w) => w !== max)
      if (max >= (P['accent-stripe-card'].minStripe ?? 3) && rest.length === 3 && rest.every((w) => w < max - 1) && parseFloat(s.borderTopLeftRadius) + parseFloat(s.borderBottomRightRadius) >= 8 && el.querySelector('h2,h3,h4') && stripes++ < 1) add('accent-stripe-card', el, `border widths ${sides.join('/')}px, radius ${s.borderTopLeftRadius}`)
    }
    if (on('bento-grid') && s.display === 'grid' && el.children.length >= (P['bento-grid'].minTiles ?? 5)) {
      const spans = new Set([...el.children].map((c) => { const cs = getComputedStyle(c); return [cs.gridColumnStart, cs.gridColumnEnd].find((v) => /span/.test(v)) }).filter(Boolean))
      const rounded = [...el.children].filter((c) => parseFloat(getComputedStyle(c).borderTopLeftRadius) >= (P['bento-grid'].minRadius ?? 12)).length
      if (spans.size >= 2 && rounded >= (P['bento-grid'].minRounded ?? 4)) add('bento-grid', el, `${el.children.length} tiles, spans ${[...spans].join(', ')}`)
    }
    if (on('initial-avatars')) {
      const a = P['initial-avatars']
      const t = text(el)
      if (r.width >= (a.minSize ?? 28) && r.width <= (a.maxSize ?? 96) && Math.abs(r.width - r.height) <= 8 && parseFloat(s.borderTopLeftRadius) >= r.width / 3 && /^\p{Lu}{1,3}$/u.test(t) && !el.querySelector('img')) avatars.push(el)
    }
  }
  if (on('initial-avatars') && avatars.length >= (P['initial-avatars'].minCount ?? 2)) add('initial-avatars', avatars[0], `${avatars.length} round initial-letter avatars`)
  if (on('fade-up-everywhere') && reveal >= (P['fade-up-everywhere'].minCount ?? 8)) add('fade-up-everywhere', document.body, `${reveal} elements with reveal/fade-up hooks`)
  if (on('neon-glow') && glows.length >= (P['neon-glow'].minCount ?? 3)) add('neon-glow', glows[0], `${glows.length} elements with saturated glow shadows`)

  // Code samples are the one place where a prompt, a path or a command is content, not costume.
  const codeBlock = 'pre, code, kbd, samp, textarea, [class*=highlight], [class*=language-], [class*=terminal-window i]'
  if (on('terminal-costume')) {
    const t0 = P['terminal-costume']
    const cues = new Map()
    const cue = (kind, el, actual) => { if (!cues.has(kind)) cues.set(kind, { el, actual }) }
    const shell = new RegExp(t0.shellPattern, 'i')
    for (const el of all) {
      if (cues.size >= 3) break
      if (el.closest(codeBlock) || !visible(el)) continue
      if (!cues.has('caret')) {
        // A blinking caret: an endless step animation (or one named blink/caret/cursor) on the element or its ::after/::before.
        for (const pseudo of [null, '::after', '::before']) {
          const s = getComputedStyle(el, pseudo)
          if (pseudo && (s.content === 'none' || s.content === 'normal')) continue
          if (s.animationName === 'none' || s.animationIterationCount !== 'infinite') continue
          if (/steps\(|step-(start|end)/.test(s.animationTimingFunction) || /blink|caret|cursor/i.test(s.animationName)) { cue('caret', el, `blinking caret${pseudo ? ` (${pseudo})` : ''}: animation ${s.animationName} ${s.animationTimingFunction} infinite`); break }
        }
        // The scan runs with reduced motion, which well-made pages honour by stopping the blink, so a
        // caret is also recognised by its shape: a solid bar after a heading's text.
        if (!cues.has('caret') && /^H[1-3]$/.test(el.tagName)) {
          const size = parseFloat(getComputedStyle(el).fontSize)
          const last = el.lastElementChild && !text(el.lastElementChild) ? el.lastElementChild : null
          /** @type {Array<[Element, string | null]>} */
          const spots = [[el, '::after']]
          if (last) spots.push([last, null])
          for (const [node, pseudo] of spots) {
            const s = getComputedStyle(node, pseudo)
            if (pseudo && !/^"(|_|\||▌|█)"$/.test(s.content)) continue
            const w = parseFloat(s.width), h = parseFloat(s.height)
            if (w >= 2 && w <= size * 0.9 && h >= size * 0.5 && rgbList(s.backgroundColor).some((c) => c.a > 0.5)) { cue('caret', node, `caret bar after the heading${pseudo ? ` (${pseudo})` : ''}: ${Math.round(w)}x${Math.round(h)}px`); break }
          }
        }
      }
      if (!directText(el)) continue
      const t = text(el)
      if (t.length > 80) continue
      // A lone prompt glyph; "$" counts only when no price follows it.
      if (/^(\$|>_|❯|➜|λ)$/.test(t)) {
        const next = el.nextElementSibling
        if (t !== '$' || !(next && /^\d/.test(text(next)))) cue('prompt', el, `prompt glyph ${JSON.stringify(t)}`)
      } else if (shell.test(t)) cue('shell', el, `shell text ${JSON.stringify(t.slice(0, 60))}`)
    }
    if (cues.size >= (t0.minCues ?? 2)) {
      const list = [...cues.values()]
      for (const c of list) add('terminal-costume', c.el, `${c.actual} (${list.length} terminal cues outside code blocks)`)
    }
  }

  if (on('status-dot-badge')) {
    const b = P['status-dot-badge']
    const badges = []
    const dotLike = (el, pseudo, w, h) => {
      const s = getComputedStyle(el, pseudo)
      if (pseudo && (s.content === 'none' || s.content === 'normal')) return false
      const pw = pseudo ? parseFloat(s.width) : w, ph = pseudo ? parseFloat(s.height) : h
      return pw >= (b.minDot ?? 4) && pw <= (b.maxDot ?? 12) && Math.abs(pw - ph) <= 1 && parseFloat(s.borderTopLeftRadius) >= pw / 2 - 1 && rgbList(s.backgroundColor).some((c) => c.a > 0.5 && hsl(c).s > 0.3)
    }
    for (const el of all) {
      if (!visible(el) || (!directText(el) && !el.children.length)) continue
      const r = el.getBoundingClientRect()
      if (r.height > (b.maxHeight ?? 44) || r.top + scrollY > innerHeight * (b.maxTop ?? 1.25)) continue
      const t = text(el)
      if (!t || !/\p{L}{2}/u.test(t) || t.split(' ').length > (b.maxWords ?? 5)) continue
      // The dot leads the text (first child or ::before); a dot after a label is a notification mark.
      const first = el.firstElementChild
      const kid = first && !text(first) && dotLike(first, null, first.getBoundingClientRect().width, first.getBoundingClientRect().height) ? first : null
      const pseudo = !kid && dotLike(el, '::before') ? '::before' : null
      if (kid || pseudo) badges.push({ el, t, how: kid ? 'dot element' : `${pseudo} dot` })
    }
    // Many dots are a status page or a legend; one or two in the first screen are decoration.
    const top = badges.filter((x) => !badges.some((y) => y !== x && x.el.contains(y.el)))
    if (top.length && top.length <= (b.maxBadges ?? 2)) for (const x of top) add('status-dot-badge', x.el, `${JSON.stringify(x.t)} with a coloured ${x.how}`)
  }

  if (on('stat-strip')) {
    const st = P['stat-strip']
    const value = /^[~≈]?\s*\d[\d\s.,:/]*\s*(\+|%|k|h|x|×|zł|pln)?$/i
    const groups = new Map()
    for (const el of all) {
      if (!directText(el) || !visible(el) || el.closest('table, nav, footer, form, li li')) continue
      const t = text(el)
      if (t.length > 10 || !value.test(t)) continue
      if (el.getBoundingClientRect().top + scrollY > innerHeight * (st.maxTop ?? 1.25)) continue
      // The stat item: the nearest ancestor that also holds a short label.
      let item = el
      for (let i = 0; i < 3 && item.parentElement && text(item) === t; i++) item = item.parentElement
      const label = text(item).replace(t, '').trim()
      if (!label || label.length > (st.maxLabel ?? 40) || !/\p{L}{2}/u.test(label) || !item.parentElement) continue
      const list = groups.get(item.parentElement) || []
      if (!list.includes(item)) list.push(item)
      groups.set(item.parentElement, list)
    }
    for (const [parent, items] of groups) {
      const tops = items.map((x) => Math.round(x.getBoundingClientRect().top))
      if (items.length >= (st.minItems ?? 3) && Math.max(...tops) - Math.min(...tops) <= 8) { add('stat-strip', parent, `${items.length} number + label tiles in a row in the first screen: ${items.map((x) => JSON.stringify(text(x).slice(0, 30))).join(', ')}`); break }
    }
  }

  if (on('rule-of-three') && main) {
    const r3 = P['rule-of-three']
    let blocks = [...main.children]
    while (blocks.length === 1) blocks = [...blocks[0].children]
    // News items (article) are content, not page sections.
    blocks = blocks.flatMap((e) => getComputedStyle(e).display === 'contents' ? [...e.children] : [e]).filter((e) => visible(e) && e.tagName !== 'ARTICLE')
    // The main repeated group of a section: siblings with the same tag and class, each with real text.
    const groupOf = (section) => {
      let best = null
      for (const p of [section, ...section.querySelectorAll('*')]) {
        const kids = [...p.children].filter((c) => visible(c) && !/^H[1-6]$/.test(c.tagName))
        // Paragraphs of prose are not a group of items.
        if (kids.length < 2 || kids.length > 8 || kids[0].tagName === 'P') continue
        const k0 = kids[0]
        // Classes are compared without digits, so stagger-1 / stagger-2 / stagger-3 are one group.
        const cls = (c) => String(c.className).replace(/\d+/g, '')
        if (!kids.every((c) => c.tagName === k0.tagName && cls(c) === cls(k0) && text(c).length >= (r3.minText ?? 20))) continue
        // Dated items are a feed (news, posts, events): the editor fills the slots, not a template count.
        if (kids.some((c) => c.querySelector('time') || /\b\d{1,2}[./-]\d{1,2}[./-](\d{2}|\d{4})\b|\b(19|20)\d{2}\b/.test(text(c)))) continue
        const size = kids.reduce((n, c) => n + text(c).length, 0)
        if (!best || size > best.size) best = { p, n: kids.length, size }
      }
      return best
    }
    const grouped = blocks.map((s) => ({ s, g: groupOf(s) })).filter((x) => x.g)
    const triads = grouped.filter((x) => x.g.n === 3)
    if (triads.length >= (r3.minSections ?? 3) && triads.length / grouped.length >= (r3.share ?? 0.6)) {
      add('rule-of-three', main, `${triads.length}/${grouped.length} sections with repeated items show exactly three: ${triads.map((x) => JSON.stringify(text(x.s.querySelector('h1,h2,h3') || x.s).slice(0, 30))).join(', ')}`)
    }
  }

  if (on('tag-chips')) {
    const tc = P['tag-chips']
    const perCard = new Map(), cardOf = new Map()
    for (const el of all) {
      if (!directText(el) || !visible(el) || el.closest('nav, header, footer, form')) continue
      const t = text(el), r = el.getBoundingClientRect(), s = getComputedStyle(el)
      if (!t || t.length > (tc.maxLength ?? 24) || r.height < 14 || r.height > (tc.maxHeight ?? 36) || r.width > 220) continue
      if (!(rgbList(s.backgroundColor).some((c) => c.a > 0.05) || parseFloat(s.borderTopWidth) > 0)) continue
      // Chips of one card share a parent, so the climb runs once per parent.
      if (!cardOf.has(el.parentElement)) {
        let card = el.parentElement
        for (let i = 0; card && i < 5 && !card.querySelector('h2,h3,h4'); i++) card = card.parentElement
        // Widen to the whole card: climb while the parent still holds only this card's heading.
        while (card && card.parentElement && card.parentElement !== main && card.parentElement !== document.body && card.parentElement.querySelectorAll('h2,h3,h4').length === 1) card = card.parentElement
        cardOf.set(el.parentElement, card)
      }
      const card = cardOf.get(el.parentElement)
      if (!card || !card.parentElement || card === main || card === document.body) continue
      const list = perCard.get(card) || []
      list.push(t)
      perCard.set(card, list)
    }
    const byParent = new Map()
    for (const [card, chips] of perCard) if (chips.length >= (tc.minChips ?? 3)) byParent.set(card.parentElement, [...(byParent.get(card.parentElement) || []), { card, chips }])
    for (const [parent, cards] of byParent) {
      if (cards.length >= (tc.minCards ?? 3)) { add('tag-chips', parent, `${cards.length} cards each open with ${Math.min(...cards.map((c) => c.chips.length))}+ tag chips, e.g. ${cards[0].chips.slice(0, 5).join(', ')}`); break }
    }
  }

  if (on('placeholder-content')) {
    const pc = P['placeholder-content']
    const res = (pc.patterns || []).map((p) => new RegExp(p, 'iu'))
    const seen = new Set()
    for (const el of all) {
      if (!directText(el) || !visible(el) || el.closest(`${codeBlock}, label`)) continue
      const t = text(el)
      if (t.length > 300) continue
      const hit = res.find((re) => re.test(t))
      if (hit) { const m = hit.exec(t)[0]; if (!seen.has(m.toLowerCase())) { seen.add(m.toLowerCase()); add('placeholder-content', el, `placeholder ${JSON.stringify(m)} in ${JSON.stringify(t.slice(0, 80))}`) } continue }
      // A name repeated as its own tagline ("Acme" / "Acme") in the header or footer.
      const prev = el.previousElementSibling
      if (prev && el.closest('header, footer') && t.length >= 3 && t.length <= 40 && text(prev) === t && (prev.tagName !== el.tagName || getComputedStyle(prev).fontSize !== getComputedStyle(el).fontSize)) add('placeholder-content', el, `${JSON.stringify(t)} repeats the line above it as its description`)
    }
    for (const a of document.querySelectorAll('a[href^="mailto:" i], a[href^="tel:" i]')) {
      const href = a.getAttribute('href') || ''
      if (visible(a) && /@example\.(com|org|net)\b|@(test|domain|email)\.com\b|^tel:\+?(1)?[\s-]?(\(?555\)?|123[\s-]?456[\s-]?78)/i.test(href)) add('placeholder-content', a, `placeholder link ${href.slice(0, 60)}`)
    }
  }

  if (on('english-slogan') && h1) {
    const lang = (document.documentElement.lang || '').toLowerCase()
    const es = P['english-slogan']
    if (lang && !lang.startsWith('en')) {
      const t = text(h1), words = t.toLowerCase().match(/[\p{L}\d][\p{L}\d'-]*/gu) || []
      const known = new Set(es.words || [])
      const share = words.length ? words.filter((w) => known.has(w)).length / words.length : 0
      if (!/[^\x00-\x7F]/.test(t) && words.length >= 2 && words.length <= (es.maxWords ?? 8) && share >= (es.minShare ?? 0.6)) add('english-slogan', h1, `h1 ${JSON.stringify(t)} is English on a page with lang="${lang}"`)
    }
  }

  return { hits, fonts: fontList, faces, unreadSheets, ignored }
}
