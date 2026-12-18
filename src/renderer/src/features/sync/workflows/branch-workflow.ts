import { normalizeTree } from '@/features/collection'
import type { BranchPullRecord, WorkspaceBranch } from '@/features/sync/models/collection-branch.model'
import { mergeTreeSnapshots } from '@/lib/merge'
import type { ApiNode } from '@/shared/models/api-node.model'

// Git-like branches for a workspace. The working tree is one tree, and the branch it follows is branchId.
// Each local commit belongs to one branch. Commits of other branches stay where they are until that branch is checked out.
export type BranchState = {
  branchId: string | null
  // The cloud head of the branch, and its tree.
  baseCommitId: string | null
  baseTree: ApiNode[]
  // The newest local commit of the branch. Null when the branch has none, then the cloud head is the local head.
  localHeadId: string | null
  tree: ApiNode[]
  // Waiting changes this app pulled and shows as uncommitted. A push that commits them names them.
  pendingIds: string[]
}

export type BranchApi = {
  // Turns branches on for the workspace (owner only). Returns the branch list, which starts with main.
  enable: () => Promise<WorkspaceBranch[]>
  // deliver: this app takes the waiting changes of the branch, which it then commits.
  pullBranch: (branchId: string, deliver?: boolean) => Promise<BranchPullRecord>
  pushBranch: (
    branchId: string,
    commits: Array<{ id: string; parentIds: string[]; message: string; tree: unknown[] }>,
    absorbPendingIds: string[],
  ) => Promise<string | null>
  createBranch: (input: { name: string; fromBranchId: string }) => Promise<WorkspaceBranch>
}

// The commits that were rewritten, so the caller can save them.
export type MovedBranch = { state: BranchState; rewritten: LocalCommit[] }

// The working tree keeps the uncommitted edits. Where the edit and the new tree both changed a node, the edit wins.
function carryEdits(base: ApiNode[], mine: ApiNode[], theirs: ApiNode[]): ApiNode[] {
  const first = mergeTreeSnapshots(base, mine, theirs)
  const choices: Record<string, 'local' | 'remote'> = {}
  for (const conflict of first.conflicts) choices[conflict.id] = 'local'
  return mergeTreeSnapshots(base, mine, theirs, choices).tree
}

function newestOn(commits: LocalCommit[], branchId: string): LocalCommit | undefined {
  return commits
    .filter((commit) => commit.branchId === branchId)
    .reduce<LocalCommit | undefined>((newest, commit) => (!newest || commit.createdAt > newest.createdAt ? commit : newest), undefined)
}

// The tree the working copy is compared with: the newest local commit, or the cloud head when there is none.
function localHeadTree(state: BranchState, commits: LocalCommit[]): ApiNode[] {
  return commits.find((commit) => commit.id === state.localHeadId)?.tree ?? state.baseTree
}

// Moves the active branch to its cloud head. Uncommitted edits stay. Unpushed commits of this branch start from the new head
// and take its content, so a later push does not send the old content back.
export async function pullBranch(state: BranchState, commits: LocalCommit[], api: BranchApi): Promise<MovedBranch> {
  if (!state.branchId) return { state, rewritten: [] }
  const remote = await api.pullBranch(state.branchId, true)
  const tree = normalizeTree(remote.tree)
  const pendingTree = remote.pendingTree ? normalizeTree(remote.pendingTree) : tree
  const branchId = state.branchId
  let parent = remote.headCommitId
  const rewritten = commits
    .filter((commit) => commit.branchId === branchId && !commit.pushed)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
    .map((commit) => {
      const next = { ...commit, parentIds: parent ? [parent] : [], tree }
      parent = commit.id
      return next
    })
  return {
    state: {
      branchId,
      baseCommitId: remote.headCommitId,
      baseTree: tree,
      localHeadId: rewritten.at(-1)?.id ?? remote.headCommitId,
      tree: carryEdits(localHeadTree(state, commits), state.tree, pendingTree),
      pendingIds: remote.pendingIds ?? [],
    },
    rewritten,
  }
}

// Checks out another branch. The edits carry over to it. It shows its newest local commit, or its cloud head when it has none.
export async function switchBranch(state: BranchState, commits: LocalCommit[], api: BranchApi, branchId: string): Promise<MovedBranch> {
  const remote = await api.pullBranch(branchId)
  const remoteTree = normalizeTree(remote.tree)
  const newest = newestOn(commits, branchId)
  const target = newest?.tree ?? remoteTree
  return {
    state: {
      branchId,
      baseCommitId: remote.headCommitId,
      baseTree: remoteTree,
      localHeadId: newest?.id ?? remote.headCommitId,
      tree: carryEdits(localHeadTree(state, commits), state.tree, target),
      pendingIds: [],
    },
    rewritten: [],
  }
}

// A new branch from the head of another branch, then checked out. The local commits of the current branch stay as they are.
export async function createBranch(
  state: BranchState,
  commits: LocalCommit[],
  api: BranchApi,
  input: { name: string; fromBranchId: string },
): Promise<MovedBranch> {
  const created = await api.createBranch(input)
  return switchBranch(state, commits, api, created.id)
}

// Turns branches on. The existing workspace becomes main, the cloud workspace head, and the copy follows it.
// Null when the cloud returns no main, which the caller reports.
export async function enableBranches(state: BranchState, commits: LocalCommit[], api: BranchApi): Promise<MovedBranch | null> {
  const main = (await api.enable()).find((branch) => branch.name === 'main' && !branch.mergedAt)
  if (!main) return null
  return switchBranch(state, commits, api, main.id)
}

// Sends the unpushed commits of the active branch, and only those, to it. The cloud refuses when its head moved on: pull first.
export async function pushBranch(
  state: BranchState,
  commits: LocalCommit[],
  api: BranchApi,
): Promise<{ headCommitId: string | null; pushed: LocalCommit[] }> {
  const pending = commits
    .filter((commit) => commit.branchId === state.branchId && !commit.pushed)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
  if (!state.branchId || pending.length === 0) return { headCommitId: state.baseCommitId, pushed: [] }
  const headCommitId = await api.pushBranch(
    state.branchId,
    pending.map((commit) => ({ id: commit.id, parentIds: commit.parentIds, message: commit.message, tree: commit.tree })),
    state.pendingIds,
  )
  return { headCommitId, pushed: pending.map((commit) => ({ ...commit, pushed: true })) }
}
