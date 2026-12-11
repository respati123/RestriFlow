// What to do when the stored sign-in differs from the one in use, because the command line signed in or out.
// A sign-in that was never stored (no secure storage) is not ended by finding nothing.
export function storedSessionChange(current: string | null, stored: string | null, wasStored: boolean): 'keep' | 'signOut' | 'adopt' {
  if (stored === current) return 'keep'
  if (stored) return 'adopt'
  return wasStored ? 'signOut' : 'keep'
}
