import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/ui'

// The standard dialog frame: optional eyebrow, a title, an optional description, and the body.
export function AppDialog({
  open,
  onOpenChange,
  eyebrow,
  title,
  description,
  className,
  testId,
  onEscapeKeyDown,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  eyebrow?: ReactNode
  title: ReactNode
  description?: ReactNode
  className?: string
  testId: string
  // Lets a dialog keep Escape for something open inside it, such as a list, before it closes itself.
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={className} data-testid={testId} onEscapeKeyDown={onEscapeKeyDown}>
        <DialogHeader>
          {eyebrow}
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}
