// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addLauncher, installArgs, installFailure, npmArgs, windowsCommandLine } from './cli-install'

describe('npm commands', () => {
  it('installs restriflow globally, only from the RestriFlow registry', () => {
    expect(installArgs.slice(0, 5)).toEqual(['install', '-g', 'restriflow@latest', '--registry', 'https://registry.respati.web.id/'])
  })

  it('keeps the app Node.js install inside its own folder', () => {
    expect(npmArgs(['root', '-g'], { source: 'app', root: '/app/node' })).toEqual(['root', '-g', '--prefix', '/app/node'])
    expect(npmArgs(['root', '-g'], { source: 'system', root: '/usr' })).toEqual(['root', '-g'])
  })

  it('gives the command to run by hand when the global folder is not writable', () => {
    expect(installFailure(243, ['npm error code EACCES'], 'linux').message).toContain('sudo npm install -g restriflow@latest')
    expect(installFailure(1, ['npm error code E404'], 'linux').message).toContain('exit 1')
  })
})

describe('windowsCommandLine', () => {
  it('quotes the npm path under Program Files, so cmd.exe does not cut it at the space', () => {
    expect(windowsCommandLine('C:\\Program Files\\nodejs\\npm.cmd', ['root', '-g'])).toBe('"C:\\Program Files\\nodejs\\npm.cmd" root -g')
  })

  it('quotes cmd.exe special characters and refuses a double quote', () => {
    expect(windowsCommandLine('C:\\Tools\\a&b.cmd', ['x|y'])).toBe('"C:\\Tools\\a&b.cmd" "x|y"')
    expect(() => windowsCommandLine('npm.cmd', ['say "hi"'])).toThrow(/double quote/)
  })
})

describe.skipIf(process.platform === 'win32')('terminal launcher for the app Node.js', () => {
  let home = ''
  let binDir = ''
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'rf-home-'))
    // A space and a quote, as in "Application Support".
    binDir = join(home, "app's Node dir", 'bin')
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'restriflow'), '#!/bin/sh\necho "ran $1 with $(command -v restriflow)"\n')
    chmodSync(join(binDir, 'restriflow'), 0o755)
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const add = (shellPath: string, shell = '/bin/zsh') =>
    addLauncher({ binDir, home, shell, shellPath, platform: 'darwin', onLine: () => {} })

  it('runs the installed CLI with the app Node.js on PATH, and adds ~/.local/bin to PATH once', async () => {
    writeFileSync(join(home, '.zshrc'), 'alias ll=ls')
    await add('/usr/bin')
    await add('/usr/bin')
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe('alias ll=ls\nexport PATH="$HOME/.local/bin:$PATH"\n')
    expect(execFileSync(join(home, '.local', 'bin', 'restriflow'), ['update'], { encoding: 'utf8' }).trim()).toBe(
      `ran update with ${join(binDir, 'restriflow')}`,
    )
  })

  it('leaves the shell file alone when ~/.local/bin is already on PATH', async () => {
    await add(`/usr/bin:${join(home, '.local', 'bin')}`)
    expect(() => readFileSync(join(home, '.zshrc'))).toThrow()
  })

  it('never replaces a restriflow command that the app did not write', async () => {
    const launcher = join(home, '.local', 'bin', 'restriflow')
    mkdirSync(join(home, '.local', 'bin'), { recursive: true })
    writeFileSync(launcher, 'mine')
    await add('/usr/bin')
    expect(readFileSync(launcher, 'utf8')).toBe('mine')
  })
})
