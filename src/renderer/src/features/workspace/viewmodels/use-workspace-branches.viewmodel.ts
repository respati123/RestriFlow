import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { type Dispatch, type SetStateAction, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type BranchApi,
  type BranchDialogProps,
  type BranchRow,
  type BranchState,
  createBranch,
  enableBranches,
  type MergePreview,
  pullBranch,
  pushBranch,
  SYNC_TEXT,
  switchBranch,
  syncService,
  type WorkspaceBranch,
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
  persistActiveWorkspace: (patch: Partial<LocalWorkspace>) => void
  report: (tone: Tone, message: string) => void
  setSyncStatus: Dispatch<SetStateAction<string>>
}

function apiFor(session: Session): BranchApi {
  return {
    enable: () => syncService.enableBranches(session),
    pullBranch: (branchId, deliver) => syncService.pullBranch({ ...session, branchId, deliver }),
    pushBranch: (branchId, commits, absorbPendingIds) => syncService.pushBranch({ ...session, branchId, commits, absorbPendingIds }),
    createBranch: (input) => syncService.createBranch({ ...session, ...input }),
  }
}

// Git-like branches for the workspace. The existing workspace is main, the cloud workspace. The working copy follows one branch.
export function useWorkspaceBranchesViewModel(input: BranchSyncInput) {
  const { t } = useTranslation('sync')
  const queryClient = useQueryClient()
  const { activeWorkspace: workspace, tree, report } = input
  const [open, setOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newFrom, setNewFrom] = useState('')
  const [merge, setMerge] = useState<{ branchId: string; preview: MergePreview } | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [pendingIds, setPendingIds] = useState<string[]>([])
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
  const activeName = openBranches.find((branch) => branch.id === activeId)?.name ?? null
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

  function stateOf(ws: LocalWorkspace): BranchState {
    return {
      branchId: ws.branchId ?? null,
      baseCommitId: ws.baseCommitId,
      baseTree: ws.baseTree,
      localHeadId: ws.localHeadId,
      tree,
      pendingIds,
    }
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

  function applyState(state: BranchState) {
    input.setTree(state.tree)
    setPendingIds(state.pendingIds)
    input.persistActiveWorkspace({
      tree: state.tree,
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
    if (!session || !workspace || unpushed) return
    await run(async () => {
      const moved = await enableBranches(stateOf(workspace), await commitsOf(), apiFor(session))
      if (!moved) return report('error', t(SYNC_TEXT.branches.enableFailed))
      applyState(moved.state)
      await refreshBranches()
      report('success', t(SYNC_TEXT.branches.enabled))
    })
  }

  async function pullBranches() {
    if (!session) return
    if (!workspace?.branchId) return report('error', t(SYNC_TEXT.branches.notEnabled))
    input.setSyncStatus(t(SYNC_TEXT.pull.pulling))
    await run(async () => {
      const moved = await pullBranch(stateOf(workspace), await commitsOf(), apiFor(session))
      await saveChanged(moved.rewritten)
      applyState(moved.state)
      report('success', t(SYNC_TEXT.branches.pulled))
    })
  }

  async function switchTo(branchId: string) {
    if (!session || !workspace) return
    await run(async () => {
      const moved = await switchBranch(stateOf(workspace), await commitsOf(), apiFor(session), branchId)
      applyState(moved.state)
      await refreshBranches()
      report('success', t(SYNC_TEXT.branches.switched))
    })
  }

  async function createNewBranch() {
    const name = newName.trim()
    if (!session || !workspace || !name || !originValue) return
    await run(async () => {
      const moved = await createBranch(stateOf(workspace), await commitsOf(), apiFor(session), { name, fromBranchId: originValue })
      applyState(moved.state)
      setNewName('')
      setCreating(false)
      await refreshBranches()
      report('success', t(SYNC_TEXT.branches.created))
    })
  }

  // Sends the unpushed commits of the active branch to it. The cloud refuses when its head moved on, so the user pulls first.
  async function pushBranches() {
    if (!session) return
    if (!workspace?.branchId) return report('error', t(SYNC_TEXT.branches.notEnabled))
    input.setSyncStatus(t(SYNC_TEXT.push.pushing))
    await run(async () => {
      const pushed = await pushBranch(stateOf(workspace), await commitsOf(), apiFor(session))
      if (pushed.pushed.length === 0) return report('info', t(SYNC_TEXT.push.nothing))
      await saveChanged(pushed.pushed)
      applyState({
        ...stateOf(workspace),
        baseCommitId: pushed.headCommitId,
        baseTree: pushed.pushed.at(-1)?.tree ?? workspace.baseTree,
        pendingIds: [],
      })
      report('success', t(SYNC_TEXT.branches.pushed, { count: pushed.pushed.length }))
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
        ? { label: t(SYNC_TEXT.branches.pull), onRun: () => void pullBranches() }
        : { label: t(SYNC_TEXT.branches.switch), onRun: () => void switchTo(branch.id) },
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
    if (branchId !== activeId) void switchTo(branchId)
  }

  function openDialog() {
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
  const dialog: BranchDialogProps = {
    open,
    onOpenChange: setOpen,
    title: t(SYNC_TEXT.branches.title),
    description: t(description),
    enable: enableAvailable ? { label: t(SYNC_TEXT.branches.enable), disabled: unpushed, onEnable: () => void enable() } : null,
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
          onCreate: () => void createNewBranch(),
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
          onConfirm: () => void confirmMerge(),
          onCancel: () => setMerge(null),
        }
      : null,
  }

  return { openBranches: openDialog, pullBranches, pushBranches, dialog, activeName }
}
