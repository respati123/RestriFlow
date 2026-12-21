import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { NOTIFICATION_TEXT, type NotifyInput } from '@/features/notifications'
import { commitsBehind, type Latest, SYNC_TEXT, syncService } from '@/features/sync'
import type { WorkspaceUpdateEvent } from '@/features/workspace/models/workspace.model'
import { workspaceStorageService } from '@/features/workspace/services/workspace-storage.service'

export type PullStatusInput = {
  sessionToken: string | null
  workspaces: LocalWorkspace[]
  activeWorkspace: LocalWorkspace | undefined
  // The active workspace's local commits.
  localCommits: LocalCommit[]
  // The cloud head the active copy follows: the workspace head, or its branch head.
  headId: string | null | undefined
  latest: () => Latest | null
  pull: () => void
  openWorkspace: (workspaceId: string) => void
  notify: (input: NotifyInput) => void
  dismiss: (id: string) => void
}

type Followed = { token: string; cloudId: string; branchId: string | null; base: string | null; head: string }

// Both ids name commits that never change, so one answer per pair is enough.
function behindQuery({ token, cloudId, branchId, base, head }: Followed) {
  return {
    queryKey: ['sync', 'behind', cloudId, branchId, base, head],
    queryFn: async () => {
      const commits = branchId
        ? await syncService.listBranchHistory({ token, cloudId, branchId })
        : await syncService.listHistory({ token, cloudId })
      return commitsBehind(commits, head, base)
    },
    staleTime: Number.POSITIVE_INFINITY,
  }
}

const noticeId = (cloudId: string) => `pull-${cloudId}`

// Tells the user what the cloud has that this device does not: a count for the open workspace, and a notification for each push.
// It never pulls. Pull stays a button the user presses.
export function usePullStatusViewModel(input: PullStatusInput) {
  const { sessionToken, activeWorkspace, localCommits, headId } = input
  const { t: tSync } = useTranslation('sync')
  const { t: tNotice } = useTranslation('notifications')
  const queryClient = useQueryClient()
  const announced = useRef(new Map<string, string>())
  // A notification outlives the render that made it, so its button calls what is current when it is pressed.
  const actions = useRef(input)
  useLayoutEffect(() => {
    actions.current = input
  })

  const cloudId = activeWorkspace?.cloudId ?? null
  const base = activeWorkspace?.baseCommitId ?? null
  const branchId = activeWorkspace?.usesBranches ? (activeWorkspace.branchId ?? null) : null
  // A head made on this device is already here, even before the push has answered.
  const moved = Boolean(cloudId && headId && headId !== base && !localCommits.some((commit) => commit.id === headId))
  const query = useQuery(
    moved && sessionToken && cloudId && headId
      ? behindQuery({ token: sessionToken, cloudId, branchId, base, head: headId })
      : { queryKey: ['sync', 'behind', null], queryFn: skipToken },
  )
  // 0: nothing to pull. null: the cloud moved and the count is not known yet.
  const behindCount = moved ? (query.data ?? null) : 0

  const clearNotice = useEffectEvent((id: string) => input.dismiss(noticeId(id)))
  useEffect(() => {
    if (cloudId && behindCount === 0) clearNotice(cloudId)
  }, [cloudId, behindCount])

  async function isHere(copy: LocalWorkspace, head: string): Promise<boolean> {
    if (head === copy.baseCommitId) return true
    const commits = await workspaceStorageService.listCommits(copy.id).catch(() => [])
    return commits.some((commit) => commit.id === head)
  }

  function announce(copy: LocalWorkspace, cloud: string, body: string, changes: WorkspaceUpdateEvent['changes'] = [], total = 0) {
    const open = input.latest()?.workspace.cloudId === cloud
    input.notify({
      id: noticeId(cloud),
      tone: 'action',
      title: tNotice(NOTIFICATION_TEXT.teamUpdateIn, { name: copy.name }),
      body,
      details: changes.map((change) => ({
        label: change.method ? `${change.method} ${change.name}` : change.name,
        kind: change.status,
      })),
      moreCount: Math.max(0, total - changes.length),
      actionLabel: tNotice(open ? NOTIFICATION_TEXT.pullNow : NOTIFICATION_TEXT.openWorkspace),
      onAction: () => {
        const now = actions.current
        if (now.latest()?.workspace.cloudId === cloud) now.pull()
        else now.openWorkspace(copy.id)
      },
    })
  }

  // A push to a workspace head.
  async function onWorkspaceUpdated(event: WorkspaceUpdateEvent) {
    const copy = input.workspaces.find((item) => item.cloudId === event.workspaceId)
    if (!copy || copy.usesBranches || (await isHere(copy, event.headCommitId))) return
    const actor = event.actorEmail ?? tSync(SYNC_TEXT.live.unnamed)
    const commits =
      event.commitCount === 1 ? tSync(SYNC_TEXT.live.oneCommit) : tSync(SYNC_TEXT.live.manyCommits, { count: event.commitCount ?? 0 })
    const body =
      event.message === undefined
        ? tSync(SYNC_TEXT.live.pushed, { actor, commits })
        : tSync(SYNC_TEXT.live.pushedWithMessage, { actor, commits, message: event.message })
    announce(copy, event.workspaceId, body, event.changes, event.changeTotal)
  }

  // A branch push does not move the workspace head, so its event only says the workspace changed. The followed branch is read to find out.
  async function onWorkspaceChanged(changedId: string) {
    const copy = input.workspaces.find((item) => item.cloudId === changedId && item.usesBranches && item.branchId)
    const token = sessionToken
    if (!copy || !token) return
    try {
      const branches = await queryClient.fetchQuery({
        queryKey: ['sync', 'branches', changedId],
        queryFn: () => syncService.listBranches({ token, cloudId: changedId }),
        staleTime: 0,
      })
      const branch = branches.find((item) => item.id === copy.branchId)
      const head = branch?.headCommitId
      if (!branch || !head || announced.current.get(changedId) === head || (await isHere(copy, head))) return
      const count = await queryClient.fetchQuery(
        behindQuery({ token, cloudId: changedId, branchId: branch.id, base: copy.baseCommitId ?? null, head }),
      )
      if (!count) return
      announced.current.set(changedId, head)
      announce(copy, changedId, tSync(SYNC_TEXT.live.branchBehind, { count, branch: branch.name }))
    } catch {
      // Only the notification is lost. The next event, or opening the workspace, shows the count.
    }
  }

  return { behindCount, onWorkspaceUpdated, onWorkspaceChanged }
}
