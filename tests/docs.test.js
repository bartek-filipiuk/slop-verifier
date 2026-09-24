import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { generateDocs } from '../scripts/gen-rules-doc.mjs'

test('generated docs are up to date (run npm run docs)', () => {
  for (const [file, content] of generateDocs()) {
    assert.equal(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), content, `${file} is stale: run npm run docs`)
  }
})
