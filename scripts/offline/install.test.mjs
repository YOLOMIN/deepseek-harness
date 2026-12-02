import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'

test('installer refuses existing releases and preserves external configuration', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-offline-install-'))
  try {
    const payload = join(root, 'payload'); mkdirSync(join(payload, 'runtime/bin'), { recursive: true }); mkdirSync(join(payload, 'config'))
    cpSync(process.execPath, join(payload, 'runtime/bin/node')); chmodSync(join(payload, 'runtime/bin/node'), 0o755)
    cpSync(resolve('deploy/offline/install.sh'), join(payload, 'install.sh'))
    writeFileSync(join(payload, 'manifest.json'), JSON.stringify({ version: 'test-v1' })); writeFileSync(join(payload, 'config/service.conf'), 'new')
    const sum = execFileSync('sha256sum', ['manifest.json'], { cwd: payload }); writeFileSync(join(payload, 'SHA256SUMS'), sum)
    const config = join(root, 'config'); mkdirSync(config); writeFileSync(join(config, 'service.conf'), 'existing')
    const args = [join(payload, 'install.sh'), join(root, 'installed'), config, join(root, 'data')]
    execFileSync('sh', args)
    assert.equal(readFileSync(join(config, 'service.conf'), 'utf8'), 'existing')
    assert.notEqual(spawnSync('sh', args).status, 0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('installer rejects placing a release beneath the extracted payload', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-offline-overlap-'))
  try {
    const script = join(root, 'install.sh'); cpSync(resolve('deploy/offline/install.sh'), script)
    const result = spawnSync('sh', [script, join(root, 'nested'), join(root, 'config'), join(root, 'data')], { encoding: 'utf8' })
    assert.match(result.stderr, /overlap/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
