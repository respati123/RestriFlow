import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearTestQueries, QueryWrapper } from '@/app/test-utils'
import { syncService } from '@/features/sync'
import { workspaceStorageService } from '@/features/workspace/services/workspace-storage.service'
import { type PullStatusInput, usePullStatusViewModel } from '@/features/workspace/viewmodels/use-pull-status.viewmodel'
import { emptyWorkspaceVariables } from '@/lib/workspace-variables'

const copy: LocalWorkspace = {
  id: 'w1',
  name: 'Platform',
  cloudId: 'cloud-1',
  baseCommitId: 'a',
  localHeadId: 'a',
  tree: [],
  baseTree: [],
}
const history = [
  { id: 'c', parentIds: ['b'], message: 'two', createdAt: '2026-01-03' },
  { id: 'b', parentIds: ['a'], message: 'one', createdAt: '2026-01-02' },
  { id: 'a', parentIds: [], message: 'start', createdAt: '2026-01-01' },
]
const event = { type: 'workspace.updated' as const, workspaceId: 'cloud-1', headCommitId: 'c', actorEmail: 'a@b.test', commitCount: 2 }

function input(overrides: Partial<PullStatusInput> = {}): PullStatusInput {
  return {
    sessionToken: 'token',
    workspaces: [copy],
    activeWorkspace: copy,
    localCommits: [],
    headId: 'a',
    latest: () => ({ workspace: copy, tree: [], variables: emptyWorkspaceVariables(), activeEnvironmentId: null }),
    pull: vi.fn(),
    openWorkspace: vi.fn(),
    notify: vi.fn(),
    dismiss: vi.fn(),
    ...overrides,
  }
}

function render(data: PullStatusInput) {
  return renderHook((props: PullStatusInput) => usePullStatusViewModel(props), { initialProps: data, wrapper: QueryWrapper })
}

describe('usePullStatusViewModel', () => {
  beforeEach(() => {
    clearTestQueries()
    vi.restoreAllMocks()
    vi.spyOn(syncService, 'listHistory').mockResolvedValue(history)
    vi.spyOn(workspaceStorageService, 'listCommits').mockResolvedValue([])
  })

  it('counts the commits waiting to be pulled, and pulls none of them', async () => {
    const pull = vi.spyOn(syncService, 'pull')
    const data = input({ headId: 'c' })
    const { result } = render(data)
    await waitFor(() => expect(result.current.behindCount).toBe(2))
    expect(data.pull).not.toHaveBeenCalled()
    expect(pull).not.toHaveBeenCalled()
  })

  it('is zero when the head is a commit made on this device', () => {
    const local = { id: 'c', parentIds: ['a'], message: 'mine', tree: [], createdAt: '2026-01-03', pushed: true }
    const { result } = render(input({ headId: 'c', localCommits: [local] }))
    expect(result.current.behindCount).toBe(0)
  })

  it('notifies a push with a Pull action', async () => {
    const data = input()
    const { result } = render(data)
    await act(() => result.current.onWorkspaceUpdated(event))
    expect(data.notify).toHaveBeenCalledWith(expect.objectContaining({ id: 'pull-cloud-1', tone: 'action', actionLabel: 'Pull now' }))
    expect(data.pull).not.toHaveBeenCalled()
    const notice = vi.mocked(data.notify).mock.calls[0]?.[0]
    act(() => notice?.onAction?.())
    expect(data.pull).toHaveBeenCalledOnce()
  })

  it('offers to open the workspace when the push is for another one', async () => {
    const data = input({ latest: () => null })
    const { result } = render(data)
    await act(() => result.current.onWorkspaceUpdated(event))
    const notice = vi.mocked(data.notify).mock.calls[0]?.[0]
    expect(notice?.actionLabel).toBe('Open workspace')
    act(() => notice?.onAction?.())
    expect(data.openWorkspace).toHaveBeenCalledWith('w1')
    expect(data.pull).not.toHaveBeenCalled()
  })

  it('stays quiet for a push made from this device', async () => {
    const local = { id: 'c', parentIds: ['a'], message: 'mine', tree: [], createdAt: '2026-01-03', pushed: false }
    vi.spyOn(workspaceStorageService, 'listCommits').mockResolvedValue([local])
    const data = input()
    const { result } = render(data)
    await act(() => result.current.onWorkspaceUpdated(event))
    expect(data.notify).not.toHaveBeenCalled()
  })

  it('notifies a push to the followed branch once, with its count', async () => {
    const onBranch = { ...copy, usesBranches: true, branchId: 'main-id' }
    vi.spyOn(syncService, 'listBranches').mockResolvedValue([
      { id: 'main-id', name: 'main', headCommitId: 'c', createdBy: 'u', createdAt: '2026-01-01' },
    ])
    vi.spyOn(syncService, 'listBranchHistory').mockResolvedValue(history)
    const data = input({ workspaces: [onBranch], activeWorkspace: onBranch })
    const { result } = render(data)
    await act(() => result.current.onWorkspaceChanged('cloud-1'))
    await act(() => result.current.onWorkspaceChanged('cloud-1'))
    expect(data.notify).toHaveBeenCalledOnce()
    expect(data.notify).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('2 commits') }))
  })

  it('clears the notification once there is nothing left to pull', async () => {
    const data = input({ headId: 'c' })
    const { result, rerender } = render(data)
    await waitFor(() => expect(result.current.behindCount).toBe(2))
    expect(data.dismiss).not.toHaveBeenCalled()
    rerender({ ...data, activeWorkspace: { ...copy, baseCommitId: 'c' } })
    expect(data.dismiss).toHaveBeenCalledWith('pull-cloud-1')
  })
})
