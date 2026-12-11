import { describe, expect, test } from 'vitest'
import { storedSessionChange } from '@/features/workspace/lib/stored-session'

describe('storedSessionChange', () => {
  test('follows a sign-in or sign-out made outside the app', () => {
    expect(storedSessionChange(null, 'new', false)).toBe('adopt')
    expect(storedSessionChange('a', 'b', true)).toBe('adopt')
    expect(storedSessionChange('a', null, true)).toBe('signOut')
  })

  test('keeps an unchanged sign-in, and one that only lives in memory', () => {
    expect(storedSessionChange('a', 'a', true)).toBe('keep')
    expect(storedSessionChange(null, null, false)).toBe('keep')
    expect(storedSessionChange('a', null, false)).toBe('keep')
  })
})
