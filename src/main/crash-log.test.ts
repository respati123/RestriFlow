import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appendCrashLog, clearUncleanExitMarker, errorDetail, takeUncleanExitMarker } from './crash-log'

describe('crash log', () => {
  it('reports an unclean exit only when the last run did not quit normally', () => {
    const marker = join(mkdtempSync(join(tmpdir(), 'crash-')), 'nested', 'running')
    expect(takeUncleanExitMarker(marker)).toBe(false)
    // The run ends without clearing the marker, as a hard crash would.
    expect(takeUncleanExitMarker(marker)).toBe(true)
    clearUncleanExitMarker(marker)
    expect(takeUncleanExitMarker(marker)).toBe(false)
  })

  it('appends entries with the time, title and stack', () => {
    const log = join(mkdtempSync(join(tmpdir(), 'crash-')), 'logs', 'crash.log')
    appendCrashLog(log, 'First', errorDetail(new Error('boom')), new Date('2026-01-01T00:00:00Z'))
    appendCrashLog(log, 'Second', errorDetail('plain'), new Date('2026-01-02T00:00:00Z'))
    const text = readFileSync(log, 'utf8')
    expect(text).toContain('[2026-01-01T00:00:00.000Z] First\nError: boom')
    expect(text).toContain('[2026-01-02T00:00:00.000Z] Second\nplain\n')
  })
})
