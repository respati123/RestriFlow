import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aiConnectService } from '@/features/ai-connect/services/ai-connect.service'

const apiDesktop = {
  aiStatus: vi.fn(),
  installCli: vi.fn(),
  onAiLog: vi.fn(),
  onNodeProgress: vi.fn(),
  onConnectAiMenu: vi.fn(),
}

describe('aiConnectService', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    Object.defineProperty(window, 'apiDesktop', { value: apiDesktop, configurable: true })
  })

  it('returns the status when the main process answers with the expected shape', async () => {
    const status = { node: { installed: true, version: 'v22', source: 'app' }, cli: { installed: true, version: '0.12.0' } }
    apiDesktop.aiStatus.mockResolvedValue(status)
    await expect(aiConnectService.getStatus()).resolves.toEqual(status)
  })

  it('throws when the status has no CLI part', async () => {
    apiDesktop.aiStatus.mockResolvedValue({ node: { installed: true } })
    await expect(aiConnectService.getStatus()).rejects.toThrow()
  })

  it('forwards valid progress events and drops malformed ones', () => {
    const handler = vi.fn()
    apiDesktop.onNodeProgress.mockImplementation((listener: (progress: unknown) => void) => {
      listener({ stage: 'downloading', percent: 40 })
      listener({ stage: 'unknown' })
      return () => undefined
    })
    aiConnectService.onNodeProgress(handler)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith({ stage: 'downloading', percent: 40 })
  })
})
