import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

// Plain file helpers for crash reporting, kept free of Electron so they can be tested in Node.

export function errorDetail(error: unknown): string {
  return error instanceof Error ? (error.stack ?? error.message) : String(error)
}

export function appendCrashLog(logPath: string, title: string, detail: string, now = new Date()): void {
  mkdirSync(dirname(logPath), { recursive: true })
  appendFileSync(logPath, `[${now.toISOString()}] ${title}\n${detail}\n\n`)
}

// The marker exists while the app runs and is removed on a normal quit. Finding it at startup
// means the last run ended in a hard crash that no JavaScript handler could see.
export function takeUncleanExitMarker(markerPath: string): boolean {
  const crashed = existsSync(markerPath)
  mkdirSync(dirname(markerPath), { recursive: true })
  writeFileSync(markerPath, String(process.pid))
  return crashed
}

export function clearUncleanExitMarker(markerPath: string): void {
  rmSync(markerPath, { force: true })
}
