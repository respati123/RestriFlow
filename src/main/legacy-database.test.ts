import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { migrateLegacyDatabase } from './legacy-database'

// Creates <base>/<folder>/workspace.sqlite with the given number of commits.
function makeDatabase(base: string, folder: string, commits: number): string {
  const dir = join(base, folder)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'workspace.sqlite')
  const db = new DatabaseSync(file)
  db.exec(
    'CREATE TABLE workspaces (id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE commits (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, data TEXT NOT NULL);',
  )
  for (let i = 0; i < commits; i++) db.prepare('INSERT INTO commits (id, workspace_id, data) VALUES (?, ?, ?)').run(`c${i}`, 'ws', '{}')
  db.close()
  return file
}

const commitsIn = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true })
  const n = (db.prepare('SELECT count(*) AS n FROM commits').get() as { n: number }).n
  db.close()
  return n
}

describe('migrateLegacyDatabase', () => {
  it('copies the old commit history into an empty new database', () => {
    const base = mkdtempSync(join(tmpdir(), 'legacy-db-'))
    makeDatabase(base, 'api-documentation-bit', 3)
    const userData = join(base, 'RestriFlow')
    makeDatabase(base, 'RestriFlow', 0)

    expect(migrateLegacyDatabase(userData)).toBe(true)

    expect(commitsIn(join(userData, 'workspace.sqlite'))).toBe(3)
    expect(readdirSync(userData).some((name) => name.startsWith('workspace.sqlite.before-migration-'))).toBe(true)
  })

  it('does nothing when the new database already has commits', () => {
    const base = mkdtempSync(join(tmpdir(), 'legacy-db-'))
    makeDatabase(base, 'api-documentation-bit', 3)
    const userData = join(base, 'RestriFlow')
    makeDatabase(base, 'RestriFlow', 1)

    expect(migrateLegacyDatabase(userData)).toBe(false)
    expect(commitsIn(join(userData, 'workspace.sqlite'))).toBe(1)
  })

  it('does nothing when no old database has commits', () => {
    const base = mkdtempSync(join(tmpdir(), 'legacy-db-'))
    makeDatabase(base, 'api-documentation-bit', 0)
    const userData = join(base, 'RestriFlow')
    mkdirSync(userData, { recursive: true })

    expect(migrateLegacyDatabase(userData)).toBe(false)
    expect(readdirSync(userData)).toEqual([])
  })

  it('creates the new folder when the app has never run', () => {
    const base = mkdtempSync(join(tmpdir(), 'legacy-db-'))
    makeDatabase(base, 'restriflow', 2)
    const userData = join(base, 'RestriFlow')

    expect(migrateLegacyDatabase(userData)).toBe(true)
    expect(commitsIn(join(userData, 'workspace.sqlite'))).toBe(2)
  })
})
