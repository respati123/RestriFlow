import { z } from 'zod'
import { normalizeSharedTree, normalizeSharedVariables } from '@/features/collection'
import {
  type CloudCommitDetailRecord,
  type CloudCommitRecord,
  cloudCommitDetailResponseSchema,
  cloudCommitSchema,
} from '@/features/sync/models/cloud-history.model'
import {
  type BranchPullRecord,
  branchCreateResponseSchema,
  branchListResponseSchema,
  branchPullResponseSchema,
  branchPushResponseSchema,
  type MergePreview,
  mergeApplyResponseSchema,
  mergePreviewSchema,
  type RejectedChange,
  rejectedChangeSchema,
  type WaitingChange,
  type WorkspaceBranch,
  waitingChangesResponseSchema,
} from '@/features/sync/models/collection-branch.model'
import { ApiError, apiCall, apiListAll } from '@/lib/api'

const eventsTicketSchema = z.object({ ticket: z.string() })

const pushResponseSchema = z.object({ headCommitId: z.string() })
const pullResponseSchema = z.object({
  workspace: z.object({
    headCommitId: z.string(),
    tree: z.array(z.unknown()).optional(),
    variables: z.unknown().optional(),
    usesBranches: z.boolean().optional(),
  }),
})

// Sends unpushed commits to the cloud. Returns the new head.
export const syncService = {
  // A one-time ticket that opens the workspace event socket, so the session token is not sent in the URL.
  eventsTicket: async (token: string): Promise<string> => {
    const data = await apiCall('/api/sync/events-ticket', { token, method: 'POST' }, eventsTicketSchema)
    return data.ticket
  },

  // Fetches the cloud version of a workspace: its head, its tree, and its shared variables.
  // usesBranches is true once the workspace syncs by branch. The head tree is then no longer the one to use.
  pull: async (input: {
    token: string
    cloudId: string
  }): Promise<{ headCommitId: string; tree: unknown[]; variables: unknown; usesBranches: boolean }> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/sync/pull`, { token: input.token })
    const { workspace } = pullResponseSchema.parse(data)
    return {
      headCommitId: workspace.headCommitId,
      tree: workspace.tree ?? [],
      variables: workspace.variables,
      usesBranches: workspace.usesBranches === true,
    }
  },

  // Lists the cloud commits of a workspace across every page.
  listHistory: async (input: { token: string; cloudId: string }): Promise<CloudCommitRecord[]> => {
    return apiListAll(`/api/workspaces/${input.cloudId}/sync/history`, 'commits', { token: input.token }, cloudCommitSchema)
  },

  // Fetches one cloud commit with its tree and variables.
  getCommit: async (input: { token: string; cloudId: string; commitId: string }): Promise<CloudCommitDetailRecord> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/sync/history/${input.commitId}`, { token: input.token })
    return cloudCommitDetailResponseSchema.parse(data).commit
  },

  // The content of one cloud commit, or null when the cloud has no such commit.
  findCommit: async (input: { token: string; cloudId: string; commitId: string }) => {
    try {
      const commit = await syncService.getCommit(input)
      return { tree: normalizeSharedTree(commit.tree), variables: normalizeSharedVariables(commit.variables) }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null
      throw error
    }
  },

  push: async (input: { token: string; cloudId: string; commits: LocalCommit[] }): Promise<string> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/sync/push`, {
      token: input.token,
      method: 'POST',
      body: { commits: input.commits },
    })
    return pushResponseSchema.parse(data).headCommitId
  },

  // The branches of the workspace. main is the one the others merge into.
  listBranches: async (input: { token: string; cloudId: string }): Promise<WorkspaceBranch[]> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches`, { token: input.token })
    return branchListResponseSchema.parse(data).branches
  },

  // A new branch, made from the head of another branch of the workspace.
  createBranch: async (input: { token: string; cloudId: string; name: string; fromBranchId?: string }): Promise<WorkspaceBranch> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches`, {
      token: input.token,
      method: 'POST',
      body: { name: input.name, fromBranchId: input.fromBranchId ?? null },
    })
    return branchCreateResponseSchema.parse(data).branch
  },

  // Turns branches on for the workspace. The existing head becomes main. Owner only. Does nothing when branches are on already.
  enableBranches: async (input: { token: string; cloudId: string }): Promise<WorkspaceBranch[]> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches/enable`, { token: input.token, method: 'POST' })
    return branchListResponseSchema.parse(data).branches
  },

  // The API docs tree at a branch head.
  pullBranch: async (input: { token: string; cloudId: string; branchId: string; deliver?: boolean }): Promise<BranchPullRecord> => {
    const query = input.deliver ? '?deliver=pending' : ''
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches/${input.branchId}/pull${query}`, { token: input.token })
    return branchPullResponseSchema.parse(data)
  },

  // Sends commits to their branch. Each commit holds the whole API docs tree.
  pushBranch: async (input: {
    token: string
    cloudId: string
    branchId: string
    commits: Array<{ id: string; parentIds: string[]; message: string; tree: unknown[] }>
    absorbPendingIds: string[]
  }): Promise<string | null> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches/${input.branchId}/push`, {
      token: input.token,
      method: 'POST',
      body: { commits: input.commits, absorbPendingIds: input.absorbPendingIds },
    })
    return branchPushResponseSchema.parse(data).headCommitId
  },

  // What agents left on a branch, waiting for a commit.
  listWaitingChanges: async (input: { token: string; cloudId: string; branchId: string }): Promise<WaitingChange[]> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches/${input.branchId}/pending`, { token: input.token })
    return waitingChangesResponseSchema.parse(data).pending
  },

  // Drops a waiting change for the whole team. Refused when the branch moved on since headCommitId.
  rejectWaitingChange: async (input: {
    token: string
    cloudId: string
    branchId: string
    pendingId: string
    headCommitId: string | null
  }): Promise<RejectedChange> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches/${input.branchId}/pending/${input.pendingId}/reject`, {
      token: input.token,
      method: 'POST',
      body: { headCommitId: input.headCommitId },
    })
    return rejectedChangeSchema.parse(data)
  },

  // The commits of one branch, newest first, across every page.
  listBranchHistory: async (input: { token: string; cloudId: string; branchId: string }): Promise<CloudCommitRecord[]> => {
    return apiListAll(
      `/api/workspaces/${input.cloudId}/branches/${input.branchId}/history`,
      'commits',
      { token: input.token },
      cloudCommitSchema,
    )
  },

  // What merging a branch into main would change. Nothing is written.
  previewBranchMerge: async (input: { token: string; cloudId: string; branchId: string }): Promise<MergePreview> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches/${input.branchId}/merge`, { token: input.token })
    return mergePreviewSchema.parse(data)
  },

  // Merges a branch into main, with the heads that were previewed. A conflict goes to the newer change on the server.
  mergeBranch: async (input: {
    token: string
    cloudId: string
    branchId: string
    mainHeadCommitId: string | null
    branchHeadCommitId: string | null
  }) => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/branches/${input.branchId}/merge`, {
      token: input.token,
      method: 'POST',
      body: { mainHeadCommitId: input.mainHeadCommitId, branchHeadCommitId: input.branchHeadCommitId },
    })
    return mergeApplyResponseSchema.parse(data)
  },

  // Makes a new cloud head whose content is the content of an earlier commit. The history itself is kept.
  restore: async (input: { token: string; cloudId: string; commitId: string }): Promise<string> => {
    const data = await apiCall(`/api/workspaces/${input.cloudId}/sync/restore/${input.commitId}`, { token: input.token, method: 'POST' })
    return pushResponseSchema.parse(data).headCommitId
  },
}
