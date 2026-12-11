import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearTestQueries, QueryWrapper } from '@/app/test-utils'
import type { CliStatus } from '@/features/ai-connect/models/ai-connect.model'
import { aiConnectService } from '@/features/ai-connect/services/ai-connect.service'
import { useAiConnectViewModel } from '@/features/ai-connect/viewmodels/use-ai-connect.viewmodel'

vi.mock('@/features/ai-connect/services/ai-connect.service')

const missing: CliStatus = { node: { installed: false }, cli: { installed: false } }
const ready: CliStatus = { node: { installed: true, version: 'v22.1.0', source: 'system' }, cli: { installed: true, version: '0.12.0' } }

let openFromMenu: () => void = () => undefined

function setup(status: CliStatus) {
  vi.mocked(aiConnectService.getStatus).mockResolvedValue(status)
  vi.mocked(aiConnectService.onLog).mockReturnValue(() => undefined)
  vi.mocked(aiConnectService.onNodeProgress).mockReturnValue(() => undefined)
  vi.mocked(aiConnectService.onMenuOpen).mockImplementation((handler) => {
    openFromMenu = handler
    return () => undefined
  })
  return renderHook(() => useAiConnectViewModel(), { wrapper: QueryWrapper })
}

describe('useAiConnectViewModel', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    clearTestQueries()
  })

  it('stays closed and does not ask for the status until it opens', () => {
    const { result } = setup(ready)
    expect(result.current.open).toBe(false)
    expect(aiConnectService.getStatus).not.toHaveBeenCalled()
  })

  it('offers Install when Node.js and the CLI are missing, then reads the status again', async () => {
    vi.mocked(aiConnectService.install).mockResolvedValue(undefined)
    const { result } = setup(missing)
    act(() => openFromMenu())
    await waitFor(() => expect(result.current.cli.showInstall).toBe(true))
    expect(result.current.nodeDescription).toContain('downloads it')
    expect(result.current.showNextSteps).toBe(false)
    act(() => result.current.cli.onInstall())
    await waitFor(() => expect(aiConnectService.getStatus).toHaveBeenCalledTimes(2))
    expect(aiConnectService.install).toHaveBeenCalledTimes(1)
  })

  it('shows the installed version and the next steps, without an Install button', async () => {
    const { result } = setup(ready)
    act(() => openFromMenu())
    await waitFor(() => expect(result.current.cli.statusText).toBe('Installed 0.12.0'))
    expect(result.current.cli.showInstall).toBe(false)
    expect(result.current.showNextSteps).toBe(true)
  })

  it('shows the main process message when installing fails', async () => {
    vi.mocked(aiConnectService.install).mockRejectedValue(new Error('npm install failed (exit 1).'))
    const { result } = setup(missing)
    act(() => openFromMenu())
    await waitFor(() => expect(result.current.cli.showInstall).toBe(true))
    act(() => result.current.cli.onInstall())
    await waitFor(() => expect(result.current.errorMessage).toBe('npm install failed (exit 1).'))
  })
})
