import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

export const NAME = 'slop-verifier'
export const VERSION = pkg.version
export const REPO_URL = 'https://github.com/bartek-filipiuk/slop-verifier'
export const NOTICE = 'This report is a signal for review, not a verdict. No finding does not mean good design, and a finding does not mean the page was made by AI.'
export const NO_FINDINGS = 'No rule fired. This is not an aesthetic approval.'
