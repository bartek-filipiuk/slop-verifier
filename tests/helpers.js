import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const fixture = (p) => fileURLToPath(new URL(`fixtures/${p}`, import.meta.url))
export const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url))

/** Runs the CLI in a child process. */
export function runCli(args, { cwd = ROOT, input } = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, input, encoding: 'utf8', timeout: 120000 })
  return { code: res.status, stdout: res.stdout, stderr: res.stderr }
}

/** Same as runCli without blocking this process, for tests that also serve the scanned page. */
export function runCliAsync(args, { cwd = ROOT } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, timeout: 120000 })
    const out = { code: null, stdout: '', stderr: '' }
    child.stdout.on('data', (d) => { out.stdout += d })
    child.stderr.on('data', (d) => { out.stderr += d })
    child.on('close', (code) => resolve({ ...out, code }))
  })
}

/** Skip reason for browser tests, or false when Playwright + Chromium are usable. */
export async function browserSkip() {
  if (process.env.SLOP_SKIP_BROWSER) return 'SLOP_SKIP_BROWSER is set'
  try {
    const { chromium } = await import('playwright')
    const browser = await chromium.launch({ headless: true })
    await browser.close()
    return false
  } catch (error) {
    return `Playwright/Chromium not available: ${error.message.split('\n')[0]}`
  }
}
