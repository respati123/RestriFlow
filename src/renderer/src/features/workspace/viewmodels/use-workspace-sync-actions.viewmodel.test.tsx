import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Latest, syncService } from '@/features/sync'
import { workspaceStorageService } from '@/features/workspace/services/workspace-storage.service'
import { useWorkspaceSyncActionsViewModel } from '@/features/workspace/viewmodels/use-workspace-sync-actions.viewmodel'
import { emptyWorkspaceVariables } from '@/lib/workspace-variables'
import type { ApiNode } from '@/shared/models/api-node.model'

const request = (id: string): ApiNode => ({ id, kind: 'request', name: id, method: 'GET', url: 'https://x.test', body: '' })

const workspace = (id: string): LocalWorkspace => ({
  id,
  cloudId: `cloud-${id}`,
  name: id,
  tree: [request('a')],
  baseTree: [request('a')],
  baseCommitId: 'h1',
  localHeadId: 'h1',
  role: 'owner',
})

const onScreen = (id: string): Latest => ({
  workspace: workspace(id),
  tree: [request('a')],
  variables: emptyWorkspaceVariables(),
  activeEnvironmentId: null,
})

function setup(overrides: Partial<Parameters<typeof useWorkspaceSyncActionsViewModel>[0]> = {}) {
  const screen = { current: onScreen('w1') }
  const answer = { headCommitId: 'h2', tree: [request('a'), request('teammate')], variables: undefined, usesBranches: false }
  const pull = vi.spyOn(syncService, 'pull').mockResolvedValue(answer)
  vi.spyOn(workspaceStorageService, 'listCommits').mockResolvedValue([])
  const saveWorkspace = vi.spyOn(workspaceStorageService, 'saveWorkspace').mockResolvedValue(true)
  const setters = {
    setTree: vi.fn(),
    setStagedSnapshot: vi.fn(),
    setLocalWorkspaces: vi.fn(),
  }
  const hook = renderHook(() =>
    useWorkspaceSyncActionsViewModel({
      ...setters,
      setSyncStatus: vi.fn(),
      report: vi.fn(),
      activeWorkspace: screen.current.workspace,
      committedTree: screen.current.tree,
      committedVariables: emptyWorkspaceVariables(),
      workspaceVariables: emptyWorkspaceVariables(),
      tree: screen.current.tree,
      sessionToken: 'token',
      stagedSnapshot: null,
      stagedVariables: null,
      stagedChanges: [],
      commitMessage: '',
      activeEnvironmentId: null,
      pendingMerge: null,
      mergeChoices: {},
      setStagedVariables: vi.fn(),
      setLocalCommits: vi.fn(),
      setCloudWorkspaces: vi.fn(),
      setCommitDialogOpen: vi.fn(),
      setCommitMessage: vi.fn(),
      setSyncMenuOpen: vi.fn(),
      setDiscardConfirmOpen: vi.fn(),
      setWorkspaceVariables: vi.fn(),
      setActiveEnvironmentId: vi.fn(),
      setSelectedRequestId: vi.fn(),
      setPendingMerge: vi.fn(),
      setMergeChoices: vi.fn(),
      persistActiveWorkspace: vi.fn(),
      pullBranches: vi.fn(async () => undefined),
      pushBranches: vi.fn(async () => undefined),
      latest: () => screen.current,
      lock: (action) => action(),
      takePendingSave: vi.fn(),
      ...overrides,
    }),
  )
  return { hook, screen, pull, saveWorkspace, ...setters }
}

describe('useWorkspaceSyncActionsViewModel pullWorkspace', () => {
  afterEach(() => vi.restoreAllMocks())

  it('shows what a teammate pushed, and drops the staged snapshot from before the pull', async () => {
    const { hook, setTree, setStagedSnapshot } = setup()

    await act(() => hook.result.current.pullWorkspace())

    expect(setTree.mock.calls[0]?.[0].map((node: ApiNode) => node.id)).toEqual(['a', 'teammate'])
    expect(setStagedSnapshot).toHaveBeenCalledWith(null)
  })

  it('writes nothing when the user moved to another workspace while the cloud answered', async () => {
    const { hook, screen, pull, saveWorkspace, setTree } = setup()
    pull.mockImplementation(async () => {
      screen.current = onScreen('w2')
      return { headCommitId: 'h2', tree: [], variables: undefined, usesBranches: false }
    })

    await act(() => hook.result.current.pullWorkspace())

    expect(saveWorkspace).not.toHaveBeenCalled()
    expect(setTree).not.toHaveBeenCalled()
  })
})

describe('useWorkspaceSyncActionsViewModel saveCommit', () => {
  afterEach(() => vi.restoreAllMocks())

  it('writes no commit while a sync is running', async () => {
    const saveCommit = vi.spyOn(workspaceStorageService, 'saveCommit')
    const report = vi.fn()
    const { hook } = setup({ commitMessage: 'mine', lock: async () => undefined, report })

    await act(() => hook.result.current.saveCommit(new SubmitEvent('submit') as never))

    expect(saveCommit).not.toHaveBeenCalled()
    expect(report).toHaveBeenCalledWith('info', expect.any(String))
  })
})
