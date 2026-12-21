import { useQuery } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { REFERENCE_EDIT_TEXT } from '@/features/request/constants/reference-edit-text.constants'
import {
  bodyPathSuggestions,
  parseReference,
  type ReferenceDraft,
  referenceName,
  referenceText,
  requestOptions,
} from '@/features/request/lib/reference-builder'
import { savedResponseService, savedResponsesKey } from '@/features/response'
import {
  type ReferenceErrorCode,
  type ReferenceTrigger,
  type RequestReferenceInfo,
  ResponseReferenceError,
  resolveRequestReference,
  resolveResponseReference,
  type SavedResponses,
} from '@/lib/response-references'
import type { WorkspaceVariables } from '@/lib/workspace-variables'
import type { ReferenceEditRequest } from '@/shared/components/variable-reference-context'
import type { ApiNode, RequestNode } from '@/shared/models/api-node.model'

export type ReferenceEditTarget = ReferenceEditRequest

type Source = 'response' | 'request'
type TriggerKind = ReferenceTrigger['kind']

const sources: Source[] = ['response', 'request']
const triggerKinds: TriggerKind[] = ['never', 'noHistory', 'expired']
const responseAttributes = ['body', 'raw', 'header', 'url'] as const
const requestAttributes = ['name', 'folder', 'url', 'query', 'header'] as const
const maxTriggerSeconds = 86_400
const maxPathSuggestions = 24
const maxMaskedLength = 24

function isOneOf<T extends string>(values: readonly T[], value: string): value is T {
  return values.some((item) => item === value)
}

// The draft the form describes, or undefined while the form is incomplete or wrong, such as a body path that does not start with $.
function buildDraft(source: Source, requestId: string, attribute: string, key: string): ReferenceDraft | undefined {
  const trimmed = key.trim()
  if (source === 'response') {
    if (!requestId || !isOneOf(responseAttributes, attribute)) return undefined
    if (attribute === 'body' && !trimmed.startsWith('$')) return undefined
    if (attribute === 'header' && !trimmed) return undefined
    return { source, requestId, attribute, key: trimmed }
  }
  if (!isOneOf(requestAttributes, attribute)) return undefined
  if ((attribute === 'query' || attribute === 'header') && !trimmed) return undefined
  return { source, attribute, key: trimmed }
}

function triggerFrom(kind: TriggerKind, maxAge: string): ReferenceTrigger | undefined {
  if (kind === 'never') return { kind: 'never' }
  if (kind === 'noHistory') return { kind: 'noHistory' }
  const seconds = Number(maxAge)
  return Number.isInteger(seconds) && seconds >= 1 && seconds <= maxTriggerSeconds ? { kind: 'expired', maxAgeSeconds: seconds } : undefined
}

// Owns the reference dialog: the choices, the saved response of the chosen request, and the preview of what the reference reads now.
export function useReferenceEditViewModel({
  target,
  tree,
  workspaceId,
  environmentId,
  currentRequest,
  currentFolder,
  variables,
  environment,
  onClose,
  onOpenRequest,
  onSaveVariable,
}: {
  target: ReferenceEditTarget | null
  tree: ApiNode[]
  workspaceId: string
  environmentId: string | null
  currentRequest: RequestNode | undefined
  currentFolder: string
  variables: WorkspaceVariables
  // The active environment, offered as a place to save a variable. Null when none is active.
  environment: { id: string; name: string } | null
  onClose: () => void
  onOpenRequest: (requestId: string) => void
  // Saves the variable in the scope: 'global' or an environment id. The value is the reference text, with its braces.
  onSaveVariable: (name: string, scopeId: string, value: string) => void
}) {
  const { t } = useTranslation('request')
  // A preselected request, such as the one whose response is being copied, is listed even when it is the current request.
  const options = requestOptions(tree, target?.requestId ? '' : (currentRequest?.id ?? ''))
  const [source, setSource] = useState<Source>('response')
  const [requestId, setRequestId] = useState('')
  const [requestPickerOpen, setRequestPickerOpen] = useState(false)
  const [attribute, setAttribute] = useState<string>('body')
  const [key, setKey] = useState('$')
  const [triggerKind, setTriggerKind] = useState<TriggerKind>('never')
  const [maxAge, setMaxAge] = useState('60')
  const [revealed, setRevealed] = useState(false)
  const [variableName, setVariableName] = useState('')
  const [variableScope, setVariableScope] = useState('global')

  // Reads the latest request list, and runs only when a new target opens the dialog.
  const resetForTarget = useEffectEvent(() => {
    // An existing reference to edit opens the dialog filled with it; otherwise the form starts from its defaults.
    const existing = target?.initial ? parseReference(target.initial) : undefined
    const draft = existing?.draft
    setSource(draft?.source ?? 'response')
    setRequestId(draft?.source === 'response' ? draft.requestId : (target?.requestId ?? options[0]?.id ?? ''))
    setRequestPickerOpen(false)
    setAttribute(draft?.attribute ?? 'body')
    setKey(draft ? draft.key : '$')
    setTriggerKind(existing?.trigger.kind ?? 'never')
    setMaxAge(existing?.trigger.kind === 'expired' ? String(existing.trigger.maxAgeSeconds) : '60')
    setRevealed(false)
    setVariableName('')
    setVariableScope('global')
  })
  useEffect(() => {
    if (target) resetForTarget()
  }, [target])

  const readsResponse = Boolean(target) && source === 'response' && requestId !== ''
  const savedQuery = useQuery({
    queryKey: [savedResponsesKey, 'read', workspaceId, environmentId, requestId],
    queryFn: async () => (await savedResponseService.read(workspaceId, environmentId, requestId)) ?? null,
    enabled: readsResponse,
  })
  const saved = savedQuery.data ?? undefined
  const loading = readsResponse && savedQuery.isPending

  const draft = buildDraft(source, requestId, attribute, key)
  const trigger = triggerFrom(triggerKind, maxAge)
  const text = draft && trigger ? referenceText(referenceName(draft), trigger) : ''

  let value: string | undefined
  let errorCode: ReferenceErrorCode | undefined
  if (draft && text && !loading) {
    try {
      if (draft.source === 'response') {
        const savedResponses: SavedResponses = new Map(saved ? [[requestId, saved]] : [])
        value = resolveResponseReference(text, savedResponses)
      } else {
        if (!currentRequest) throw new ResponseReferenceError('missing-request', '')
        const info: RequestReferenceInfo = {
          name: currentRequest.name,
          folder: currentFolder,
          url: currentRequest.url,
          query: currentRequest.params ?? [],
          headers: currentRequest.headers ?? [],
        }
        value = resolveRequestReference(text, info)
      }
    } catch (error) {
      errorCode = error instanceof ResponseReferenceError ? error.code : 'invalid'
    }
  }

  const sourceRequest = options.find((option) => option.id === requestId)
  const pathSuggestions =
    source === 'response' && attribute === 'body' && saved && !saved.truncated
      ? bodyPathSuggestions(saved.body, key).slice(0, maxPathSuggestions)
      : []

  function changeSource(next: Source) {
    setSource(next)
    setAttribute(next === 'response' ? 'body' : 'name')
    setKey(next === 'response' ? '$' : '')
  }

  function attributeLabel(value: string): string {
    if (source === 'response') {
      return isOneOf(responseAttributes, value) ? t(REFERENCE_EDIT_TEXT.responseAttributes[value]) : value
    }
    return isOneOf(requestAttributes, value) ? t(REFERENCE_EDIT_TEXT.requestAttributes[value]) : value
  }

  const keyLabel =
    attribute === 'body'
      ? t(REFERENCE_EDIT_TEXT.keys.body)
      : attribute === 'header'
        ? t(REFERENCE_EDIT_TEXT.keys.header)
        : attribute === 'query'
          ? t(REFERENCE_EDIT_TEXT.keys.query)
          : undefined

  // A missing response or a missing path is allowed: the reference waits until the source has a value. An invalid form is not.
  const blocked = errorCode === 'invalid' || errorCode === 'missing-request'
  const canInsert = Boolean(draft && trigger) && !blocked

  // A variable is saved only when its name is free to use. An existing secret keeps its value in the app, so it is not overwritten here.
  const trimmedName = variableName.trim()
  const scopeVariables =
    variableScope === 'global' ? variables.globals : (variables.environments.find((item) => item.id === variableScope)?.variables ?? [])
  const existingSecret = scopeVariables.some((variable) => variable.name.trim() === trimmedName && variable.secret)
  const nameError = !trimmedName
    ? undefined
    : trimmedName.startsWith('response.') || trimmedName.startsWith('request.')
      ? REFERENCE_EDIT_TEXT.variable.reservedName
      : existingSecret
        ? REFERENCE_EDIT_TEXT.variable.secretExists
        : undefined
  const saveMode = target?.saveVariable === true
  const canSave = saveMode && canInsert && trimmedName !== '' && nameError === undefined && text !== ''

  const masked = value === undefined ? '' : revealed ? value : '•'.repeat(Math.min(value.length, maxMaskedLength))

  return {
    open: Boolean(target),
    sourceOptions: sources.map((value) => ({ value, label: t(REFERENCE_EDIT_TEXT.sources[value]) })),
    source,
    onSourceChange: changeSource,
    showRequest: source === 'response',
    requestOptions: options.map((option) => ({
      value: option.id,
      label: `${option.folder ? `[${option.folder}] ` : ''}${option.method} ${option.name}`,
      name: option.name,
      method: option.method,
      folder: option.folder,
    })),
    requestId,
    onRequestChange: setRequestId,
    // The request list is open only while the form reads a response, which is the only time it is shown.
    requestPickerOpen: requestPickerOpen && source === 'response',
    onRequestPickerOpenChange: setRequestPickerOpen,
    // Escape closes the open request list first, and only then the dialog.
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (requestPickerOpen && source === 'response') event.preventDefault()
    },
    attributeOptions: (source === 'response' ? responseAttributes : requestAttributes).map((value) => ({
      value,
      label: attributeLabel(value),
    })),
    attribute,
    onAttributeChange: setAttribute,
    keyLabel,
    keyPath: key,
    onKeyChange: setKey,
    pathSuggestions,
    triggerOptions: triggerKinds.map((value) => ({ value, label: t(REFERENCE_EDIT_TEXT.triggers[value]) })),
    triggerKind,
    onTriggerChange: setTriggerKind,
    showMaxAge: triggerKind === 'expired',
    maxAge,
    onMaxAgeChange: setMaxAge,
    referenceText: text ? `{{${text}}}` : '',
    previewText: loading ? '' : masked,
    previewRevealed: revealed,
    onToggleReveal: () => setRevealed((current) => !current),
    errorText: errorCode ? t(REFERENCE_EDIT_TEXT.errors[errorCode]) : undefined,
    sendFirstLabel:
      errorCode === 'missing-response' && sourceRequest
        ? t(REFERENCE_EDIT_TEXT.actions.sendFirst, { name: sourceRequest.name })
        : undefined,
    onSendFirst: () => {
      if (!sourceRequest) return
      onOpenRequest(sourceRequest.id)
      onClose()
    },
    canInsert,
    onInsert: () => {
      if (!target?.insert || !canInsert || !text) return
      target.insert(text)
      onClose()
    },
    saveMode,
    variableName,
    onVariableNameChange: setVariableName,
    nameErrorText: nameError ? t(nameError) : undefined,
    variableScope,
    onVariableScopeChange: setVariableScope,
    variableScopeOptions: [
      { value: 'global', label: t(REFERENCE_EDIT_TEXT.variable.globalScope) },
      ...(environment ? [{ value: environment.id, label: environment.name }] : []),
    ],
    canSave,
    onSaveVariable: () => {
      if (!canSave) return
      onSaveVariable(trimmedName, variableScope, `{{${text}}}`)
      onClose()
    },
    onClose,
    onOpenChange: (open: boolean) => {
      if (!open) onClose()
    },
  }
}

export type ReferenceEditViewProps = ReturnType<typeof useReferenceEditViewModel>
