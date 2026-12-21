import { describe, expect, it } from 'vitest'
import {
  bodyPathSuggestions,
  filterRequestOptions,
  matchSegments,
  parseReference,
  referenceName,
  referenceText,
  requestOptions,
} from '@/features/request/lib/reference-builder'
import { resolveRequestReference, resolveResponseReference, type SavedResponseSnapshot } from '@/lib/response-references'
import { type ApiNode, type RequestNode, requestNodeSchema } from '@/shared/models/api-node.model'

const saved: SavedResponseSnapshot = {
  savedAt: '2026-11-10T10:00:00.000Z',
  status: 200,
  statusText: 'OK',
  url: 'https://x.example.com/login',
  headers: { 'Content-Type': 'application/json' },
  body: '{"data":{"id":7,"items":[{"sku":"A-1"}]},"token-type":"bearer"}',
  truncated: false,
}

describe('referenceName', () => {
  it('builds response names for each attribute', () => {
    expect(referenceName({ source: 'response', requestId: 'login', attribute: 'body', key: '$.data.id' })).toBe(
      'response.login.body.$.data.id',
    )
    expect(referenceName({ source: 'response', requestId: 'login', attribute: 'header', key: 'Content-Type' })).toBe(
      'response.login.header.Content-Type',
    )
    expect(referenceName({ source: 'response', requestId: 'login', attribute: 'raw', key: '' })).toBe('response.login.raw')
    expect(referenceName({ source: 'response', requestId: 'login', attribute: 'url', key: '' })).toBe('response.login.url')
  })

  it('builds request names, with a key only for query and header', () => {
    expect(referenceName({ source: 'request', attribute: 'folder', key: '' })).toBe('request.folder')
    expect(referenceName({ source: 'request', attribute: 'query', key: 'page' })).toBe('request.query.page')
    expect(referenceName({ source: 'request', attribute: 'header', key: 'Accept' })).toBe('request.header.Accept')
  })
})

describe('referenceText', () => {
  it('adds no option for the default trigger', () => {
    expect(referenceText('response.login.raw', { kind: 'never' })).toBe('response.login.raw')
  })

  it('adds the trigger option, with maxAge only for expired', () => {
    expect(referenceText('response.login.raw', { kind: 'noHistory' })).toBe('response.login.raw|trigger=noHistory')
    expect(referenceText('response.login.raw', { kind: 'expired', maxAgeSeconds: 60 })).toBe('response.login.raw|trigger=expired,maxAge=60')
  })
})

describe('built references resolve', () => {
  it('resolves every suggested body path to a value, at every level of the tree', () => {
    const text = (path: string) =>
      referenceText(referenceName({ source: 'response', requestId: 'login', attribute: 'body', key: path }), { kind: 'never' })
    const visit = (path: string) => {
      expect(() => resolveResponseReference(text(path), new Map([['login', saved]]))).not.toThrow()
      for (const child of bodyPathSuggestions(saved.body, path)) visit(child.path)
    }
    const root = bodyPathSuggestions(saved.body, '$')
    expect(root.length).toBeGreaterThan(0)
    for (const item of root) visit(item.path)
  })

  it('resolves a built request reference against the request', () => {
    const info = { name: 'Get user', folder: 'Users', url: 'https://x/users', query: [], headers: [] }
    const text = referenceText(referenceName({ source: 'request', attribute: 'folder', key: '' }), { kind: 'never' })
    expect(resolveRequestReference(text, info)).toBe('Users')
  })
})

describe('bodyPathSuggestions', () => {
  const body = '{"data":{"id":7,"items":[{"sku":"A-1"}]},"token":"t"}'
  const paths = (typed: string) => bodyPathSuggestions(body, typed).map((item) => item.path)

  it('offers the first level for $ or an empty path, marking objects and arrays', () => {
    expect(bodyPathSuggestions(body, '$')).toEqual([
      { path: '$.data', label: 'data {}' },
      { path: '$.token', label: 'token' },
    ])
    expect(paths('')).toEqual(['$.data', '$.token'])
  })

  it('goes one level down each time the path reaches an object or array', () => {
    expect(paths('$.data')).toEqual(['$.data.id', '$.data.items'])
    expect(bodyPathSuggestions(body, '$.data.items')).toEqual([{ path: '$.data.items[0]', label: '[0] {}' }])
    expect(paths('$.data.items[0]')).toEqual(['$.data.items[0].sku'])
  })

  it('filters the siblings by what is typed, also after a dot or an opening bracket', () => {
    expect(paths('$.d')).toEqual(['$.data'])
    expect(paths('$.data.')).toEqual(['$.data.id', '$.data.items'])
    expect(paths('$.data.i')).toEqual(['$.data.id', '$.data.items'])
    expect(paths('$.data.items[')).toEqual(['$.data.items[0]'])
  })

  it('offers nothing after a value, a missing path, or a path without $', () => {
    expect(paths('$.data.id')).toEqual([])
    expect(paths('$.nope.')).toEqual([])
    expect(paths('data')).toEqual([])
  })

  it('returns nothing for a body that is not JSON', () => {
    expect(bodyPathSuggestions('not json', '$')).toEqual([])
  })

  it('skips keys the path syntax cannot read', () => {
    expect(bodyPathSuggestions('{"a b":1,"ok":2}', '$').map((item) => item.path)).toEqual(['$.ok'])
  })
})

describe('parseReference', () => {
  it('reads back what referenceName and referenceText build', () => {
    const drafts = [
      { source: 'response', requestId: 'login', attribute: 'body', key: '$.data.items[0].id' },
      { source: 'response', requestId: 'login', attribute: 'header', key: 'Content-Type' },
      { source: 'response', requestId: 'login', attribute: 'raw', key: '' },
      { source: 'request', attribute: 'query', key: 'page' },
      { source: 'request', attribute: 'folder', key: '' },
    ] as const
    for (const draft of drafts) {
      for (const trigger of [{ kind: 'never' }, { kind: 'noHistory' }, { kind: 'expired', maxAgeSeconds: 30 }] as const) {
        expect(parseReference(referenceText(referenceName(draft), trigger))).toEqual({ draft, trigger })
      }
    }
  })

  it('refuses text the dialog cannot build', () => {
    expect(parseReference('host')).toBeUndefined()
    expect(parseReference('response.login')).toBeUndefined()
    expect(parseReference('response.login.cookie')).toBeUndefined()
    expect(parseReference('request.nope')).toBeUndefined()
    expect(parseReference('response.login.raw|bogus=1')).toBeUndefined()
  })
})

describe('requestOptions', () => {
  const request = (id: string, name: string): RequestNode =>
    requestNodeSchema.parse({ id, kind: 'request', name, method: 'GET', url: '', body: '' })

  it('lists requests with their folder path and leaves out the one being edited', () => {
    const tree: ApiNode[] = [
      request('login', 'Login'),
      {
        id: 'users',
        kind: 'folder',
        name: 'Users',
        children: [request('me', 'Me'), { id: 'admin', kind: 'folder', name: 'Admin', children: [request('list', 'List')] }],
      },
    ]
    expect(requestOptions(tree, 'me')).toEqual([
      { id: 'login', name: 'Login', method: 'GET', folder: '' },
      { id: 'list', name: 'List', method: 'GET', folder: 'Users/Admin' },
    ])
  })
})

describe('filterRequestOptions', () => {
  const options = [
    { id: 'list', name: 'Product List', method: 'GET', folder: 'Commerce/Products' },
    { id: 'detail', name: 'Product Detail', method: 'GET', folder: 'Commerce/Products' },
    { id: 'update', name: 'Update Product', method: 'PUT', folder: 'Commerce/Products' },
    { id: 'cart', name: 'Cart Detail', method: 'GET', folder: 'Commerce/Cart' },
    { id: 'catalog', name: 'Catalog Product List', method: 'GET', folder: 'Commerce/Catalog' },
  ]
  const ids = (query: string) => filterRequestOptions(options, query).map((option) => option.id)

  it('keeps every request, in tree order, for an empty query', () => {
    expect(ids('')).toEqual(['list', 'detail', 'update', 'cart', 'catalog'])
    expect(ids('   ')).toEqual(['list', 'detail', 'update', 'cart', 'catalog'])
  })

  it('needs every word, in any order, and ignores case', () => {
    expect(ids('PRODUCT list')).toEqual(['list', 'catalog'])
    expect(ids('list product')).toEqual(['list', 'catalog'])
    expect(ids('zzz')).toEqual([])
  })

  it('also searches the method and the folder', () => {
    expect(ids('put')).toEqual(['update'])
    expect(ids('get cart')).toEqual(['cart'])
    expect(ids('catalog')).toEqual(['catalog'])
  })

  it('ranks a name that starts with the first word before one that only contains it', () => {
    expect(ids('product')).toEqual(['list', 'detail', 'update', 'catalog'])
    expect(ids('update')).toEqual(['update'])
    expect(filterRequestOptions(options, 'detail').map((option) => option.id)).toEqual(['detail', 'cart'])
  })
})

describe('matchSegments', () => {
  it('marks the words of the query, ignoring case', () => {
    expect(matchSegments('Product List', 'prod list')).toEqual([
      { text: 'Prod', match: true },
      { text: 'uct ', match: false },
      { text: 'List', match: true },
    ])
  })

  it('returns the whole text for an empty query and treats special characters as plain text', () => {
    expect(matchSegments('Product', '')).toEqual([{ text: 'Product', match: false }])
    expect(matchSegments('a.b (c)', '(c)')).toEqual([
      { text: 'a.b ', match: false },
      { text: '(c)', match: true },
    ])
  })
})
