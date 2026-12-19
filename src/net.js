/**
 * URL safety for the browser runner: only http(s), no credentials, and no private, loopback,
 * link-local or metadata addresses unless --allow-private is given (SSRF protection in CI).
 * The literal host `localhost` is allowed so local dev servers can be scanned.
 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/** @param {string} ip */
export function isPrivateAddress(ip) {
  const v = isIP(ip)
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  if (v === 6) {
    const x = ip.toLowerCase()
    if (x === '::' || x === '::1') return true
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x)
    if (mapped) return isPrivateAddress(mapped[1])
    // The WHATWG URL parser writes mapped addresses in hex (::ffff:7f00:1), and 6to4 (2002::/16)
    // and NAT64 (64:ff9b::/96) carry an IPv4 address too: check the address they carry.
    const embedded = /^(?:::ffff:|(?:0{1,4}:){5}ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x) ?? /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(x)
    if (embedded) {
      const [hi, lo] = [parseInt(embedded[1], 16), parseInt(embedded[2], 16)]
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
    }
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
