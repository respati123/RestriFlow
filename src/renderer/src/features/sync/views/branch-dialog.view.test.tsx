import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { type BranchDialogProps, BranchDialogView, type WaitingChanges } from '@/features/sync/views/branch-dialog.view'

function dialog(waiting: WaitingChanges | null): BranchDialogProps {
  return {
    open: true,
    onOpenChange: vi.fn(),
    title: 'Branches',
    description: 'Branches on this device.',
    enable: null,
    local: [],
    cloud: [],
    selected: null,
    onSelect: vi.fn(),
    creating: false,
    onStartCreate: vi.fn(),
    onCancelCreate: vi.fn(),
    newBranch: null,
    mergeConfirm: null,
    waiting,
  }
}

describe('BranchDialogView waiting changes', () => {
  it('names each change on its Reject button, and hides the button from a member who cannot push', () => {
    const onReject = vi.fn()
    const row = { id: 'p1', names: 'Orders, List orders', note: '', onReject }
    const { rerender } = render(<BranchDialogView dialog={dialog({ heading: 'Waiting', error: '', rows: [row], confirm: null })} />)

    fireEvent.click(screen.getByRole('button', { name: /Orders, List orders/ }))
    expect(onReject).toHaveBeenCalledOnce()

    rerender(<BranchDialogView dialog={dialog({ heading: 'Waiting', error: '', rows: [{ ...row, onReject: null }], confirm: null })} />)
    expect(screen.getByText('Orders, List orders')).toBeInTheDocument()
    expect(screen.queryByTestId('sync-branch-waiting-reject-button')).toBeNull()
  })

  it('shows nothing when no change waits', () => {
    render(<BranchDialogView dialog={dialog(null)} />)
    expect(screen.queryByTestId('sync-branch-waiting')).toBeNull()
  })
})
