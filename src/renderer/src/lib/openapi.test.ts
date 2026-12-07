// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { importOpenApi } from '@/lib/openapi'
import type { ApiNode, RequestNode } from '@/shared/models/api-node.model'

// A spec whose schemas each reference the next `links` schemas, so every endpoint reaches most of them.
function linkedSpec(endpoints: number, schemaCount: number, links: number): string {
  const schemas: Record<string, unknown> = {}
  for (let s = 0; s < schemaCount; s++) {
    const properties: Record<string, unknown> = {}
    for (let p = 0; p < 20; p++) properties[`field${p}`] = { type: 'string', description: `Field ${p} of entity ${s}, shown in the docs.` }
    for (let l = 1; l <= links; l++) properties[`relation${l}`] = { $ref: `#/components/schemas/Entity${(s + l) % schemaCount}` }
    schemas[`Entity${s}`] = { type: 'object', properties }
  }
  const paths: Record<string, unknown> = {}
  for (let e = 0; e < endpoints; e++)
    paths[`/resource${e}`] = {
      get: {
        responses: {
          200: {
            description: 'OK',
            content: { 'application/json': { schema: { $ref: `#/components/schemas/Entity${e % schemaCount}` } } },
          },
        },
      },
    }
  return JSON.stringify({ openapi: '3.0.3', info: { title: 'Linked', version: '1' }, paths, components: { schemas } })
}

const requestsOf = (tree: ApiNode[]): RequestNode[] => tree.flatMap((node) => (node.kind === 'folder' ? requestsOf(node.children) : [node]))

describe('importOpenApi', () => {
  it('keeps the referenced schemas of each request when they fit', () => {
    const imported = importOpenApi(linkedSpec(5, 10, 2))
    expect(imported.schemasSkipped).toBe(false)
    expect(Object.keys(requestsOf(imported.tree)[0].openApiSchemas ?? {})).toHaveLength(10)
  })

  it('skips the copied schemas when they would make the workspace too large', () => {
    const imported = importOpenApi(linkedSpec(200, 400, 3))
    expect(imported.requestCount).toBe(200)
    expect(imported.schemasSkipped).toBe(true)
    expect(requestsOf(imported.tree).every((request) => request.openApiSchemas === undefined)).toBe(true)
    expect(JSON.stringify(imported.tree).length).toBeLessThan(10 * 1024 * 1024)
  })
})
