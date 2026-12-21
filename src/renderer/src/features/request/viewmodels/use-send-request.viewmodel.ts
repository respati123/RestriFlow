import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { REQUEST_TEXT } from '@/features/request/constants/request-text.constants'
import { toApiRequest } from '@/features/request/lib/api-request'
import { loadReferencedResponses } from '@/features/request/lib/referenced-responses'
import {
  activeEnvironment,
  applyScriptRequest,
  applyVariableChanges,
  type ScriptContext,
  scriptResponse,
  scriptVariableValues,
  secretValuesOf,
  toScriptRequest,
} from '@/features/request/lib/script-run'
import { requestService } from '@/features/request/services/request.service'
import { downloadResponse, type ResponseData, type ResponseState, type ScriptRuns, savedResponsesKey } from '@/features/response'
import {
  collectResponseReferences,
  containsReference,
  type ReferenceErrorCode,
  ResponseReferenceError,
  responseNeedsSend,
  type SavedResponses,
  variableNamesIn,
} from '@/lib/response-references'
import { activeVariableValues, resolveRequestVariables, resolveVariableValue, type WorkspaceVariables } from '@/lib/workspace-variables'
import type { ScriptRunResult } from '@/shared/ipc/script-contract'
import type { RequestNode } from '@/shared/models/api-node.model'

const lastSendKey = 'last-send'

type SendInput = { request: RequestNode; download: boolean; resetKey: string; workspaceId: string }

// A send either reaches the server, or stops with a message. Either way the script runs that happened are kept for the Inspector.
// A failed send that was blocked by a reference keeps the reference's code, so the UI can offer the right action.
type SendOutcome =
  | { status: 'sent'; response: ResponseData; scripts: ScriptRuns }
  | { status: 'failed'; message: string; scripts: ScriptRuns; reference?: { code: ReferenceErrorCode; requestId?: string } }

// The response panel is one per workspace: it shows the last send, whichever request is open.
type LastSend = { outcome: SendOutcome; resetKey: string; requestId: string; requestName: string }

export type SentResult = { requestId: string; status: number; statusText: string; duration: number }

// Variables are shared by one send and the requests it sends first, so each script's writes are seen by the next step.
type SendState = { variables: WorkspaceVariables }

// A request may send at most this many referenced requests before it, so a long chain of references cannot run away.
const maxReferenceDepth = 3

// The variable values a script reads hold their references resolved from saved responses. A reference that cannot be resolved is left out, so the script reads undefined.
function resolvedScriptVariables(variables: WorkspaceVariables, environmentId: string | null, savedResponses: SavedResponses) {
  const values = scriptVariableValues(variables, environmentId)
  const resolve = (record: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(record).flatMap(([name, value]) => {
        const resolved = resolveVariableValue(value, savedResponses)
        return resolved === undefined ? [] : [[name, resolved]]
      }),
    )
  return { environment: resolve(values.environment), globals: resolve(values.globals) }
}

// The values of the globals and the active environment that hold references, so their saved responses can be read.
function scriptReferenceTexts(variables: WorkspaceVariables, environmentId: string | null): string[] {
  const rows = [...variables.globals, ...(activeEnvironment(variables, environmentId)?.variables ?? [])]
  return rows.map((row) => row.value).filter(containsReference)
}

// The texts a send reads references from: the request itself, and the values of the variables it uses that hold references.
function referenceTexts(request: RequestNode, variables: WorkspaceVariables, environmentId: string | null): string[] {
  const text = JSON.stringify(request)
  const values = activeVariableValues(variables, environmentId)
  const usedValues = variableNamesIn(text).flatMap((name) =>
    Object.hasOwn(values, name) && containsReference(values[name]) ? [values[name]] : [],
  )
  return [text, ...usedValues]
}

// Owns sending: the scripts around the request, the mutation, the response it produces, the download option, and the Ctrl+Enter shortcut.
export function useSendRequestViewModel({
  readRequest,
  scriptContext,
  resetKey,
  onSent,
}: {
  readRequest: () => RequestNode
  scriptContext: ScriptContext
  // Names the open request, so the panel can tell whether the last response came from it.
  resetKey: string
  // Called after each send that got a response, for the History panel.
  onSent?: (result: SentResult) => void
}) {
  const { t } = useTranslation('request')
  const [downloadAfterSend, setDownloadAfterSend] = useState(false)
  const queryClient = useQueryClient()
  // A repeat timer can call send from an earlier render, so the send reads the variables through this ref.
  const contextRef = useRef(scriptContext)
  useLayoutEffect(() => {
    contextRef.current = scriptContext
  })

  // Sends the requests that the references ask to send first (trigger noHistory or expired). A failure stops the send that needs them.
  async function sendReferencedRequests(texts: string[], state: SendState, ancestors: string[], environmentId: string | null) {
    const context = contextRef.current
    const saved = await loadReferencedResponses(texts, context.workspaceId, environmentId)
    const now = new Date()
    const needed = new Set(
      collectResponseReferences(texts)
        .filter((reference) => responseNeedsSend(saved.get(reference.requestId), reference.trigger, now))
        .map((reference) => reference.requestId),
    )
    for (const requestId of needed) {
      const source = context.lookup?.request(requestId)
      if (!source)
        throw new ResponseReferenceError('missing-request', `The request "${requestId}" is no longer in the collection.`, requestId)
      if (ancestors.includes(requestId)) {
        throw new ResponseReferenceError('cycle', `"${source.name}" refers back to a request that is already being sent.`, requestId)
      }
      if (ancestors.length >= maxReferenceDepth) {
        throw new ResponseReferenceError('too-deep', `References go more than ${maxReferenceDepth} requests deep.`, requestId)
      }
      const outcome = await runSend(source, state, ancestors)
      if (outcome.status === 'failed') throw new ResponseReferenceError('source-failed', outcome.message, requestId)
      onSent?.({
        requestId: source.id,
        status: outcome.response.status,
        statusText: outcome.response.statusText,
        duration: outcome.response.duration,
      })
    }
  }

  // Runs the pre-request script, sends the referenced requests it needs, sends the request, then runs the post-response script.
  // Variable writes are saved as each script finishes, and the next step uses the saved values.
  async function runSend(request: RequestNode, state: SendState, ancestors: string[]): Promise<SendOutcome> {
    const context = contextRef.current
    const environmentId = context.activeEnvironmentId
    const scripts: ScriptRuns = { pre: null, post: null, skipped: [] }
    const scriptSaved = await loadReferencedResponses(
      scriptReferenceTexts(state.variables, environmentId),
      context.workspaceId,
      environmentId,
    )
    const applyRun = (run: ScriptRunResult) => {
      const applied = applyVariableChanges(state.variables, environmentId, run)
      state.variables = applied.variables
      scripts.skipped.push(...applied.skipped)
      if (run.writes.length === 0 && run.removals.length === 0) return
      // A pull or a workspace switch may have happened while the request was out: write onto what the app holds now.
      const now = contextRef.current
      if (now.workspaceId !== context.workspaceId) return
      const next = applyVariableChanges(now.variables, environmentId, run).variables
      contextRef.current = { ...now, variables: next }
      now.updateVariables(next)
    }

    try {
      let current = request
      const preScript = request.preScript ?? ''
      if (preScript.trim()) {
        const pre = await requestService.runScript({
          phase: 'pre',
          source: preScript,
          variables: resolvedScriptVariables(state.variables, environmentId, scriptSaved),
          secretValues: secretValuesOf(state.variables),
          request: toScriptRequest(request),
        })
        scripts.pre = pre
        if (!pre.ok) return { status: 'failed', message: pre.error ?? t(REQUEST_TEXT.send.preScriptFailed), scripts }
        if (pre.request) current = applyScriptRequest(request, pre.request)
        applyRun(pre)
      }

      if (!current.url.trim()) return { status: 'failed', message: t(REQUEST_TEXT.send.urlRequired), scripts }
      const ancestorsOfCurrent = [...ancestors, current.id]
      const texts = referenceTexts(current, state.variables, environmentId)
      await sendReferencedRequests(texts, state, ancestorsOfCurrent, environmentId)
      const savedResponses = await loadReferencedResponses(texts, context.workspaceId, environmentId)
      const folder = context.lookup?.folderName(current.id) ?? ''
      const apiRequest = toApiRequest(
        resolveRequestVariables(current, activeVariableValues(state.variables, environmentId), savedResponses, folder),
      )
      const savedResponse = context.workspaceId ? { workspaceId: context.workspaceId, requestId: current.id, environmentId } : undefined
      const data = await requestService.send({ ...apiRequest, savedResponse })

      const postScript = current.postScript ?? ''
      if (postScript.trim()) {
        const post = await requestService.runScript({
          phase: 'post',
          source: postScript,
          variables: resolvedScriptVariables(state.variables, environmentId, scriptSaved),
          secretValues: secretValuesOf(state.variables),
          request: toScriptRequest(current),
          response: scriptResponse(data),
        })
        scripts.post = post
        applyRun(post)
      }
      return { status: 'sent', response: data, scripts }
    } catch (error) {
      return {
        status: 'failed',
        message: error instanceof Error && error.message ? error.message : t(REQUEST_TEXT.send.failed),
        scripts,
        reference: error instanceof ResponseReferenceError ? { code: error.code, requestId: error.requestId } : undefined,
      }
    }
  }

  // The last send stays in the query cache, so it is still there after another request opens or this view unmounts.
  const remember = ({ request, resetKey: key, workspaceId }: SendInput, outcome: SendOutcome) =>
    queryClient.setQueryData<LastSend>([lastSendKey, workspaceId], {
      outcome,
      resetKey: key,
      requestId: request.id,
      requestName: request.name,
    })
  const mutation = useMutation({
    mutationFn: ({ request }: SendInput) => runSend(request, { variables: contextRef.current.variables }, []),
    onError: (error, input) =>
      remember(input, {
        status: 'failed',
        message: error.message || t(REQUEST_TEXT.send.failed),
        scripts: { pre: null, post: null, skipped: [] },
      }),
    onSuccess: (outcome, input) => {
      const { request, download } = input
      remember(input, outcome)
      // A sent request may have saved its response, so the menus that list saved responses reload.
      if (outcome.status === 'sent') void queryClient.invalidateQueries({ queryKey: [savedResponsesKey] })
      if (outcome.status === 'sent')
        onSent?.({
          requestId: request.id,
          status: outcome.response.status,
          statusText: outcome.response.statusText,
          duration: outcome.response.duration,
        })
      if (outcome.status === 'sent' && (download || downloadAfterSend)) downloadResponse(outcome.response, request.name)
    },
  })

  const workspaceKey = scriptContext.workspaceId ?? ''
  const last = useQuery<LastSend>({
    queryKey: [lastSendKey, workspaceKey],
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data
  const sendingHere = mutation.isPending && mutation.variables?.workspaceId === workspaceKey
  const outcome = sendingHere ? undefined : last?.outcome
  let response: ResponseState = { kind: 'empty' }
  if (sendingHere) response = { kind: 'loading' }
  else if (outcome?.status === 'sent') response = { kind: 'success', data: outcome.response }
  else if (outcome?.status === 'failed') response = { kind: 'error', message: outcome.message }
  const scripts = outcome?.scripts ?? null
  const blockedReference = outcome?.status === 'failed' ? outcome.reference : undefined

  // Resolves when the request finishes, whether it worked or not. The result lands in `response` and `scripts`.
  async function send(download = false, requestOverride?: RequestNode): Promise<void> {
    await mutation
      .mutateAsync({ request: requestOverride ?? readRequest(), download, resetKey, workspaceId: contextRef.current.workspaceId ?? '' })
      .catch(() => undefined)
  }

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey && event.key === 'Enter') {
      event.preventDefault()
      if (!mutation.isPending) void send()
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  return {
    response,
    // Which request the response in the panel came from.
    source: last && !sendingHere ? { requestId: last.requestId, name: last.requestName, isCurrent: last.resetKey === resetKey } : null,
    scripts,
    blockedReference,
    isSending: mutation.isPending,
    downloadAfterSend,
    onToggleDownload: () => setDownloadAfterSend((enabled) => !enabled),
    send,
  }
}
