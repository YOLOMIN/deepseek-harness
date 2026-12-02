import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { assertInternalLinks } from './layout.mjs'
const archive = resolve(process.argv[2] ?? '')
if (!process.argv[2] || !existsSync(archive)) throw new Error('Usage: node scripts/offline/verify.mjs <archive.tar.gz>')
const destination = mkdtempSync(join(tmpdir(), 'dsh-offline-verify-'))
try {
  execFileSync('tar', ['-xzf', archive, '-C', destination])
  execFileSync('sha256sum', ['--quiet', '-c', 'SHA256SUMS'], { cwd: destination })
  await assertInternalLinks(destination)
  const manifest = JSON.parse(readFileSync(join(destination, 'manifest.json'), 'utf8'))
  const environment = { PATH: '/usr/bin:/bin', HOME: destination, LANG: 'C.UTF-8' }
  const version = execFileSync(join(destination, 'bin/dsh'), ['--version'], { env: environment, encoding: 'utf8', timeout: 120000 }).trim()
  if (version !== manifest.version) throw new Error(`Version mismatch: ${version} != ${manifest.version}`)
  execFileSync(process.execPath, [resolve('scripts/offline/smoke.mjs'), destination], { env: environment, stdio: 'inherit', timeout: 90000 })
  console.log(`Verified relocated offline runtime ${version} (${manifest.platform}-${manifest.arch}); business integration requires external configuration.`)
} finally { rmSync(destination, { recursive: true, force: true }) }
