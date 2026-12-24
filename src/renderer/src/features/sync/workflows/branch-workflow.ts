import { normalizeTree } from '@/features/collection'
import { findLocalWork, type RebaseChoices, rebaseLocalWork, type Snapshot } from '@/features/sync/lib/rebase'
import type { BranchPullRecord, RejectedChange, WorkspaceBranch } from '@/features/sync/models/collection-branch.model'
import { mergeTreeSnapshots, type SyncConflict, stripLocalFilePaths } from '@/lib/merge'
import { emptyWorkspaceVariables } from '@/lib/workspace-variables'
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
  // Waiting changes this app pulled and shows as uncommitted. A push names them, and the cloud commits the ones it finds in the commit.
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
  // Null when the cloud has no such commit.
  findCommit: (commitId: string) => Promise<Snapshot | null>
}

// The commits that were rewritten, so the caller can save them.
export type MovedBranch = { state: BranchState; rewritten: LocalCommit[] }
// With conflicts, nothing moved: the caller asks the user, then pulls again with the choices.
export type PulledBranch = MovedBranch & { conflicts: SyncConflict[] }
export type BranchConflicts = { branch: true; workspaceId: string; conflicts: SyncConflict[]; variableConflict: false }

// latest reads the state again once the cloud has answered, so edits made meanwhile are kept. Null when the user left the workspace.
export type MoveOptions = { choices?: RebaseChoices; latest?: () => BranchState | null }

// The working tree keeps the uncommitted edits. Where the edit and the new tree both changed a node, the edit wins.
function carryEdits(base: ApiNode[], mine: ApiNode[], theirs: ApiNode[]): ApiNode[] {
  const first = mergeTreeSnapshots(base, mine, theirs)
  const choices: Record<string, 'local' | 'remote'> = {}
  for (const conflict of first.conflicts) choices[conflict.id] = 'local'
  return mergeTreeSnapshots(base, mine, theirs, choices).tree
}

// The newest commit of the branch that the cloud does not have. A pushed one may be behind the cloud head.
function newestOn(commits: LocalCommit[], branchId: string): LocalCommit | undefined {
  return commits
    .filter((commit) => commit.branchId === branchId && !commit.pushed)
    .reduce<LocalCommit | undefined>((newest, commit) => (!newest || commit.createdAt > newest.createdAt ? commit : newest), undefined)
}

// The tree the working copy is compared with: the newest local commit, or the cloud head when there is none.
function localHeadTree(state: BranchState, commits: LocalCommit[]): ApiNode[] {
  return commits.find((commit) => commit.id === state.localHeadId)?.tree ?? state.baseTree
}

// Moves the active branch to its cloud head. Unpushed commits and uncommitted edits are replayed on it.
// Null when the user left the workspace while the cloud answered. Variables do not sync by branch, so they are left alone.
export async function pullBranch(
  state: BranchState,
  commits: LocalCommit[],
  api: BranchApi,
  options: MoveOptions = {},
): Promise<PulledBranch | null> {
  const { branchId } = state
  if (!branchId) return { state, rewritten: [], conflicts: [] }
  const remote = await api.pullBranch(branchId, true)
  const tree = normalizeTree(remote.tree)
  const pendingTree = remote.pendingTree ? normalizeTree(remote.pendingTree) : tree
  const work = await findLocalWork({
    commits,
    branchId,
    head: { headId: state.baseCommitId, tree: state.baseTree, variables: emptyWorkspaceVariables() },
    findCloudCommit: api.findCommit,
  })
  const now = options.latest ? options.latest() : state
  if (!now) return null
  const { variables } = work.base
  const rebased = rebaseLocalWork({
    work,
    working: { tree: now.tree, variables },
    newBase: { tree, variables },
    newHeadId: remote.headCommitId,
    choices: options.choices,
  })
  if (rebased.conflicts.some((conflict) => !options.choices?.[conflict.id]))
    return { state: now, rewritten: [], conflicts: rebased.conflicts }
  return {
    state: {
      branchId,
      baseCommitId: remote.headCommitId,
      baseTree: tree,
      localHeadId: rebased.commits.at(-1)?.id ?? remote.headCommitId,
      tree: carryEdits(tree, rebased.working.tree, pendingTree),
      pendingIds: remote.pendingIds ?? [],
    },
    rewritten: [...work.alreadyOnCloud, ...rebased.commits],
    conflicts: [],
  }
}

// Checks out another branch. The edits carry over to it. It shows its newest unpushed commit, or its cloud head when it has none.
export async function switchBranch(
  state: BranchState,
  commits: LocalCommit[],
  api: BranchApi,
  branchId: string,
  options: MoveOptions = {},
): Promise<MovedBranch> {
  const remote = await api.pullBranch(branchId)
  const remoteTree = normalizeTree(remote.tree)
  const newest = newestOn(commits, branchId)
  const target = newest?.tree ?? remoteTree
  const now = options.latest?.() ?? state
  return {
    state: {
      branchId,
      baseCommitId: remote.headCommitId,
      baseTree: remoteTree,
      localHeadId: newest?.id ?? remote.headCommitId,
      tree: carryEdits(localHeadTree(now, commits), now.tree, target),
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
  options: MoveOptions = {},
): Promise<MovedBranch> {
  const created = await api.createBranch(input)
  return switchBranch(state, commits, api, created.id, options)
}

// Turns branches on. The existing workspace becomes main, the cloud workspace head, and the copy follows it.
// Null when the cloud returns no main, which the caller reports.
export async function enableBranches(
  state: BranchState,
  commits: LocalCommit[],
  api: BranchApi,
  options: MoveOptions = {},
): Promise<MovedBranch | null> {
  const main = (await api.enable()).find((branch) => branch.name === 'main' && !branch.mergedAt)
  if (!main) return null
  return switchBranch(state, commits, api, main.id, options)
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
    // The cloud refuses a tree that names a file on this device.
    pending.map((commit) => ({
      id: commit.id,
      parentIds: commit.parentIds,
      message: commit.message,
      tree: stripLocalFilePaths(commit.tree),
    })),
    state.pendingIds,
  )
  return { headCommitId, pushed: pending.map((commit) => ({ ...commit, pushed: true })) }
}

// The working tree without a rejected change. What the user did themselves stays, also on an item of the change.
export function withoutRejected(tree: ApiNode[], rejected: RejectedChange): ApiNode[] {
  return carryEdits(normalizeTree(rejected.before), tree, normalizeTree(rejected.after))
}
