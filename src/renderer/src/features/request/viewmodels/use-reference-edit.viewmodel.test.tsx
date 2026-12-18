import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type ReferenceEditTarget, useReferenceEditViewModel } from '@/features/request/viewmodels/use-reference-edit.viewmodel'
import { savedResponseService } from '@/features/response'
import type { SavedResponseSnapshot } from '@/lib/response-references'
import { type ApiNode, type RequestNode, requestNodeSchema } from '@/shared/models/api-node.model'

const login: RequestNode = requestNodeSchema.parse({
  id: 'login',
  kind: 'request',
  name: 'Login',
  method: 'POST',
  url: 'https://x/login',
  body: '',
})
const me: RequestNode = requestNodeSchema.parse({ id: 'me', kind: 'request', name: 'Me', method: 'GET', url: 'https://x/me', body: '' })
const tree: ApiNode[] = [login, me]

const savedLogin: SavedResponseSnapshot = {
  savedAt: '2026-11-10T10:00:00.000Z',
  status: 200,
  statusText: 'OK',
  url: 'https://x/login',
  headers: {},
  body: '{"data":{"id":7}}',
  truncated: false,
}

afterEach(() => {
  vi.restoreAllMocks()
})

function renderEdit(target: ReferenceEditTarget | null = { insert: vi.fn() }, onOpenRequest = vi.fn(), onSaveVariable = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(
    () =>
      useReferenceEditViewModel({
        target,
        tree,
        workspaceId: 'local-default',
        environmentId: 'dev',
        currentRequest: me,
        currentFolder: 'Users',
        variables: { globals: [{ id: 'g1', name: 'token', value: 'old', secret: true }], environments: [] },
        environment: null,
        onClose: vi.fn(),
        onOpenRequest,
        onSaveVariable,
      }),
    { wrapper },
  )
}

describe('useReferenceEditViewModel', () => {
  it('inserts a body path of the chosen saved response, and offers the requests except the current one', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const insert = vi.fn()
    const { result } = renderEdit({ insert })

    expect(result.current.requestOptions.map((option) => option.value)).toEqual(['login'])
    await waitFor(() => expect(result.current.previewText).not.toBe(''))
    act(() => result.current.onKeyChange('$.data.id'))

    expect(result.current.referenceText).toBe('{{response.login.body.$.data.id}}')
    act(() => result.current.onInsert())
    expect(insert).toHaveBeenCalledWith('response.login.body.$.data.id')
  })

  it('masks the value until it is revealed', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const { result } = renderEdit()

    act(() => result.current.onKeyChange('$.data.id'))
    await waitFor(() => expect(result.current.previewText).toBe('•'))
    act(() => result.current.onToggleReveal())
    expect(result.current.previewText).toBe('7')
  })

  it('adds the trigger option when it is not the default', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const insert = vi.fn()
    const { result } = renderEdit({ insert })

    await waitFor(() => expect(result.current.previewText).not.toBe(''))
    act(() => result.current.onKeyChange('$.data.id'))
    act(() => result.current.onTriggerChange('noHistory'))
    act(() => result.current.onInsert())
    expect(insert).toHaveBeenCalledWith('response.login.body.$.data.id|trigger=noHistory')
  })

  it('needs a valid max age for the expired trigger', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const insert = vi.fn()
    const { result } = renderEdit({ insert })

    await waitFor(() => expect(result.current.previewText).not.toBe(''))
    act(() => result.current.onKeyChange('$.data.id'))
    act(() => result.current.onTriggerChange('expired'))
    act(() => result.current.onMaxAgeChange('0'))
    expect(result.current.canInsert).toBe(false)

    act(() => result.current.onMaxAgeChange('60'))
    act(() => result.current.onInsert())
    expect(insert).toHaveBeenCalledWith('response.login.body.$.data.id|trigger=expired,maxAge=60')
  })

  it('refuses a body path that does not start with $', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const { result } = renderEdit()

    await waitFor(() => expect(result.current.previewText).not.toBe(''))
    act(() => result.current.onKeyChange('data.id'))
    expect(result.current.canInsert).toBe(false)
  })

  it('still inserts when the request has no saved response yet, and offers to send it', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(undefined)
    const insert = vi.fn()
    const onOpenRequest = vi.fn()
    const { result } = renderEdit({ insert }, onOpenRequest)

    await waitFor(() => expect(result.current.errorText).toBeDefined())
    expect(result.current.sendFirstLabel).toBeDefined()
    expect(result.current.canInsert).toBe(true)

    act(() => result.current.onSendFirst())
    expect(onOpenRequest).toHaveBeenCalledWith('login')
  })

  it('reads a request reference from the request being edited', () => {
    const insert = vi.fn()
    const { result } = renderEdit({ insert })

    act(() => result.current.onSourceChange('request'))
    act(() => result.current.onAttributeChange('folder'))
    act(() => result.current.onInsert())
    expect(insert).toHaveBeenCalledWith('request.folder')
  })

  it('lists and preselects the request it was opened for, even when that is the request being edited', () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(undefined)
    const { result } = renderEdit({ insert: vi.fn(), requestId: 'me' })

    expect(result.current.requestOptions.map((option) => option.value)).toEqual(['login', 'me'])
    expect(result.current.requestId).toBe('me')
  })

  it('saves the reference as a variable value, with its braces, in the scope the user picked', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const onSaveVariable = vi.fn()
    const { result } = renderEdit({ saveVariable: true }, vi.fn(), onSaveVariable)

    await waitFor(() => expect(result.current.saveMode).toBe(true))
    await waitFor(() => expect(result.current.previewText).not.toBe(''))
    act(() => result.current.onKeyChange('$.data.id'))
    act(() => result.current.onVariableNameChange('  userId  '))
    expect(result.current.canSave).toBe(true)

    act(() => result.current.onSaveVariable())
    expect(onSaveVariable).toHaveBeenCalledWith('userId', 'global', '{{response.login.body.$.data.id}}')
  })

  it('refuses a variable name that uses a reserved prefix', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const { result } = renderEdit({ saveVariable: true })

    await waitFor(() => expect(result.current.previewText).not.toBe(''))
    act(() => result.current.onVariableNameChange('response.userId'))
    expect(result.current.canSave).toBe(false)
    expect(result.current.nameErrorText).toBeDefined()
  })

  it('does not overwrite an existing secret variable', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const onSaveVariable = vi.fn()
    const { result } = renderEdit({ saveVariable: true }, vi.fn(), onSaveVariable)

    await waitFor(() => expect(result.current.previewText).not.toBe(''))
    act(() => result.current.onVariableNameChange('token'))
    expect(result.current.nameErrorText).toBeDefined()
    act(() => result.current.onSaveVariable())
    expect(onSaveVariable).not.toHaveBeenCalled()
  })

  it('opens filled with the reference it is asked to edit', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(savedLogin)
    const insert = vi.fn()
    const { result } = renderEdit({ insert, initial: 'response.login.body.$.data.id|trigger=expired,maxAge=30' })

    await waitFor(() => expect(result.current.requestId).toBe('login'))
    expect(result.current.keyPath).toBe('$.data.id')
    expect(result.current.triggerKind).toBe('expired')
    expect(result.current.maxAge).toBe('30')
    expect(result.current.referenceText).toBe('{{response.login.body.$.data.id|trigger=expired,maxAge=30}}')
    act(() => result.current.onInsert())
    expect(insert).toHaveBeenCalledWith('response.login.body.$.data.id|trigger=expired,maxAge=30')
  })
})
