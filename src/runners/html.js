/**
 * Ready-made HTML (a file on disk or stdin): rendered through the DOM runner, and the file plus
 * its local stylesheets go through the source runner, so findings get file:line locations too.
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { runDom } from './dom.js'

/** Local stylesheets and scripts referenced by an HTML document (relative URLs only). */
export function localAssets(html, dir) {
  const out = []
  for (const m of html.matchAll(/<(?:link|script)\b[^>]*?\b(?:href|src)=["']([^"'#?]+)[^"']*["'][^>]*>/gi)) {
    const ref = m[1]
    if (/^(?:[a-z]+:)?\/\//i.test(ref) || ref.startsWith('data:')) continue
    const file = path.resolve(dir, ref.replace(/^\//, ''))
    if (/\.(css|js|mjs)$/i.test(file) && file.startsWith(path.resolve(dir)) && existsSync(file)) out.push(file)
  }
  return [...new Set(out)]
}

/**
 * @param {{ file?: string, html?: string } & Omit<Parameters<typeof runDom>[0], 'target'>} opts
 */
export async function runHtml(opts) {
  if (opts.file) {
    const html = await readFile(opts.file, 'utf8')
    const dom = await runDom({ ...opts, target: { kind: 'file', value: opts.file } })
    return { ...dom, sourceFiles: [opts.file, ...localAssets(html, path.dirname(path.resolve(opts.file)))] }
  }
  const dom = await runDom({ ...opts, target: { kind: 'stdin', value: 'stdin', html: opts.html ?? '' } })
  return { ...dom, sourceFiles: [] }
}
