/**
 * Font banlist matching. Names are normalised (case, quotes, `+`, `_`, whitespace, "Variable"
 * suffixes, next/font hashed names) and compared as whole family names, so "Inter Tight" and
 * "Geist Mono" never match "Inter" / "Geist".
 */
import { readFileSync } from 'node:fs'

/**
 * @typedef {{ family: string, group?: string, sources?: string[], note?: string }} FontEntry
 * @typedef {{ version: string, date: string, banned: FontEntry[], grey: FontEntry[], system: string[],
 *   aliases: Record<string, string>, suffixAllow: string[] }} Banlist
 */

const DEFAULT_FILE = new URL('../rules/fonts-banlist.json', import.meta.url)

/** @param {string | URL} [file] @returns {Banlist} */
export function loadBanlist(file = DEFAULT_FILE) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

/**
 * Normalises one font-family name.
 * `__Inter_d65c78` / `__Inter_Fallback_d65c78` (next/font) → "inter"; `"Space+Grotesk"` → "space grotesk".
 * @param {unknown} name
 */
export function normalizeFamily(name) {
  let s = String(name ?? '').trim().replace(/^["']|["']$/g, '').trim()
  const nextFont = /^__(.+?)(?:_Fallback)?_[0-9a-f]{5,8}$/i.exec(s)
  if (nextFont) s = nextFont[1]
  return s
    .replace(/["']/g, '')
    .replace(/[+_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+(variable|vf)$/i, '')
    .toLowerCase()
}

/** First family of a CSS font-family value (`"Inter", system-ui` → "Inter"). */
export function firstFamily(value) {
  const m = /^\s*("[^"]*"|'[^']*'|[^,]*)/.exec(String(value ?? ''))
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : ''
}

/**
 * @param {Banlist} list
 * @param {{ banned?: { add?: string[], remove?: string[] }, grey?: { add?: string[], remove?: string[] } }} [overrides]
 */
export function createMatcher(list, overrides = {}) {
  const aliases = new Map(Object.entries(list.aliases ?? {}).map(([k, v]) => [normalizeFamily(k), normalizeFamily(v)]))
  const canon = (name) => { const n = normalizeFamily(name); return aliases.get(n) ?? n }
  const build = (entries, ov = {}) => {
    const map = new Map(entries.map((e) => [canon(e.family), e]))
    for (const f of ov.add ?? []) map.set(canon(f), { family: f, group: 'config' })
    for (const f of ov.remove ?? []) map.delete(canon(f))
    return map
  }
  const banned = build(list.banned, overrides.banned)
  const grey = build(list.grey, overrides.grey)
  const system = new Set((list.system ?? []).map(canon))
  return {
    canon,
    /** @returns {'banned' | 'grey' | 'system' | null} */
    classify(name) {
      const n = canon(name)
      if (!n) return null
      if (banned.has(n)) return 'banned'
      if (grey.has(n)) return 'grey'
      if (system.has(n)) return 'system'
      return null
    },
    banned: (name) => banned.get(canon(name)) ?? null,
    grey: (name) => grey.get(canon(name)) ?? null,
    bannedFamilies: () => [...banned.values()].map((e) => e.family),
    greyFamilies: () => [...grey.values()].map((e) => e.family),
    suffixAllow: list.suffixAllow ?? [],
  }
}
