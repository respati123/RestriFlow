import {
  type CliStatus,
  cliStatusSchema,
  type NodeInstallProgress,
  nodeInstallProgressSchema,
} from '@/features/ai-connect/models/ai-connect.model'

// The only place the renderer talks to the main process about the RestriFlow CLI.
export const aiConnectService = {
  getStatus: async (): Promise<CliStatus> => cliStatusSchema.parse(await window.apiDesktop.aiStatus()),

  install: (): Promise<void> => window.apiDesktop.installCli(),

  onLog: (handler: (line: string) => void): (() => void) => window.apiDesktop.onAiLog(handler),

  onNodeProgress: (handler: (progress: NodeInstallProgress) => void): (() => void) =>
    window.apiDesktop.onNodeProgress((progress) => {
      const parsed = nodeInstallProgressSchema.safeParse(progress)
      if (parsed.success) handler(parsed.data)
    }),

  onMenuOpen: (handler: () => void): (() => void) => window.apiDesktop.onConnectAiMenu(handler),
}
