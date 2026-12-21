/**
 * Source runner: reads CSS/HTML/JS/TS/Vue/Svelte/Astro text without a browser. Weak on indirection
 * (`--font: var(--x)`), so it only looks at font declarations, Google Fonts links, next/font and
 * @fontsource imports, @font-face aliases, gradient stops, Tailwind utilities, backdrop-filter and
 * reveal hooks. Every hit carries file:line.
 */
import { realpathSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { aliasEvidence, fontBudget, resolveAliases } from '../fontfiles.js'
import { FONT_RULE, firstFamily } from '../fonts.js'

export const SOURCE_EXT = /\.(css|scss|html|htm|tsx|jsx|js|mjs|ts|vue|svelte|astro)$/i
const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', '.git', '.svelte-kit', '.astro', '.nuxt', '.output', 'coverage'])
/**
 * files: per scan. bytes: per file, measured after base64 data: URL payloads are cut out, so a
 * single-file export with embedded fonts and images is still scanned. rawBytes: hard cap on what is
 * read from disk for HTML and CSS; scripts and components are never read past `bytes`.
 */
export const LIMITS = { files: 4000, bytes: 2_000_000, rawBytes: 20_000_000 }
const RAW_OK = /\.(html?|css|scss)$/i
/** Largest file the source runner reads from disk. @param {string} file */
export const rawLimit = (file) => (RAW_OK.test(file) ? LIMITS.rawBytes : LIMITS.bytes)

/** Minimal glob → RegExp (`**`, `*`, `?`), matched against POSIX paths relative to the scan root. */
export function globToRegExp(glob) {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++ }
    else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

/**
 * Collects scannable files under `entry` (file or directory).
 * @param {string} entry
 * @param {{ ignore?: string[], root?: string }} [opts]
 * @returns {Promise<{ files: string[], skipped: number }>}
 */
export async function walk(entry, { ignore = [], root = entry } = {}) {
  const patterns = ignore.map(globToRegExp)
  const files = []
  let skipped = 0
  const visit = async (p) => {
    if (files.length >= LIMITS.files) { skipped++; return }
    const rel = path.relative(root, p).split(path.sep).join('/')
    if (rel && patterns.some((re) => re.test(rel))) return
    const s = await stat(p)
    if (s.isDirectory()) {
      if (SKIP_DIRS.has(path.basename(p)) && p !== root) return
      for (const name of (await readdir(p)).sort()) await visit(path.join(p, name))
    } else if (SOURCE_EXT.test(p)) {
      if (s.size > rawLimit(p)) skipped++
      else files.push(p)
    }
  }
  await visit(entry)
  return { files, skipped }
}

// Site chrome, plus the ::backdrop of a modal dialog (a dimmed overlay, not a glass panel).
const CHROME_RE = /(^|[\s,>+~(])(header|nav)(?![\w-])|\[role=["']?banner|\.sticky-cta(?![\w-])|::backdrop\b/i
/**
 * True when the match at `index` belongs to site chrome (header, nav, [role=banner], .sticky-cta):
 * either the selector of the enclosing CSS rule, or the markup tag / class list carrying a utility.
 */
export function chromeContext(content, index) {
  const before = content.slice(0, index)
  const open = before.lastIndexOf('{'), close = before.lastIndexOf('}'), tag = before.lastIndexOf('<')
  if (tag > open && tag > close && !before.slice(tag).includes('>')) {
    const m = /^<\s*([\w-]+)([^>]*)$/.exec(before.slice(tag))
    return !!m && (/^(header|nav)$/i.test(m[1]) || /\bsticky-cta\b|role=["']?banner/.test(m[2]))
  }
  if (open < 0 || close > open) return false
  const selector = before.slice(Math.max(before.lastIndexOf('}', open), before.lastIndexOf('{', open - 1), before.lastIndexOf(';', open)) + 1, open)
  return CHROME_RE.test(selector.replace(/\/\*[\s\S]*?\*\//g, ' ').trim())
}

/**
 * Blanks block and HTML comments but keeps newlines, so line numbers stay right. A linear scan: a
 * regex with a lazy body goes quadratic on thousands of unclosed "/*".
 * @param {string} text
 */
export function blankComments(text) {
  let out = '', last = 0, from = 0
  let block = -2, html = -2 // next "/*" and "<!--" at or after `from`; -1 = none left (or none closed)
  for (;;) {
    if (block !== -1 && block < from) block = text.indexOf('/*', from)
    if (html !== -1 && html < from) html = text.indexOf('<!--', from)
    if (block === -1 && html === -1) break
    const isBlock = block !== -1 && (html === -1 || block < html)
    const start = isBlock ? block : html
    const close = isBlock ? '*/' : '-->'
    const end = text.indexOf(close, start + (isBlock ? 2 : 4))
    if (end === -1) {
      // No closer after this opener means none after any later opener of the same kind either.
      if (isBlock) block = -1; else html = -1
      continue
    }
    const stop = end + close.length
    out += text.slice(last, start) + text.slice(start, stop).replace(/[^\n]/g, ' ')
    last = from = stop
  }
  return out + text.slice(last)
}

// Bounded header, so the scan stays linear on crafted input; the payload is walked char by char.
const DATA_HEAD = /\bdata:[\w.+-]{1,60}\/[\w.+-]{1,60}(?:;[\w.+-]{1,40}=[^;,\s"')]{0,80}){0,4};base64,/gi
const isBase64 = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 43 || c === 47 || c === 61 || c === 13 || c === 10

/**
 * Cuts base64 data: URL payloads (embedded fonts, images) of 64+ characters down to "…". Newlines
 * inside a wrapped payload are kept, so line numbers stay right.
 * @param {string} text
 * @param {Map<number, string>} [payloads] filled with offset of the "…" in the result → payload
 */
export function stripDataUrls(text, payloads) {
  const re = new RegExp(DATA_HEAD)
  let out = '', last = 0
  while (re.exec(text)) {
    const head = re.lastIndex
    let i = head, newlines = ''
    for (; i < text.length; i++) { const c = text.charCodeAt(i); if (c === 10) newlines += '\n'; else if (!isBase64(c)) break }
    if (i - head < 64) continue
    out += text.slice(last, head)
    payloads?.set(out.length, text.slice(head, i))
    out += `…${newlines}`
    last = re.lastIndex = i
  }
  return out + text.slice(last)
}

const FACE_RE = /@font-face\s*\{([^{}]*)\}/gi
const URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s(]*))\s*\)/gi
export const FACE_BODY_MAX = 65_536

/**
 * Cuts data: payloads out of a file and lists its @font-face rules with their line numbers; data:
 * src URLs get their payload back. Bodies over FACE_BODY_MAX (after the cut) are skipped.
 * @param {string} text comments already blanked
 * @returns {{ content: string, faces: Array<{ family: string, src: string[], line: number }> }}
 */
export function extractFaces(text) {
  const payloads = new Map()
  const content = stripDataUrls(text, /@font-face/i.test(text) ? payloads : undefined)
  const faces = []
  if (!payloads.size && !/@font-face/i.test(content)) return { content, faces }
  let line = 1, last = 0
  for (const m of content.matchAll(FACE_RE)) {
    if (faces.length >= 200) break
    for (let i = last; i < m.index; i++) if (content.charCodeAt(i) === 10) line++
    last = m.index
    const body = m[1]
    if (body.length > FACE_BODY_MAX) continue
    const family = firstFamily(/font-family\s*:\s*([^;]+)/i.exec(body)?.[1] ?? '')
    const bodyAt = m.index + m[0].indexOf(body)
    const src = []
    const re = new RegExp(URL_RE)
    for (let u; src.length < 8 && (u = re.exec(body));) {
      let value = (u[1] ?? u[2] ?? u[3] ?? '').trim()
      const cut = value.indexOf('…')
      if (/^data:/i.test(value) && cut !== -1) {
        const payload = payloads.get(bodyAt + u.index + u[0].indexOf(value) + cut)
        if (payload === undefined) continue
        value = value.slice(0, cut) + payload.replace(/\s+/g, '')
      }
      if (value) src.push(value)
    }
    if (family && src.length) faces.push({ family, src, line })
  }
  return { content, faces }
}

/** @font-face rules of one file (see extractFaces). @param {string} text comments already blanked */
export const fontFaces = (text) => extractFaces(text).faces

/**
 * Prepares one file for scanning: comments blanked, @font-face aliases resolved (data: URLs and
 * local font files next to the source), data: payloads cut out.
 * @param {string} raw
 * @param {{ fonts: ReturnType<import('../fonts.js').createMatcher>, abs?: string, roots?: string[],
 *   budget?: import('../fontfiles.js').FontBudget }} ctx budget: one per scan
 */
export function prepareSource(raw, { fonts, abs, roots = [], budget = fontBudget() }) {
  const { content, faces } = extractFaces(blankComments(raw))
  const aliases = []
  for (const face of faces) {
    const found = resolveAliases([face], fonts, { baseDir: abs ? path.dirname(abs) : undefined, roots, budget })
    for (const a of found.values()) aliases.push({ ...a, line: face.line })
  }
  return { content, aliases }
}

const hexToRgb = (hex) => {
  const h = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
}

/** oklab (L 0-1) → sRGB 0-255, clipped to the gamut (what Chromium paints for out-of-gamut Tailwind v4 colours). */
function oklabToRgb(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return lin.map((x) => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))))
}

/** Matches the colour literals the source rules understand: hex, rgb()/rgba(), oklch(), oklab(). */
export const COLOR_LITERAL = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*\d[^()]*\)|okl(?:ch|ab)\(\s*[\d.][^()]*\)/gi

/**
 * Parses one colour literal to sRGB plus alpha [r, g, b, a], or null.
 * @param {string} value
 * @returns {number[] | null}
 */
export function parseColor(value) {
  const v = value.trim().toLowerCase()
  if (v.startsWith('#')) return [...hexToRgb(v.slice(1)), 1]
  const m = /^(rgba?|oklch|oklab)\(\s*([-\d.]+%?)[\s,]+([-\d.]+%?)[\s,]+([-\d.]+)(%|deg|grad|rad|turn)?(?:\s*[,/]\s*([\d.]+%?))?\s*\)/.exec(v)
  if (!m) return null
  const num = (x, pct) => (x.endsWith('%') ? (parseFloat(x) / 100) * pct : parseFloat(x))
  const a = m[6] === undefined ? 1 : num(m[6], 1)
  const third = m[4] + (m[5] === '%' ? '%' : '')
  if (m[1].startsWith('rgb')) return [...[m[2], m[3], third].map((x) => Math.round(num(x, 255))), a]
  const L = num(m[2], 1)
  if (m[1] === 'oklab') return [...oklabToRgb(L, num(m[3], 0.4), num(third, 0.4)), a]
  const deg = parseFloat(m[4]) * ({ turn: 360, rad: 180 / Math.PI, grad: 0.9 }[m[5]] ?? 1)
  const C = num(m[3], 0.4), h = (deg * Math.PI) / 180
  return [...oklabToRgb(L, C * Math.cos(h), C * Math.sin(h)), a]
}
/** @returns {{ h: number, s: number, l: number }} */
export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  if (!d) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: (h * 60 + 360) % 360, s, l }
}

/**
 * OKLCH hue of an sRGB colour. HSL puts pure blue (240) inside the indigo range (239-243); in OKLCH
 * blues sit at 260-267 and indigo starts at 277, so the two can be told apart.
 */
export function oklchHue([r, g, b]) {
  const [R, G, B] = [r, g, b].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return (Math.atan2(0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s) * 180 / Math.PI + 360) % 360
}

/** Families referenced by a Google Fonts css/css2 URL. */
export function googleFontFamilies(url) {
  const families = []
  for (const m of url.matchAll(/[?&]family=([^&"'\s)>]+)/g)) {
    for (const part of decodeURIComponent(m[1].replace(/\+/g, ' ')).split('|')) families.push(part.split(':')[0].trim())
  }
  return families.filter(Boolean)
}

/** Font families named in the text, with their offsets. */
function fontMentions(content) {
  const out = []
  const push = (family, index, actual) => family && out.push({ family, index, actual })
  for (const m of content.matchAll(/(?<![\w-])(font-family|--[\w-]*(?:font|ff|family)[\w-]*)\s*:\s*([^;{}\n]+)/gi)) {
    push(firstFamily(m[2]), m.index, m[0])
  }
  for (const m of content.matchAll(/(?<![\w-])font\s*:\s*([^;{}\n]+)/gi)) {
    const fam = /(?:\d(?:px|rem|em|%|pt|vw|vh)?|\b(?:small|medium|large|x-large|xx-large|smaller|larger))(?:\s*\/\s*[\w.%-]+)?\s+(.+)$/i.exec(m[1].trim())
    if (fam) push(firstFamily(fam[1]), m.index, m[0])
  }
  for (const m of content.matchAll(/\bfontFamily\s*[:=]\s*\{?\s*\[?\s*["'`]([^"'`,]+)/g)) push(m[1].trim(), m.index, m[0])
  if (/fontFamily/.test(content)) {
    for (const m of content.matchAll(/\b(?:sans|serif|mono|display|body|heading)\s*:\s*\[\s*["'`]([^"'`]+)["'`]/g)) push(m[1].trim(), m.index, m[0])
  }
  for (const m of content.matchAll(/fonts\.googleapis\.com\/css2?\?[^"'\s)>]+/g)) {
    for (const family of googleFontFamilies(m[0])) push(family, m.index, `Google Fonts: ${family}`)
  }
  for (const m of content.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]next\/font\/google['"]/g)) {
    for (const name of m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0].replace(/_/g, ' ')).filter(Boolean)) push(name, m.index, `next/font/google import ${name}`)
  }
  for (const m of content.matchAll(/['"]@fontsource(?:-variable)?\/([a-z0-9-]+)/g)) push(m[1].replace(/-/g, ' '), m.index, m[0])
  return out
}

/**
 * Runs the source rules over in-memory files.
 * @param {Array<{ file: string, content: string, aliases?: Array<{ alias: string, real: string, via: string, cls: string, line: number }> }>} files
 *   file = display path (relative); content = raw text, or prepared text plus aliases from prepareSource()
 * @param {{ rules: import('../ruleset.js').EffectiveRule[], fonts: ReturnType<import('../fonts.js').createMatcher> }} ctx
 * @returns {Array<{ rule: string, file: string, line: number, actual: string }>}
 */
export function scanSource(files, { rules, fonts }) {
  const enabled = new Map(rules.filter((r) => r.enabled && r.kind.includes('source')).map((r) => [r.id, r]))
  const hits = []
  const purple = enabled.get('purple-gradient')?.params ?? {}
  for (const input of files) {
    const { file } = input
    const { content, aliases } = input.aliases ? { content: input.content, aliases: input.aliases } : prepareSource(input.content, { fonts })
    const lineStarts = [0]
    for (let i = 0; i < content.length; i++) if (content[i] === '\n') lineStarts.push(i + 1)
    const lineOf = (index) => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= index) lo = mid; else hi = mid - 1 } return lo + 1 }
    const seen = new Set()
    const push = (rule, index, actual, line = lineOf(index)) => {
      const key = `${rule}|${line}|${actual}`
      if (seen.has(key)) return
      seen.add(key)
      hits.push({ rule, file, line, actual: String(actual).replace(/\s+/g, ' ').trim().slice(0, 200) })
    }

    if (Object.values(FONT_RULE).some((r) => enabled.has(r))) {
      for (const { family, index, actual } of fontMentions(content)) {
        const rule = FONT_RULE[fonts.classify(family)]
        if (rule && enabled.has(rule)) push(rule, index, `${actual} → "${family}"`)
      }
      for (const a of aliases) {
        const rule = FONT_RULE[a.cls]
        if (enabled.has(rule)) push(rule, 0, `@font-face ${aliasEvidence(a)}`, a.line)
      }
    }

    if (enabled.has('purple-gradient')) {
      const { hueMin = 270, hueMax = 325, minSaturation = 0.35, minStops = 2 } = purple
      // Same alpha threshold as the DOM side: a barely visible tint is not a purple gradient.
      const inRange = (rgb) => { const { s, l } = rgbToHsl(rgb), h = oklchHue(rgb); return rgb[3] > 0.15 && s > minSaturation && l > 0.15 && l < 0.85 && h >= hueMin && h <= hueMax }
      for (const m of content.matchAll(/(?:repeating-)?(?:linear|radial|conic)-gradient\((?:[^()]|\([^()]*\))*\)/gi)) {
        const stops = [...m[0].matchAll(COLOR_LITERAL)].map((c) => parseColor(c[0])).filter((c) => c !== null)
        if (stops.filter(inRange).length >= minStops || /\b(indigo|violet|purple|fuchsia)-\d00\b/.test(m[0])) push('purple-gradient', m.index, m[0])
      }
      for (const m of content.matchAll(/\bfrom-(indigo|violet|purple)-\d00\b[^"'`]*?\b(?:via|to)-(indigo|violet|purple|blue|pink|fuchsia)-\d00\b/g)) push('purple-gradient', m.index, m[0])
    }

    if (enabled.has('default-palette')) {
      const { colors = [], maxDistance = 0 } = enabled.get('default-palette').params
      const palette = colors.map((c) => parseColor(c)).filter((c) => c !== null)
      const near = (rgb) => palette.some((p) => Math.hypot(rgb[0] - p[0], rgb[1] - p[1], rgb[2] - p[2]) <= maxDistance)
      for (const m of content.matchAll(/\b(?:bg|text|border)-(?:indigo|violet|purple)-(?:500|600)\b/gi)) push('default-palette', m.index, m[0])
      for (const m of content.matchAll(/(?:background(?:-color)?|(?<![\w-])color|--[\w-]*(?:primary|brand|accent)[\w-]*)\s*:\s*(#(?:[0-9a-f]{6}|[0-9a-f]{3})\b|(?:rgba?|okl(?:ch|ab))\([^()]*\))/gi)) {
        const rgb = parseColor(m[1])
        if (rgb && rgb[3] > 0.5 && near(rgb)) push('default-palette', m.index, m[0])
      }
    }

    for (const rule of enabled.values()) {
      const impl = rule.implementation.source
      if (!impl || typeof impl === 'string') continue
      const flags = impl.flags?.includes('g') ? impl.flags : `${impl.flags ?? ''}g`
      for (const m of content.matchAll(new RegExp(impl.pattern, flags))) {
        if (impl.exemptChrome && chromeContext(content, m.index)) continue
        push(rule.id, m.index, m[0])
      }
    }
  }
  // Bulk-only rules (reveal hooks): a few uses are legitimate.
  for (const rule of enabled.values()) {
    const min = typeof rule.implementation.source === 'object' ? rule.implementation.source.minCount : undefined
    if (!min) continue
    const count = hits.filter((h) => h.rule === rule.id).length
    if (count < min) for (let i = hits.length - 1; i >= 0; i--) if (hits[i].rule === rule.id) hits.splice(i, 1)
  }
  return hits
}

/**
 * Reads files from disk and scans them.
 * @param {string[]} entries files or directories
 * @param {{ rules: any[], fonts: any, ignore?: string[], root?: string }} ctx
 */
export async function runSource(entries, ctx) {
  const root = ctx.root ?? process.cwd()
  const all = new Map()
  const roots = []
  let skipped = 0
  for (const entry of entries) {
    const abs = path.resolve(root, entry)
    const entryRoot = (await stat(abs)).isDirectory() ? abs : path.dirname(abs)
    // Local font files referenced by @font-face are read only from inside the scanned entries.
    try { roots.push(realpathSync(entryRoot)) } catch { roots.push(entryRoot) }
    const res = await walk(abs, { ignore: ctx.ignore, root: entryRoot })
    // Paths are shown relative to cwd (what code scanning expects); outside cwd, relative to the
    // scanned entry's parent, so reports never carry absolute home-directory paths.
    for (const file of res.files) {
      let rel = path.relative(root, file)
      if (rel.startsWith('..') || path.isAbsolute(rel)) rel = path.relative(path.dirname(abs), file)
      all.set(file, rel.split(path.sep).join('/') || path.basename(file))
    }
    skipped += res.skipped
  }
  // One file at a time: the raw text (up to LIMITS.rawBytes) is dropped once its data: payloads are
  // cut out, so memory stays bounded by the prepared sizes.
  // A malformed file is skipped and counted, never the end of the scan.
  const files = []
  const budget = fontBudget()
  for (const [file, rel] of all) {
    try {
      const prepared = prepareSource(await readFile(file, 'utf8'), { fonts: ctx.fonts, abs: file, roots, budget })
      if (Buffer.byteLength(prepared.content) > LIMITS.bytes) skipped++
      else files.push({ file: rel, ...prepared })
    } catch {
      skipped++
    }
  }
  return { hits: scanSource(files, ctx), files: files.length, skipped }
}
