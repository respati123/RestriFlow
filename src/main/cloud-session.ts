// The cloud sign-in, kept in the OS keychain so the app and the restriflow command line share it
// (src/cloud/credentials.ts there reads and writes the same entry).

export type KeychainEntry = {
  getPassword(): string | null
  setPassword(token: string): void
  deleteCredential(): boolean
}

// The safeStorage row used before the keychain. Still used on a system without one.
export type LocalSession = {
  read(): string | null
  write(token: string): boolean
  remove(): void
}

export async function openKeychain(portal: string): Promise<KeychainEntry | null> {
  try {
    const { Entry } = await import('@napi-rs/keyring')
    // Linux is pinned to Secret Service: the fallback, the kernel keyring, is emptied by a reboot.
    return new Entry('restriflow', new URL(portal).origin, { linux: { store: 'secret-service' } })
  } catch (error) {
    console.warn('No OS keychain: the sign-in is not shared with the command line.', error)
    return null
  }
}

export function loadSession(keychain: KeychainEntry | null, local: LocalSession): string | null {
  if (!keychain) return local.read()
  const shared = keychain.getPassword()
  const token = shared ?? local.read()
  if (token && !shared) keychain.setPassword(token)
  local.remove()
  return token
}

export function saveSession(keychain: KeychainEntry | null, local: LocalSession, token: string): boolean {
  if (!keychain) return local.write(token)
  keychain.setPassword(token)
  local.remove()
  return true
}

export function clearSession(keychain: KeychainEntry | null, local: LocalSession): void {
  keychain?.deleteCredential()
  local.remove()
}
