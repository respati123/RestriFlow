// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  listSavedResponses,
  liveSavedResponseIds,
  MAX_SAVED_BODY_BYTES,
  pruneSavedResponses,
  readSavedResponse,
  removeSavedResponses,
  responseFilePath,
  saveResponse,
} from './response-store'

const base = {
  workspaceId: 'local-default',
  requestId: 'login-request',
  environmentId: 'env-dev',
  status: 200,
  statusText: 'OK',
  url: 'https://api.example.com/login',
  headers: { 'content-type': 'application/json', location: '/users/1' },
  body: '{"data":{"accessToken":"abc"}}',
}

let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'response-store-'))
})

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true })
})

describe('responseFilePath', () => {
  it('places one file per request and environment under responses/<workspaceId>/', () => {
    expect(responseFilePath(dataDir, 'local-default', 'login-request', 'env-dev')).toBe(
      join(dataDir, 'responses', 'local-default', 'login-request.env-dev.json'),
    )
  })

  it('uses no-env when no environment is active', () => {
    expect(responseFilePath(dataDir, 'local-default', 'login-request', null)).toBe(
      join(dataDir, 'responses', 'local-default', 'login-request.no-env.json'),
    )
  })

  it('refuses ids that could escape the responses folder', () => {
    expect(() => responseFilePath(dataDir, '../etc', 'x', null)).toThrow()
    expect(() => responseFilePath(dataDir, 'ok', '..', null)).toThrow()
    expect(() => responseFilePath(dataDir, 'ok', 'a/b', null)).toThrow()
    expect(() => responseFilePath(dataDir, 'ok', 'x', 'env.dev')).toThrow()
    expect(() => responseFilePath(dataDir, '', 'x', null)).toThrow()
  })
})

describe('saveResponse', () => {
  it('saves a 200 response and reads it back with the same fields, including the URL', async () => {
    const saved = await saveResponse(dataDir, base, new Date('2026-11-10T10:00:00.000Z'))

    expect(saved).toBe(true)
    expect(await readSavedResponse(dataDir, 'local-default', 'login-request', 'env-dev')).toEqual({
      savedAt: '2026-11-10T10:00:00.000Z',
      status: 200,
      statusText: 'OK',
      url: 'https://api.example.com/login',
      headers: base.headers,
      body: base.body,
      truncated: false,
    })
  })

  it('keeps every 2xx status, such as 201 for a login that creates a session', async () => {
    expect(await saveResponse(dataDir, { ...base, status: 201, statusText: 'Created' })).toBe(true)

    expect((await readSavedResponse(dataDir, 'local-default', 'login-request', 'env-dev'))?.status).toBe(201)
  })

  it('does not save 4xx or 5xx, and keeps the response already saved', async () => {
    await saveResponse(dataDir, base)

    expect(await saveResponse(dataDir, { ...base, status: 401, statusText: 'Unauthorized', body: 'no' })).toBe(false)
    expect(await saveResponse(dataDir, { ...base, status: 500, statusText: 'Server Error', body: 'oops' })).toBe(false)

    const read = await readSavedResponse(dataDir, 'local-default', 'login-request', 'env-dev')
    expect(read?.status).toBe(200)
    expect(read?.body).toBe(base.body)
  })

  it('keeps only the last 2xx response for a request in one environment', async () => {
    await saveResponse(dataDir, base)
    await saveResponse(dataDir, { ...base, body: '{"data":{"accessToken":"second"}}' })

    expect((await readSavedResponse(dataDir, 'local-default', 'login-request', 'env-dev'))?.body).toBe('{"data":{"accessToken":"second"}}')
  })

  it('keeps a separate response for each environment', async () => {
    await saveResponse(dataDir, base)
    await saveResponse(dataDir, { ...base, environmentId: 'env-prod', body: '{"data":{"accessToken":"prod"}}' })

    expect((await readSavedResponse(dataDir, 'local-default', 'login-request', 'env-dev'))?.body).toBe(base.body)
    expect((await readSavedResponse(dataDir, 'local-default', 'login-request', 'env-prod'))?.body).toBe('{"data":{"accessToken":"prod"}}')
    expect(await readSavedResponse(dataDir, 'local-default', 'login-request', null)).toBeUndefined()
  })

  it('marks a body larger than the limit as truncated and stores only the limit', async () => {
    await saveResponse(dataDir, { ...base, body: 'a'.repeat(MAX_SAVED_BODY_BYTES + 10) })

    const read = await readSavedResponse(dataDir, 'local-default', 'login-request', 'env-dev')
    expect(read?.truncated).toBe(true)
    expect(Buffer.byteLength(read?.body ?? '')).toBe(MAX_SAVED_BODY_BYTES)
  })

  it('leaves no temporary file behind after a save', async () => {
    await saveResponse(dataDir, base)

    expect(readdirSync(join(dataDir, 'responses', 'local-default'))).toEqual(['login-request.env-dev.json'])
  })
})

describe('readSavedResponse', () => {
  it('returns undefined when the request has never been saved in this environment', async () => {
    expect(await readSavedResponse(dataDir, 'local-default', 'never-sent', 'env-dev')).toBeUndefined()
  })

  it('throws a clear error when the saved file is not valid', async () => {
    const file = responseFilePath(dataDir, 'local-default', 'broken', 'env-dev')
    mkdirSync(join(dataDir, 'responses', 'local-default'), { recursive: true })
    writeFileSync(file, '{"status":"not a number"}')

    await expect(readSavedResponse(dataDir, 'local-default', 'broken', 'env-dev')).rejects.toThrow(/saved response/i)
  })

  it('stores the file as plain JSON the reader can parse', async () => {
    await saveResponse(dataDir, base)

    const raw = readFileSync(responseFilePath(dataDir, 'local-default', 'login-request', 'env-dev'), 'utf8')
    expect(JSON.parse(raw).status).toBe(200)
  })
})

describe('listSavedResponses', () => {
  it('returns an empty list when nothing was saved for the workspace', async () => {
    expect(await listSavedResponses(dataDir, 'local-default', 'env-dev')).toEqual([])
  })

  it('lists one summary per saved request of the environment, without the body or headers', async () => {
    await saveResponse(dataDir, base, new Date('2026-11-10T10:00:00.000Z'))
    await saveResponse(dataDir, { ...base, requestId: 'list', body: '[]' }, new Date('2026-11-10T11:00:00.000Z'))
    await saveResponse(dataDir, { ...base, requestId: 'other', environmentId: 'env-prod' })

    expect(await listSavedResponses(dataDir, 'local-default', 'env-dev')).toEqual([
      { requestId: 'list', savedAt: '2026-11-10T11:00:00.000Z', status: 200, statusText: 'OK', truncated: false },
      { requestId: 'login-request', savedAt: '2026-11-10T10:00:00.000Z', status: 200, statusText: 'OK', truncated: false },
    ])
  })

  it('skips a file that is not a valid saved response, and keeps the others', async () => {
    await saveResponse(dataDir, base)
    writeFileSync(responseFilePath(dataDir, 'local-default', 'broken', 'env-dev'), '{"status":"no"}')

    const summaries = await listSavedResponses(dataDir, 'local-default', 'env-dev')

    expect(summaries.map((summary) => summary.requestId)).toEqual(['login-request'])
  })

  it('ignores files in the old one-file-per-request format', async () => {
    mkdirSync(join(dataDir, 'responses', 'local-default'), { recursive: true })
    writeFileSync(join(dataDir, 'responses', 'local-default', 'old-request.json'), '{}')

    expect(await listSavedResponses(dataDir, 'local-default', 'env-dev')).toEqual([])
  })

  it('refuses an unsafe workspace id', async () => {
    await expect(listSavedResponses(dataDir, '../x', 'env-dev')).rejects.toThrow()
  })
})

describe('pruneSavedResponses', () => {
  it('removes files of deleted requests, deleted environments, and the old format, and keeps live ones', async () => {
    await saveResponse(dataDir, base)
    await saveResponse(dataDir, { ...base, requestId: 'deleted-request' })
    await saveResponse(dataDir, { ...base, environmentId: 'env-gone' })
    await saveResponse(dataDir, { ...base, environmentId: null })
    writeFileSync(join(dataDir, 'responses', 'local-default', 'old-request.json'), '{}')

    await pruneSavedResponses(dataDir, 'local-default', new Set(['login-request']), new Set(['env-dev']))

    expect(readdirSync(join(dataDir, 'responses', 'local-default')).sort()).toEqual([
      'login-request.env-dev.json',
      'login-request.no-env.json',
    ])
  })

  it('removes every saved response of a workspace when it is removed', async () => {
    await saveResponse(dataDir, base)

    await removeSavedResponses(dataDir, 'local-default')

    expect(await listSavedResponses(dataDir, 'local-default', 'env-dev')).toEqual([])
  })
})

describe('liveSavedResponseIds', () => {
  it('collects request ids from nested folders and environment ids, and ignores folders', () => {
    const live = liveSavedResponseIds({
      tree: [
        { kind: 'request', id: 'login-request' },
        { kind: 'folder', id: 'folder-1', children: [{ kind: 'request', id: 'nested' }] },
      ],
      variables: { environments: [{ id: 'env-dev' }] },
    })

    expect([...live.requestIds].sort()).toEqual(['login-request', 'nested'])
    expect([...live.environmentIds]).toEqual(['env-dev'])
  })
})
