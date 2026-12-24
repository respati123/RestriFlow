import { describe, expect, it, vi } from 'vitest'
import {
  type BranchApi,
  type BranchState,
  createBranch,
  enableBranches,
  pullBranch,
  pushBranch,
  switchBranch,
  withoutRejected,
} from '@/features/sync/workflows/branch-workflow'
import type { ApiNode } from '@/shared/models/api-node.model'

const folder = (id: string, name: string): ApiNode => ({ id, kind: 'folder', name, children: [] })
const names = (tree: ApiNode[]) => tree.map((node) => node.name)

const base: ApiNode[] = [folder('users', 'Users'), folder('orders', 'Orders')]

function commit(id: string, branchId: string, tree: ApiNode[], createdAt: string, pushed = false): LocalCommit {
  return { id, parentIds: [], message: id, tree, createdAt, pushed, branchId }
}

const mainBranch = { id: 'main', name: 'main', headCommitId: 'main-head', createdBy: 'u1', createdAt: '2026-12-01T00:00:00Z' }

function api(overrides: Partial<BranchApi> = {}): BranchApi {
  return {
    enable: vi.fn(async () => [mainBranch]),
    pullBranch: vi.fn(async (branchId: string) => ({
      branch: { id: branchId, name: branchId },
      headCommitId: `${branchId}-head`,
      tree: base,
    })),
    pushBranch: vi.fn(async () => 'pushed-head'),
    createBranch: vi.fn(async (input: { name: string; fromBranchId: string }) => ({
      id: 'feature',
      name: input.name,
      headCommitId: 'main-head',
      createdBy: 'u1',
      createdAt: '2026-12-01T00:00:00Z',
    })),
    findCommit: vi.fn(async () => null),
    ...overrides,
  }
}

async function pulled(...input: Parameters<typeof pullBranch>) {
  const moved = await pullBranch(...input)
  if (!moved) throw new Error('the pull was dropped')
  return moved
}

const onMain: BranchState = {
  branchId: 'main',
  baseCommitId: 'main-head',
  baseTree: base,
  localHeadId: 'main-head',
  tree: base,
  pendingIds: [],
}

describe('pulling the active branch', () => {
  it('asks the cloud to deliver the waiting changes, and shows them as uncommitted edits', async () => {
    const remote = api({
      pullBranch: vi.fn(async () => ({
        branch: { id: 'main', name: 'main' },
        headCommitId: 'main-2',
        tree: base,
        pendingTree: [...base, folder('reports', 'Reports')],
        pendingIds: ['p1'],
      })),
    })

    const moved = await pulled(onMain, [], remote)

    expect(remote.pullBranch).toHaveBeenCalledWith('main', true)
    expect(moved.state.tree.map((node) => node.id)).toEqual(['users', 'orders', 'reports'])
    expect(moved.state.pendingIds).toEqual(['p1'])
  })

  it('takes the cloud content, and keeps an uncommitted edit where it changed the same node', async () => {
    const state: BranchState = { ...onMain, tree: [folder('users', 'Users edited'), folder('orders', 'Orders')] }
    const remote = api({
      pullBranch: vi.fn(async () => ({
        branch: { id: 'main', name: 'main' },
        headCommitId: 'main-2',
        tree: [folder('users', 'Users'), folder('orders', 'Orders v2')],
      })),
    })

    const moved = await pulled(state, [], remote)

    expect(names(moved.state.tree)).toEqual(['Users edited', 'Orders v2'])
    expect(moved.state.baseCommitId).toBe('main-2')
    expect(moved.rewritten).toEqual([])
  })

  it('replays unpushed commits of this branch on the new head, and keeps what they changed', async () => {
    const mine = commit('m1', 'main', [...base, folder('mine', 'Mine')], '2026-12-01T10:00:00Z')
    const other = commit('f1', 'feature', [folder('orders', 'Feature')], '2026-12-01T11:00:00Z')
    const remote = api({
      pullBranch: vi.fn(async () => ({
        branch: { id: 'main', name: 'main' },
        headCommitId: 'main-2',
        tree: [...base, folder('theirs', 'Theirs')],
      })),
    })

    const moved = await pulled({ ...onMain, localHeadId: 'm1', tree: mine.tree }, [mine, other], remote)

    expect(moved.rewritten).toEqual([expect.objectContaining({ id: 'm1', parentIds: ['main-2'] })])
    expect(names(moved.rewritten[0]?.tree ?? []).sort()).toEqual(['Mine', 'Orders', 'Theirs', 'Users'])
    expect(names(moved.state.tree).sort()).toEqual(['Mine', 'Orders', 'Theirs', 'Users'])
    expect(moved.state.localHeadId).toBe('m1')
  })

  it('moves nothing while an item both sides changed has no choice, then applies the choice', async () => {
    const mine = commit('m1', 'main', [folder('users', 'Users mine'), folder('orders', 'Orders')], '2026-12-01T10:00:00Z')
    const state: BranchState = { ...onMain, localHeadId: 'm1', tree: mine.tree }
    const remote = api({
      pullBranch: vi.fn(async () => ({
        branch: { id: 'main', name: 'main' },
        headCommitId: 'main-2',
        tree: [folder('users', 'Users theirs'), folder('orders', 'Orders')],
      })),
    })

    const asked = await pulled(state, [mine], remote)
    expect(asked.conflicts.map((conflict) => conflict.id)).toEqual(['users'])
    expect(asked.rewritten).toEqual([])
    expect(asked.state).toEqual(state)

    const moved = await pulled(state, [mine], remote, { choices: { users: 'remote' } })
    expect(names(moved.state.tree)).toEqual(['Users theirs', 'Orders'])
    expect(names(moved.rewritten[0]?.tree ?? [])).toEqual(['Users theirs', 'Orders'])
  })

  it('writes nothing when the user left the workspace while the cloud answered', async () => {
    expect(await pullBranch(onMain, [], api(), { latest: () => null })).toBeNull()
  })
})

describe('switching branches', () => {
  it('carries the uncommitted edits to the other branch, and shows its cloud head when it has no local commit', async () => {
    const state: BranchState = { ...onMain, tree: [folder('users', 'Users edited'), folder('orders', 'Orders')] }
    const remote = api({
      pullBranch: vi.fn(async () => ({
        branch: { id: 'feature', name: 'feature' },
        headCommitId: 'feature-head',
        tree: [folder('users', 'Users'), folder('orders', 'Orders feature')],
      })),
    })

    const moved = await switchBranch(state, [], remote, 'feature')

    expect(moved.state).toMatchObject({ branchId: 'feature', baseCommitId: 'feature-head', localHeadId: 'feature-head' })
    expect(names(moved.state.tree)).toEqual(['Users edited', 'Orders feature'])
  })

  it('shows the newest local commit of the other branch, not the cloud head', async () => {
    const local = commit('f1', 'feature', [folder('users', 'Users'), folder('orders', 'Feature local')], '2026-12-01T11:00:00Z')

    const moved = await switchBranch(onMain, [local], api(), 'feature')

    expect(moved.state).toMatchObject({ branchId: 'feature', localHeadId: 'f1' })
    expect(names(moved.state.tree)).toEqual(['Users', 'Feature local'])
  })
})

describe('creating a branch', () => {
  it('starts the new branch from the origin on the cloud and checks it out', async () => {
    const remote = api()

    const moved = await createBranch(onMain, [], remote, { name: 'add-login', fromBranchId: 'main' })

    expect(remote.createBranch).toHaveBeenCalledWith({ name: 'add-login', fromBranchId: 'main' })
    expect(remote.pullBranch).toHaveBeenCalledWith('feature')
    expect(moved.state.branchId).toBe('feature')
  })
})

describe('pushing the active branch', () => {
  it('leaves the files of this device out of what it sends', async () => {
    const upload: ApiNode = { id: 'u', kind: 'request', name: 'u', method: 'POST', url: '', body: '', bodyPath: '/home/a.pdf' }
    const remote = api()

    await pushBranch({ ...onMain, localHeadId: 'm1' }, [commit('m1', 'main', [upload], '2026-12-01T10:00:00Z')], remote)

    expect(JSON.stringify(vi.mocked(remote.pushBranch).mock.calls[0]?.[1])).not.toContain('bodyPath')
  })

  it('names the waiting changes it delivered, so the cloud commits exactly them', async () => {
    const mine = commit('m1', 'main', [folder('users', 'Users')], '2026-12-01T10:00:00Z')
    const remote = api()

    await pushBranch({ ...onMain, localHeadId: 'm1', pendingIds: ['p1'] }, [mine], remote)

    expect(remote.pushBranch).toHaveBeenCalledWith('main', [expect.objectContaining({ id: 'm1' })], ['p1'])
  })

  it('sends only the unpushed commits of the active branch, and marks them pushed', async () => {
    const mine = commit('m1', 'main', [folder('users', 'Users')], '2026-12-01T10:00:00Z')
    const other = commit('f1', 'feature', [folder('orders', 'Orders')], '2026-12-01T11:00:00Z')
    const remote = api()

    const pushed = await pushBranch({ ...onMain, localHeadId: 'm1' }, [mine, other], remote)

    expect(remote.pushBranch).toHaveBeenCalledWith('main', [expect.objectContaining({ id: 'm1' })], [])
    expect(pushed.pushed).toEqual([expect.objectContaining({ id: 'm1', pushed: true })])
    expect(pushed.headCommitId).toBe('pushed-head')
  })

  it('sends nothing when the active branch has no unpushed commits', async () => {
    const remote = api()

    const pushed = await pushBranch(onMain, [], remote)

    expect(remote.pushBranch).not.toHaveBeenCalled()
    expect(pushed).toEqual({ headCommitId: 'main-head', pushed: [] })
  })
})

describe('turning branches on', () => {
  it('makes the existing copy follow main, taken from the cloud', async () => {
    const remote = api({
      pullBranch: vi.fn(async () => ({
        branch: { id: 'main', name: 'main' },
        headCommitId: 'main-head',
        tree: [folder('users', 'Users cloud')],
      })),
    })

    const moved = await enableBranches(onMain, [], remote)

    expect(remote.enable).toHaveBeenCalledTimes(1)
    expect(moved?.state).toMatchObject({ branchId: 'main', baseCommitId: 'main-head', localHeadId: 'main-head' })
    expect(names(moved?.state.tree ?? [])).toEqual(['Users cloud'])
  })

  it('returns null when the cloud has no main branch', async () => {
    const remote = api({ enable: vi.fn(async () => []) })

    expect(await enableBranches(onMain, [], remote)).toBeNull()
  })
})

describe('taking a rejected change out of the working copy', () => {
  const fromAgent = folder('reports', 'Reports')

  it('removes what the change added, and keeps the uncommitted edits of the user', () => {
    const mine = [folder('users', 'Users edited'), folder('orders', 'Orders'), fromAgent, folder('mine', 'Mine')]

    const tree = withoutRejected(mine, { before: [...base, fromAgent], after: base })

    expect(names(tree)).toEqual(['Users edited', 'Orders', 'Mine'])
  })

  it('puts back what the change deleted or renamed', () => {
    const tree = withoutRejected([folder('users', 'People')], { before: [folder('users', 'People')], after: base })

    expect(names(tree)).toEqual(['Users', 'Orders'])
  })

  it('keeps an item of the change that the user went on editing', () => {
    const mine = [...base, folder('reports', 'My reports')]

    expect(names(withoutRejected(mine, { before: [...base, fromAgent], after: base }))).toEqual(['Users', 'Orders', 'My reports'])
  })

  it('leaves a working copy that never pulled the change as it is', () => {
    expect(withoutRejected(base, { before: [...base, fromAgent], after: base })).toEqual(base)
  })
})
