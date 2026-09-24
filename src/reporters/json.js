/** JSON reporter: the report object is already the v1 schema (schemas/report.schema.json). */
export function toJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`
}
