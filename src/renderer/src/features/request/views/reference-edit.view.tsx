import { useTranslation } from 'react-i18next'
import { REFERENCE_EDIT_TEXT } from '@/features/request/constants/reference-edit-text.constants'
import { REQUEST_TEST_IDS } from '@/features/request/constants/request-test-ids.constants'
import type { ReferenceEditViewProps } from '@/features/request/viewmodels/use-reference-edit.viewmodel'
import { AppDialog } from '@/shared/components/app-dialog'
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui'

const ids = REQUEST_TEST_IDS.referenceEdit

// The dialog that writes a reference: pick what it reads, see its value now, then insert the text.
export function ReferenceEditView(props: ReferenceEditViewProps) {
  const { t } = useTranslation('request')
  return (
    <AppDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      className="variable-quick-dialog"
      testId={ids.dialog}
      eyebrow={<span className="variable-editor-eyebrow">{t(REFERENCE_EDIT_TEXT.dialog.eyebrow)}</span>}
      title={t(REFERENCE_EDIT_TEXT.dialog.title)}
      description={t(REFERENCE_EDIT_TEXT.dialog.description)}
    >
      <form
        className="variable-quick-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (props.saveMode) props.onSaveVariable()
          else props.onInsert()
        }}
      >
        <div className="variable-quick-label">
          <Label htmlFor="reference-edit-source">{t(REFERENCE_EDIT_TEXT.fields.source)}</Label>
          <Select value={props.source} onValueChange={(value) => props.onSourceChange(value === 'request' ? 'request' : 'response')}>
            <SelectTrigger id="reference-edit-source" data-testid={ids.source}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {props.sourceOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {props.showRequest && (
          <div className="variable-quick-label">
            <Label htmlFor="reference-edit-request">{t(REFERENCE_EDIT_TEXT.fields.request)}</Label>
            <Select value={props.requestId} onValueChange={props.onRequestChange}>
              <SelectTrigger id="reference-edit-request" data-testid={ids.request}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {props.requestOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="variable-quick-label">
          <Label htmlFor="reference-edit-attribute">{t(REFERENCE_EDIT_TEXT.fields.attribute)}</Label>
          <Select value={props.attribute} onValueChange={props.onAttributeChange}>
            <SelectTrigger id="reference-edit-attribute" data-testid={ids.attribute}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {props.attributeOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {props.keyLabel && (
          <div className="variable-quick-label">
            <Label htmlFor="reference-edit-key">{props.keyLabel}</Label>
            <Input
              id="reference-edit-key"
              data-testid={ids.key}
              autoComplete="off"
              spellCheck={false}
              value={props.keyPath}
              onChange={(event) => props.onKeyChange(event.target.value)}
            />
            {props.pathSuggestions.length > 0 && (
              <fieldset className="m-0 flex min-w-0 flex-wrap gap-1 border-0 p-0" aria-label={t(REFERENCE_EDIT_TEXT.fields.suggestions)}>
                {props.pathSuggestions.map((item) => (
                  <Button
                    key={item.path}
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid={ids.suggestion}
                    onClick={() => props.onKeyChange(item.path)}
                  >
                    {item.label}
                  </Button>
                ))}
              </fieldset>
            )}
          </div>
        )}

        <div className="variable-quick-label">
          <Label htmlFor="reference-edit-trigger">{t(REFERENCE_EDIT_TEXT.fields.trigger)}</Label>
          <Select
            value={props.triggerKind}
            onValueChange={(value) =>
              props.onTriggerChange(value === 'expired' ? 'expired' : value === 'noHistory' ? 'noHistory' : 'never')
            }
          >
            <SelectTrigger id="reference-edit-trigger" data-testid={ids.trigger}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {props.triggerOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {props.showMaxAge && (
          <div className="variable-quick-label">
            <Label htmlFor="reference-edit-max-age">{t(REFERENCE_EDIT_TEXT.fields.maxAge)}</Label>
            <Input
              id="reference-edit-max-age"
              data-testid={ids.maxAge}
              type="number"
              min={1}
              max={86400}
              value={props.maxAge}
              onChange={(event) => props.onMaxAgeChange(event.target.value)}
            />
            <p className="variable-create-note">{t(REFERENCE_EDIT_TEXT.fields.maxAgeHelp)}</p>
          </div>
        )}

        <div className="variable-quick-reference">
          <span>{t(REFERENCE_EDIT_TEXT.fields.reference)}</span>
          <code>{props.referenceText || t(REFERENCE_EDIT_TEXT.fields.empty)}</code>
        </div>

        <div className="variable-quick-preview">
          <span>{t(REFERENCE_EDIT_TEXT.fields.preview)}</span>
          <code data-testid={ids.preview}>{props.previewText || t(REFERENCE_EDIT_TEXT.fields.empty)}</code>
          {props.previewText && (
            <Button type="button" variant="ghost" size="sm" data-testid={ids.reveal} onClick={props.onToggleReveal}>
              {props.previewRevealed ? t(REFERENCE_EDIT_TEXT.fields.hide) : t(REFERENCE_EDIT_TEXT.fields.reveal)}
            </Button>
          )}
        </div>

        {props.saveMode && (
          <>
            <div className="variable-quick-label">
              <Label htmlFor="reference-edit-variable-name">{t(REFERENCE_EDIT_TEXT.variable.name)}</Label>
              <Input
                id="reference-edit-variable-name"
                data-testid={ids.variableName}
                autoComplete="off"
                spellCheck={false}
                value={props.variableName}
                onChange={(event) => props.onVariableNameChange(event.target.value)}
              />
              {props.nameErrorText && (
                <p role="alert" className="text-sm text-destructive">
                  {props.nameErrorText}
                </p>
              )}
            </div>
            <div className="variable-quick-label">
              <Label htmlFor="reference-edit-variable-scope">{t(REFERENCE_EDIT_TEXT.variable.scope)}</Label>
              <Select value={props.variableScope} onValueChange={props.onVariableScopeChange}>
                <SelectTrigger id="reference-edit-variable-scope" data-testid={ids.variableScope}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {props.variableScopeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        )}

        {props.errorText && (
          <p role="alert" className="text-sm text-destructive">
            {props.errorText}
          </p>
        )}

        <div className="variable-quick-actions">
          {props.sendFirstLabel && (
            <Button type="button" variant="secondary" data-testid={ids.sendFirst} onClick={props.onSendFirst}>
              {props.sendFirstLabel}
            </Button>
          )}
          <Button type="button" variant="secondary" data-testid={ids.cancel} onClick={props.onClose}>
            {t(REFERENCE_EDIT_TEXT.actions.cancel)}
          </Button>
          {props.saveMode ? (
            <Button type="submit" data-testid={ids.saveVariable} disabled={!props.canSave}>
              {t(REFERENCE_EDIT_TEXT.variable.save)}
            </Button>
          ) : (
            <Button type="submit" data-testid={ids.insert} disabled={!props.canInsert}>
              {t(REFERENCE_EDIT_TEXT.actions.insert)}
            </Button>
          )}
        </div>
      </form>
    </AppDialog>
  )
}
