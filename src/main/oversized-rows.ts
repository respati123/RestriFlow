import type { DatabaseSync } from 'node:sqlite'

// Older imports copied every reachable OpenAPI schema into each request, which made some rows hundreds of MB.
// Parsing such a row runs the main process out of memory at startup, so the copies are removed inside SQLite,
// without loading the row into JavaScript. The requests stay; their docs then show schema names.
export const MAX_ROW_CHARS = 64 * 1024 * 1024
// SQLite builds before 3.48 allow 127 function arguments.
const PATHS_PER_UPDATE = 100

export function dropCopiedSchemasFromLargeRows(db: DatabaseSync, maxChars = MAX_ROW_CHARS): number {
  let shrunk = 0
  for (const table of ['workspaces', 'commits']) {
    const rows = db.prepare(`SELECT id FROM ${table} WHERE length(data) > ?`).all(maxChars) as Array<{ id: string }>
    for (const { id } of rows) {
      try {
        const paths = (
          db
            .prepare(`SELECT j.fullkey AS path FROM ${table} AS t, json_tree(t.data) AS j WHERE t.id = ? AND j.key = 'openApiSchemas'`)
            .all(id) as Array<{ path: string }>
        ).map((row) => row.path)
        if (!paths.length) continue
        for (let start = 0; start < paths.length; start += PATHS_PER_UPDATE) {
          const batch = paths.slice(start, start + PATHS_PER_UPDATE)
          db.prepare(`UPDATE ${table} SET data = json_remove(data, ${batch.map(() => '?').join(', ')}) WHERE id = ?`).run(...batch, id)
        }
        shrunk++
      } catch (error) {
        // A row that is not valid JSON is left as it is; loading it reports the damage as before.
        console.error(`Could not shrink ${table} row ${id}:`, error)
      }
    }
  }
  return shrunk
}
