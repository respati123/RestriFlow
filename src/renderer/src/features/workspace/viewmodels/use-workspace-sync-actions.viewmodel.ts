import type { Dispatch, FormEvent, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { findNode } from '@/features/collection'
import type { CloudWorkspace } from '@/features/sync'
import {
  type Applied,
  type BranchConflicts,
  type CloudWorkspaceRecord,
  cloudWorkspaceService,
  type Latest,
  type PendingMergeState,
  type PullOutcome,
  pullWorkspaceChanges,
  pushWorkspaceCommits,
  resolvePendingMerge,
  revertSucceeded,
  SYNC_TEXT,
  syncService,
} from '@/features/sync'
import { hasUnpushedChanges } from '@/features/workspace/lib/unpushed-changes'
import { workspaceStorageService } from '@/features/workspace/services/workspace-storage.service'
import { buildStagedSnapshot, type WorkspaceChange } from '@/lib/workspace-changes'
import {
  preserveLocalSecretValues,
  shareableWorkspaceVariables,
  type WorkspaceVariables,
  workspaceVariablesChangeId,
} from '@/lib/workspace-variables'
import type { ApiNode } from '@/shared/models/api-node.model'

export type SyncActionsInput = {
  setSyncStatus: Dispatch<SetStateAction<string>>
  // Shows the result of an action as an alert.
  report: (tone: 'success' | 'info' | 'error', message: string) => void
  activeWorkspace: LocalWorkspace | undefined
  committedTree: ApiNode[]
  committedVariables: WorkspaceVariables
  workspaceVariables: WorkspaceVariables
  tree: ApiNode[]
  sessionToken: string | null
  stagedSnapshot: ApiNode[] | null
  stagedVariables: WorkspaceVariables | null
  stagedChanges: WorkspaceChange[]
  commitMessage: string
  activeEnvironmentId: string | null
  pendingMerge: PendingMergeState | BranchConflicts | null
  mergeChoices: Record<string, 'local' | 'remote'>
  setStagedSnapshot: Dispatch<SetStateAction<ApiNode[] | null>>
  setStagedVariables: Dispatch<SetStateAction<WorkspaceVariables | null>>
  setLocalWorkspaces: Dispatch<SetStateAction<LocalWorkspace[]>>
  setLocalCommits: Dispatch<SetStateAction<LocalCommit[]>>
  setCloudWorkspaces: Dispatch<SetStateAction<CloudWorkspace[]>>
  setCommitDialogOpen: Dispatch<SetStateAction<boolean>>
  setCommitMessage: Dispatch<SetStateAction<string>>
  setSyncMenuOpen: Dispatch<SetStateAction<boolean>>
  setDiscardConfirmOpen: Dispatch<SetStateAction<boolean>>
  setWorkspaceVariables: Dispatch<SetStateAction<WorkspaceVariables>>
  setTree: Dispatch<SetStateAction<ApiNode[]>>
  setActiveEnvironmentId: Dispatch<SetStateAction<string | null>>
  setSelectedRequestId: Dispatch<SetStateAction<string>>
  setPendingMerge: Dispatch<SetStateAction<PendingMergeState | BranchConflicts | null>>
  setMergeChoices: Dispatch<SetStateAction<Record<string, 'local' | 'remote'>>>
  persistActiveWorkspace: (patch: Partial<LocalWorkspace>) => void
  // Branch-mode sync, for a workspace whose collections each follow a branch.
  pullBranches: (choices?: Record<string, 'local' | 'remote'>) => Promise<void>
  pushBranches: () => Promise<void>
  // What is on screen now, read after a request has answered.
  latest: () => Latest | null
  // The record of any workspace, open or not, as the list holds it now.
  recordOf: (workspaceId: string) => LocalWorkspace | undefined
  lock: <T>(action: () => Promise<T>) => Promise<T | undefined>
  takePendingSave: () => unknown
}

// Staging, committing, discarding, pulling, pushing, and merge resolution. Each action decides its outcome in a workflow, then applies it here.
export function useWorkspaceSyncActionsViewModel(input: SyncActionsInput) {
  const {
    setSyncStatus,
    report,
    activeWorkspace,
    committedTree,
    committedVariables,
    workspaceVariables,
    tree,
    sessionToken,
    stagedSnapshot,
    stagedVariables,
    stagedChanges,
    commitMessage,
    activeEnvironmentId,
    pendingMerge,
    mergeChoices,
    setStagedSnapshot,
    setStagedVariables,
    setLocalWorkspaces,
    setLocalCommits,
    setCloudWorkspaces,
    setCommitDialogOpen,
    setCommitMessage,
    setSyncMenuOpen,
    setDiscardConfirmOpen,
    setWorkspaceVariables,
    setTree,
    setActiveEnvironmentId,
    setSelectedRequestId,
    setPendingMerge,
    setMergeChoices,
    persistActiveWorkspace,
    pullBranches,
    pushBranches,
    latest,
    recordOf,
    lock,
    takePendingSave,
  } = input
  const { t: tSync } = useTranslation('sync')
  function stageChanges(changes: WorkspaceChange[], staged: boolean) {
    const base = stagedSnapshot ?? committedTree
    const source = staged ? tree : committedTree
    const treeIds = changes.filter((change) => change.id !== workspaceVariablesChangeId).map((change) => change.id)
    const next = buildStagedSnapshot(base, source, new Set(treeIds))
    const nextStage = JSON.stringify(next) === JSON.stringify(committedTree) ? null : next
    setStagedSnapshot(nextStage)
    if (changes.some((change) => change.id === workspaceVariablesChangeId)) {
      const nextVariables = staged ? shareableWorkspaceVariables(workspaceVariables) : null
      setStagedVariables(nextVariables && JSON.stringify(nextVariables) !== JSON.stringify(committedVariables) ? nextVariables : null)
    }
  }

  function stageChange(change: WorkspaceChange, staged: boolean) {
    stageChanges([change], staged)
  }

  // A pull rewrites the unpushed commits. One written meanwhile would stay on the old head, so a commit waits for it.
  async function saveCommit(event: FormEvent) {
    event.preventDefault()
    const ran = await lock(async () => {
      await commitStaged()
      return true
    })
    if (!ran) report('info', tSync(SYNC_TEXT.commit.busy))
  }

  async function commitStaged() {
    if (!activeWorkspace || !commitMessage.trim()) return
    const previousTree = committedTree
    if (!stagedChanges.length) {
      setCommitDialogOpen(false)
      setSyncStatus(tSync(SYNC_TEXT.commit.stageFirst))
      return
    }
    const stagedTree = stagedSnapshot ?? previousTree
    const stagedVariableSnapshot = stagedVariables ?? committedVariables
    if (
      JSON.stringify(previousTree) === JSON.stringify(stagedTree) &&
      JSON.stringify(committedVariables) === JSON.stringify(stagedVariableSnapshot)
    ) {
      setCommitDialogOpen(false)
      setSyncStatus(tSync(SYNC_TEXT.commit.nothingStaged))
      return
    }
    const commit: LocalCommit = {
      id: crypto.randomUUID(),
      parentIds: activeWorkspace.localHeadId ? [activeWorkspace.localHeadId] : [],
      message: commitMessage.trim(),
      tree: stagedTree,
      variables: shareableWorkspaceVariables(stagedVariableSnapshot),
      createdAt: new Date().toISOString(),
      pushed: false,
      branchId: activeWorkspace.branchId ?? null,
    }
    try {
      await workspaceStorageService.saveCommit(activeWorkspace.id, commit)
    } catch (error) {
      report('error', error instanceof Error ? error.message : tSync(SYNC_TEXT.commit.failed))
      return
    }
    setLocalCommits((current) => [...current.filter((item) => item.id !== commit.id), commit])
    persistActiveWorkspace({ localHeadId: commit.id })
    setStagedSnapshot(null)
    setStagedVariables(null)
    setCommitMessage('')
    report('success', tSync(SYNC_TEXT.commit.saved))
  }

  function discardLocalChanges() {
    if (!activeWorkspace) return
    setTree(committedTree)
    const restoredVariables = preserveLocalSecretValues(committedVariables, workspaceVariables)
    setWorkspaceVariables(restoredVariables)
    if (activeEnvironmentId && !restoredVariables.environments.some((environment) => environment.id === activeEnvironmentId)) {
      setActiveEnvironmentId(restoredVariables.environments[0]?.id ?? null)
    }
    setStagedSnapshot(null)
    setStagedVariables(null)
    setDiscardConfirmOpen(false)
    setSyncMenuOpen(false)
    setSyncStatus(tSync(SYNC_TEXT.commit.discarded))
  }

  // Writes what a pull or a merge decided. The workspace goes first: if a commit write fails, the next pull replays it.
  async function saveRebased(workspace: LocalWorkspace, commits: LocalCommit[]): Promise<boolean> {
    // A queued autosave still holds the old head, and would write it back over this one.
    takePendingSave()
    if (!(await workspaceStorageService.saveWorkspace(workspace))) return false
    for (const commit of commits) await workspaceStorageService.saveCommit(workspace.id, commit)
    return true
  }

  // Brings cloud changes in. The workflow decides what happens; this applies the outcome to the workspace's state.
  async function pullNow(): Promise<PullOutcome | undefined> {
    const started = latest()
    const cloudId = started?.workspace.cloudId
    if (!sessionToken || !started || !cloudId) return undefined
    setSyncStatus(tSync(SYNC_TEXT.pull.pulling))
    const outcome = await pullWorkspaceChanges({
      ...started,
      token: sessionToken,
      translate: (key) => tSync(SYNC_TEXT.pull[key]),
      pullCloud: (input) => syncService.pull(input),
      findCloudCommit: (commitId) => syncService.findCommit({ token: sessionToken, cloudId, commitId }),
      listCommits: (workspaceId) => workspaceStorageService.listCommits(workspaceId),
      save: saveRebased,
      latest: () => {
        const now = latest()
        return now?.workspace.id === started.workspace.id ? now : null
      },
    })
    // A workspace that syncs by branch pulls each collection's branch instead. The branch pull reports its own result.
    if (outcome.kind === 'branches') {
      await pullBranches()
      return undefined
    }
    if (outcome.kind === 'stale') return outcome
    if (outcome.kind === 'applied') applyPulledState(outcome.applied)
    if (outcome.kind === 'conflicts') {
      setMergeChoices({})
      setPendingMerge(outcome.pending)
    }
    if (outcome.kind === 'failed') report('error', outcome.message)
    else if (outcome.kind === 'conflicts') setSyncStatus(outcome.message)
    else report(outcome.kind === 'applied' ? 'success' : 'info', outcome.message)
    return outcome
  }

  const pullWorkspace = () => lock(pullNow)

  // Makes a new cloud head with the content of an earlier commit, then pulls it in. Refused while this copy has changes the cloud does not have.
  async function revertNow(commitId: string) {
    if (!sessionToken || !activeWorkspace?.cloudId) return
    if (activeWorkspace.usesBranches) {
      report('error', tSync(SYNC_TEXT.history.revertBranches))
      return
    }
    const unpushed = hasUnpushedChanges({
      localHeadId: activeWorkspace.localHeadId ?? null,
      baseCommitId: activeWorkspace.baseCommitId ?? null,
      tree,
      baseTree: activeWorkspace.baseTree,
      variables: workspaceVariables,
      baseVariables: activeWorkspace.baseVariables,
    })
    if (unpushed) {
      report('error', tSync(SYNC_TEXT.history.revertUnpushed))
      return
    }
    setSyncStatus(tSync(SYNC_TEXT.history.reverting))
    try {
      await syncService.restore({ token: sessionToken, cloudId: activeWorkspace.cloudId, commitId })
    } catch (error) {
      report('error', error instanceof Error ? error.message : tSync(SYNC_TEXT.history.revertFailed))
      return
    }
    const pulled = await pullNow()
    // A conflicted or failed pull keeps its own message. Only a pull that applied the new head reports success.
    if (pulled && revertSucceeded(pulled.kind)) report('success', tSync(SYNC_TEXT.history.reverted))
  }

  const revertToCommit = (commitId: string) => lock(() => revertNow(commitId))

  // Writes what a pull or a merge decided into the workspace's state. The storage writes already happened in the workflow.
  function applyPulledState(applied: Applied) {
    setLocalWorkspaces((current) => current.map((item) => (item.id === applied.workspace.id ? applied.workspace : item)))
    if (latest()?.workspace.id !== applied.workspace.id) return
    // shortcut: an edit typed while the save itself ran (milliseconds) is replaced. Lock the editor if that shows up.
    setTree(applied.tree)
    setWorkspaceVariables(applied.variables)
    setActiveEnvironmentId(applied.activeEnvironmentId)
    setSelectedRequestId((current) => (findNode(applied.tree, current) ? current : applied.selectedRequestId))
    const rewritten = new Map(applied.commits.map((commit) => [commit.id, commit]))
    setLocalCommits((current) => current.map((item) => rewritten.get(item.id) ?? item))
    // A staged snapshot is a whole tree from before the pull. Committing it would undo what was just pulled.
    setStagedSnapshot(null)
    setStagedVariables(null)
  }

  // A workspace as it is now: the screen while it is open, else its record, which holds what was typed before the user left it.
  function workspaceNow(pushed: LocalWorkspace): LocalWorkspace {
    const now = latest()
    if (now?.workspace.id !== pushed.id) return recordOf(pushed.id) ?? pushed
    return { ...now.workspace, tree: now.tree, variables: now.variables, activeEnvironmentId: now.activeEnvironmentId }
  }

  // A push changes where the copy stands, never its content, so only that is written into the list.
  function applyPushedState({ id, cloudId, role, baseTree, baseVariables, baseCommitId, localHeadId }: LocalWorkspace) {
    const stands = { cloudId, role, baseTree, baseVariables, baseCommitId, localHeadId }
    setLocalWorkspaces((current) => current.map((item) => (item.id === id ? { ...item, ...stands } : item)))
  }

  // Sends local commits. The workflow decides what happens; this applies the outcome to the workspace's state.
  async function pushNow() {
    if (!sessionToken || !activeWorkspace) return
    if (activeWorkspace.usesBranches) {
      await pushBranches()
      return
    }
    setSyncStatus(tSync(activeWorkspace.cloudId ? SYNC_TEXT.push.pushing : SYNC_TEXT.push.publishing))
    const outcome = await pushWorkspaceCommits({
      token: sessionToken,
      role: activeWorkspace.role,
      workspace: activeWorkspace,
      current: () => workspaceNow(activeWorkspace),
      translate: (key) => tSync(SYNC_TEXT.push[key]),
      listCommits: (workspaceId) => workspaceStorageService.listCommits(workspaceId),
      saveWorkspace: (workspace) => workspaceStorageService.saveWorkspace(workspace),
      saveCommit: (workspaceId, commit) => workspaceStorageService.saveCommit(workspaceId, commit),
      createCloud: (input) => cloudWorkspaceService.create(input),
      push: (input) => syncService.push(input),
    })
    if (outcome.kind === 'refused' || outcome.kind === 'nothing') {
      report(outcome.kind === 'refused' ? 'error' : 'info', outcome.message)
      return
    }
    if ('published' in outcome && outcome.published) {
      const { workspace, cloud, rebased } = outcome.published
      applyPushedState(workspace)
      setCloudWorkspaces((current) => [...current.filter((item) => item.id !== cloud.id), cloudSummary(cloud)])
      const rebasedById = new Map(rebased.map((item) => [item.id, item]))
      setLocalCommits((current) => current.map((item) => rebasedById.get(item.id) ?? item))
    }
    if (outcome.kind === 'pushed') {
      const pushedById = new Map(outcome.pushed.map((item) => [item.id, item]))
      setLocalCommits((current) => current.map((item) => pushedById.get(item.id) ?? item))
      applyPushedState(outcome.workspace)
      setCloudWorkspaces((current) =>
        current.map((item) =>
          item.id === outcome.workspace.cloudId ? { ...item, headCommitId: outcome.workspace.baseCommitId ?? item.headCommitId } : item,
        ),
      )
      report('success', outcome.message)
      return
    }
    // A refused push never pulls by itself: the user is told why, and presses Pull.
    if (outcome.kind === 'conflict' && outcome.workspaceAlreadyOnCloud) {
      report('error', outcome.reason)
      return
    }
    report('error', outcome.message)
  }

  const pushWorkspace = () => lock(pushNow)

  // A cloud workspace list entry needs only the fields the sidebar reads.
  function cloudSummary(cloud: CloudWorkspaceRecord): CloudWorkspace {
    return { id: cloud.id, name: cloud.name, role: cloud.role, headCommitId: cloud.headCommitId }
  }

  async function applyMergeResolution() {
    if (!pendingMerge || !activeWorkspace) return
    if ('branch' in pendingMerge) {
      setPendingMerge(null)
      // The branch may have moved since the question, so it is pulled again with the answers.
      if (pendingMerge.workspaceId === activeWorkspace.id) await lock(() => pullBranches(mergeChoices))
      return
    }
    await lock(async () => {
      const now = latest()
      if (!now) return
      const outcome = await resolvePendingMerge({
        pending: pendingMerge,
        choices: mergeChoices,
        workspace: now.workspace,
        tree: now.tree,
        variables: now.variables,
        listCommits: (workspaceId) => workspaceStorageService.listCommits(workspaceId),
        activeEnvironmentId,
        translate: (key) => tSync(SYNC_TEXT.pull[key]),
        save: saveRebased,
      })
      if (outcome.kind === 'incomplete') return
      if (outcome.kind === 'refused') {
        setPendingMerge(null)
        report('error', outcome.message)
        return
      }
      applyPulledState(outcome.applied)
      setPendingMerge(null)
      report('success', outcome.message)
    })
  }

  return { stageChanges, stageChange, saveCommit, discardLocalChanges, pullWorkspace, pushWorkspace, applyMergeResolution, revertToCommit }
}
