import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { RequestPicker, type RequestPickerOption } from '@/features/request/components/request-picker'
import { REQUEST_TEST_IDS } from '@/features/request/constants/request-test-ids.constants'

const ids = REQUEST_TEST_IDS.referenceEdit

const options: RequestPickerOption[] = [
  { value: 'login', name: 'Login', method: 'POST', folder: 'Auth' },
  { value: 'me', name: 'Current user', method: 'GET', folder: 'Auth' },
  { value: 'orders', name: 'Order list', method: 'GET', folder: 'Shop/Orders' },
  { value: 'order-new', name: 'Create order', method: 'POST', folder: 'Shop/Orders' },
]

function Harness({ initial = 'login', onChange = vi.fn() }: { initial?: string; onChange?: (value: string) => void }) {
  const [value, setValue] = useState(initial)
  const [open, setOpen] = useState(false)
  return (
    <RequestPicker
      id="picker"
      options={options}
      value={value}
      open={open}
      onOpenChange={setOpen}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
    />
  )
}

const optionNames = () => screen.queryAllByTestId(ids.requestOption).map((row) => row.textContent)

describe('RequestPicker', () => {
  it('shows the chosen request on the closed field and keeps the list hidden', () => {
    render(<Harness />)
    expect(within(screen.getByTestId(ids.request)).getByText('Login')).toBeInTheDocument()
    expect(screen.queryByTestId(ids.requestPanel)).not.toBeInTheDocument()
  })

  it('opens with every request grouped by folder and focus in the search box', () => {
    render(<Harness />)
    fireEvent.click(screen.getByTestId(ids.request))
    expect(screen.getByTestId(ids.requestSearch)).toHaveFocus()
    expect(optionNames()).toHaveLength(4)
    expect(screen.getByText('Shop/Orders')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('4 requests')
  })

  it('narrows the list as the user types and says when nothing matches', () => {
    render(<Harness />)
    fireEvent.click(screen.getByTestId(ids.request))
    fireEvent.change(screen.getByTestId(ids.requestSearch), { target: { value: 'order post' } })
    expect(optionNames()).toEqual(['POSTCreate orderShop/Orders'])
    expect(screen.getByRole('status')).toHaveTextContent('1 of 4')
    fireEvent.change(screen.getByTestId(ids.requestSearch), { target: { value: 'zzz' } })
    expect(optionNames()).toEqual([])
    expect(screen.getByText('No request matches "zzz".')).toBeInTheDocument()
  })

  it('picks with the arrow keys and Enter, then closes and returns focus to the field', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByTestId(ids.request))
    const search = screen.getByTestId(ids.requestSearch)
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('orders')
    expect(screen.queryByTestId(ids.requestPanel)).not.toBeInTheDocument()
    expect(screen.getByTestId(ids.request)).toHaveFocus()
    expect(within(screen.getByTestId(ids.request)).getByText('Order list')).toBeInTheDocument()
  })

  it('picks with the pointer', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByTestId(ids.request))
    fireEvent.click(screen.getAllByTestId(ids.requestOption)[1] as HTMLElement)
    expect(onChange).toHaveBeenCalledWith('me')
  })

  it('closes on Escape without picking, and clears the search with the clear button', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByTestId(ids.request))
    fireEvent.change(screen.getByTestId(ids.requestSearch), { target: { value: 'auth' } })
    fireEvent.click(screen.getByTestId(ids.requestClear))
    expect(screen.getByTestId(ids.requestSearch)).toHaveValue('')
    expect(optionNames()).toHaveLength(4)
    fireEvent.keyDown(screen.getByTestId(ids.requestSearch), { key: 'Escape' })
    expect(screen.queryByTestId(ids.requestPanel)).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('does not submit a surrounding form when Enter picks a row', () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <Harness />
      </form>,
    )
    fireEvent.click(screen.getByTestId(ids.request))
    fireEvent.keyDown(screen.getByTestId(ids.requestSearch), { key: 'Enter' })
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('says so when there is no other request', () => {
    render(<RequestPicker id="p" options={[]} value="" open onOpenChange={vi.fn()} onChange={vi.fn()} />)
    expect(screen.getByText('There is no other request to read from.')).toBeInTheDocument()
  })
})
