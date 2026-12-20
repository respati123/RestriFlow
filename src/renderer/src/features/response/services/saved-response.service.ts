import { z } from 'zod'
import { savedResponseSchema, savedResponseSummarySchema } from '@/features/response/models/saved-response.model'
import type { SavedResponseSnapshot, SavedResponseSummary } from '@/lib/response-references'

// The only place the renderer reads saved responses through the main process.
export const savedResponseService = {
  list: async (workspaceId: string, environmentId: string | null): Promise<SavedResponseSummary[]> =>
    z.array(savedResponseSummarySchema).parse(await window.apiDesktop.listSavedResponses(workspaceId, environmentId)),

  read: async (workspaceId: string, environmentId: string | null, requestId: string): Promise<SavedResponseSnapshot | undefined> => {
    const saved = await window.apiDesktop.readSavedResponse(workspaceId, environmentId, requestId)
    return saved === null ? undefined : savedResponseSchema.parse(saved)
  },
}
