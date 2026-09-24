/**
 * SARIF 2.1.0 reporter for GitHub code scanning. One result per evidence item.
 * P1 → error, P2 → warning, P3 → note. Source evidence → physicalLocation; DOM evidence →
 * artifactLocation.uri = page URL + logicalLocations[].fullyQualifiedName = CSS selector.
 * Accepted exceptions become suppressions with the justification.
 */
import { createHash } from 'node:crypto'
import { REPO_URL } from '../meta.js'

const LEVEL = { P1: 'error', P2: 'warning', P3: 'note' }
const PRECISION = { high: 'high', medium: 'medium', low: 'low' }

export function toSarifObject(report, rules) {
  const used = rules.filter((r) => r.enabled)
  const index = new Map(used.map((r, i) => [r.id, i]))
  const results = []
  for (const f of report.findings) {
    for (const e of f.evidence) {
      const location = e.via === 'source'
        ? { physicalLocation: { artifactLocation: { uri: encodeURI(e.file), uriBaseId: '%SRCROOT%' }, region: { startLine: e.line } } }
        : { physicalLocation: { artifactLocation: { uri: e.url } }, logicalLocations: [{ fullyQualifiedName: e.selector, kind: 'element' }] }
      const result = {
        ruleId: f.rule,
        ruleIndex: index.get(f.rule),
        level: LEVEL[f.severity],
        message: { text: `${f.title}: ${e.actual}${e.via === 'dom' ? ` (${e.viewport})` : ''}` },
        locations: [location],
        partialFingerprints: { 'slopVerifier/v1': createHash('sha1').update(`${f.rule}|${e.file ?? e.url}|${e.selector ?? ''}|${e.actual}`).digest('hex') },
        properties: { severity: f.severity, confidence: f.confidence, findingId: f.id },
      }
      if (e.via === 'dom' && f.related?.length) {
        result.relatedLocations = f.related.map((loc, id) => {
          const [file, line] = [loc.slice(0, loc.lastIndexOf(':')), Number(loc.slice(loc.lastIndexOf(':') + 1))]
          return { id, physicalLocation: { artifactLocation: { uri: encodeURI(file), uriBaseId: '%SRCROOT%' }, region: { startLine: line } } }
        })
      }
      if (e.exception) result.suppressions = [{ kind: 'external', status: 'accepted', justification: e.exception }]
      results.push(result)
    }
  }
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'slop-verifier',
          version: report.tool.version,
          semanticVersion: report.tool.version,
          informationUri: REPO_URL,
          rules: used.map((r) => ({
            id: r.id,
            name: r.id.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase()),
            shortDescription: { text: r.title },
            fullDescription: { text: r.why },
            help: { text: `${r.detect}\n\nFix: ${r.fix}`, markdown: `**How it is detected:** ${r.detect}\n\n**Fix:** ${r.fix}\n\nThis is a signal for review, not a verdict.` },
            helpUri: `${REPO_URL}/blob/main/docs/rules/${r.id}.md`,
            defaultConfiguration: { level: LEVEL[r.severity] },
            properties: { tags: ['design', 'ai-slop', r.kind], precision: PRECISION[r.confidence], severity: r.severity },
          })),
        },
      },
      automationDetails: { id: `slop-verifier/${report.target.kind}/` },
      invocations: [{ executionSuccessful: !(report.errors?.length), properties: { rulesetVersion: report.tool.rulesetVersion, banlistVersion: report.tool.banlistVersion, preset: report.scope.preset } }],
      results,
    }],
  }
}

export const toSarif = (report, rules) => `${JSON.stringify(toSarifObject(report, rules), null, 2)}\n`
