import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { isBrokenReference, VariableInput, type VariableSuggestion } from '@/shared/components/variable-field'
import { type ReferenceEditRequest, ReferenceNamesContext, VariableReferenceContext } from '@/shared/components/variable-reference-context'

const suggestions: VariableSuggestion[] = [
  { name: 'host', scope: 'Global', value: 'https://x.example.com' },
  { name: 'response.login.raw', scope: 'Saved 200 OK' },
  { name: 'response.login.body.$', scope: 'Saved 200 OK' },
]

describe('isBrokenReference', () => {
  it('is broken when the request has no saved response in the active environment', () => {
    expect(isBrokenReference('response.orders.body.$.id', suggestions)).toBe(true)
  })

  it('is not broken when the request has a saved response', () => {
    expect(isBrokenReference('response.login.body.$.data.token', suggestions)).toBe(false)
  })

  it('never marks a plain variable or a request reference as broken', () => {
    expect(isBrokenReference('host', suggestions)).toBe(false)
    expect(isBrokenReference('request.name', suggestions)).toBe(false)
  })
})

describe('VariableInput', () => {
  it('offers Add reference only where a reference editor is mounted', () => {
    render(<VariableInput aria-label="URL" value="" onValueChange={vi.fn()} suggestions={suggestions} onVariableClick={vi.fn()} />)
    const input = screen.getByRole('combobox', { name: 'URL' })
    act(() => input.focus())
    fireEvent.keyDown(input, { key: ' ', ctrlKey: true })
    expect(screen.getAllByTestId('variable-field-suggestion')).toHaveLength(3)
  })

  it('opens the reference editor from Ctrl+Space and inserts the reference it returns at the caret', async () => {
    const onValueChange = vi.fn()
    let insertReference: ((text: string) => void) | undefined
    const requestReference = vi.fn(({ insert }: ReferenceEditRequest) => {
      insertReference = insert
    })
    render(
      <VariableReferenceContext value={requestReference}>
        <VariableInput
          aria-label="URL"
          value="https://"
          onValueChange={onValueChange}
          suggestions={suggestions}
          onVariableClick={vi.fn()}
        />
      </VariableReferenceContext>,
    )
    const input = screen.getByRole('combobox', { name: 'URL' })
    if (!(input instanceof HTMLInputElement)) throw new Error('expected an input')
    act(() => input.focus())
    input.setSelectionRange(8, 8)
    fireEvent.keyDown(input, { key: ' ', ctrlKey: true })

    const entries = screen.getAllByTestId('variable-field-suggestion')
    expect(entries).toHaveLength(4)
    fireEvent.click(entries[entries.length - 1])
    expect(requestReference).toHaveBeenCalledTimes(1)

    act(() => insertReference?.('response.login.raw|trigger=noHistory'))
    await waitFor(() => expect(onValueChange).toHaveBeenLastCalledWith('https://{{response.login.raw|trigger=noHistory}}'))
  })

  it('opens every variable and saved response at the caret on Ctrl+Space and inserts the chosen one', async () => {
    const onValueChange = vi.fn()
    render(
      <VariableInput aria-label="URL" value="https://" onValueChange={onValueChange} suggestions={suggestions} onVariableClick={vi.fn()} />,
    )
    const input = screen.getByRole('combobox', { name: 'URL' })
    if (!(input instanceof HTMLInputElement)) throw new Error('expected an input')

    act(() => input.focus())
    input.setSelectionRange(8, 8)
    fireEvent.keyDown(input, { key: ' ', ctrlKey: true })

    expect(screen.getAllByTestId('variable-field-suggestion')).toHaveLength(3)
    fireEvent.click(screen.getByRole('option', { name: /host/ }))

    await waitFor(() => expect(onValueChange).toHaveBeenLastCalledWith('https://{{host}}'))
  })

  it('shows a missing response reference as a broken chip', () => {
    render(
      <VariableInput
        aria-label="URL"
        value="{{response.orders.body.$.id}}"
        onValueChange={vi.fn()}
        suggestions={suggestions}
        onVariableClick={vi.fn()}
      />,
    )
    const chip = screen.getByText('{{response.orders.body.$.id}}')
    expect(chip.className).toContain('variable-token-missing')
  })

  it('does not mark a reference to a saved response as broken', () => {
    render(
      <VariableInput
        aria-label="URL"
        value="{{response.login.body.$.data.token}}"
        onValueChange={vi.fn()}
        suggestions={suggestions}
        onVariableClick={vi.fn()}
      />,
    )
    const chip = screen.getByText('{{response.login.body.$.data.token}}')
    expect(chip.className).not.toContain('variable-token-missing')
  })

  describe('with a reference editor', () => {
    const value = 'Bearer {{response.login.body.$.data.token}} {{response.login.raw}}'
    const setup = () => {
      const onValueChange = vi.fn()
      const requestReference = vi.fn<(request: ReferenceEditRequest) => void>()
      render(
        <VariableReferenceContext value={requestReference}>
          <ReferenceNamesContext value={(id) => (id === 'login' ? 'Login' : undefined)}>
            <VariableInput
              aria-label="Token"
              value={value}
              onValueChange={onValueChange}
              suggestions={suggestions}
              onVariableClick={vi.fn()}
            />
          </ReferenceNamesContext>
        </VariableReferenceContext>,
      )
      return { onValueChange, requestReference }
    }

    it('shows each reference as a short label until the field is clicked or typed in', () => {
      setup()
      expect(screen.getByText('Login › data.token')).toBeTruthy()
      expect(screen.getByText('Login › raw')).toBeTruthy()
      expect(screen.queryByText('{{response.login.body.$.data.token}}')).toBeNull()

      fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Token' }))
      expect(screen.getByText('{{response.login.body.$.data.token}}')).toBeTruthy()
    })

    it('also shortens a reference in a password field, where only the other text is hidden', () => {
      render(
        <VariableReferenceContext value={vi.fn()}>
          <ReferenceNamesContext value={() => 'Login'}>
            <VariableInput
              aria-label="Secret"
              type="password"
              value="{{response.login.body.$.data.token}}"
              onValueChange={vi.fn()}
              suggestions={suggestions}
              onVariableClick={vi.fn()}
            />
          </ReferenceNamesContext>
        </VariableReferenceContext>,
      )
      expect(screen.getByText('Login › data.token')).toBeTruthy()
    })

    it('opens the editor filled with the clicked reference and swaps only that reference', async () => {
      const { onValueChange, requestReference } = setup()
      fireEvent.click(screen.getByText('Login › raw'))

      expect(requestReference).toHaveBeenCalledTimes(1)
      const [request] = requestReference.mock.calls[0]
      expect(request.initial).toBe('response.login.raw')
      act(() => request.insert?.('response.login.header.Content-Type'))
      await waitFor(() =>
        expect(onValueChange).toHaveBeenLastCalledWith(
          'Bearer {{response.login.body.$.data.token}} {{response.login.header.Content-Type}}',
        ),
      )
    })
  })
})
