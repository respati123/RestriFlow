import { execFile, spawn } from 'node:child_process'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { installNodeRuntime, type NodeInstallProgress, type NodeRuntimePaths, readNodeRuntime, readShellPath } from './node-runtime'

// Installs the RestriFlow command line (npm package "restriflow") for the user, with a Node.js download first when there is none.
// The registry and the package are fixed here: the renderer cannot choose what gets installed.

export const registryUrl = 'https://registry.respati.web.id/'
const cliPackage = 'restriflow@latest'

export type CliStatus = {
  node: { installed: boolean; version?: string; source?: 'app' | 'system' }
  cli: { installed: boolean; version?: string }
}

export type LogLine = (line: string) => void

// The Node.js in the app folder installs into its own folder, whatever prefix the user's npm settings name.
export function npmArgs(args: string[], runtime: Pick<NodeRuntimePaths, 'root'> & { source: 'app' | 'system' }): string[] {
  return runtime.source === 'app' ? [...args, '--prefix', runtime.root] : args
}

export const installArgs = ['install', '-g', cliPackage, '--registry', registryUrl, '--prefer-online', '--no-audit', '--no-fund']

// On Windows, npm is a .cmd file, so it runs through cmd.exe. Node joins the file and the arguments with spaces
// and does not quote them, so a path such as C:\Program Files\nodejs\npm.cmd is cut at its first space.
// This builds the command line with each part quoted. A double quote in a part is refused, because cmd.exe cannot carry it safely.
export function windowsCommandLine(file: string, args: string[]): string {
  return [file, ...args]
    .map((part) => {
      if (part.includes('"')) throw new Error(`A command part cannot contain a double quote: ${part}`)
      return /[\s&()^|<>]/.test(part) ? `"${part}"` : part
    })
    .join(' ')
}

function runCommand(file: string, args: string[], binDir: string, onLine: LogLine): Promise<number> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}` }
    const stdio: ['ignore', 'pipe', 'pipe'] = ['ignore', 'pipe', 'pipe']
    const child =
      process.platform === 'win32' ? spawn(windowsCommandLine(file, args), { env, shell: true, stdio }) : spawn(file, args, { env, stdio })
    const forward = (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) if (line.trim()) onLine(line)
    }
    child.stdout.on('data', forward)
    child.stderr.on('data', forward)
    child.on('error', reject)
    child.on('close', (code) => resolve(code ?? 1))
  })
}

async function installedCliVersion(runtime: NodeRuntimePaths & { source: 'app' | 'system' }): Promise<string | null> {
  const lines: string[] = []
  const code = await runCommand(runtime.npm, npmArgs(['root', '-g'], runtime), runtime.binDir, (line) => lines.push(line)).catch(() => 1)
  const root = lines.at(-1)
  if (code !== 0 || !root) return null
  try {
    const manifest: unknown = JSON.parse(await readFile(join(root, 'restriflow', 'package.json'), 'utf8'))
    if (typeof manifest !== 'object' || manifest === null || !('version' in manifest)) return null
    return typeof manifest.version === 'string' ? manifest.version : null
  } catch {
    return null
  }
}

export async function getCliStatus(userDataDir: string): Promise<CliStatus> {
  const runtime = await readNodeRuntime(join(userDataDir, 'runtime'))
  if (!runtime.installed) return { node: { installed: false }, cli: { installed: false } }
  const version = await installedCliVersion(runtime)
  return {
    node: { installed: true, version: runtime.version, source: runtime.source },
    cli: version ? { installed: true, version } : { installed: false },
  }
}

const launcherMarker = '# Written by the RestriFlow desktop app.'
const pathLine = 'export PATH="$HOME/.local/bin:$PATH"'
const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

// The Node.js in the app folder is not on PATH. The launcher puts it there for this command only, so "restriflow update" finds npm.
export function launcherScript(binDir: string): string {
  return `#!/bin/sh\n${launcherMarker}\nPATH=${shellQuote(binDir)}:"$PATH" exec ${shellQuote(join(binDir, 'restriflow'))} "$@"\n`
}

export async function addLauncher(options: {
  binDir: string
  home: string
  shell: string
  shellPath: string
  platform: NodeJS.Platform
  onLine: LogLine
}): Promise<void> {
  const folder = join(options.home, '.local', 'bin')
  const launcher = join(folder, 'restriflow')
  const existing = await readFile(launcher, 'utf8').catch(() => null)
  if (existing !== null && !existing.includes(launcherMarker)) {
    options.onLine(`Left ${launcher} as it is, because the app did not write it.`)
    return
  }
  await mkdir(folder, { recursive: true })
  await writeFile(launcher, launcherScript(options.binDir))
  await chmod(launcher, 0o755)
  options.onLine(`Wrote ${launcher}`)
  if (options.shellPath.split(':').includes(folder)) return

  const rcName = options.shell.endsWith('zsh')
    ? '.zshrc'
    : options.shell.endsWith('bash')
      ? options.platform === 'darwin'
        ? '.bash_profile'
        : '.bashrc'
      : null
  if (!rcName) {
    options.onLine(`Add ${folder} to your PATH to use the restriflow command in a terminal.`)
    return
  }
  const rc = join(options.home, rcName)
  const content = await readFile(rc, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  if (!content.includes(pathLine)) await writeFile(rc, `${content}${content && !content.endsWith('\n') ? '\n' : ''}${pathLine}\n`)
  options.onLine(`Added ${folder} to PATH in ${rc}. Open a new terminal to use it.`)
}

// Appends to the user's own Path and keeps entries such as %USERPROFILE% unexpanded.
// Setting a variable that does not exist afterwards tells Windows that the environment changed.
const windowsPathScript = [
  '$dir = $env:RESTRIFLOW_NODE_DIR',
  "$path = (Get-Item 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
  "if (($path -split ';') -notcontains $dir) {",
  "  Set-ItemProperty 'HKCU:\\Environment' -Name Path -Type ExpandString -Value (($path.TrimEnd(';') + ';' + $dir).TrimStart(';'))",
  "  [Environment]::SetEnvironmentVariable('RESTRIFLOW_PATH_REFRESH', $null, 'User')",
  '}',
].join('\n')

function addToWindowsPath(dir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', windowsPathScript],
      { env: { ...process.env, RESTRIFLOW_NODE_DIR: dir }, timeout: 30_000 },
      (error) => (error ? reject(error) : resolve()),
    )
  })
}

export function installFailure(code: number, output: string[], platform: NodeJS.Platform): Error {
  if (platform !== 'win32' && output.some((line) => line.includes('EACCES'))) {
    return new Error(
      `No permission to install for all users. Run this in a terminal:\nsudo npm install -g ${cliPackage} --registry ${registryUrl}`,
    )
  }
  return new Error(`npm install failed (exit ${code}). See the log below.`)
}

export async function installRestriflowCli(
  userDataDir: string,
  onLine: LogLine,
  onProgress: (progress: NodeInstallProgress) => void,
): Promise<void> {
  const runtimeDir = join(userDataDir, 'runtime')
  let runtime = await readNodeRuntime(runtimeDir)
  if (!runtime.installed) {
    onLine(`Node.js was not found. Downloading it for ${process.platform} ${process.arch}…`)
    runtime = await installNodeRuntime(runtimeDir, onProgress)
    if (!runtime.installed) throw new Error('Node.js was downloaded but does not run on this computer.')
  }

  onLine(`Installing ${cliPackage} with Node.js ${runtime.version}…`)
  const output: string[] = []
  const code = await runCommand(runtime.npm, npmArgs(installArgs, runtime), runtime.binDir, (line) => {
    output.push(line)
    onLine(line)
  })
  if (code !== 0) throw installFailure(code, output, process.platform)

  if (runtime.source === 'app') {
    if (process.platform === 'win32') {
      await addToWindowsPath(runtime.binDir)
      onLine('Added restriflow to your PATH. Open a new terminal to use it.')
    } else {
      await addLauncher({
        binDir: runtime.binDir,
        home: homedir(),
        shell: process.env.SHELL ?? '',
        shellPath: await readShellPath(),
        platform: process.platform,
        onLine,
      })
    }
  }
  onLine('RestriFlow CLI is installed.')
}
