import type { FormEvent, ReactElement } from 'react'
import type { useTeamDialogsViewModel } from '@/features/sync/viewmodels/use-team-dialogs.viewmodel'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/ui'

type ViewModel = ReturnType<typeof useTeamDialogsViewModel>

export function CreateWorkspaceDialogView({ createWorkspace }: { createWorkspace: ViewModel['createWorkspace'] }): ReactElement {
  return (
    <Dialog open={createWorkspace.open} onOpenChange={createWorkspace.onOpenChange}>
      <DialogContent data-testid="sync-create-workspace-dialog">
        <DialogHeader>
          <DialogTitle>{createWorkspace.title}</DialogTitle>
          <DialogDescription>{createWorkspace.description}</DialogDescription>
        </DialogHeader>
        <form className="dialog-form" onSubmit={(event: FormEvent) => void createWorkspace.onSubmit(event)}>
          <Label htmlFor="cloud-workspace-name">{createWorkspace.nameLabel}</Label>
          <Input
            data-testid="sync-create-workspace-name-input"
            id="cloud-workspace-name"
            autoFocus
            required
            maxLength={100}
            value={createWorkspace.name}
            onChange={(event) => createWorkspace.onNameChange(event.target.value)}
            placeholder={createWorkspace.namePlaceholder}
          />
          <Button data-testid="sync-create-workspace-submit-button" type="submit" disabled={!createWorkspace.canSubmit}>
            {createWorkspace.submitLabel}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function TeamDialogView({ team }: { team: ViewModel['team'] }): ReactElement {
  return (
    <Dialog open={team.open} onOpenChange={team.onOpenChange}>
      <DialogContent data-testid="sync-team-dialog">
        <DialogHeader>
          <DialogTitle>{team.title}</DialogTitle>
          <DialogDescription>{team.description}</DialogDescription>
        </DialogHeader>
        <div className="dialog-form">
          {team.isOwner && (
            <>
              <p className="invite-help">{team.singleUseText}</p>
              <Label htmlFor="team-member-account">{team.emailLabel}</Label>
              <Select value={team.selectedUserId} onValueChange={team.onMemberUserChange}>
                <SelectTrigger data-testid="sync-team-member-account-select" id="team-member-account">
                  <SelectValue placeholder={team.emailPlaceholder} />
                </SelectTrigger>
                <SelectContent>
                  {team.memberOptions.map((member) => (
                    <SelectItem key={member.id} value={member.id}>
                      {member.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {team.membersLoading && <p className="invite-help">{team.loadingMembersText}</p>}
              {!team.membersLoading && team.memberOptions.length === 0 && <p className="invite-help">{team.noMembersText}</p>}
              <Label htmlFor="invite-role">{team.roleLabel}</Label>
              <Select value={team.role} onValueChange={team.onRoleChange}>
                <SelectTrigger data-testid="sync-team-invite-role-select" id="invite-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {team.roleOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                data-testid="sync-team-add-member-button"
                type="button"
                disabled={!team.selectedUserId || team.membersLoading}
                onClick={team.onAdd}
              >
                {team.addLabel}
              </Button>
            </>
          )}
          <form className="invite-accept-form" onSubmit={(event: FormEvent) => void team.onAccept(event)}>
            <Label htmlFor="invite-token">{team.acceptLabel}</Label>
            <Input
              data-testid="sync-team-invite-token-input"
              id="invite-token"
              value={team.token}
              onChange={(event) => team.onTokenChange(event.target.value)}
              placeholder={team.tokenPlaceholder}
            />
            <Button data-testid="sync-team-accept-invite-button" type="submit" variant="secondary" disabled={!team.canAccept}>
              {team.joinLabel}
            </Button>
          </form>
          {team.error && (
            <p className="dialog-error" role="status">
              {team.error}
            </p>
          )}
          {team.notice && (
            <p className="dialog-success" role="status">
              {team.notice}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
