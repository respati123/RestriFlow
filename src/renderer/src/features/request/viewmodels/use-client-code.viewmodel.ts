import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { REQUEST_TEXT } from '@/features/request/constants/request-text.constants'
import { buildCurlCommand } from '@/features/request/lib/curl'
import { loadReferencedResponses } from '@/features/request/lib/referenced-responses'
import type { ScriptContext } from '@/features/request/lib/script-run'
import { containsReference } from '@/lib/response-references'
import { resolveRequestVariables } from '@/lib/workspace-variables'
import type { RequestNode } from '@/shared/models/api-node.model'

// Owns the generate-client-code dialog: the cURL command and the copy status.
// References are filled from saved responses only. A reference with no saved response yet is shown as written, and nothing is sent.
export function useClientCodeViewModel({
  readRequest,
  resolvedVariables,
  scriptContext,
}: {
  readRequest: () => RequestNode
  resolvedVariables: Record<string, string>
  scriptContext: ScriptContext
}) {
  const { t } = useTranslation('request')
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [status, setStatus] = useState('')

  async function handleOpen() {
    const request = readRequest()
    const texts = [JSON.stringify(request), ...Object.values(resolvedVariables).filter(containsReference)]
    const savedResponses = await loadReferencedResponses(texts, scriptContext.workspaceId, scriptContext.activeEnvironmentId)
    const folder = scriptContext.lookup?.folderName(request.id) ?? ''
    try {
      const resolved = resolveRequestVariables(request, resolvedVariables, savedResponses, folder, { keepUnresolvedReferences: true })
      setCode(buildCurlCommand(resolved))
      setStatus('')
    } catch (error) {
      setCode(buildCurlCommand(request))
      setStatus(error instanceof Error ? error.message : t(REQUEST_TEXT.clientCode.unresolved))
    }
    setOpen(true)
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code)
      setStatus(t(REQUEST_TEXT.clientCode.copied))
    } catch {
      setStatus(t(REQUEST_TEXT.clientCode.clipboardUnavailable))
    }
  }

  return { open, onOpenChange: setOpen, code, status, onOpen: handleOpen, onCopy: handleCopy }
}
