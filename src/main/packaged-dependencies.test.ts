// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../..')
const manifest: { dependencies: Record<string, string> } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// Only "dependencies" are put in the installer. Vite bundles the renderer into out/, but main and preload load their packages at run time.
describe('packaged dependencies', () => {
  it('lists every package that main, preload, and shared code load', () => {
    const missing = ['src/main', 'src/preload', 'src/shared'].flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.endsWith('.d.ts'))
        .flatMap((file) => [
          ...readFileSync(join(root, folder, file), 'utf8').matchAll(
            /^(?:import(?! type)\b[^'"]*|export[^'"\n]* from |.*\bimport\()['"]([^'"]+)['"]/gm,
          ),
        ])
        .map((match) => match[1])
        .filter(
          (name) =>
            !name.startsWith('.') &&
            !name.startsWith('@/') &&
            !name.startsWith('node:') &&
            !builtinModules.includes(name) &&
            name !== 'electron',
        )
        .map((name) =>
          name
            .split('/')
            .slice(0, name.startsWith('@') ? 2 : 1)
            .join('/'),
        )
        .filter((name) => !(name in manifest.dependencies)),
    )
    expect(missing).toEqual([])
  })
})
