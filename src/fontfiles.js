/**
 * Real family names behind @font-face aliases: `@font-face { font-family: "Garden"; src: url(…) }`
 * whose file is really Cormorant Garamond. Two sources of truth, tried in this order:
 *
 * 1. The font bytes (data: URLs, local files, font responses captured by the browser): the OpenType
 *    `name` table (nameID 16, else 1) of TTF/OTF/TTC, WOFF (zlib) and WOFF2 (brotli). No dependencies.
 * 2. The URL: a Google Fonts gstatic slug, a fontsource package or file name, a plain file name.
 *    A URL can only point at a family the banlist or grey list knows, so it is matched against those.
 *
 * Every parser is bounded (size caps, table counts) and returns null on malformed input; a broken
 * font never fails a scan.
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { brotliDecompressSync, inflateSync } from 'node:zlib'
import { normalizeFamily } from './fonts.js'

export const FONT_LIMITS = { fontBytes: 10_000_000, decompressed: 32_000_000, maxTables: 512, maxNameRecords: 4096, resolvePerScan: 100 }
export const FONT_FILE = /\.(woff2?|ttf|otf|ttc)$/i

// WOFF2 known-table index (spec section 5.2); only name, glyf and loca matter here.
const WOFF2_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill']

const tag = (buf, at) => buf.toString('latin1', at, at + 4)

/** The raw `name` table of an sfnt (TTF/OTF) starting at `base`. */
function sfntNameTable(buf, base = 0) {
  const numTables = buf.readUInt16BE(base + 4)
  if (numTables > FONT_LIMITS.maxTables) return null
  for (let i = 0; i < numTables; i++) {
    const p = base + 12 + i * 16
    if (tag(buf, p) !== 'name') continue
    const offset = buf.readUInt32BE(p + 8), length = buf.readUInt32BE(p + 12)
    return offset + length <= buf.length ? buf.subarray(offset, offset + length) : null
  }
  return null
}

function woffNameTable(buf) {
  const numTables = buf.readUInt16BE(12)
  if (numTables > FONT_LIMITS.maxTables) return null
  for (let i = 0; i < numTables; i++) {
    const p = 44 + i * 20
    if (tag(buf, p) !== 'name') continue
    const offset = buf.readUInt32BE(p + 4), compLength = buf.readUInt32BE(p + 8), origLength = buf.readUInt32BE(p + 12)
    if (offset + compLength > buf.length) return null
    const data = buf.subarray(offset, offset + compLength)
    return compLength < origLength ? inflateSync(data, { maxOutputLength: FONT_LIMITS.decompressed }) : data
  }
  return null
}

/** UIntBase128 from the WOFF2 spec: [value, next offset]. */
function base128(buf, at) {
  let value = 0
  for (let i = 0; i < 5; i++) {
    const b = buf[at + i]
    if (b === undefined || (i === 0 && b === 0x80)) throw new RangeError('bad UIntBase128')
    value = value * 128 + (b & 0x7f)
    if (!(b & 0x80)) return [value, at + i + 1]
  }
  throw new RangeError('UIntBase128 too long')
}

function woff2NameTable(buf) {
  // Collections carry an extra directory before the stream; not worth the code for an alias check.
  if (tag(buf, 4) === 'ttcf') return null
  const numTables = buf.readUInt16BE(12), compressed = buf.readUInt32BE(20)
  if (numTables > FONT_LIMITS.maxTables) return null
  let p = 48, offset = 0, name = null
  for (let i = 0; i < numTables; i++) {
    const flags = buf[p++], index = flags & 0x3f
    const t = index === 63 ? tag(buf, p) : WOFF2_TAGS[index]
    if (index === 63) p += 4
    let length
    ;[length, p] = base128(buf, p)
    // glyf/loca: version 3 is the null transform; every other table: version 0 is.
    const transformed = t === 'glyf' || t === 'loca' ? flags >> 6 !== 3 : flags >> 6 !== 0
    if (transformed) [length, p] = base128(buf, p)
    if (t === 'name') name = { offset, length, transformed }
    // Tables sit back to back in the decompressed stream, in directory order, without padding.
    offset += length
  }
  if (!name || name.transformed || name.offset + name.length > FONT_LIMITS.decompressed || p + compressed > buf.length) return null
  const stream = brotliDecompressSync(buf.subarray(p, p + compressed), { maxOutputLength: FONT_LIMITS.decompressed })
  return name.offset + name.length <= stream.length ? stream.subarray(name.offset, name.offset + name.length) : null
}

const utf16be = (b) => { const even = Buffer.from(b.subarray(0, b.length & ~1)); return even.swap16().toString('utf16le') }

/**
 * Family name from a raw `name` table: typographic family (16) over legacy family (1), Windows or
 * Unicode records over Mac ones, US English first.
 * @param {Buffer} table
 * @returns {string | null}
 */
export function familyFromNameTable(table) {
  const count = Math.min(table.readUInt16BE(2), FONT_LIMITS.maxNameRecords), strings = table.readUInt16BE(4)
  let best = null, bestScore = -1
  for (let i = 0; i < count; i++) {
    const p = 6 + i * 12
    if (p + 12 > table.length) break
    const platform = table.readUInt16BE(p), encoding = table.readUInt16BE(p + 2), lang = table.readUInt16BE(p + 4), id = table.readUInt16BE(p + 6)
    const length = table.readUInt16BE(p + 8), start = strings + table.readUInt16BE(p + 10)
    if ((id !== 1 && id !== 16) || start + length > table.length) continue
    const raw = table.subarray(start, start + length)
    let s
    if (platform === 3 || platform === 0) s = utf16be(raw)
    else if (platform === 1 && encoding === 0) s = raw.toString('latin1')
    else continue
    s = s.replace(/[\u0000-\u001f]/g, '').trim()
    if (!s) continue
    const score = (id === 16 ? 100 : 0) + (platform === 3 ? 20 : platform === 0 ? 10 : 0) + (lang === 0x409 || (platform === 1 && lang === 0) ? 5 : 0)
    if (score > bestScore) { best = s; bestScore = score }
  }
  return best ? best.slice(0, 120) : null
}

/**
 * Family name stored in font bytes (TTF, OTF, TTC, WOFF, WOFF2), or null for anything else or
 * anything malformed.
 * @param {Buffer | Uint8Array} bytes
 * @returns {string | null}
 */
export function familyFromFontBytes(bytes) {
  try {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (buf.length < 48 || buf.length > FONT_LIMITS.fontBytes) return null
    const sig = tag(buf, 0)
    let table = null
    if (sig === '\0\x01\0\0' || sig === 'true' || sig === 'OTTO') table = sfntNameTable(buf)
    else if (sig === 'ttcf') table = buf.readUInt32BE(8) ? sfntNameTable(buf, buf.readUInt32BE(12)) : null
    else if (sig === 'wOFF') table = woffNameTable(buf)
    else if (sig === 'wOF2') table = woff2NameTable(buf)
    return table && table.length >= 6 ? familyFromNameTable(table) : null
  } catch {
    return null
  }
}

/**
 * Bytes of a base64 `data:` URL, or null (not base64, too big, not a data URL).
 * @param {string} url
 */
export function dataUrlBytes(url) {
  const m = /^data:[^,]*?;base64,/i.exec(url)
  if (!m) return null
  const payload = url.slice(m[0].length)
  if (payload.length > (FONT_LIMITS.fontBytes * 4) / 3 + 8) return null
  return Buffer.from(payload, 'base64')
}

const FILE_NAME_TOKEN = /^(?:\d+|v|[a-z]?\d+[a-z0-9]*|thin|hairline|extra|ultra|semi|demi|light|extralight|ultralight|regular|book|normal|roman|medium|semibold|demibold|bold|extrabold|ultrabold|black|heavy|italic|oblique|variable|var|vf|font|web|webfont|wght|opsz|wdth|slnt|ital|latin|ext|cyrillic|greek|vietnamese|subset|min|pt)$/

/** Lowercase words of a file or package name: "IBMPlexMono-Bold" → ibm plex mono bold. */
const words = (s) => s
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .replace(/([a-z])(\d)/gi, '$1 $2')
  .toLowerCase()
  .split(/[^a-z0-9]+/)
  .filter(Boolean)

/**
 * Listed family (banlist or grey list) a font URL points at, from the gstatic slug, a fontsource
 * package or file name, or the file name. The family's words must open the name and be followed by
 * nothing or a style, weight, subset, axis or version word, so "interstate-regular.woff2" is not
 * Inter, "RobotoMono-Regular.woff2" is not Roboto and "InterTight-Bold.ttf" is Inter Tight. A
 * fontsource package of an unlisted family gives null, whatever its file names say.
 * @param {string} url
 * @param {string[]} families
 * @returns {{ family: string, via: string } | null}
 */
export function familyFromUrl(url, families) {
  let u
  try { u = new URL(url, 'file:///') } catch { return null }
  if (u.protocol === 'data:' || u.protocol === 'blob:') return null
  const entries = families.map((family) => ({ family, words: normalizeFamily(family).split(/[\s-]+/).filter(Boolean) }))
  const compact = (w) => w.join('')
  let pathname = u.pathname
  try { pathname = decodeURIComponent(pathname) } catch { /* keep it encoded */ }
  if (/(^|\.)fonts\.gstatic\.com$/i.test(u.hostname)) {
    const slug = /^\/s\/([a-z0-9]+)\//i.exec(pathname)?.[1]?.toLowerCase()
    const hit = slug && entries.find((e) => compact(e.words) === slug)
    return hit ? { family: hit.family, via: 'Google Fonts URL' } : null
  }
  const opening = (name) => {
    const w = words(name)
    let best = null
    for (const e of entries) {
      const n = e.words.length
      const split = w.length >= n && e.words.every((x, i) => w[i] === x)
      const matches = split || w[0] === compact(e.words)
      // "RobotoMono-Regular" is Roboto Mono, a family of its own: the word after the family's
      // words must be a style, weight, subset, axis or version token, never another name word.
      const rest = w.slice(split ? n : 1)
      if (matches && (!rest.length || FILE_NAME_TOKEN.test(rest[0])) && (!best || n > best.words.length)) best = e
    }
    return best
  }
  const pkg = /@fontsource(?:-variable)?\/([a-z0-9-]+)/i.exec(pathname)?.[1]
  const fromPkg = pkg && entries.find((e) => compact(e.words) === pkg.replace(/-/g, '').toLowerCase())
  if (fromPkg) return { family: fromPkg.family, via: 'fontsource package in the URL' }
  if (pkg) return null // a fontsource package of some other family: its file names repeat that name
  const base = path.posix.basename(pathname)
  if (!FONT_FILE.test(base)) return null
  const hit = opening(base.replace(FONT_FILE, ''))
  return hit ? { family: hit.family, via: `font file name ${base}` } : null
}

/**
 * Real path of a local file inside one of `roots` (symlinks resolved) and at most `maxBytes`, or null.
 * @param {string} file
 * @param {string[]} roots real paths
 * @param {number} maxBytes
 */
export function insideRoots(file, roots, maxBytes) {
  try {
    if (!existsSync(file)) return null
    const real = realpathSync(file)
    if (!roots.some((r) => real === r || real.startsWith(r.endsWith(path.sep) ? r : r + path.sep))) return null
    const s = statSync(real)
    return s.isFile() && s.size <= maxBytes ? real : null
  } catch {
    return null
  }
}

const localFont = (file, roots) => (FONT_FILE.test(file) ? insideRoots(file, roots, FONT_LIMITS.fontBytes) : null)

/**
 * @typedef {{ left: number, cache: Map<string, { family: string, via: string } | null> }} FontBudget
 *   One per scan: font decodes left (cache hits are free; duplicates are common) and the results so far.
 */

/** @returns {FontBudget} */
export const fontBudget = () => ({ left: FONT_LIMITS.resolvePerScan, cache: new Map() })

const decode = (key, budget, read) => {
  if (budget.cache.has(key)) return budget.cache.get(key)
  if (budget.left <= 0) return null
  budget.left--
  const result = read()
  budget.cache.set(key, result)
  return result
}

/**
 * Family stored in the font a src URL points at, when its bytes are available: an embedded data:
 * URL, a font response captured by the browser, or a local file inside `roots`.
 * Returns null when the bytes could not be read or parsed (or the budget is spent).
 * @param {string} url absolute, data:, file:, or relative to `baseDir`
 * @param {{ bodies?: Map<string, Buffer>, baseDir?: string, roots?: string[], budget?: FontBudget }} ctx
 * @returns {{ family: string, via: string } | null}
 */
export function readFontFamily(url, { bodies, baseDir, roots = [], budget = fontBudget() }) {
  const named = (family, via) => (family ? { family, via } : null)
  if (/^data:/i.test(url)) {
    const key = `data:${createHash('sha1').update(url).digest('hex')}`
    return decode(key, budget, () => named(familyFromFontBytes(dataUrlBytes(url) ?? Buffer.alloc(0)), 'embedded font name table'))
  }
  const body = bodies?.get(url)
  if (body) return decode(`body:${url}`, budget, () => named(familyFromFontBytes(body), `name table of ${shortUrl(url)}`))
  let file = null
  if (/^file:/i.test(url)) { try { file = fileURLToPath(url.replace(/[?#].*$/, '')) } catch { file = null } }
  else if (baseDir && !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) {
    let rel = url.replace(/[?#].*$/, '')
    try { rel = decodeURIComponent(rel) } catch { /* keep it */ }
    file = rel.startsWith('/') ? null : path.resolve(baseDir, rel)
  }
  const local = file && roots.length ? localFont(file, roots) : null
  if (local) return decode(`file:${local}`, budget, () => named(familyFromFontBytes(readFileSync(local)), `name table of ${path.basename(local)}`))
  return null
}

const shortUrl = (url) => { try { const u = new URL(url); return path.posix.basename(u.pathname) || u.hostname } catch { return url.slice(0, 60) } }

const STYLE_WORDS = /\s+(thin|hairline|extra ?light|ultra ?light|light|regular|book|normal|medium|semi ?bold|demi ?bold|bold|extra ?bold|ultra ?bold|black|heavy|italic|oblique|\d+ ?pt)$/i

/**
 * Classifies a real family name, also without trailing style words ("Inter 18pt", "Manrope
 * ExtraBold" in a legacy nameID 1). Returns the listed spelling.
 * @param {string} name
 * @param {ReturnType<import('./fonts.js').createMatcher>} matcher
 * @returns {{ cls: 'banned' | 'template' | 'grey', family: string } | null}
 */
export function classifyReal(name, matcher) {
  for (let n = name, i = 0; n && i < 4; i++) {
    const cls = matcher.classify(n)
    if (cls === 'banned' || cls === 'template' || cls === 'grey') return { cls, family: matcher.entry(n)?.family ?? n }
    const next = n.replace(STYLE_WORDS, '')
    if (next === n) break
    n = next
  }
  return null
}

/**
 * Maps @font-face aliases to listed families. An alias that is itself on a list, or whose font is
 * not on one, is left out: the usual family-name check handles it. When any src of a face can be
 * read, the name table is final for that face; file names are only a fallback when none can be.
 * @param {Array<{ family: string, src: string[] }>} faces
 * @param {ReturnType<import('./fonts.js').createMatcher>} matcher
 * @param {{ bodies?: Map<string, Buffer>, baseDir?: string, roots?: string[], budget?: FontBudget }} [ctx]
 *   budget: shared across every file or page of one scan
 * @returns {Map<string, { alias: string, real: string, via: string, cls: 'banned' | 'template' | 'grey' }>} keyed by matcher.canon(alias)
 */
export function resolveAliases(faces, matcher, ctx = {}) {
  const families = matcher.listedFamilies()
  const rank = { banned: 3, template: 2, grey: 1 } // several faces under one alias: the strictest list wins
  const budget = ctx.budget ?? fontBudget()
  const out = new Map()
  for (const face of faces.slice(0, 200)) {
    if (!face.family || matcher.classify(face.family)) continue
    const key = matcher.canon(face.family)
    if (out.get(key)?.cls === 'banned') continue
    const src = face.src.slice(0, 8)
    let found = null
    for (const url of src) if ((found = readFontFamily(url, { ...ctx, budget }))) break
    // Unreadable or unparseable everywhere: the file names are all that is left.
    if (!found) for (const url of src) if ((found = familyFromUrl(url, families))) break
    const real = found && classifyReal(found.family, matcher)
    if (real && rank[real.cls] > (rank[out.get(key)?.cls] ?? 0)) out.set(key, { alias: face.family, real: real.family, via: found.via, cls: real.cls })
  }
  return out
}

/** Evidence text: `Garden → Cormorant Garamond (from embedded font name table)`. */
export const aliasEvidence = (a) => `${a.alias} → ${a.real} (from ${a.via})`
