import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { dropCopiedSchemasFromLargeRows } from './oversized-rows'

const request = (id: string) => ({
  id,
  kind: 'request',
  name: id,
  responses: [],
  openApiSchemas: { User: { type: 'object', description: 'x'.repeat(200) } },
})

function openDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE commits (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, data TEXT NOT NULL);
  `)
  const tree = [request('r1'), { id: 'f1', kind: 'folder', name: 'Users', children: [request('r2')] }]
  const big = JSON.stringify({ id: 'big', tree, baseTree: tree })
  db.prepare('INSERT INTO workspaces (id, data) VALUES (?, ?)').run('big', big)
  db.prepare('INSERT INTO workspaces (id, data) VALUES (?, ?)').run('small', JSON.stringify({ id: 'small', tree: [request('r3')] }))
  db.prepare('INSERT INTO commits (id, workspace_id, data) VALUES (?, ?, ?)').run('c1', 'big', JSON.stringify({ id: 'c1', tree }))
  db.prepare('INSERT INTO workspaces (id, data) VALUES (?, ?)').run('broken', `not json ${'x'.repeat(600)}`)
  return db
}

const dataOf = (db: DatabaseSync, table: string, id: string) =>
  (db.prepare(`SELECT data FROM ${table} WHERE id = ?`).get(id) as { data: string }).data

describe('dropCopiedSchemasFromLargeRows', () => {
  it('removes the copied schemas from rows over the limit and keeps everything else', () => {
    const db = openDatabase()

    expect(dropCopiedSchemasFromLargeRows(db, 500)).toBe(2)

    const big = JSON.parse(dataOf(db, 'workspaces', 'big'))
    expect(dataOf(db, 'workspaces', 'big')).not.toContain('openApiSchemas')
    expect(big.tree[1].children[0]).toEqual({ id: 'r2', kind: 'request', name: 'r2', responses: [] })
    expect(big.baseTree).toHaveLength(2)
    expect(dataOf(db, 'commits', 'c1')).not.toContain('openApiSchemas')
    expect(dataOf(db, 'workspaces', 'small')).toContain('openApiSchemas')
    expect(dataOf(db, 'workspaces', 'broken')).toMatch(/^not json/)
  })
})
