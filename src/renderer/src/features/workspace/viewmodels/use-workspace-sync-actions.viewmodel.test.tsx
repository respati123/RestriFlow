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
      recordOf: () => undefined,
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

describe('useWorkspaceSyncActionsViewModel pushWorkspace', () => {
  afterEach(() => vi.restoreAllMocks())

  const commit: LocalCommit = { id: 'c1', parentIds: ['h1'], message: 'mine', tree: [request('a')], createdAt: '2026-01-01', pushed: false }

  it('keeps what was typed after Push when the user moved to another workspace before the cloud answered', async () => {
    const edited: LocalWorkspace = { ...workspace('w1'), tree: [request('a'), request('typed-during-push')] }
    const { hook, screen, saveWorkspace, setLocalWorkspaces } = setup({ recordOf: () => edited })
    vi.spyOn(workspaceStorageService, 'listCommits').mockResolvedValue([commit])
    vi.spyOn(workspaceStorageService, 'saveCommit').mockResolvedValue(undefined)
    vi.spyOn(syncService, 'push').mockImplementation(async () => {
      screen.current = onScreen('w2')
      return 'h2'
    })

    await act(() => hook.result.current.pushWorkspace())

    const saved = saveWorkspace.mock.calls.at(-1)?.[0]
    expect(saved).toMatchObject({ id: 'w1', baseCommitId: 'h2', localHeadId: 'h2' })
    expect(saved?.tree.map((node) => node.id)).toEqual(['a', 'typed-during-push'])
    // The list on screen only learns where the copy stands; its content stays.
    const update = setLocalWorkspaces.mock.calls.at(-1)?.[0]
    expect(update([edited])[0]).toMatchObject({ tree: edited.tree, baseCommitId: 'h2', localHeadId: 'h2' })
  })

  it('saves what is on screen when the user stayed and kept typing', async () => {
    const { hook, screen, saveWorkspace } = setup({ recordOf: () => workspace('w1') })
    vi.spyOn(workspaceStorageService, 'listCommits').mockResolvedValue([commit])
    vi.spyOn(workspaceStorageService, 'saveCommit').mockResolvedValue(undefined)
    vi.spyOn(syncService, 'push').mockImplementation(async () => {
      screen.current = { ...onScreen('w1'), tree: [request('a'), request('typed-during-push')] }
      return 'h2'
    })

    await act(() => hook.result.current.pushWorkspace())

    expect(saveWorkspace.mock.calls.at(-1)?.[0].tree.map((node) => node.id)).toEqual(['a', 'typed-during-push'])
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
