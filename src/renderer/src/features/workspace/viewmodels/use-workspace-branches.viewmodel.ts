import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { type Dispatch, type SetStateAction, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type BranchApi,
  type BranchConflicts,
  type BranchDialogProps,
  type BranchRow,
  type BranchState,
  createBranch,
  enableBranches,
  type Latest,
  type MergePreview,
  pullBranch,
  pushBranch,
  SYNC_TEXT,
  switchBranch,
  syncService,
  type WorkspaceBranch,
  withoutRejected,
} from '@/features/sync'
import { hasUnpushedChanges } from '@/features/workspace/lib/unpushed-changes'
import { workspaceStorageService } from '@/features/workspace/services/workspace-storage.service'
import type { WorkspaceVariables } from '@/lib/workspace-variables'
import type { ApiNode } from '@/shared/models/api-node.model'

type Session = { token: string; cloudId: string }
type Tone = 'success' | 'info' | 'error'

export type BranchSyncInput = {
  sessionToken: string | null
  activeWorkspace: LocalWorkspace | undefined
  tree: ApiNode[]
  workspaceVariables: WorkspaceVariables
  localCommits: LocalCommit[]
  setTree: Dispatch<SetStateAction<ApiNode[]>>
  setLocalCommits: Dispatch<SetStateAction<LocalCommit[]>>
  // False when the app refused the save.
  persistActiveWorkspace: (patch: Partial<LocalWorkspace>) => Promise<boolean>
  // What is on screen now, read after a request has answered.
  latest: () => Latest | null
  lock: <T>(action: () => Promise<T>) => Promise<T | undefined>
  clearStaged: () => void
  onConflicts: (conflicts: BranchConflicts, choices: Record<string, 'local' | 'remote'>) => void
  report: (tone: Tone, message: string) => void
  setSyncStatus: Dispatch<SetStateAction<string>>
}

function apiFor(session: Session): BranchApi {
  return {
    enable: () => syncService.enableBranches(session),
    pullBranch: (branchId, deliver) => syncService.pullBranch({ ...session, branchId, deliver }),
    pushBranch: (branchId, commits, absorbPendingIds) => syncService.pushBranch({ ...session, branchId, commits, absorbPendingIds }),
    createBranch: (input) => syncService.createBranch({ ...session, ...input }),
    findCommit: (commitId) => syncService.findCommit({ ...session, commitId }),
  }
}

// Git-like branches for the workspace. The existing workspace is main, the cloud workspace. The working copy follows one branch.
export function useWorkspaceBranchesViewModel(input: BranchSyncInput) {
  const { t } = useTranslation('sync')
  const queryClient = useQueryClient()
  const { activeWorkspace: workspace, tree, report, lock } = input
  const [open, setOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newFrom, setNewFrom] = useState('')
  const [merge, setMerge] = useState<{ branchId: string; preview: MergePreview } | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [pendingIds, setPendingIds] = useState<string[]>([])
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const session: Session | null =
    input.sessionToken && workspace?.cloudId ? { token: input.sessionToken, cloudId: workspace.cloudId } : null
  const cloudId = session?.cloudId ?? null

  // Always loaded: the top bar shows the name of the branch being followed.
  const branchesQuery = useQuery({
    queryKey: ['sync', 'branches', cloudId],
    queryFn: session ? () => syncService.listBranches(session) : skipToken,
  })
  const branches: WorkspaceBranch[] = branchesQuery.data ?? []
  const openBranches = branches.filter((branch) => !branch.mergedAt)
  const main = openBranches.find((branch) => branch.name === 'main')
  const activeId = workspace?.branchId ?? ''
  const enabled = openBranches.length > 0
  const isOwner = workspace?.role === 'owner'
  const originValue = newFrom || (main?.id ?? '')
  const active = openBranches.find((branch) => branch.id === activeId)
  const activeName = active?.name ?? null
  const waitingKey = ['sync', 'waiting-changes', cloudId, activeId]
  const waitingQuery = useQuery({
    queryKey: waitingKey,
    queryFn: session && active && open ? () => syncService.listWaitingChanges({ ...session, branchId: active.id }) : skipToken,
    staleTime: 0,
  })
  const unpushed = workspace
    ? hasUnpushedChanges({
        localHeadId: workspace.localHeadId ?? null,
        baseCommitId: workspace.baseCommitId ?? null,
        tree,
        baseTree: workspace.baseTree,
        variables: input.workspaceVariables,
        baseVariables: workspace.baseVariables,
      })
    : false
  // Branches on this device: main, the branch being followed, branches fetched here, and branches with local commits.
  const localIds = new Set<string>([
    ...(workspace?.localBranchIds ?? []),
    ...input.localCommits.flatMap((commit) => (commit.branchId ? [commit.branchId] : [])),
  ])
  if (main) localIds.add(main.id)
  if (activeId) localIds.add(activeId)

  function stateOf(now: Latest): BranchState {
    return {
      branchId: now.workspace.branchId ?? null,
      baseCommitId: now.workspace.baseCommitId,
      baseTree: now.workspace.baseTree,
      localHeadId: now.workspace.localHeadId,
      tree: now.tree,
      pendingIds,
    }
  }

  // What is on screen, when it is still this workspace.
  function onScreen(): Latest | null {
    const now = input.latest()
    return now && now.workspace.id === workspace?.id ? now : null
  }

  const stateOnScreen = () => {
    const now = onScreen()
    return now ? stateOf(now) : null
  }

  async function commitsOf(): Promise<LocalCommit[]> {
    if (!workspace) return []
    return workspaceStorageService.listCommits(workspace.id)
  }

  // Writes the commits a move or a push changed, so a later push does not send old content back.
  async function saveChanged(changed: LocalCommit[]) {
    if (!workspace || changed.length === 0) return
    for (const commit of changed) await workspaceStorageService.saveCommit(workspace.id, commit)
    input.setLocalCommits((current) => current.map((item) => changed.find((commit) => commit.id === item.id) ?? item))
  }

  function localBranchIdsWith(branchId: string | null): string[] {
    return [...new Set([...localIds, ...(branchId ? [branchId] : [])])]
  }

  // Writes a branch move into the workspace. False when the user left it, or the save was refused.
  async function applyState(state: BranchState): Promise<boolean> {
    const now = onScreen()
    if (!now) return false
    input.setTree(state.tree)
    setPendingIds(state.pendingIds)
    // A staged snapshot is a whole tree from before the move.
    input.clearStaged()
    return input.persistActiveWorkspace({
      tree: state.tree,
      variables: now.variables,
      activeEnvironmentId: now.activeEnvironmentId,
      baseTree: state.baseTree,
      baseCommitId: state.baseCommitId,
      localHeadId: state.localHeadId,
      branchId: state.branchId,
      usesBranches: true,
      localBranchIds: localBranchIdsWith(state.branchId),
    })
  }

  // Brings a cloud branch onto this device. It has no commits yet, so switching to it or pulling it fills it in.
  function fetchBranch(branchId: string) {
    if (!workspace) return
    input.persistActiveWorkspace({ localBranchIds: localBranchIdsWith(branchId) })
    report('success', t(SYNC_TEXT.branches.fetched))
  }

  async function refreshBranches() {
    await queryClient.invalidateQueries({ queryKey: ['sync', 'branches', cloudId] })
  }

  async function run(action: () => Promise<void>) {
    try {
      await action()
    } catch (error) {
      report('error', error instanceof Error ? error.message : t(SYNC_TEXT.pull.failed))
    }
  }

  async function enable() {
    const started = onScreen()
    if (!session || !started || unpushed) return
    await run(async () => {
      const moved = await enableBranches(stateOf(started), await commitsOf(), apiFor(session), { latest: stateOnScreen })
      if (!moved) return report('error', t(SYNC_TEXT.branches.enableFailed))
      await applyState(moved.state)
      await refreshBranches()
      report('success', t(SYNC_TEXT.branches.enabled))
    })
  }

  async function pullBranches(choices: Record<string, 'local' | 'remote'> = {}) {
    if (!session) return
    const started = onScreen()
    if (!started) return
    if (!started.workspace.branchId) return report('error', t(SYNC_TEXT.branches.notEnabled))
    input.setSyncStatus(t(SYNC_TEXT.pull.pulling))
    await run(async () => {
      const moved = await pullBranch(stateOf(started), await commitsOf(), apiFor(session), { choices, latest: stateOnScreen })
      if (!moved) return
      if (moved.conflicts.length) {
        input.setSyncStatus(t(SYNC_TEXT.pull.conflicts))
        input.onConflicts({ branch: true, workspaceId: started.workspace.id, conflicts: moved.conflicts, variableConflict: false }, choices)
        return
      }
      // The workspace goes first: commits on a new head must not be saved beside a workspace still on the old one.
      if (!(await applyState(moved.state))) return report('error', t(SYNC_TEXT.pull.saveRefused))
      await saveChanged(moved.rewritten)
      report('success', t(SYNC_TEXT.branches.pulled))
    })
  }

  async function switchTo(branchId: string) {
    const started = onScreen()
    if (!session || !started) return
    await run(async () => {
      const moved = await switchBranch(stateOf(started), await commitsOf(), apiFor(session), branchId, { latest: stateOnScreen })
      await applyState(moved.state)
      await refreshBranches()
      report('success', t(SYNC_TEXT.branches.switched))
    })
  }

  async function createNewBranch() {
    const name = newName.trim()
    const started = onScreen()
    if (!session || !started || !name || !originValue) return
    await run(async () => {
      const origin = { name, fromBranchId: originValue }
      const moved = await createBranch(stateOf(started), await commitsOf(), apiFor(session), origin, { latest: stateOnScreen })
      await applyState(moved.state)
      setNewName('')
      setCreating(false)
      await refreshBranches()
      report('success', t(SYNC_TEXT.branches.created))
    })
  }

  // Sends the unpushed commits of the active branch to it. The cloud refuses when its head moved on, so the user pulls first.
  async function pushBranches() {
    if (!session) return
    const started = onScreen()
    if (!started) return
    if (!started.workspace.branchId) return report('error', t(SYNC_TEXT.branches.notEnabled))
    input.setSyncStatus(t(SYNC_TEXT.push.pushing))
    await run(async () => {
      const pushed = await pushBranch(stateOf(started), await commitsOf(), apiFor(session))
      if (pushed.pushed.length === 0) return report('info', t(SYNC_TEXT.push.nothing))
      await saveChanged(pushed.pushed)
      // A push moves the head only. The tree on screen, with anything typed meanwhile, stays.
      const now = onScreen()
      if (now) {
        await input.persistActiveWorkspace({
          tree: now.tree,
          variables: now.variables,
          activeEnvironmentId: now.activeEnvironmentId,
          baseCommitId: pushed.headCommitId,
          baseTree: pushed.pushed.at(-1)?.tree ?? now.workspace.baseTree,
          branchId: now.workspace.branchId,
          usesBranches: true,
          localBranchIds: localBranchIdsWith(now.workspace.branchId ?? null),
        })
      }
      await queryClient.invalidateQueries({ queryKey: waitingKey })
      report('success', t(SYNC_TEXT.branches.pushed, { count: pushed.pushed.length }))
    })
  }

  // Drops an agent's change for the team, and takes it out of the working copy.
  async function rejectWaiting(pendingId: string) {
    const started = onScreen()
    const branchId = started?.workspace.branchId
    setRejectingId(null)
    if (!session || !started || !branchId) return
    await run(async () => {
      const headCommitId = started.workspace.baseCommitId ?? null
      const rejected = await syncService.rejectWaitingChange({ ...session, branchId, pendingId, headCommitId })
      await queryClient.invalidateQueries({ queryKey: waitingKey })
      const now = stateOnScreen()
      if (now?.branchId === branchId) await applyState({ ...now, tree: withoutRejected(now.tree, rejected) })
      report('success', t(SYNC_TEXT.branches.rejected))
    })
  }

  async function previewMerge(branchId: string) {
    if (!session) return
    await run(async () => {
      const preview = await syncService.previewBranchMerge({ ...session, branchId })
      setMerge({ branchId, preview })
    })
  }

  async function confirmMerge() {
    if (!session || !workspace || !merge) return
    const { branchId, preview } = merge
    setMerge(null)
    await run(async () => {
      await syncService.mergeBranch({
        ...session,
        branchId,
        mainHeadCommitId: preview.mainHeadCommitId,
        branchHeadCommitId: preview.branchHeadCommitId,
      })
      await refreshBranches()
      // Merging into main moves the main head. A working copy that follows main takes the new head.
      if (workspace.branchId === main?.id) await pullBranches()
      report('success', t(SYNC_TEXT.branches.merged))
    })
  }

  // A branch on this device: Pull for the one being followed, Switch for the others.
  function localRow(branch: WorkspaceBranch): BranchRow {
    const current = branch.id === activeId
    return {
      id: branch.id,
      name: branch.name,
      current,
      cloud: false,
      action: current
        ? { label: t(SYNC_TEXT.branches.pull), onRun: () => void lock(() => pullBranches()) }
        : { label: t(SYNC_TEXT.branches.switch), onRun: () => void lock(() => switchTo(branch.id)) },
      mergeLabel: t(SYNC_TEXT.branches.merge),
      onMerge: branch.name === 'main' ? null : () => void previewMerge(branch.id),
    }
  }

  // A cloud branch this device does not have: Fetch brings it here.
  function cloudRow(branch: WorkspaceBranch): BranchRow {
    return {
      id: branch.id,
      name: branch.name,
      current: false,
      cloud: true,
      action: { label: t(SYNC_TEXT.branches.fetch), onRun: () => fetchBranch(branch.id) },
      mergeLabel: t(SYNC_TEXT.branches.merge),
      onMerge: null,
    }
  }

  // Picking a branch on this device switches to it, like git checkout. A cloud branch only shows its Fetch button until it is here.
  function selectBranch(branchId: string) {
    if (!localIds.has(branchId)) return setSelectedId(branchId)
    setSelectedId(null)
    if (branchId !== activeId) void lock(() => switchTo(branchId))
  }

  function openDialog() {
    setRejectingId(null)
    setNewFrom('')
    setCreating(false)
    setSelectedId(null)
    setOpen(true)
  }

  const enableAvailable = !enabled && branchesQuery.isSuccess && isOwner && session !== null
  const description = enabled
    ? SYNC_TEXT.branches.description
    : unpushed && isOwner
      ? SYNC_TEXT.branches.pushFirst
      : SYNC_TEXT.branches.notEnabled

  const local = enabled ? openBranches.filter((branch) => localIds.has(branch.id)).map(localRow) : []
  const cloud = enabled ? openBranches.filter((branch) => !localIds.has(branch.id)).map(cloudRow) : []
  // The branch the dropdown shows: the one picked, else the one being followed.
  const selected = [...local, ...cloud].find((row) => row.id === selectedId) ?? local.find((row) => row.current) ?? local[0] ?? null
  const waitingRows = (waitingQuery.data ?? []).map((change) => ({
    id: change.id,
    names: change.changes.map((item) => item.name).join(', '),
    note: change.fits ? '' : t(SYNC_TEXT.branches.waitingUnfit),
    onReject: workspace?.role === 'viewer' ? null : () => setRejectingId(change.id),
  }))
  const rejecting = waitingRows.find((row) => row.id === rejectingId)
  const waitingError = waitingQuery.error instanceof Error ? waitingQuery.error.message : ''
  const dialog: BranchDialogProps = {
    open,
    onOpenChange: setOpen,
    title: t(SYNC_TEXT.branches.title),
    description: t(description),
    enable: enableAvailable ? { label: t(SYNC_TEXT.branches.enable), disabled: unpushed, onEnable: () => void lock(enable) } : null,
    local,
    cloud,
    selected,
    onSelect: selectBranch,
    creating,
    onStartCreate: () => setCreating(true),
    onCancelCreate: () => setCreating(false),
    newBranch: enabled
      ? {
          heading: t(SYNC_TEXT.branches.newBranch),
          nameLabel: t(SYNC_TEXT.branches.newBranchName),
          fromLabel: t(SYNC_TEXT.branches.fromBranch),
          createLabel: t(SYNC_TEXT.branches.create),
          originValue,
          originOptions: openBranches.map((branch) => ({ value: branch.id, label: branch.name })),
          name: newName,
          canCreate: Boolean(newName.trim() && originValue),
          onOriginChange: setNewFrom,
          onNameChange: setNewName,
          onCreate: () => void lock(createNewBranch),
        }
      : null,
    mergeConfirm: merge
      ? {
          title: openBranches.find((branch) => branch.id === merge.branchId)?.name ?? merge.branchId,
          summary: t(SYNC_TEXT.branches.mergeSummary, { count: merge.preview.changes.length }),
          conflictSummary:
            merge.preview.conflicts.length > 0 ? t(SYNC_TEXT.branches.mergeConflicts, { count: merge.preview.conflicts.length }) : null,
          canConfirm: merge.preview.canMerge,
          confirmLabel: t(SYNC_TEXT.branches.mergeConfirm),
          cancelLabel: t(SYNC_TEXT.branches.mergeCancel),
          onConfirm: () => void lock(confirmMerge),
          onCancel: () => setMerge(null),
        }
      : null,
    waiting:
      waitingRows.length > 0 || waitingError
        ? {
            heading: t(SYNC_TEXT.branches.waiting),
            error: waitingError,
            rows: waitingRows,
            confirm: rejecting
              ? {
                  id: rejecting.id,
                  message: `${rejecting.names || rejecting.note}: ${t(SYNC_TEXT.branches.rejectConfirm)}`,
                  onConfirm: () => void lock(() => rejectWaiting(rejecting.id)),
                  onCancel: () => setRejectingId(null),
                }
              : null,
          }
        : null,
  }

  return { openBranches: openDialog, pullBranches, pushBranches, dialog, activeName, activeHeadId: active?.headCommitId ?? null }
}
