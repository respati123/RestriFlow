import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useReferenceEditViewModel } from '@/features/request/viewmodels/use-reference-edit.viewmodel'
import { ReferenceEditView } from '@/features/request/views/reference-edit.view'
import { savedResponseService } from '@/features/response'
import type { SavedResponseSnapshot } from '@/lib/response-references'
import { type ApiNode, type RequestNode, requestNodeSchema } from '@/shared/models/api-node.model'

Element.prototype.hasPointerCapture = () => false
Element.prototype.releasePointerCapture = () => {}
Element.prototype.scrollIntoView = () => {}

const create: RequestNode = requestNodeSchema.parse({
  id: 'create',
  kind: 'request',
  name: 'Create user',
  method: 'POST',
  url: 'https://x',
  body: '',
})
const list: RequestNode = requestNodeSchema.parse({
  id: 'list',
  kind: 'request',
  name: 'List users',
  method: 'GET',
  url: 'https://x',
  body: '',
})
const tree: ApiNode[] = [create, list]
const saved: SavedResponseSnapshot = {
  savedAt: '2026-12-01T00:00:00.000Z',
  status: 201,
  statusText: 'Created',
  url: 'https://x',
  headers: {},
  body: '{"data":{"id":7}}',
  truncated: false,
}

function Harness() {
  const vm = useReferenceEditViewModel({
    target: { insert: () => {} },
    tree,
    workspaceId: 'w',
    environmentId: null,
    currentRequest: list,
    currentFolder: '',
    variables: { globals: [], environments: [] },
    environment: null,
    onClose: () => {},
    onOpenRequest: () => {},
    onSaveVariable: () => {},
  })
  return <ReferenceEditView {...vm} />
}

describe('ReferenceEditView', () => {
  it('keeps focus in the JSON path field while typing, and its dropdowns open', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(saved)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>,
    )
    const input = screen.getByTestId('request-reference-edit-key-input')
    input.focus()
    fireEvent.change(input, { target: { value: '$.da' } })
    // A remount would replace the field and move focus away from it.
    expect(input.isConnected).toBe(true)
    expect(document.activeElement).toBe(input)
    expect(screen.queryByTestId('request-reference-edit-source-select')).not.toBeNull()
    const trigger = screen.getByTestId('request-reference-edit-attribute-select')
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.click(trigger)
    expect(screen.queryAllByRole('option').length).toBeGreaterThan(0)
  })

  it('drills down the saved body one level per click', async () => {
    vi.spyOn(savedResponseService, 'read').mockResolvedValue(saved)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'data {}' }))
    fireEvent.click(await screen.findByRole('button', { name: 'id' }))
    expect((screen.getByTestId('request-reference-edit-key-input') as HTMLInputElement).value).toBe('$.data.id')
    expect(screen.queryAllByTestId('request-reference-edit-suggestion')).toHaveLength(0)
  })
})
