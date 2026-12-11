import { describe, expect, test } from 'vitest'
import { clearSession, type KeychainEntry, type LocalSession, loadSession, openKeychain, saveSession } from './cloud-session'

function keychain(initial: string | null = null): KeychainEntry {
  let value = initial
  return {
    getPassword: () => value,
    setPassword: (token) => {
      value = token
    },
    deleteCredential: () => {
      value = null
      return true
    },
  }
}

function local(initial: string | null = null): LocalSession {
  let value = initial
  return {
    read: () => value,
    write: (token) => {
      value = token
      return true
    },
    remove: () => {
      value = null
    },
  }
}

describe('cloud session', () => {
  test('moves the old local session into the keychain', () => {
    const shared = keychain()
    const old = local('old')
    expect(loadSession(shared, old)).toBe('old')
    expect(shared.getPassword()).toBe('old')
    expect(old.read()).toBeNull()
  })

  test('prefers the keychain and drops the stale local copy', () => {
    const old = local('stale')
    expect(loadSession(keychain('from-cli'), old)).toBe('from-cli')
    expect(old.read()).toBeNull()
  })

  test('signing out leaves nothing that would sign in again', () => {
    const shared = keychain()
    const old = local()
    saveSession(shared, old, 'token')
    clearSession(shared, old)
    expect(loadSession(shared, old)).toBeNull()
  })

  test('without a keychain the local session still works', () => {
    const old = local()
    expect(saveSession(null, old, 'token')).toBe(true)
    expect(loadSession(null, old)).toBe('token')
  })

  // CI runs this on macOS and Windows. Linux runners have no Secret Service.
  test.runIf(process.env.RESTRIFLOW_KEYCHAIN_TEST)('round-trips through the real OS keychain', async () => {
    const entry = await openKeychain('https://selftest.invalid/path')
    entry?.setPassword('selftest')
    expect(entry?.getPassword()).toBe('selftest')
    expect(entry?.deleteCredential()).toBe(true)
    expect(entry?.getPassword()).toBeNull()
  })
})
