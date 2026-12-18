import { describe, expect, it } from 'vitest'
import {
  collectResponseReferences,
  isResponseReference,
  ResponseReferenceError,
  referencedRequestIds,
  referenceLabel,
  resolveRequestReference,
  resolveResponseReference,
  responseNeedsSend,
  type SavedResponseSnapshot,
  type SavedResponses,
  savedResponseSuggestions,
  splitReference,
  variableNamesIn,
} from '@/lib/response-references'
import { resolveRequestVariables } from '@/lib/workspace-variables'
import type { RequestNode } from '@/shared/models/api-node.model'

const login: SavedResponseSnapshot = {
  savedAt: '2026-11-10T10:00:00.000Z',
  status: 200,
  statusText: 'OK',
  url: 'https://api.example.com/login',
  headers: { location: '/users/1', 'content-type': 'application/json' },
  body: JSON.stringify({
    data: { accessToken: 'abc.def', id: 7, roles: ['admin', 'dev'], active: true, nothing: null, profile: { city: 'Jakarta' } },
  }),
  truncated: false,
}

const saved: SavedResponses = new Map([
  ['login', login],
  ['big', { ...login, body: '{"data":"cut"}', truncated: true }],
  ['list', { ...login, body: JSON.stringify([{ id: 'first' }, { id: 'second' }]) }],
  ['text', { ...login, body: 'plain text, not json' }],
])

function request(overrides: Partial<RequestNode>): RequestNode {
  return {
    id: 'r1',
    kind: 'request',
    name: 'Me',
    method: 'GET',
    url: 'https://api.example.test/me',
    body: '',
    headers: [],
    ...overrides,
  } as RequestNode
}

describe('isResponseReference', () => {
  it('recognizes names that start with response. and nothing else', () => {
    expect(isResponseReference('response.login.body.$.data')).toBe(true)
    expect(isResponseReference('baseUrl')).toBe(false)
    expect(isResponseReference('responses')).toBe(false)
  })
})

describe('resolveResponseReference', () => {
  it('reads a value from the JSON body with a JSONPath', () => {
    expect(resolveResponseReference('response.login.body.$.data.accessToken', saved)).toBe('abc.def')
  })

  it('reads array items by index', () => {
    expect(resolveResponseReference('response.list.body.$[1].id', saved)).toBe('second')
  })

  it('turns numbers and booleans into text, and objects and arrays into JSON', () => {
    expect(resolveResponseReference('response.login.body.$.data.id', saved)).toBe('7')
    expect(resolveResponseReference('response.login.body.$.data.active', saved)).toBe('true')
    expect(resolveResponseReference('response.login.body.$.data.roles', saved)).toBe('["admin","dev"]')
    expect(resolveResponseReference('response.login.body.$.data.profile', saved)).toBe('{"city":"Jakarta"}')
  })

  it('reads null as the text null', () => {
    expect(resolveResponseReference('response.login.body.$.data.nothing', saved)).toBe('null')
  })

  it('reads the whole body as text with raw', () => {
    expect(resolveResponseReference('response.text.raw', saved)).toBe('plain text, not json')
  })

  it('reads one header by name, ignoring case', () => {
    expect(resolveResponseReference('response.login.header.Location', saved)).toBe('/users/1')
  })

  it('stops with a clear error when the request has no saved response', () => {
    expect(() => resolveResponseReference('response.never.body.$.id', saved)).toThrow('"never" has no saved response yet')
  })

  it('stops when the saved body was truncated', () => {
    expect(() => resolveResponseReference('response.big.body.$.data', saved)).toThrow('larger than 1 MB')
    expect(() => resolveResponseReference('response.big.raw', saved)).toThrow('larger than 1 MB')
  })

  it('names the path that is not in the saved body', () => {
    expect(() => resolveResponseReference('response.login.body.$.data.missing', saved)).toThrow(
      'Path $.data.missing was not found in the saved response of "login".',
    )
    expect(() => resolveResponseReference('response.list.body.$[5].id', saved)).toThrow('was not found')
  })

  it('stops when the saved body is not JSON and a body path is used', () => {
    expect(() => resolveResponseReference('response.text.body.$.data', saved)).toThrow('is not JSON')
  })

  it('stops when the header is not in the saved response', () => {
    expect(() => resolveResponseReference('response.login.header.X-Missing', saved)).toThrow(
      'Header "X-Missing" is not in the saved response of "login".',
    )
  })

  it('refuses a body reference with no path, and a raw reference with a path', () => {
    expect(() => resolveResponseReference('response.login.body', saved)).toThrow('needs a path')
    expect(() => resolveResponseReference('response.text.raw.$.x', saved)).toThrow('does not take a path')
  })

  it('refuses an unknown attribute, a missing attribute, and an unsupported path', () => {
    expect(() => resolveResponseReference('response.login.cookie', saved)).toThrow('Unknown response attribute "cookie"')
    expect(() => resolveResponseReference('response.login', saved)).toThrow('needs an attribute')
    expect(() => resolveResponseReference('response.login.body.data.id', saved)).toThrow('must start with $')
    expect(() => resolveResponseReference("response.login.body.$['data']", saved)).toThrow('is not supported')
  })

  it('refuses a request id that is not a plain id', () => {
    expect(() => resolveResponseReference('response...body.$.x', saved)).toThrow('is not a valid request id')
  })
})

describe('resolveRequestVariables with response references', () => {
  it('fills a bearer token from a saved response', () => {
    const resolved = resolveRequestVariables(
      request({ auth: { type: 'bearer', token: '{{response.login.body.$.data.accessToken}}' } }),
      {},
      saved,
    )
    expect(resolved.auth).toEqual({ type: 'bearer', token: 'abc.def' })
  })

  it('fills the URL, a param name, and a JSON body', () => {
    const resolved = resolveRequestVariables(
      request({
        method: 'POST',
        url: 'https://api.example.test/users/{{response.list.body.$[0].id}}',
        params: [{ id: 'p1', name: 'user', value: '{{response.login.body.$.data.id}}', enabled: true }],
        body: '{"ref":"{{response.login.header.location}}"}',
        bodyMode: 'json',
      }),
      {},
      saved,
    )
    expect(resolved.url).toBe('https://api.example.test/users/first')
    expect(resolved.params?.[0].value).toBe('7')
    expect(resolved.body).toBe('{"ref":"/users/1"}')
  })

  it('still resolves normal variables next to response references', () => {
    const resolved = resolveRequestVariables(
      request({ url: '{{baseUrl}}/users/{{response.login.body.$.data.id}}' }),
      { baseUrl: 'https://api.example.test' },
      saved,
    )
    expect(resolved.url).toBe('https://api.example.test/users/7')
  })

  it('throws before anything is sent when a reference cannot be resolved', () => {
    expect(() => resolveRequestVariables(request({ url: '{{response.never.body.$.id}}' }), {}, saved)).toThrow('has no saved response yet')
  })

  it('throws a clear error when no saved responses are given', () => {
    expect(() => resolveRequestVariables(request({ url: '{{response.login.body.$.data.id}}' }), {})).toThrow('has no saved response yet')
  })
})

describe('referencedRequestIds', () => {
  it('lists each request id a text refers to once, in order', () => {
    expect(referencedRequestIds('Bearer {{response.login.body.$.token}} {{ response.list.raw }} {{response.login.header.x}}')).toEqual([
      'login',
      'list',
    ])
  })

  it('returns nothing when the text has no response reference', () => {
    expect(referencedRequestIds('{{baseUrl}}/users')).toEqual([])
  })
})

describe('savedResponseSuggestions', () => {
  it('offers the complete raw and whole-body reference for each saved response', () => {
    const suggestions = savedResponseSuggestions(
      [{ requestId: 'login', savedAt: '2026-11-10T10:00:00.000Z', status: 200, statusText: 'OK', truncated: false }],
      (summary) => `${summary.status} ${summary.statusText}`,
    )

    expect(suggestions).toEqual([
      { name: 'response.login.raw', scope: '200 OK', secret: true },
      { name: 'response.login.body.$', scope: '200 OK', secret: true },
    ])
  })

  it('hides the value in every saved response suggestion, because bodies can hold tokens', () => {
    const suggestions = savedResponseSuggestions(
      [{ requestId: 'x', savedAt: '', status: 200, statusText: 'OK', truncated: true }],
      () => 'scope',
    )

    expect(suggestions.every((item) => item.secret === true && !('value' in item))).toBe(true)
  })
})

describe('reference options and triggers', () => {
  it('reads the trigger after the pipe, and never is the default', () => {
    expect(splitReference('response.login.body.$.id')).toEqual({ name: 'response.login.body.$.id', trigger: { kind: 'never' } })
    expect(splitReference('response.login.body.$.id|trigger=noHistory').trigger).toEqual({ kind: 'noHistory' })
    expect(splitReference('response.login.header.Authorization|trigger=expired,maxAge=3600')).toEqual({
      name: 'response.login.header.Authorization',
      trigger: { kind: 'expired', maxAgeSeconds: 3600 },
    })
  })

  it('refuses an unknown option, an expired trigger without maxAge, and a maxAge out of range', () => {
    expect(() => splitReference('response.login.raw|trigger=always')).toThrow(ResponseReferenceError)
    expect(() => splitReference('response.login.raw|trigger=expired')).toThrow('needs maxAge')
    expect(() => splitReference('response.login.raw|trigger=expired,maxAge=0')).toThrow('not supported')
  })

  it('resolves the url a response was sent to', () => {
    expect(resolveResponseReference('response.login.url', saved)).toBe('https://api.example.com/login')
  })

  it('gives a missing response its own code, so the UI can offer to send it first', () => {
    try {
      resolveResponseReference('response.never.raw', saved)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ResponseReferenceError)
      expect((error as ResponseReferenceError).code).toBe('missing-response')
      expect((error as ResponseReferenceError).requestId).toBe('never')
    }
  })

  it('collects every response reference with its trigger, and only the ids used in the texts', () => {
    expect(collectResponseReferences(['{{response.login.raw|trigger=noHistory}}', '{{response.login.body.$.id}}'])).toEqual([
      { requestId: 'login', trigger: { kind: 'noHistory' } },
      { requestId: 'login', trigger: { kind: 'never' } },
    ])
  })

  it('decides when a referenced request must be sent first', () => {
    const now = new Date('2026-11-10T10:10:00.000Z')
    const fresh = { ...login, savedAt: '2026-11-10T10:09:30.000Z' }
    const old = { ...login, savedAt: '2026-11-10T09:00:00.000Z' }
    expect(responseNeedsSend(undefined, { kind: 'never' }, now)).toBe(false)
    expect(responseNeedsSend(undefined, { kind: 'noHistory' }, now)).toBe(true)
    expect(responseNeedsSend(fresh, { kind: 'noHistory' }, now)).toBe(false)
    expect(responseNeedsSend(fresh, { kind: 'expired', maxAgeSeconds: 60 }, now)).toBe(false)
    expect(responseNeedsSend(old, { kind: 'expired', maxAgeSeconds: 60 }, now)).toBe(true)
    expect(responseNeedsSend(undefined, { kind: 'expired', maxAgeSeconds: 60 }, now)).toBe(true)
  })

  it('lists the variable names in a text, and leaves references out', () => {
    expect(variableNamesIn('{{base}}/x/{{response.login.raw}}/{{token}}/{{base}}')).toEqual(['base', 'token'])
  })
})

describe('request references', () => {
  const info = {
    name: 'Get user',
    folder: 'Users',
    url: 'https://api.example.com/users',
    query: [{ name: 'page', value: '2', enabled: true }],
    headers: [{ name: 'X-Id', value: 'abc', enabled: true }],
  }

  it('reads the name, folder, url, a query parameter, and a header of the request being sent', () => {
    expect(resolveRequestReference('request.name', info)).toBe('Get user')
    expect(resolveRequestReference('request.folder', info)).toBe('Users')
    expect(resolveRequestReference('request.url', info)).toBe('https://api.example.com/users')
    expect(resolveRequestReference('request.query.page', info)).toBe('2')
    expect(resolveRequestReference('request.header.x-id', info)).toBe('abc')
  })

  it('refuses a parameter that is not set, and a value that still uses a variable', () => {
    expect(() => resolveRequestReference('request.query.missing', info)).toThrow(ResponseReferenceError)
    expect(() => resolveRequestReference('request.url', { ...info, url: '{{base}}/users' })).toThrow('Reference the variable instead')
  })
})

describe('referenceLabel', () => {
  const names = (id: string) => (id === 'abc-123' ? 'Login' : undefined)

  it('shows the request name and the path without $', () => {
    expect(referenceLabel('response.abc-123.body.$.data.token', names)).toBe('Login › data.token')
    expect(referenceLabel('response.abc-123.body.$[0].id', names)).toBe('Login › [0].id')
    expect(referenceLabel('response.abc-123.body.$', names)).toBe('Login › body')
  })

  it('names the other attributes, and drops the trigger option', () => {
    expect(referenceLabel('response.abc-123.header.Content-Type', names)).toBe('Login › header Content-Type')
    expect(referenceLabel('response.abc-123.raw|trigger=noHistory', names)).toBe('Login › raw')
    expect(referenceLabel('response.abc-123.url', names)).toBe('Login › url')
  })

  it('keeps the id of an unknown request, and other text as it is', () => {
    expect(referenceLabel('response.gone.body.$.id', names)).toBe('gone › id')
    expect(referenceLabel('request.name', names)).toBe('request.name')
    expect(referenceLabel('response.abc-123.raw|bogus=1', names)).toBe('response.abc-123.raw|bogus=1')
  })
})
