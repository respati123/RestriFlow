import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

// Saved responses let one request use a value from another request's last successful response.
// They hold the response body and headers, which can contain tokens. They are local files only and are never synced.
// One file per request and environment, so each environment keeps its own token.

// Every 2xx response is kept. A response with any other status never replaces the saved one.
export const SAVED_RESPONSE_MIN_STATUS = 200
export const SAVED_RESPONSE_MAX_STATUS = 299

// Used as the environment part of the file name when no environment is active.
export const NO_ENVIRONMENT = 'no-env'

// Bodies above this size are cut off and marked truncated. A reference to a truncated body fails.
export const MAX_SAVED_BODY_BYTES = 1024 * 1024

const idPattern = /^[A-Za-z0-9_-]{1,128}$/
const fileNamePattern = /^([A-Za-z0-9_-]{1,128})\.([A-Za-z0-9_-]{1,128})\.json$/

// Ids from the renderer are checked against the same pattern before they reach a file path.
export const storeIdSchema = z.string().regex(idPattern)

const savedResponseSchema = z.object({
  savedAt: z.string(),
  status: z.number().int().min(SAVED_RESPONSE_MIN_STATUS).max(SAVED_RESPONSE_MAX_STATUS),
  statusText: z.string(),
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
  truncated: z.boolean(),
})

export type SavedResponse = z.infer<typeof savedResponseSchema>

export interface SaveResponseInput {
  workspaceId: string
  requestId: string
  environmentId: string | null
  status: number
  statusText: string
  url: string
  headers: Record<string, string>
  body: string
}

// Ids come from the app, but they become part of a file path, so anything outside a plain id is refused.
function assertSafeId(kind: 'workspace' | 'request' | 'environment', id: string): void {
  if (!idPattern.test(id)) throw new Error(`The ${kind} id cannot be used to save a response.`)
}

function environmentPart(environmentId: string | null): string {
  if (environmentId === null) return NO_ENVIRONMENT
  assertSafeId('environment', environmentId)
  return environmentId
}

export function responseFilePath(dataDir: string, workspaceId: string, requestId: string, environmentId: string | null): string {
  assertSafeId('workspace', workspaceId)
  assertSafeId('request', requestId)
  return join(dataDir, 'responses', workspaceId, `${requestId}.${environmentPart(environmentId)}.json`)
}

export function isSavedStatus(status: number): boolean {
  return status >= SAVED_RESPONSE_MIN_STATUS && status <= SAVED_RESPONSE_MAX_STATUS
}

// Writes to a temporary file first and then renames it, so a reader never sees a half-written file.
// Returns false, and writes nothing, when the status is not 2xx.
export async function saveResponse(dataDir: string, input: SaveResponseInput, now: Date = new Date()): Promise<boolean> {
  if (!isSavedStatus(input.status)) return false
  const file = responseFilePath(dataDir, input.workspaceId, input.requestId, input.environmentId)

  const bytes = Buffer.from(input.body, 'utf8')
  const truncated = bytes.byteLength > MAX_SAVED_BODY_BYTES
  const saved: SavedResponse = {
    savedAt: now.toISOString(),
    status: input.status,
    statusText: input.statusText,
    url: input.url,
    headers: input.headers,
    body: truncated ? bytes.subarray(0, MAX_SAVED_BODY_BYTES).toString('utf8') : input.body,
    truncated,
  }

  await mkdir(join(dataDir, 'responses', input.workspaceId), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(saved), { flag: 'wx' })
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
  return true
}

// Returns undefined when the request has never been saved in this environment. Throws when the file exists but is not valid.
export async function readSavedResponse(
  dataDir: string,
  workspaceId: string,
  requestId: string,
  environmentId: string | null,
): Promise<SavedResponse | undefined> {
  const file = responseFilePath(dataDir, workspaceId, requestId, environmentId)
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(`The saved response for "${requestId}" is not valid JSON.`)
  }
  const parsed = savedResponseSchema.safeParse(json)
  if (!parsed.success) throw new Error(`The saved response for "${requestId}" has an unexpected format.`)
  return parsed.data
}

// What the UI needs to list saved responses. The body is left out, so listing never sends bodies to the renderer.
export type SavedResponseSummary = {
  requestId: string
  savedAt: string
  status: number
  statusText: string
  truncated: boolean
}

async function readDirectory(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
}

// Lists the saved responses of one workspace in one environment, without their bodies. A file that cannot be read is skipped.
export async function listSavedResponses(
  dataDir: string,
  workspaceId: string,
  environmentId: string | null,
): Promise<SavedResponseSummary[]> {
  assertSafeId('workspace', workspaceId)
  const part = environmentPart(environmentId)
  const names = await readDirectory(join(dataDir, 'responses', workspaceId))
  const requestIds = names.flatMap((name) => {
    const match = fileNamePattern.exec(name)
    return match && match[2] === part ? [match[1]] : []
  })
  const summaries = await Promise.all(
    requestIds.map(async (requestId): Promise<SavedResponseSummary | undefined> => {
      try {
        const saved = await readSavedResponse(dataDir, workspaceId, requestId, environmentId)
        if (!saved) return undefined
        return { requestId, savedAt: saved.savedAt, status: saved.status, statusText: saved.statusText, truncated: saved.truncated }
      } catch {
        return undefined
      }
    }),
  )
  return summaries
    .filter((summary): summary is SavedResponseSummary => summary !== undefined)
    .sort((left, right) => left.requestId.localeCompare(right.requestId))
}

// Deletes the saved files that no longer belong to a request or environment of the workspace, and every file in the old one-file-per-request format.
// Called after a workspace is saved, so a deleted request's token does not stay on disk.
export async function pruneSavedResponses(
  dataDir: string,
  workspaceId: string,
  liveRequestIds: ReadonlySet<string>,
  liveEnvironmentIds: ReadonlySet<string>,
): Promise<void> {
  assertSafeId('workspace', workspaceId)
  const directory = join(dataDir, 'responses', workspaceId)
  const names = await readDirectory(directory)
  await Promise.all(
    names
      .filter((name) => name.endsWith('.json'))
      .filter((name) => {
        const match = fileNamePattern.exec(name)
        if (!match) return true
        const [, requestId, part] = match
        const environmentLive = part === NO_ENVIRONMENT || liveEnvironmentIds.has(part)
        return !liveRequestIds.has(requestId) || !environmentLive
      })
      .map((name) => rm(join(directory, name), { force: true })),
  )
}

// Deletes every saved response of a workspace. Called when the workspace is removed.
export async function removeSavedResponses(dataDir: string, workspaceId: string): Promise<void> {
  assertSafeId('workspace', workspaceId)
  await rm(join(dataDir, 'responses', workspaceId), { recursive: true, force: true })
}

// The request and environment ids a workspace still has. Saved responses for any other id are stale.
export function liveSavedResponseIds(workspace: { tree: unknown[]; variables?: { environments: Array<{ id: string }> } }): {
  requestIds: Set<string>
  environmentIds: Set<string>
} {
  const requestIds = new Set<string>()
  const visit = (nodes: unknown[]) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const item = node as { kind?: unknown; id?: unknown; children?: unknown }
      if (item.kind === 'request' && typeof item.id === 'string') requestIds.add(item.id)
      if (Array.isArray(item.children)) visit(item.children)
    }
  }
  visit(workspace.tree)
  return { requestIds, environmentIds: new Set((workspace.variables?.environments ?? []).map((environment) => environment.id)) }
}
