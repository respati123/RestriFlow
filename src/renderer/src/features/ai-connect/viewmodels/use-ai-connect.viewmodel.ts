import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AI_CONNECT_TEXT } from '@/features/ai-connect/constants/ai-connect-text.constants'
import { aiConnectService } from '@/features/ai-connect/services/ai-connect.service'

export const aiConnectKeys = {
  all: ['ai-connect'] as const,
  status: () => [...aiConnectKeys.all, 'status'] as const,
}

const LOG_LIMIT = 200

// Owns the RestriFlow CLI dialog: its open state, the status query, the install action, and the live setup log.
// The main process menu can open it too.
export function useAiConnectViewModel() {
  const { t } = useTranslation('ai-connect')
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const [nodeProgress, setNodeProgress] = useState<number | null>(null)
  const logRef = useRef<HTMLPreElement>(null)

  const statusQuery = useQuery({
    queryKey: aiConnectKeys.status(),
    queryFn: aiConnectService.getStatus,
    enabled: open,
    staleTime: 0,
  })

  const install = useMutation({
    mutationFn: aiConnectService.install,
    onSettled: async () => {
      setNodeProgress(null)
      await queryClient.invalidateQueries({ queryKey: aiConnectKeys.status() })
    },
  })
  const busy = install.isPending

  function openDialog() {
    install.reset()
    setOpen(true)
  }

  const handleMenuOpen = useEffectEvent(openDialog)
  useEffect(() => aiConnectService.onMenuOpen(() => handleMenuOpen()), [])

  useEffect(() => {
    if (!open) return
    const offLog = aiConnectService.onLog((line) => setLog((current) => [...current.slice(-(LOG_LIMIT - 1)), line]))
    const offNode = aiConnectService.onNodeProgress((progress) =>
      setNodeProgress(progress.stage === 'downloading' ? (progress.percent ?? 0) : null),
    )
    return () => {
      offLog()
      offNode()
    }
  }, [open])

  useEffect(() => {
    if (log.length) logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [log])

  const status = statusQuery.data
  const nodeReady = Boolean(status?.node.installed)
  const cliReady = Boolean(status?.cli.installed)

  function describeNode(): string {
    if (!status) return t(AI_CONNECT_TEXT.node.checking)
    if (!nodeReady) return t(AI_CONNECT_TEXT.node.needed)
    const source = status.node.source === 'system' ? AI_CONNECT_TEXT.node.sourceSystem : AI_CONNECT_TEXT.node.sourceApp
    return t(AI_CONNECT_TEXT.node.installed, { version: status.node.version, source: t(source) })
  }

  function installLabel(): string {
    if (!busy) return t(AI_CONNECT_TEXT.cli.install)
    return nodeProgress !== null ? t(AI_CONNECT_TEXT.node.downloading, { percent: nodeProgress }) : t(AI_CONNECT_TEXT.cli.installing)
  }

  const failure = install.error ?? statusQuery.error

  return {
    open,
    onOpenChange: (next: boolean) => {
      if (busy) return
      if (next) openDialog()
      else setOpen(false)
    },
    nodeDescription: describeNode(),
    cli: {
      statusText: !status
        ? t(AI_CONNECT_TEXT.node.checking)
        : cliReady
          ? t(AI_CONNECT_TEXT.cli.installed, { version: status.cli.version })
          : t(AI_CONNECT_TEXT.cli.notInstalled),
      statusVariant: cliReady ? ('success' as const) : ('secondary' as const),
      showInstall: Boolean(status) && !cliReady,
      installLabel: installLabel(),
      installDisabled: busy,
      onInstall: () => install.mutate(),
    },
    showNextSteps: cliReady,
    errorMessage: failure ? failure.message || t(AI_CONNECT_TEXT.dialog.errorFallback) : null,
    hasLog: log.length > 0,
    logText: log.join('\n'),
    logRef,
  }
}
