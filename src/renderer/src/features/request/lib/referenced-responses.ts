import { savedResponseService } from '@/features/response'
import { collectResponseReferences, type SavedResponses } from '@/lib/response-references'

// The saved responses, in the active environment, that the texts' references use. Only reads them: a request is never sent here.
export async function loadReferencedResponses(
  texts: string[],
  workspaceId: string | undefined,
  environmentId: string | null,
): Promise<SavedResponses> {
  const savedResponses: SavedResponses = new Map()
  if (!workspaceId) return savedResponses
  for (const { requestId } of collectResponseReferences(texts)) {
    if (savedResponses.has(requestId)) continue
    const saved = await savedResponseService.read(workspaceId, environmentId, requestId)
    if (saved) savedResponses.set(requestId, saved)
  }
  return savedResponses
}
