import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { AI_CONNECT_TEST_IDS } from '@/features/ai-connect/constants/ai-connect-test-ids.constants'
import { AI_CONNECT_TEXT } from '@/features/ai-connect/constants/ai-connect-text.constants'
import type { useAiConnectViewModel } from '@/features/ai-connect/viewmodels/use-ai-connect.viewmodel'
import { AppDialog } from '@/shared/components/app-dialog'
import { Alert, AlertTitle, Badge, Button, ScrollArea } from '@/shared/ui'

export type AiConnectViewProps = ReturnType<typeof useAiConnectViewModel>

export function AiConnectView({
  open,
  onOpenChange,
  nodeDescription,
  cli,
  showNextSteps,
  errorMessage,
  hasLog,
  logText,
  logRef,
}: AiConnectViewProps): ReactElement {
  const { t } = useTranslation('ai-connect')

  return (
    <AppDialog
      testId={AI_CONNECT_TEST_IDS.dialog}
      open={open}
      onOpenChange={onOpenChange}
      className="ai-connect-dialog"
      title={t(AI_CONNECT_TEXT.dialog.title)}
      description={t(AI_CONNECT_TEXT.dialog.description)}
    >
      <div className="mt-1 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        <div className="min-w-0 px-4 py-3">
          <strong className="block text-sm font-semibold leading-5 text-foreground">{t(AI_CONNECT_TEXT.node.title)}</strong>
          <span className="mt-1 block text-xs leading-5 text-muted-foreground">{nodeDescription}</span>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0 flex-1">
            <strong className="block text-sm font-semibold leading-5 text-foreground">{t(AI_CONNECT_TEXT.cli.title)}</strong>
            <Badge variant={cli.statusVariant} shape="chip" className="mt-1 max-w-full whitespace-normal break-words">
              {cli.statusText}
            </Badge>
          </div>
          {cli.showInstall && (
            <Button size="sm" data-testid={AI_CONNECT_TEST_IDS.install} disabled={cli.installDisabled} onClick={cli.onInstall}>
              {cli.installLabel}
            </Button>
          )}
        </div>
      </div>
      {showNextSteps && (
        <Alert className="mt-3" data-testid={AI_CONNECT_TEST_IDS.nextSteps}>
          <span className="block whitespace-pre-line">{t(AI_CONNECT_TEXT.dialog.nextSteps)}</span>
        </Alert>
      )}
      {errorMessage && (
        <Alert variant="destructive" className="mt-2" data-testid={AI_CONNECT_TEST_IDS.error}>
          <AlertTitle className="whitespace-pre-wrap break-words">{errorMessage}</AlertTitle>
        </Alert>
      )}
      {hasLog && (
        <ScrollArea type="auto" className="mt-2 max-h-[180px] rounded-lg border border-border bg-chrome">
          <pre
            className="whitespace-pre-wrap break-words p-3 font-mono text-[11px] leading-5 text-secondary-foreground"
            ref={logRef}
            role="log"
            aria-label={t(AI_CONNECT_TEXT.dialog.logLabel)}
            data-testid={AI_CONNECT_TEST_IDS.log}
          >
            {logText}
          </pre>
        </ScrollArea>
      )}
    </AppDialog>
  )
}
