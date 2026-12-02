/** Assemble the installed closure without checkout links or source-only launchers. */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { restoreLegacyHoists } from '../executable-packaging.ts'
import { materializeStagedLinks, deduplicateStagedWorkspacePackages } from '../build-exe-for-python-sdk-staging.ts'
const staging = process.argv[2]
if (staging === undefined) throw new Error('stage: runtime destination required')
await restoreLegacyHoists(staging, resolve('deploy/runtime/node_modules'))
await materializeStagedLinks(staging)
await deduplicateStagedWorkspacePackages(staging, process.cwd())
const inventory: Array<{ name: string; version: string; license: unknown }> = []
async function scan(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const path = join(directory, entry.name)
    if (entry.name.startsWith('@')) { await scan(path); continue }
    const manifest = JSON.parse(await readFile(join(path, 'package.json'), 'utf8')) as { name: string; version: string; license?: unknown }
    inventory.push({ name: manifest.name, version: manifest.version, license: manifest.license ?? null })
  }
}
await scan(join(staging, 'node_modules'))
await writeFile(join(staging, 'dependencies.json'), JSON.stringify(inventory.sort((a, b) => a.name.localeCompare(b.name)), null, 2) + String.fromCharCode(10))
