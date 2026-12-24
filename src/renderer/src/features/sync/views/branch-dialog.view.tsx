import type { FormEvent, ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { SYNC_TEXT } from '@/features/sync/constants/sync-text.constants'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/ui'

export type BranchOption = { value: string; label: string }

// One branch. The action is Pull for the branch being followed, Switch for another branch on this device, and Fetch for a cloud branch.
export type BranchRow = {
  id: string
  name: string
  current: boolean
  cloud: boolean
  action: { label: string; onRun: () => void } | null
  mergeLabel: string
  onMerge: (() => void) | null
}

export type BranchMergeConfirm = {
  title: string
  summary: string
  conflictSummary: string | null
  canConfirm: boolean
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
}

// What agents left on the branch being followed. onReject is null for a member who cannot push.
export type WaitingChanges = {
  heading: string
  error: string
  rows: Array<{ id: string; names: string; note: string; onReject: (() => void) | null }>
  confirm: { id: string; message: string; onConfirm: () => void; onCancel: () => void } | null
}

export type BranchDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  // Shown while branches are off. Null when the user cannot turn them on.
  enable: { label: string; disabled: boolean; onEnable: () => void } | null
  // Branches on this device, then cloud branches this device does not have yet.
  local: BranchRow[]
  cloud: BranchRow[]
  // The branch the dropdown shows. Null while branches are off.
  selected: BranchRow | null
  onSelect: (branchId: string) => void
  // True while the create form replaces the picker.
  creating: boolean
  onStartCreate: () => void
  onCancelCreate: () => void
  // Null while branches are off, so the picker and the form are hidden.
  newBranch: {
    heading: string
    nameLabel: string
    fromLabel: string
    createLabel: string
    originValue: string
    originOptions: BranchOption[]
    name: string
    canCreate: boolean
    onOriginChange: (branchId: string) => void
    onNameChange: (name: string) => void
    onCreate: () => void
  } | null
  mergeConfirm: BranchMergeConfirm | null
  // Null when nothing waits.
  waiting: WaitingChanges | null
}

// The dropdown and the buttons for the selected branch. Create branch swaps the picker for the form, with Back.
function BranchPicker({ dialog }: { dialog: BranchDialogProps }): ReactElement | null {
  const { t } = useTranslation('sync')
  const { newBranch, selected } = dialog
  if (!newBranch || !selected) return null

  if (dialog.creating) {
    return (
      <form
        className="invite-accept-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          newBranch.onCreate()
        }}
      >
        <Label>{newBranch.heading}</Label>
        <Label htmlFor="sync-branch-new-origin">{newBranch.fromLabel}</Label>
        <Select value={newBranch.originValue} onValueChange={newBranch.onOriginChange}>
          <SelectTrigger data-testid="sync-branch-new-origin-select" id="sync-branch-new-origin">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="sync-branch-select-content">
            {newBranch.originOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Label htmlFor="sync-branch-new-name-input">{newBranch.nameLabel}</Label>
        <Input
          data-testid="sync-branch-new-name-input"
          id="sync-branch-new-name-input"
          maxLength={60}
          value={newBranch.name}
          onChange={(event) => newBranch.onNameChange(event.target.value)}
        />
        <div className="flex gap-2">
          <Button data-testid="sync-branch-back-button" type="button" variant="ghost" onClick={dialog.onCancelCreate}>
            {t(SYNC_TEXT.branches.back)}
          </Button>
          <Button data-testid="sync-branch-create-button" type="submit" variant="primary" disabled={!newBranch.canCreate}>
            {newBranch.createLabel}
          </Button>
        </div>
      </form>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <Label>{t(SYNC_TEXT.branches.currentBranch)}</Label>
      <Select value={selected.id} onValueChange={dialog.onSelect}>
        <SelectTrigger data-testid="sync-branch-select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="sync-branch-select-content">
          {[...dialog.local, ...dialog.cloud].map((row) => (
            <SelectItem key={row.id} value={row.id}>
              {row.cloud ? t(SYNC_TEXT.branches.cloudOption, { name: row.name }) : row.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex flex-wrap gap-2">
        {selected.action && (
          <Button data-testid="sync-branch-action-button" type="button" variant="secondary" onClick={selected.action.onRun}>
            {selected.action.label}
          </Button>
        )}
        {selected.onMerge && (
          <Button data-testid="sync-branch-merge-button" type="button" variant="ghost" onClick={selected.onMerge}>
            {selected.mergeLabel}
          </Button>
        )}
        <Button data-testid="sync-branch-create-open-button" type="button" variant="primary" onClick={dialog.onStartCreate}>
          {t(SYNC_TEXT.branches.create)}
        </Button>
      </div>
    </div>
  )
}

function WaitingList({ waiting }: { waiting: WaitingChanges }): ReactElement {
  const { t } = useTranslation('sync')
  return (
    <section aria-label={waiting.heading} className="flex min-w-0 flex-col gap-2" data-testid="sync-branch-waiting">
      <Label>{waiting.heading}</Label>
      {waiting.error && <p role="alert">{waiting.error}</p>}
      {waiting.confirm ? (
        <div className="flex flex-col gap-2" data-testid="sync-branch-waiting-confirm">
          <p role="status" className="[overflow-wrap:anywhere]">
            {waiting.confirm.message}
          </p>
          <div className="flex gap-2">
            <Button
              autoFocus
              data-testid="sync-branch-waiting-cancel-button"
              type="button"
              variant="ghost"
              onClick={waiting.confirm.onCancel}
            >
              {t(SYNC_TEXT.branches.mergeCancel)}
            </Button>
            <Button
              data-testid="sync-branch-waiting-confirm-button"
              type="button"
              variant="destructive"
              onClick={waiting.confirm.onConfirm}
            >
              {t(SYNC_TEXT.branches.reject)}
            </Button>
          </div>
        </div>
      ) : (
        <ScrollArea
          type="auto"
          className="max-h-48 [&_[data-radix-scroll-area-viewport]]:max-h-48 [&_[data-radix-scroll-area-viewport]>div]:block!"
        >
          <ul className="flex flex-col gap-2">
            {waiting.rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 pr-3">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {row.names}
                  {row.note && <span className="block text-xs text-muted-foreground">{row.note}</span>}
                </span>
                {row.onReject && (
                  <Button
                    aria-label={`${t(SYNC_TEXT.branches.reject)}: ${row.names || row.note}`}
                    data-testid="sync-branch-waiting-reject-button"
                    type="button"
                    className="mt-0! shrink-0"
                    size="sm"
                    variant="ghost"
                    onClick={row.onReject}
                  >
                    {t(SYNC_TEXT.branches.reject)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
    </section>
  )
}

export function BranchDialogView({ dialog }: { dialog: BranchDialogProps }): ReactElement {
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent data-testid="sync-branch-dialog">
        <DialogHeader>
          <DialogTitle>{dialog.title}</DialogTitle>
          <DialogDescription>{dialog.description}</DialogDescription>
        </DialogHeader>
        <div className="dialog-form">
          {dialog.enable && (
            <Button
              data-testid="sync-branch-enable-button"
              type="button"
              disabled={dialog.enable.disabled}
              onClick={dialog.enable.onEnable}
            >
              {dialog.enable.label}
            </Button>
          )}
          <BranchPicker dialog={dialog} />
          {dialog.waiting && <WaitingList waiting={dialog.waiting} />}
          {dialog.mergeConfirm && (
            <div data-testid="sync-branch-merge-confirm">
              <p role="status">
                {dialog.mergeConfirm.title}: {dialog.mergeConfirm.summary}
              </p>
              {dialog.mergeConfirm.conflictSummary && <p role="status">{dialog.mergeConfirm.conflictSummary}</p>}
              <Button
                data-testid="sync-branch-merge-confirm-button"
                type="button"
                disabled={!dialog.mergeConfirm.canConfirm}
                onClick={dialog.mergeConfirm.onConfirm}
              >
                {dialog.mergeConfirm.confirmLabel}
              </Button>
              <Button
                data-testid="sync-branch-merge-cancel-button"
                type="button"
                variant="secondary"
                onClick={dialog.mergeConfirm.onCancel}
              >
                {dialog.mergeConfirm.cancelLabel}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
