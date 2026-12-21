import { describe, expect, it } from 'vitest'
import { commitsBehind } from '@/features/sync/lib/commits-behind'

const commit = (id: string, ...parentIds: string[]) => ({ id, parentIds })
const history = [commit('d', 'c'), commit('c', 'b'), commit('b', 'a'), commit('a')]

describe('commitsBehind', () => {
  it('counts the commits after the base', () => {
    expect(commitsBehind(history, 'd', 'b')).toBe(2)
  })

  it('is zero at the head, and when the head is older than the base', () => {
    expect(commitsBehind(history, 'd', 'd')).toBe(0)
    expect(commitsBehind(history, 'b', 'd')).toBe(0)
  })

  it('counts a merge once, not the history both parents share', () => {
    const merged = [commit('m', 'c', 'x'), commit('x', 'b'), ...history.slice(1)]
    expect(commitsBehind(merged, 'm', 'c')).toBe(2)
  })

  it('counts every listed commit when the base is not in this history', () => {
    expect(commitsBehind(history, 'b', 'elsewhere')).toBe(2)
  })

  it('does not know the count when the head is not listed', () => {
    expect(commitsBehind(history, 'z', 'a')).toBeNull()
  })
})
