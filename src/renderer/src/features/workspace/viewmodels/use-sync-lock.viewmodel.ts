import { useRef, useState } from 'react'

// Lets one sync action run at a time. A second one started meanwhile is dropped.
export function useSyncLockViewModel() {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  async function lock<T>(action: () => Promise<T>): Promise<T | undefined> {
    if (running.current) return undefined
    running.current = true
    setBusy(true)
    try {
      return await action()
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, lock }
}
