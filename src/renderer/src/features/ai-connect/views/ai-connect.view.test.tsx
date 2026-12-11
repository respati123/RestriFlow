import { fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AiConnectView, type AiConnectViewProps } from '@/features/ai-connect/views/ai-connect.view'

function props(overrides: Partial<AiConnectViewProps> = {}): AiConnectViewProps {
  return {
    open: true,
    onOpenChange: vi.fn(),
    nodeDescription: 'Not found',
    cli: {
      statusText: 'Not installed',
      statusVariant: 'secondary',
      showInstall: true,
      installLabel: 'Install',
      installDisabled: false,
      onInstall: vi.fn(),
    },
    showNextSteps: false,
    errorMessage: null,
    hasLog: false,
    logText: '',
    logRef: createRef<HTMLPreElement>(),
    ...overrides,
  }
}

describe('AiConnectView', () => {
  it('installs when the button is clicked', () => {
    const view = props()
    render(<AiConnectView {...view} />)
    fireEvent.click(screen.getByTestId('ai-connect-cli-install-button'))
    expect(view.cli.onInstall).toHaveBeenCalledTimes(1)
  })

  it('shows the next steps, the error, and the log only when they exist', () => {
    const { rerender } = render(<AiConnectView {...props()} />)
    expect(screen.queryByTestId('ai-connect-dialog-next-steps')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ai-connect-dialog-error')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ai-connect-dialog-log')).not.toBeInTheDocument()
    rerender(<AiConnectView {...props({ showNextSteps: true, errorMessage: 'Boom', hasLog: true, logText: 'step 1' })} />)
    expect(screen.getByTestId('ai-connect-dialog-next-steps')).toHaveTextContent('restriflow skill install')
    expect(screen.getByTestId('ai-connect-dialog-error')).toHaveTextContent('Boom')
    expect(screen.getByTestId('ai-connect-dialog-log')).toHaveTextContent('step 1')
  })
})
