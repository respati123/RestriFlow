import { describe, expect, it } from 'vitest'
import { addToTree, insertNode } from '@/features/collection/lib/tree'
import type { ApiNode, FolderNode, RequestNode } from '@/shared/models/api-node.model'

const request = (id: string): RequestNode => ({ id, kind: 'request', name: id, method: 'GET', url: '', body: '' })
const folder = (id: string, children: ApiNode[] = []): FolderNode => ({ id, kind: 'folder', name: id, children })

describe('addToTree', () => {
  it('adds an item at the end of the named folder, even when the folder is nested', () => {
    const tree = [folder('outer', [folder('inner', [request('a')])])]
    expect(addToTree(tree, 'inner', request('b'))).toEqual([folder('outer', [folder('inner', [request('a'), request('b')])])])
  })

  it('adds an item at the root when the parent is missing or is a request', () => {
    const tree = [request('a')]
    expect(addToTree(tree, 'missing', request('b'))).toEqual([request('a'), request('b')])
    expect(addToTree(tree, 'a', request('c'))).toEqual([request('a'), request('c')])
  })

  it('does not change the tree it was given', () => {
    const tree = [folder('f')]
    addToTree(tree, 'f', request('a'))
    expect(tree).toEqual([folder('f')])
  })
})

describe('insertNode', () => {
  const tree = (): ApiNode[] => [folder('a', [request('r1')]), folder('b', [request('r2'), folder('b1')]), folder('c')]
  const countOf = (nodes: ApiNode[], id: string): number =>
    nodes.reduce((sum, node) => sum + (node.id === id ? 1 : 0) + (node.kind === 'folder' ? countOf(node.children, id) : 0), 0)

  it('appends to the target folder only', () => {
    const result = insertNode(tree(), request('x'), 'b1')
    expect(countOf(result, 'x')).toBe(1)
    expect(JSON.stringify(result)).toContain('"id":"b1","kind":"folder","name":"b1","children":[{"id":"x"')
  })

  it('inserts before the target request once, without copying it into other folders', () => {
    const result = insertNode(tree(), request('x'), 'r2')
    expect(countOf(result, 'x')).toBe(1)
    const b = result[1]
    expect(b?.kind === 'folder' && b.children.map((child) => child.id)).toEqual(['x', 'r2', 'b1'])
  })

  it('appends to the root when the target is null or missing', () => {
    expect(insertNode(tree(), request('x'), null).map((node) => node.id)).toEqual(['a', 'b', 'c', 'x'])
    expect(countOf(insertNode(tree(), request('x'), 'missing'), 'x')).toBe(1)
  })
})
