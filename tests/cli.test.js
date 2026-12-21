import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runCli } from './helpers.js'

test('--help and --version', () => {
  assert.match(runCli(['--help']).stdout, /signal for review, not a verdict/)
  assert.match(runCli(['--version']).stdout, /^\d+\.\d+\.\d+/)
})

test('source scan: exit 2 on P1, Markdown on stdout', () => {
  const r = runCli(['tests/fixtures/source/slop', '--no-config'])
  assert.equal(r.code, 2, r.stderr)
  assert.match(r.stdout, /# slop-verifier report/)
  assert.match(r.stdout, /P1 · Typeface from the banlist/)
})

test('clean scan exits 0; --fail-on none always 0; --fail-on P3 catches grey fonts', () => {
  assert.equal(runCli(['tests/fixtures/source/clean', '--no-config']).code, 0)
  assert.equal(runCli(['tests/fixtures/source/slop', '--no-config', '--fail-on', 'none']).code, 0)
  const noP1 = runCli(['tests/fixtures/source/slop', '--no-config', '--rule', 'banned-font=off', '--fail-on', 'P1'])
  assert.equal(noP1.code, 0, noP1.stderr)
  assert.equal(runCli(['tests/fixtures/source/slop', '--no-config', '--rule', 'banned-font=off', '--fail-on', 'P3']).code, 2)
})

test('--format json,sarif --out writes files', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'slop-out-'))
  const r = runCli(['tests/fixtures/source/slop', '--no-config', '--format', 'json,sarif,md', '--out', out, '--fail-on', 'none'])
  assert.equal(r.code, 0, r.stderr)
  for (const f of ['report.json', 'report.sarif', 'report.md']) assert.ok(existsSync(path.join(out, f)), f)
  const report = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'))
  assert.equal(report.schemaVersion, 1)
  assert.equal(JSON.parse(readFileSync(path.join(out, 'report.sarif'), 'utf8')).version, '2.1.0')
  assert.match(r.stdout, /P1 1 · P2 5 · P3 2/)
})

test('configuration errors exit 1: unknown rule, bad fail-on, bad format, strict + none, missing target', () => {
  for (const args of [
    ['tests/fixtures/source/slop', '--no-config', '--rule', 'nope=off'],
    ['tests/fixtures/source/slop', '--no-config', '--fail-on', 'P9'],
    ['tests/fixtures/source/slop', '--no-config', '--format', 'xml'],
    ['tests/fixtures/source/slop', '--no-config', '--preset', 'strict', '--fail-on', 'none'],
    ['does/not/exist', '--no-config'],
    ['tests/fixtures/source/slop', '--bogus-flag'],
  ]) {
    const r = runCli(args)
    assert.equal(r.code, 1, `${args.join(' ')} → ${r.code} ${r.stderr}`)
    assert.match(r.stderr, /slop-verifier:/)
  }
})

test('config file in cwd is picked up', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'slop-cwd-'))
  writeFileSync(path.join(dir, 'slop.config.yaml'), 'rules:\n  banned-font: P2\n')
  writeFileSync(path.join(dir, 'a.css'), 'body { font-family: Inter, sans-serif }\n')
  const r = runCli(['.'], { cwd: dir })
  assert.equal(r.code, 0, r.stderr)
  assert.match(r.stdout, /P2 · Typeface from the banlist/)
})

test('URL guard: private, loopback and credential URLs are refused before any browser starts', () => {
  for (const url of ['http://127.0.0.2/', 'http://10.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]:3000/', 'http://user:pass@example.com/', 'file:///etc/passwd']) {
    const r = runCli([url, '--no-config'])
    assert.equal(r.code, 1, `${url}: ${r.stderr}`)
    assert.match(r.stderr, /private|credentials|Only http|not found/, url)
  }
})

test('diff and rubric subcommands', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'slop-diff-'))
  runCli(['tests/fixtures/source/slop', '--no-config', '--format', 'json', '--out', path.join(out, 'a'), '--fail-on', 'none'])
  runCli(['tests/fixtures/source/slop', '--no-config', '--format', 'json', '--out', path.join(out, 'b'), '--fail-on', 'none', '--rule', 'grey-font=off'])
  const d = runCli(['diff', path.join(out, 'a/report.json'), path.join(out, 'b/report.json'), '--format', 'json'])
  assert.equal(d.code, 0, d.stderr)
  const diff = JSON.parse(d.stdout)
  assert.equal(diff.new.length, 0)
  assert.ok(diff.fixed.every((e) => e.rule === 'grey-font') && diff.fixed.length === 2)
  const t = runCli(['rubric', '--template'])
  assert.equal(Object.keys(JSON.parse(t.stdout).scores).length, 8)
})
