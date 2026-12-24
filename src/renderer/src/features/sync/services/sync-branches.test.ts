import { beforeEach, describe, expect, it, vi } from 'vitest'
import { syncService } from '@/features/sync/services/sync.service'
import { apiCall } from '@/lib/api'

vi.mock('@/lib/api', () => ({ apiCall: vi.fn(), apiListAll: vi.fn(), apiWebSocketUrl: vi.fn() }))

const branch = { id: 'b1', name: 'main', headCommitId: 'c1', createdBy: 'u1', createdAt: '2026-11-03T00:00:00Z' }

describe('branch calls', () => {
  beforeEach(() => vi.mocked(apiCall).mockReset())

  it('lists the branches of a workspace', async () => {
    vi.mocked(apiCall).mockResolvedValue({ branches: [branch] })
    expect(await syncService.listBranches({ token: 't', cloudId: 'w1' })).toEqual([branch])
    expect(vi.mocked(apiCall).mock.calls[0][0]).toBe('/api/workspaces/w1/branches')
  })

  it('creates a branch from the given source branch', async () => {
    vi.mocked(apiCall).mockResolvedValue({ branch: { ...branch, id: 'b2', name: 'add-login' } })
    await syncService.createBranch({ token: 't', cloudId: 'w1', name: 'add-login', fromBranchId: 'b0' })
    expect(vi.mocked(apiCall).mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: { name: 'add-login', fromBranchId: 'b0' },
    })
  })

  it('pulls the tree at a branch head', async () => {
    vi.mocked(apiCall).mockResolvedValue({
      branch: { id: 'b1', name: 'main' },
      headCommitId: 'c1',
      tree: [{ id: 'users' }],
    })
    const pulled = await syncService.pullBranch({ token: 't', cloudId: 'w1', branchId: 'b1' })
    expect(pulled.headCommitId).toBe('c1')
    expect(vi.mocked(apiCall).mock.calls[0][0]).toBe('/api/workspaces/w1/branches/b1/pull')
  })

  it('lists the waiting changes of a branch, and rejects one from the head that was pulled', async () => {
    const waiting = {
      id: 'p1',
      createdAt: '2026-12-24T00:00:00Z',
      fits: true,
      changes: [{ id: 'n1', name: 'Reports', status: 'added' }],
    }
    vi.mocked(apiCall).mockResolvedValueOnce({ pending: [waiting] })
    expect(await syncService.listWaitingChanges({ token: 't', cloudId: 'w1', branchId: 'b1' })).toMatchObject([
      { id: 'p1', changes: [{ name: 'Reports' }] },
    ])
    expect(vi.mocked(apiCall).mock.calls[0][0]).toBe('/api/workspaces/w1/branches/b1/pending')

    vi.mocked(apiCall).mockResolvedValueOnce({ before: [], after: [] })
    await syncService.rejectWaitingChange({ token: 't', cloudId: 'w1', branchId: 'b1', pendingId: 'p1', headCommitId: 'c1' })
    expect(vi.mocked(apiCall).mock.calls[1][0]).toBe('/api/workspaces/w1/branches/b1/pending/p1/reject')
    expect(vi.mocked(apiCall).mock.calls[1][1]).toMatchObject({ method: 'POST', body: { headCommitId: 'c1' } })
  })

  it('pushes commits to one branch and returns the new head', async () => {
    vi.mocked(apiCall).mockResolvedValue({ headCommitId: 'c2' })
    const head = await syncService.pushBranch({
      token: 't',
      cloudId: 'w1',
      branchId: 'b1',
      commits: [{ id: 'c2', parentIds: ['c1'], message: 'Edit', tree: [{ id: 'users' }] }],
      absorbPendingIds: [],
    })
    expect(head).toBe('c2')
    expect(vi.mocked(apiCall).mock.calls[0][1]).toMatchObject({ method: 'POST' })
  })
})
