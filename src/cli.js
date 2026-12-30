#!/usr/bin/env node
/**
 * slop-verifier <url|dir|file.html|-> [options]
 * slop-verifier diff before.json after.json [--format md|json]
 * slop-verifier rubric --template | --answers answers.json [--merge report.json] [--out file]
 * slop-verifier review report.json [--out review.yaml] | --apply review.yaml [--config file] [--todo fix.md]
 *
 * Exit codes: 0 = nothing at or above --fail-on, 2 = findings at or above --fail-on,
 * 1 = configuration, input or render error.
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { parse as parseYaml } from 'yaml'
import { findConfig } from './config.js'
import { diffReports, diffToMarkdown } from './diff.js'
import { verify } from './index.js'
import { VERSION } from './meta.js'
import { toJson } from './reporters/json.js'
import { toMarkdown } from './reporters/markdown.js'
import { toSarif } from './reporters/sarif.js'
import { addExceptions, fixChecklist, readDecisions, reviewTemplate } from './review.js'
import { loadRubric, rubricTemplate, scoreRubric } from './rubric.js'

const HELP = `slop-verifier ${VERSION}: flags generic, template-like "AI slop" patterns in web pages.
A signal for review, not a verdict.

Usage
  slop-verifier <url | dir | file.html | -> [options]
  slop-verifier diff <before.json> <after.json> [--format md|json]
  slop-verifier rubric --template
  slop-verifier rubric --answers <answers.json> [--merge <report.json>] [--out <file>]
  slop-verifier review <report.json> [--out review.yaml]
  slop-verifier review --apply <review.yaml> [--config <file>] [--todo <fix.md>]

Review
  review <report.json>  write a review file: mark each open finding fix or keep (keep needs a reason)
  review --apply        keep → exceptions in the config (created as slop.config.yaml if there is none),
                        fix → a markdown checklist (stdout or --todo); applying twice adds nothing twice

Targets
  https://…            render in Chromium (needs the optional playwright peer dependency)
  ./dir                scan source files only (no browser)
  ./page.html          render the file and scan it with its local CSS/JS
  -                    read HTML from stdin (with --html -)

Options
  --src <dir,dir>      also scan source files (combine with a URL for file:line locations)
  --format <list>      md, json, sarif (comma separated; default md on stdout)
  --out <dir>          write report.{md,json,sarif} and screenshots into this directory
  --fail-on <level>    P1 (default), P2, P3 or none
  --preset <name>      default, strict or relaxed
  --config <file>      slop.config.{json,yaml,mjs}; default: searched from cwd upwards
  --no-config          ignore config files
  --rule <id=level>    override a rule: off, on, P1, P2, P3 (repeatable)
  --viewports <list>   desktop, mobile, desktop-dark (default desktop,mobile)
  --pages <list>       pages on the same origin, e.g. /,/pricing ("/" = the URL itself)
  --allow-private      allow private, loopback and link-local addresses
  --timeout <ms>       navigation timeout (default 45000)
  --screenshots        save viewport screenshots into --out
  --version, --help`

const fail = (message, code = 1) => { process.stderr.write(`slop-verifier: ${message}\n`); process.exitCode = code }
const list = (v) => (v === undefined ? undefined : String(v).split(',').map((s) => s.trim()).filter(Boolean))

async function readStdin() {
  const chunks = []
  for await (const c of process.stdin) chunks.push(c)
  return Buffer.concat(chunks).toString('utf8')
}

async function main(argv) {
  if (argv[0] === 'diff') {
    const { values, positionals } = parseArgs({ args: argv.slice(1), allowPositionals: true, options: { format: { type: 'string', default: 'md' } } })
    if (positionals.length !== 2) return fail('diff needs two report.json files')
    const [a, b] = positionals.map((p) => JSON.parse(readFileSync(p, 'utf8')))
    const d = diffReports(a, b)
    process.stdout.write(values.format === 'json' ? `${JSON.stringify(d, null, 2)}\n` : diffToMarkdown(d))
    return
  }
  if (argv[0] === 'review') {
    const { values, positionals } = parseArgs({ args: argv.slice(1), allowPositionals: true, options: { apply: { type: 'string' }, out: { type: 'string' }, config: { type: 'string' }, todo: { type: 'string' } } })
    if (!values.apply) {
      if (positionals.length !== 1) return fail('review needs one report.json (or --apply <review.yaml>)')
      const text = reviewTemplate(JSON.parse(await readFile(positionals[0], 'utf8')))
      if (values.out) {
        if (existsSync(values.out)) return fail(`${values.out} exists; it may hold decisions. Remove it or pick another --out`)
        await writeFile(values.out, text)
        process.stdout.write(`review file → ${values.out}\n`)
      } else process.stdout.write(text)
      return
    }
    const review = parseYaml(await readFile(values.apply, 'utf8'))
    const { exceptions, fix, keep, undecided } = readDecisions(review)
    let note = ''
    if (exceptions.length) {
      const file = values.config ?? findConfig() ?? 'slop.config.yaml'
      if (/\.(m?js)$/.test(file)) {
        process.stdout.write(`# ${file} is code, so it is not edited. Add these to its exceptions:\n${JSON.stringify(exceptions, null, 2)}\n`)
        return fail(`add the exceptions to ${file} by hand`)
      }
      const { text, added } = addExceptions(existsSync(file) ? await readFile(file, 'utf8') : '', file.endsWith('.json') ? 'json' : 'yaml', exceptions)
      if (added) await writeFile(file, text)
      note = ` → ${added} new exception${added === 1 ? '' : 's'} in ${file}${added < exceptions.length ? ` (${exceptions.length - added} already there)` : ''}`
    }
    const todo = fixChecklist(fix, review.target)
    if (values.todo && todo) await writeFile(values.todo, todo)
    else if (todo) process.stdout.write(todo)
    process.stderr.write(`keep ${keep.length}${note} · fix ${fix.length}${values.todo && todo ? ` → ${values.todo}` : ''} · undecided ${undecided.length}\n`)
    return
  }
  if (argv[0] === 'rubric') {
    const { values } = parseArgs({ args: argv.slice(1), options: { template: { type: 'boolean' }, answers: { type: 'string' }, merge: { type: 'string' }, out: { type: 'string' }, format: { type: 'string', default: 'json' } } })
    if (values.template) { process.stdout.write(`${JSON.stringify(rubricTemplate(), null, 2)}\n`); return }
    if (!values.answers) return fail('rubric needs --answers <file> (or --template)')
    const answers = JSON.parse(await readFile(values.answers, 'utf8'))
    const report = values.merge ? JSON.parse(await readFile(values.merge, 'utf8')) : null
    const rubric = scoreRubric(answers, { rubric: loadRubric(), report })
    const output = report ? { ...report, rubric } : rubric
    const text = values.format === 'md' && report ? toMarkdown(output) : `${JSON.stringify(output, null, 2)}\n`
    if (values.out) await writeFile(values.out, text)
    else process.stdout.write(text)
    return
  }

  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      src: { type: 'string' }, format: { type: 'string' }, out: { type: 'string' }, 'fail-on': { type: 'string' },
      preset: { type: 'string' }, config: { type: 'string' }, 'no-config': { type: 'boolean' }, rule: { type: 'string', multiple: true },
      viewports: { type: 'string' }, pages: { type: 'string' }, 'allow-private': { type: 'boolean' }, timeout: { type: 'string' },
      screenshots: { type: 'boolean' }, html: { type: 'string' }, url: { type: 'string' }, version: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) { process.stdout.write(`${HELP}\n`); return }
  if (values.version) { process.stdout.write(`${VERSION}\n`); return }
  if (positionals.length > 1) return fail(`one target at a time (got ${positionals.join(', ')})`)
  const target = values.url ?? (values.html === '-' ? '-' : positionals[0])
  const formats = list(values.format) ?? ['md']
  for (const f of formats) if (!['md', 'json', 'sarif'].includes(f)) return fail(`unknown format "${f}" (use md, json, sarif)`)
  /** @type {Record<string, string>} */
  const rules = {}
  for (const r of values.rule ?? []) {
    const [id, level] = r.split('=')
    if (!id || !level) return fail(`--rule expects id=level, got "${r}"`)
    rules[id.trim()] = level.trim()
  }
  const timeout = values.timeout ? Number(values.timeout) : undefined
  if (timeout !== undefined && !(timeout > 0)) return fail('--timeout must be a positive number of milliseconds')

  const { report, rules: effective } = await verify({
    target,
    src: list(values.src),
    html: target === '-' ? await readStdin() : undefined,
    configPath: values['no-config'] ? false : values.config,
    preset: values.preset,
    failOn: values['fail-on'],
    viewports: list(values.viewports),
    pages: list(values.pages),
    rules: Object.keys(rules).length ? rules : undefined,
    allowPrivate: values['allow-private'],
    timeout,
    screenshotDir: values.screenshots && values.out ? path.join(values.out, 'screenshots') : null,
  })

  const outputs = { md: () => toMarkdown(report), json: () => toJson(report), sarif: () => toSarif(report, effective) }
  const ext = { md: 'md', json: 'json', sarif: 'sarif' }
  if (values.out) {
    await mkdir(values.out, { recursive: true })
    for (const f of formats) await writeFile(path.join(values.out, `report.${ext[f]}`), outputs[f]())
    const s = report.summary
    for (const w of report.warnings ?? []) process.stderr.write(`slop-verifier: warning: ${w}\n`)
    process.stdout.write(`P1 ${s.P1} · P2 ${s.P2} · P3 ${s.P3}${s.accepted ? ` · accepted ${s.accepted}` : ''} → ${formats.map((f) => path.join(values.out, `report.${ext[f]}`)).join(', ')}\n${report.notice}\n`)
  } else {
    process.stdout.write(formats.length === 1 ? outputs[formats[0]]() : formats.map((f) => outputs[f]()).join('\n'))
  }
  const rendered = ['url', 'file', 'stdin'].includes(report.target.kind)
  if (rendered && !report.scope.pages.length) return fail('nothing was rendered')
  if (rendered && report.errors?.length && report.errors.filter((e) => e.includes(' @ ')).length >= report.scope.pages.length * report.scope.viewports.length) {
    return fail(`every page failed to render:\n  ${report.errors.join('\n  ')}`)
  }
  process.exitCode = report.summary.exitCode
}

main(process.argv.slice(2)).catch((error) => {
  fail(error.code === 'SLOP_INVALID' || error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' || error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE' ? error.message : (error.stack || error.message))
})
