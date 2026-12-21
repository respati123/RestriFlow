import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { syncService } from '@/features/sync'
import { workspaceStorageService } from '@/features/workspace/services/workspace-storage.service'
import { useWorkspaceBranchesViewModel } from '@/features/workspace/viewmodels/use-workspace-branches.viewmodel'
import { ApiError } from '@/lib/api'
import { emptyWorkspaceVariables } from '@/lib/workspace-variables'
import type { ApiNode } from '@/shared/models/api-node.model'

const request = (url: string): ApiNode => ({ id: 'list', kind: 'request', name: 'List', method: 'GET', url, body: '' })
const users = (url: string): ApiNode => ({ id: 'users', kind: 'folder', name: 'Users', children: [request(url)] })

const commit: LocalCommit = {
  id: 'k1',
  parentIds: [],
  message: 'edit users',
  tree: [users('https://new.test')],
  variables: emptyWorkspaceVariables(),
  createdAt: '2026-12-01T00:00:00.000Z',
  pushed: false,
  branchId: 'b1',
}

function setup(pushError?: unknown, overrides: Partial<LocalWorkspace> = {}) {
  const setLocalCommits = vi.fn()
  const persistActiveWorkspace = vi.fn(async () => true)
  const report = vi.fn()
  const workspace: LocalWorkspace = {
    id: 'w1',
    cloudId: 'c1',
    name: 'Platform',
    tree: [users('https://new.test')],
    baseTree: [users('https://old.test')],
    baseCommitId: 'h0',
    localHeadId: 'k1',
    role: 'owner',
    accountId: null,
    usesBranches: true,
    branchId: 'b1',
    ...overrides,
  }
  vi.spyOn(workspaceStorageService, 'listCommits').mockResolvedValue([commit])
  const saveCommit = vi.spyOn(workspaceStorageService, 'saveCommit').mockResolvedValue(undefined)
  const pushBranch = vi.spyOn(syncService, 'pushBranch')
  if (pushError) pushBranch.mockRejectedValue(pushError)
  else pushBranch.mockResolvedValue('h1')
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = renderHook(
    () =>
      useWorkspaceBranchesViewModel({
        sessionToken: 'token',
        activeWorkspace: workspace,
        tree: workspace.tree,
        workspaceVariables: emptyWorkspaceVariables(),
        localCommits: [commit],
        setTree: vi.fn(),
        setLocalCommits,
        persistActiveWorkspace,
        latest: () => ({ workspace, tree: workspace.tree, variables: emptyWorkspaceVariables(), activeEnvironmentId: null }),
        lock: (action) => action(),
        clearStaged: vi.fn(),
        onConflicts: vi.fn(),
        report,
        setSyncStatus: vi.fn(),
      }),
    { wrapper },
  )
  return { hook, pushBranch, saveCommit, setLocalCommits, persistActiveWorkspace, report }
}

describe('useWorkspaceBranchesViewModel pushBranches', () => {
  afterEach(() => vi.restoreAllMocks())

  it('sends the unpushed commit to the active branch and saves the new head', async () => {
    const { hook, pushBranch, saveCommit, setLocalCommits, persistActiveWorkspace, report } = setup()

    await act(() => hook.result.current.pushBranches())

    expect(pushBranch).toHaveBeenCalledWith(expect.objectContaining({ branchId: 'b1', cloudId: 'c1' }))
    expect(saveCommit).toHaveBeenCalledWith('w1', expect.objectContaining({ id: 'k1', pushed: true }))
    const updater = setLocalCommits.mock.calls[0]?.[0] as (current: LocalCommit[]) => LocalCommit[]
    expect(updater([commit])).toEqual([{ ...commit, pushed: true }])
    expect(persistActiveWorkspace).toHaveBeenCalledWith(expect.objectContaining({ usesBranches: true, branchId: 'b1', baseCommitId: 'h1' }))
    expect(report).toHaveBeenCalledWith('success', expect.any(String))
  })

  it('keeps the commit unpushed when the cloud refuses the push', async () => {
    const { hook, saveCommit, setLocalCommits, report } = setup(new ApiError('Conflict', 409, null))

    await act(() => hook.result.current.pushBranches())

    expect(saveCommit).not.toHaveBeenCalled()
    expect(setLocalCommits).not.toHaveBeenCalled()
    expect(report).toHaveBeenCalledWith('error', expect.any(String))
  })
})

describe('useWorkspaceBranchesViewModel branch list', () => {
  afterEach(() => vi.restoreAllMocks())

  it('lists only the branches on this device, and fetches a cloud branch onto it', async () => {
    const branch = (id: string, name: string) => ({ id, name, headCommitId: null, createdBy: 'u1', createdAt: '2026-12-01T00:00:00Z' })
    vi.spyOn(syncService, 'listBranches').mockResolvedValue([branch('b1', 'main'), branch('f1', 'feat/collection')])
    const { hook, persistActiveWorkspace } = setup()

    await waitFor(() => expect(hook.result.current.dialog.cloud.map((row) => row.name)).toEqual(['feat/collection']))
    expect(hook.result.current.dialog.local.map((row) => row.name)).toEqual(['main'])

    act(() => hook.result.current.dialog.cloud[0]?.action?.onRun())

    expect(persistActiveWorkspace).toHaveBeenCalledWith({ localBranchIds: expect.arrayContaining(['b1', 'f1']) })
  })

  it('picks the followed branch by default, and Create branch swaps the picker for the form', async () => {
    const branch = (id: string, name: string) => ({ id, name, headCommitId: null, createdBy: 'u1', createdAt: '2026-12-01T00:00:00Z' })
    vi.spyOn(syncService, 'listBranches').mockResolvedValue([branch('b1', 'main'), branch('f1', 'feat/collection')])
    const { hook } = setup()

    await waitFor(() => expect(hook.result.current.dialog.cloud).toHaveLength(1))
    expect(hook.result.current.dialog.selected?.name).toBe('main')

    act(() => hook.result.current.dialog.onSelect('f1'))
    expect(hook.result.current.dialog.selected).toMatchObject({ name: 'feat/collection', cloud: true })

    act(() => hook.result.current.dialog.onStartCreate())
    expect(hook.result.current.dialog.creating).toBe(true)
    act(() => hook.result.current.dialog.onCancelCreate())
    expect(hook.result.current.dialog.creating).toBe(false)
  })

  it('switches to a branch on this device when it is picked in the dropdown', async () => {
    const branch = (id: string, name: string) => ({ id, name, headCommitId: null, createdBy: 'u1', createdAt: '2026-12-01T00:00:00Z' })
    vi.spyOn(syncService, 'listBranches').mockResolvedValue([branch('b1', 'main'), branch('f1', 'feat/collection')])
    const pullBranch = vi.spyOn(syncService, 'pullBranch').mockResolvedValue({
      branch: { id: 'f1', name: 'feat/collection' },
      headCommitId: 'h2',
      tree: [users('https://feat.test')],
    })
    const { hook, persistActiveWorkspace } = setup(undefined, { localBranchIds: ['b1', 'f1'] })

    await waitFor(() => expect(hook.result.current.dialog.local).toHaveLength(2))
    act(() => hook.result.current.dialog.onSelect('f1'))

    await waitFor(() => expect(persistActiveWorkspace).toHaveBeenCalledWith(expect.objectContaining({ branchId: 'f1' })))
    expect(pullBranch).toHaveBeenCalledWith(expect.objectContaining({ branchId: 'f1' }))
  })
})
