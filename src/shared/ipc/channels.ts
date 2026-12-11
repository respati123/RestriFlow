// Every IPC channel name. The main process and the preload read names from here, so no channel is typed twice.
export const CHANNELS = {
  request: { send: 'request:send' },
  response: { listSaved: 'response:list-saved', readSaved: 'response:read-saved' },
  scripts: { run: 'scripts:run' },
  file: { select: 'file:select' },
  workspace: {
    load: 'workspace:load',
    save: 'workspace:save',
    list: 'workspace:list',
    remove: 'workspace:remove',
    externalChange: 'workspace:external-change',
    conflict: 'workspace:conflict',
  },
  commit: { save: 'commit:save', list: 'commit:list' },
  secret: { available: 'secret:available' },
  auth: { begin: 'auth:begin', session: 'auth:session', failed: 'auth:failed' },
  session: { load: 'session:load', save: 'session:save', clear: 'session:clear' },
  account: { setActive: 'account:set-active' },
  invite: { token: 'invite:token' },
  update: { status: 'update:status', download: 'update:download', latest: 'update:latest' },
  ai: {
    status: 'ai:status',
    install: 'ai:install',
    nodeProgress: 'ai:node-progress',
    log: 'ai:log',
  },
  menu: { connectAi: 'menu:connect-ai' },
} as const
