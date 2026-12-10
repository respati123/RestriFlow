import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Folder names the app used for its data before the rename to RestriFlow. Electron picks the folder from the app name.
export const LEGACY_APP_FOLDERS = ['api-documentation-bit', 'RestriFlow', 'restriflow']

function commitCount(file: string): number {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return Number((db.prepare('SELECT count(*) AS n FROM commits').get() as { n: number }).n)
  } catch {
    return 0
  } finally {
    db.close()
  }
}

// Copies the local database from an older app folder when the current one has no commit history.
// The commit history is what push needs, so a fresh database after the rename blocks pushing.
// The current database is kept as workspace.sqlite.before-migration-<time> before it is replaced.
export function migrateLegacyDatabase(userDataDir: string, folders: readonly string[] = LEGACY_APP_FOLDERS): boolean {
  const target = join(userDataDir, 'workspace.sqlite')
  if (existsSync(target) && commitCount(target) > 0) return false

  const source = folders
    .map((folder) => join(dirname(userDataDir), folder, 'workspace.sqlite'))
    .filter((file) => file !== target && existsSync(file))
    .find((file) => commitCount(file) > 0)
  if (!source) return false

  mkdirSync(userDataDir, { recursive: true })
  if (existsSync(target)) renameSync(target, `${target}.before-migration-${Date.now()}`)
  const db = new DatabaseSync(source, { readOnly: true })
  try {
    // VACUUM INTO writes a consistent copy even when the old database has a WAL file.
    db.prepare('VACUUM INTO ?').run(target)
  } finally {
    db.close()
  }
  return true
}
