/// <reference types="vite/client" />

type ApiRequest = {
  method: string
  url: string
  headers: Array<{ name: string; value: string; enabled: boolean }>
  params?: Array<{ id: string; name: string; value: string; enabled: boolean; description?: string }>
  auth?:
    | { type: 'none' }
    | { type: 'bearer'; token: string }
    | { type: 'basic'; username: string; password: string }
    | { type: 'api-key'; name: string; value: string; location: 'header' | 'query' }
  body?: string
  bodyMode?: 'form-data' | 'urlencoded' | 'graphql' | 'json' | 'xml' | 'yaml' | 'edn' | 'text' | 'other' | 'file' | 'none'
  bodyFields?: Array<{
    id: string
    name: string
    value: string
    enabled: boolean
    type: 'text' | 'file'
    filePath?: string
    fileName?: string
  }>
  bodyVariables?: string
  bodyMimeType?: string
  bodyPath?: string
  bodyFileName?: string
  // Save this response under the workspace and request, so other requests can reference it.
  savedResponse?: { workspaceId: string; requestId: string; environmentId: string | null }
}

type ApiResponse = {
  status: number
  statusText: string
  duration: number
  headers: Record<string, string>
  cookies?: string[]
  body: string
}

type LocalWorkspace = {
  id: string
  cloudId: string | null
  name: string
  tree: import('./shared/models/api-node.model').ApiNode[]
  baseTree: import('./shared/models/api-node.model').ApiNode[]
  variables?: import('./lib/workspace-variables').WorkspaceVariables
  baseVariables?: import('./lib/workspace-variables').WorkspaceVariables
  activeEnvironmentId?: string | null
  baseCommitId: string | null
  localHeadId: string | null
  role?: 'owner' | 'editor' | 'viewer' | null
  // The account that owns this copy on this device. Missing on copies saved before accounts existed.
  accountId?: string | null
  // Set once the cloud syncs this workspace by branch. branchId is the branch the working copy follows.
  usesBranches?: boolean
  branchId?: string | null
  // Branches this device has. A branch fetched from the cloud is kept here even before it has a commit.
  localBranchIds?: string[]
}

type LocalCommit = {
  id: string
  parentIds: string[]
  message: string
  tree: import('./shared/models/api-node.model').ApiNode[]
  variables?: import('./lib/workspace-variables').WorkspaceVariables
  createdAt: string
  pushed: boolean
  branchId?: string | null
}

type CliStatus = {
  node: { installed: boolean; version?: string; source?: 'app' | 'system' }
  cli: { installed: boolean; version?: string }
}
type NodeInstallProgress = { stage: 'checking' | 'downloading' | 'verifying' | 'extracting' | 'done'; percent?: number }

interface Window {
  apiDesktop: {
    sendRequest(request: ApiRequest): Promise<ApiResponse>
    runScript(input: import('@/shared/ipc/script-contract').ScriptRunInput): Promise<unknown>
    listSavedResponses(workspaceId: string, environmentId: string | null): Promise<unknown>
    readSavedResponse(workspaceId: string, environmentId: string | null, requestId: string): Promise<unknown>
    selectFile(): Promise<{ path: string; name: string } | null>
    loadWorkspace(legacyTree: unknown[]): Promise<LocalWorkspace>
    saveWorkspace(workspace: LocalWorkspace, options?: { overwrite: boolean }): Promise<boolean>
    removeWorkspace(workspaceId: string): Promise<boolean>
    listWorkspaces(): Promise<LocalWorkspace[]>
    onExternalWorkspaceChange(handler: () => void): () => void
    onWorkspaceConflict(handler: (workspaceId: string) => void): () => void
    secureStorageAvailable(): Promise<boolean>
    saveCommit(workspaceId: string, commit: LocalCommit): Promise<void>
    listCommits(workspaceId: string): Promise<LocalCommit[]>
    loadSession(): Promise<string | null>
    saveSession(token: string): Promise<boolean>
    clearSession(): Promise<void>
    setActiveAccount(userId: string | null): Promise<void>
    onInviteToken(handler: (token: string) => void): () => void
    beginBrowserSignIn(cloudUrl: string): Promise<void>
    downloadUpdate(version: string): Promise<void>
    aiStatus(): Promise<CliStatus>
    installCli(): Promise<void>
    onNodeProgress(handler: (progress: NodeInstallProgress) => void): () => void
    onAiLog(handler: (line: string) => void): () => void
    onConnectAiMenu(handler: () => void): () => void
    onUpdateStatus(
      handler: (
        status:
          | { state: 'available'; version: string }
          | { state: 'downloading'; version: string; percent: number }
          | { state: 'downloaded'; version: string }
          | { state: 'error'; version: string; message: string },
      ) => void,
    ): () => void
    onAuthSession(handler: (token: string) => void): () => void
    onAuthFailed(handler: (reason: string) => void): () => void
  }
}
