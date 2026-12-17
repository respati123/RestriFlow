import { z } from 'zod'

// One branch of the workspace API docs. main is the branch the other branches are merged into.
export const workspaceBranchSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  headCommitId: z.string().nullable(),
  baseCommitId: z.string().nullable().optional(),
  createdBy: z.string(),
  createdAt: z.string(),
  // Set once the branch is merged into main. A merged branch is closed and is not offered for new work.
  mergedAt: z.string().nullable().optional(),
})
export type WorkspaceBranch = z.infer<typeof workspaceBranchSchema>

export const branchListResponseSchema = z.object({ branches: z.array(workspaceBranchSchema) })
export const branchCreateResponseSchema = z.object({ branch: workspaceBranchSchema })

// The whole API docs tree at a branch head. A pull that asks for pending changes also gets the tree with them applied,
// and their ids, which the next push must name.
export const branchPullResponseSchema = z.object({
  branch: z.object({ id: z.string(), name: z.string() }),
  headCommitId: z.string().nullable(),
  tree: z.array(z.unknown()),
  pendingTree: z.array(z.unknown()).optional(),
  pendingIds: z.array(z.string()).optional(),
})
export type BranchPullRecord = z.infer<typeof branchPullResponseSchema>

export const branchPushResponseSchema = z.object({ headCommitId: z.string().nullable() })

// What a merge would change on main. A conflict is listed with the side that wins it: the newer change, unless a choice says otherwise.
export const mergePreviewSchema = z.object({
  branch: z.object({ id: z.string(), name: z.string(), description: z.string().optional() }),
  mainHeadCommitId: z.string().nullable(),
  branchHeadCommitId: z.string().nullable(),
  canMerge: z.boolean(),
  conflicts: z.array(z.object({ id: z.string(), name: z.string(), winner: z.enum(['local', 'remote']) })),
  changes: z.array(z.object({ name: z.string(), status: z.string() }).passthrough()),
})
export type MergePreview = z.infer<typeof mergePreviewSchema>

export const mergeApplyResponseSchema = z.object({
  headCommitId: z.string(),
  changes: z.array(z.object({ name: z.string(), status: z.string() }).passthrough()),
})
