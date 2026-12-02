import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sourceFileAllowed, snapshotSource, assertInternalLinks } from './layout.mjs'

test('source selection excludes credentials, deployment overlays and generated dependencies', () => {
  for (const p of ['.env', '.env.local', 'foo/.env.production', 'build/workspace/package.json', 'packages/gateway/lib/index.js', 'node_modules/a/index.js', 'platform.patch.yml', 'gateway.patch.yml', 'aiops.patch.yml', '.git/config', 'foo/private.pem', 'foo/id_rsa', 'x.tsbuildinfo', '.agents/state.json', 'tmp/capture.png', 'worktrees/a/package.json']) assert.equal(sourceFileAllowed(p), false, p)
  for (const p of ['packages/gateway/src/index.ts', 'deploy/offline/config/gateway.patch.yml', 'pnpm-lock.yaml', 'deploy/runtime/package.json']) assert.equal(sourceFileAllowed(p), true, p)
})
test('snapshot copies selected source without carrying external symlinks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-offline-source-'))
  try {
    mkdirSync(join(root, 'src')); writeFileSync(join(root, 'src/a.ts'), 'source'); writeFileSync(join(root, '.env'), 'private')
    await snapshotSource(root, join(root, 'build/workspace'), ['src/a.ts', '.env'])
    assert.equal(readFileSync(join(root, 'build/workspace/src/a.ts'), 'utf8'), 'source')
    symlinkSync('/etc', join(root, 'build/workspace/external'))
    await assert.rejects(assertInternalLinks(join(root, 'build/workspace')), /outside/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('offline launcher and preflight use the shipped Gateway configuration and package', () => {
  const template = new URL('../../deploy/offline/config/gateway.patch.yml', import.meta.url)
  assert.match(readFileSync(template, 'utf8'), /@deepseek-ai\/dsh-gateway/)
  for (const file of ['../../deploy/offline/bin/dsh', '../../deploy/offline/tools/check-config.mjs']) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.match(text, /gateway\.patch\.yml/)
    assert.doesNotMatch(text, /platform\.patch\.yml/)
  }
})
