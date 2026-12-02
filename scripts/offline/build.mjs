import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { snapshotSource, assertInternalLinks } from './layout.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { values } = parseArgs({ options: { 'reuse-workspace': { type: 'boolean', default: false } } })
if (process.platform !== 'linux') throw new Error('Offline delivery currently supports Linux build hosts only')
const build = join(root, 'build')
const workspace = join(build, 'workspace')
const staging = join(build, 'staging')
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const environment = { ...process.env, DSH_CLIENT_COMMIT_HASH: sourceRevision, PATH: `${dirname(process.execPath)}:${process.env.PATH}`, DSH_GATE_CONCURRENCY: '1', NODE_OPTIONS: '--max-old-space-size=4096' }
delete environment.NODE_PATH
function run(command, args, cwd = workspace) {
  console.log(`delivery: ${command} ${args.join(' ')}`)
  execFileSync(command, args, { cwd, env: environment, stdio: 'inherit' })
}
function pnpm(args) { run(join(dirname(process.execPath), 'corepack'), ['pnpm', ...args]) }
await mkdir(build, { recursive: true })
if (!values['reuse-workspace']) {
  if (existsSync(workspace)) throw new Error('build/workspace already exists; use --reuse-workspace after reviewing it, or move it aside')
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString().split('\0').filter(Boolean)
  await snapshotSource(root, workspace, [...new Set(files)])
} else if (!existsSync(join(workspace, 'deploy/runtime/package.json'))) throw new Error('No valid build/workspace to reuse')
pnpm(['install', '--offline', '--frozen-lockfile', '--ignore-scripts'])
pnpm(['exec', 'tsx', 'scripts/generate-typert.ts'])
pnpm(['run', 'build'])
pnpm(['run', 'delivery:test'])
await rm(staging, { recursive: true, force: true })
await mkdir(staging, { recursive: true })
const app = join(staging, 'app')
pnpm(['--filter', 'dsh-offline-runtime-closure', 'deploy', '--legacy', '--prod', '--offline', '--config.allow-unused-patches=true', '--config.node-linker=hoisted', '--config.auto-install-peers=false', '--config.link-workspace-packages=true', '--config.hoist-workspace-packages=false', app])
run(process.execPath, ['--import', 'tsx/esm', join(workspace, 'scripts/offline/stage.ts'), app])
await mkdir(join(staging, 'runtime/bin'), { recursive: true })
await copyFile(process.execPath, join(staging, 'runtime/bin/node'))
await chmod(join(staging, 'runtime/bin/node'), 0o755)
const license = resolve(dirname(process.execPath), '../LICENSE')
if (!existsSync(license)) throw new Error(`Node license missing: ${license}`)
await copyFile(license, join(staging, 'runtime/LICENSE'))
await cp(join(workspace, 'deploy/offline'), staging, { recursive: true })
await chmod(join(staging, 'bin/dsh'), 0o755)
await chmod(join(staging, 'bin/check-config'), 0o755)
await chmod(join(staging, 'install.sh'), 0o755)
const cli = JSON.parse(await readFile(join(workspace, 'apps/cli/package.json'), 'utf8'))
const manifest = { format: 1, version: cli.version, platform: process.platform, arch: process.arch, node: process.version, glibc: process.report.getReport().header.glibcVersionRuntime ?? null, sourceRevision, workingTreeChanges: execFileSync('git', ['status', '--porcelain'], { cwd: root }).toString().trim() !== '', builtAt: new Date().toISOString() }
await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
await assertInternalLinks(staging)
run(process.execPath, [join(root, 'scripts/offline/smoke.mjs'), staging], root)
const sums = []
async function hashFiles(directory, prefix = '') {
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix + entry.name
    if (entry.isDirectory()) await hashFiles(join(directory, entry.name), name + '/')
    else if (entry.isFile()) sums.push(`${createHash('sha256').update(await readFile(join(directory, entry.name))).digest('hex')}  ${name}`)
  }
}
await hashFiles(staging)
await writeFile(join(staging, 'SHA256SUMS'), sums.join('\n') + '\n')
const deliverables = join(build, 'deliverables')
await mkdir(deliverables, { recursive: true })
const name = `dsh-${cli.version}-linux-${process.arch}.tar.gz`
run('tar', ['-czf', join(deliverables, name), '-C', staging, '.'])
const checksum = createHash('sha256').update(await readFile(join(deliverables, name))).digest('hex')
await writeFile(join(deliverables, name + '.sha256'), `${checksum}  ${name}\n`)
await writeFile(join(deliverables, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
run(process.execPath, [join(root, 'scripts/offline/verify.mjs'), join(deliverables, name)], root)
console.log(`delivery: shared runtime ${staging}\ndelivery: archive ${join(deliverables, name)}`)
