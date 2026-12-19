/**
 * URL safety for the browser runner: only http(s), no credentials, and no private, loopback,
 * link-local or metadata addresses unless --allow-private is given (SSRF protection in CI).
 * The literal host `localhost` is allowed so local dev servers can be scanned.
 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/**
 * Expands an IPv6 address to 8 numeric groups (a dotted IPv4 tail becomes two groups).
 * @param {string} ip
 * @returns {number[] | null}
 */
export function ipv6Groups(ip) {
  let x = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(x)
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number)
    x = x.slice(0, dotted.index) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16)
  }
  const halves = x.split('::')
  if (halves.length > 2) return null
  const part = (s) => (s ? s.split(':') : [])
  const head = part(halves[0]), tail = halves.length === 2 ? part(halves[1]) : []
  const fill = 8 - head.length - tail.length
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return null
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...tail].map((g) => parseInt(g, 16))
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null
}

/**
 * The IPv4 address an IPv6 address carries: mapped (::ffff:0:0/96), SIIT (::ffff:0:0:0/96),
 * IPv4-compatible (::/96), 6to4 (2002::/16) and NAT64 (64:ff9b::/96).
 * @param {string} ip
 * @returns {string | null}
 */
export function embeddedIPv4(ip) {
  const g = ipv6Groups(ip)
  if (!g) return null
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
  const zero = (from, to) => g.slice(from, to).every((x) => x === 0)
  if (zero(0, 5) && g[5] === 0xffff) return v4(g[6], g[7])
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return v4(g[6], g[7])
  if (zero(0, 6) && (g[6] || g[7] > 1)) return v4(g[6], g[7])
  if (g[0] === 0x2002) return v4(g[1], g[2])
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return v4(g[6], g[7])
  return null
}

/** @param {string} ip */
export function isPrivateAddress(ip) {
  const v = isIP(ip)
  if (v === 4) {
    const [a, b, c] = ip.split('.').map(Number)
    // 192.0.0.0/24 (IETF) and 192.0.2.0/24 (TEST-NET-1) only: 192.0.78.x hosts WordPress.com.
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  if (v === 6) {
    const x = ip.toLowerCase()
    const g = ipv6Groups(x)
    if (x === '::' || x === '::1' || (g && g.slice(0, 7).every((n) => n === 0) && g[7] <= 1)) return true
    // The URL parser writes mapped addresses in hex (::ffff:7f00:1); 6to4, NAT64, SIIT and
    // IPv4-compatible addresses carry an IPv4 address too: check the address they carry.
    const carried = embeddedIPv4(x)
    if (carried) return isPrivateAddress(carried)
    return /^(fc|fd|fe[89ab]|ff)/.test(x) || x.startsWith('64:ff9b:') || x.startsWith('2001:db8')
  }
  return true
}

/**
 * @param {string} raw
 * @returns {URL}
 */
export function parseTargetUrl(raw) {
  let url
  try { url = new URL(raw) } catch { throw Object.assign(new Error(`Not a valid URL: ${raw}`), { code: 'SLOP_INVALID' }) }
  if (!['http:', 'https:'].includes(url.protocol)) throw Object.assign(new Error('Only http(s) URLs can be scanned'), { code: 'SLOP_INVALID' })
  if (url.username || url.password) throw Object.assign(new Error('URLs with credentials are refused'), { code: 'SLOP_INVALID' })
  return url
}

/**
 * Creates a cached host checker. Returns true when requests to `hostname` are allowed.
 * @param {{ allowPrivate?: boolean, allowLocalhost?: boolean, resolve?: (host: string) => Promise<string[]> }} [opts]
 */
export function createHostGuard({ allowPrivate = false, allowLocalhost = false, resolve } = {}) {
  const cache = new Map()
  const resolver = resolve ?? (async (host) => (await lookup(host, { all: true, verbatim: true })).map((r) => r.address))
  return async function allowed(hostname) {
    if (allowPrivate) return true
    const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (allowLocalhost && (host === 'localhost' || host === '127.0.0.1' || host === '::1')) return true
    if (!cache.has(host)) {
      cache.set(host, (async () => {
        if (isIP(host)) return !isPrivateAddress(host)
        if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) return false
        try { return (await resolver(host)).every((ip) => !isPrivateAddress(ip)) } catch { return false }
      })())
    }
    return cache.get(host)
  }
}
