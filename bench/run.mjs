#!/usr/bin/env node
/**
 * Benchmark: runs slop-verifier (URL + source at the pinned commit) on the public workshop mockups
 * and prints a Markdown table for the README.
 *
 *   node bench/run.mjs [--checkout DIR] [--update-readme] [--shots] [--out bench/out]
 *   node bench/run.mjs --control [--update-readme]
 *
 * Without --checkout the target repo is cloned into a temp directory and checked out at the pinned
 * sha. --shots writes before/after hero images (1440px) into docs/img/. --control scans the
 * human-designed sites from targets.json instead and counts how many of them each rule fires on.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { verify, VERSION } from '../src/index.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const targets = JSON.parse(readFileSync(new URL('targets.json', import.meta.url), 'utf8'))
const { values } = parseArgs({ options: { checkout: { type: 'string' }, 'update-readme': { type: 'boolean' }, shots: { type: 'boolean' }, control: { type: 'boolean' }, out: { type: 'string', default: path.join(ROOT, 'bench/out') } } })

const updateReadme = (mark, table) => {
  const readmePath = path.join(ROOT, 'README.md')
  const readme = readFileSync(readmePath, 'utf8')
  const re = new RegExp(`(<!-- ${mark}:start -->\\n)[\\s\\S]*?(\\n<!-- ${mark}:end -->)`)
  if (!re.test(readme)) throw new Error(`README.md has no <!-- ${mark}:start --> / <!-- ${mark}:end --> markers`)
  writeFileSync(readmePath, readme.replace(re, (_, a, b) => a + table + b))
  process.stderr.write(`README.md ${mark} table updated\n`)
}

if (values.control) {
  const queue = [...targets.controls], scanned = [], failed = []
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let url; (url = queue.shift());) {
      try {
        const { report } = await verify({ target: url, configPath: false, preset: 'default', viewports: ['desktop'], timeout: 20000 })
        if (report.errors?.length) failed.push({ url, error: report.errors[0] })
        else scanned.push({ url, summary: report.summary, warnings: report.warnings ?? [], findings: report.findings })
      } catch (error) { failed.push({ url, error: error.message.split('\n')[0] }) }
    }
  }))
  const byRule = new Map()
  for (const s of scanned) for (const f of s.findings) byRule.set(f.rule, { severity: f.severity, n: (byRule.get(f.rule)?.n ?? 0) + 1 })
  const share = (n) => `${n} (${Math.round(100 * n / scanned.length)}%)`
  const table = [
    `Run ${new Date().toISOString().slice(0, 10)} · preset \`default\` · home page, desktop 1440×900 · ${scanned.length} sites scanned, ${failed.length} could not be`,
    '',
    `Sites with a P1: **${share(scanned.filter((s) => s.summary.P1).length)}** · with a P2: **${share(scanned.filter((s) => s.summary.P2).length)}**`,
    '',
    '| Rule | Level | Sites it fires on |', '|---|---|---:|',
    ...[...byRule].sort((a, b) => a[1].severity.localeCompare(b[1].severity) || b[1].n - a[1].n).map(([rule, r]) => `| \`${rule}\` | ${r.severity} | ${r.n} |`),
  ].join('\n')
  mkdirSync(values.out, { recursive: true })
  writeFileSync(path.join(values.out, 'control.json'), `${JSON.stringify({ scanned, failed }, null, 2)}\n`)
  process.stdout.write(`${table}\n`)
  for (const f of failed) process.stderr.write(`not scanned: ${f.url} ${f.error}\n`)
  if (values['update-readme']) updateReadme('control', table)
  process.exit(0)
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
let checkout = values.checkout
if (!checkout) {
  checkout = mkdtempSync(path.join(tmpdir(), 'slop-bench-'))
  execFileSync('git', ['clone', '--quiet', targets.repo, checkout])
  git(checkout, 'checkout', '--quiet', targets.sha)
}
const head = git(checkout, 'rev-parse', 'HEAD')
if (head !== targets.sha) throw new Error(`Checkout is at ${head}, targets.json pins ${targets.sha}`)

const results = []
for (const build of targets.builds) {
  const url = new URL(`${build.id}/`, targets.baseUrl).href
  process.stderr.write(`→ ${build.id} … `)
  const { report } = await verify({
    target: url, src: [build.id], cwd: checkout, configPath: false, preset: 'default', failOn: 'none',
    viewports: ['desktop', 'mobile'], screenshotDir: path.join(values.out, 'shots', build.id),
  })
  const fired = report.findings.filter((f) => f.status === 'open').map((f) => {
    const fam = f.rule.endsWith('-font') ? [...new Set(f.evidence.map((e) => /"([^"]+)"/.exec(e.actual)?.[1]).filter(Boolean).map((x) => x.replace(/^\w/, (c) => c.toUpperCase())))] : []
    return { rule: f.rule, severity: f.severity, detail: fam.join(', ') }
  })
  results.push({ ...build, url, summary: report.summary, fired, errors: report.errors ?? [] })
  process.stderr.write(`P1 ${report.summary.P1} · P2 ${report.summary.P2} · P3 ${report.summary.P3}\n`)
}

const ruleset = results.length ? (await verify({ target: path.join(checkout, targets.builds[0].id), cwd: checkout, configPath: false, failOn: 'none' })).report.tool : null
const date = new Date().toISOString().slice(0, 10)
const lines = [
  `Run ${date} · slop-verifier ${VERSION} · ruleset ${ruleset.rulesetVersion} · banlist ${ruleset.banlistVersion} · preset \`default\`, no config · URL + source · viewports 1440×900 and 390×844 · source commit [\`${targets.sha.slice(0, 7)}\`](${targets.repo}/commit/${targets.sha})`,
  '',
  '| Build | P1 | P2 | P3 | Rules that fired |',
  '|---|---:|---:|---:|---|',
  ...results.map((r) => `| [${r.label}](${r.url}) | ${r.summary.P1} | ${r.summary.P2} | ${r.summary.P3} | ${r.fired.map((f) => `${f.severity} \`${f.rule}\`${f.detail ? ` (${f.detail})` : ''}`).join(', ') || '—'}${r.errors.length ? ` ⚠ ${r.errors.length} render errors` : ''} |`),
  '',
  'Counts are open findings grouped by rule (one rule = one finding, however many elements it hit). P3 is listed separately on purpose and is not added to P1/P2.',
]
const table = lines.join('\n')
mkdirSync(values.out, { recursive: true })
writeFileSync(path.join(values.out, 'results.json'), `${JSON.stringify({ date, version: VERSION, ruleset, sha: targets.sha, results }, null, 2)}\n`)
writeFileSync(path.join(values.out, 'RESULTS.md'), `${table}\n`)
process.stdout.write(`${table}\n`)

if (values['update-readme']) updateReadme('bench', table)

if (values.shots) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  const shot = (id) => {
    const dir = path.join(values.out, 'shots', id)
    const file = readdirSync(dir).find((f) => f.endsWith('-desktop.jpg'))
    return `data:image/jpeg;base64,${readFileSync(path.join(dir, file)).toString('base64')}`
  }
  const caption = (id) => {
    const r = results.find((x) => x.id === id)
    const rules = r.fired.map((f) => `${f.severity} ${f.rule}${f.detail ? ` (${f.detail})` : ''}`).join(' · ') || 'no rule fired'
    return `<b>${r.label}</b> — P1 ${r.summary.P1} · P2 ${r.summary.P2} · P3 ${r.summary.P3}<br><span>${rules}</span>`
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 200 }, deviceScaleFactor: 1 })
  mkdirSync(path.join(ROOT, 'docs/img'), { recursive: true })
  for (const [before, after] of targets.beforeAfter) {
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#f2f2f0;font:14px/1.4 system-ui,sans-serif;color:#1b1b1b">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:16px">
        ${[before, after].map((id) => `<figure style="margin:0"><img src="${shot(id)}" style="width:100%;display:block;border:1px solid #ccc"><figcaption style="padding-top:8px">${caption(id)}</figcaption></figure>`).join('')}
      </div></body></html>`)
    const file = path.join(ROOT, 'docs/img', `${before}-vs-${after}.jpg`)
    for (const quality of [72, 62, 52, 42]) {
      await page.screenshot({ path: file, type: 'jpeg', quality, fullPage: true })
      if (statSync(file).size < 300_000) break
    }
    process.stderr.write(`${path.relative(ROOT, file)} ${(statSync(file).size / 1024).toFixed(0)} KB\n`)
  }
  await browser.close()
}
if (!existsSync(path.join(values.out, 'RESULTS.md'))) process.exitCode = 1
