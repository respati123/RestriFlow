import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { workspaceStorageService } from '@/features/workspace/services/workspace-storage.service'
import { useWorkspacePersistenceViewModel } from '@/features/workspace/viewmodels/use-workspace-persistence.viewmodel'

describe('useWorkspacePersistenceViewModel', () => {
  it('reads the commits again when the database is changed outside the app', async () => {
    let changeOutside = () => {}
    vi.spyOn(workspaceStorageService, 'onExternalChange').mockImplementation((handler) => {
      changeOutside = handler
      return () => {}
    })
    const listCommits = vi.spyOn(workspaceStorageService, 'listCommits').mockResolvedValue([])
    const setLocalCommits = vi.fn()

    renderHook(() =>
      useWorkspacePersistenceViewModel({
        tree: [],
        workspaceVariables: { globals: [], environments: [] },
        activeEnvironmentId: null,
        localWorkspaces: [],
        currentWorkspaceId: 'w1',
        storageLoaded: false,
        workspaceTabs: [],
        activeWorkspaceTabKey: '',
        stagedSnapshot: null,
        stagedVariables: null,
        isStagedFor: () => false,
        setLocalCommits,
      }),
    )
    await waitFor(() => expect(setLocalCommits).toHaveBeenCalledTimes(1))
    changeOutside()

    await waitFor(() => expect(setLocalCommits).toHaveBeenCalledTimes(2))
    expect(listCommits).toHaveBeenCalledTimes(2)
  })
})
