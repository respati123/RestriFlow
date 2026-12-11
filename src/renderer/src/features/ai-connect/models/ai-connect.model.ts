import { z } from 'zod'

export const cliStatusSchema = z.object({
  node: z.object({
    installed: z.boolean(),
    version: z.string().optional(),
    source: z.enum(['app', 'system']).optional(),
  }),
  cli: z.object({ installed: z.boolean(), version: z.string().optional() }),
})
export type CliStatus = z.infer<typeof cliStatusSchema>

export const nodeInstallProgressSchema = z.object({
  stage: z.enum(['checking', 'downloading', 'verifying', 'extracting', 'done']),
  percent: z.number().optional(),
})
export type NodeInstallProgress = z.infer<typeof nodeInstallProgressSchema>
