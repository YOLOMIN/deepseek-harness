import { cp, lstat, mkdir, readlink, readdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export function sourceFileAllowed(file) {
  const path = file.replaceAll(String.fromCharCode(92), '/')
  const parts = path.split('/')
  if (isAbsolute(path) || parts.includes('..')) return false
  if (parts.some(part => ['build', 'lib', 'dist', 'node_modules', '.git', '.sessions', '.storages', 'coverage', '.cache', '.artifacts', '.dsh-build', '.dsh-report', 'dist-exe', '.worktrees', 'worktrees', 'tmp', '__pycache__'].includes(part))) return false
  if (parts.some(part => part === '.env' || part.startsWith('.env.') || /\.(?:pem|key|p12|tsbuildinfo)$/u.test(part) || /^id_(?:rsa|ed25519)$/u.test(part))) return false
  if (path === '.agents/state.json') return false
  return !['platform.patch.yml', 'gateway.patch.yml', 'aiops.patch.yml', 'aiops-headless.patch.yml'].includes(path)
}

export async function snapshotSource(source, destination, files) {
  await mkdir(destination, { recursive: true })
  for (const file of files) {
    if (!sourceFileAllowed(file)) continue
    const from = join(source, file)
    const metadata = await lstat(from).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
    if (metadata === undefined) continue
    if (metadata.isSymbolicLink()) {
      const target = await realpath(from)
      const local = relative(source, target)
      if (local.startsWith('..' + sep) || isAbsolute(local)) throw new Error(`Source symlink outside checkout: ${file}`)
    }
    await mkdir(dirname(join(destination, file)), { recursive: true })
    await cp(from, join(destination, file), { dereference: false, verbatimSymlinks: true })
  }
}

export async function assertInternalLinks(root) {
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink()) {
        const raw = await readlink(path)
        const target = await realpath(path)
        const local = relative(root, target)
        if (isAbsolute(raw) || local === '..' || local.startsWith('..' + sep) || isAbsolute(local)) throw new Error(`Runtime link outside release: ${path}`)
      } else if (entry.isDirectory()) await walk(path)
    }
  }
  await walk(resolve(root))
}
