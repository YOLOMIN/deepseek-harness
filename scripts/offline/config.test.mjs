import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateEnvironment } from '../../deploy/offline/tools/check-config.mjs'
const valid = { DSH_CONFIG_DIR: '/etc/dsh', DSH_HOME: '/var/lib/dsh', DSH_PLATFORM_ORIGIN: 'https://platform.example.test', DSH_CONSOLE_ORIGIN: 'https://dsh.example.test', DSH_PLATFORM_SERVICE_TOKEN: 'secret', DSH_GATEWAY_AUTH_TOKENS: 'gateway-secret', DEEPSEEK_API_KEY: 'secret', DSH_REGISTRY_ORIGIN: 'https://registry.example.test', DSH_RAG_ORIGIN: 'https://rag.example.test', DSH_RAG_AUTH_ORIGIN: 'https://auth.example.test', DSH_RAG_USERNAME: 'user', DSH_RAG_PASSWORD: 'secret' }
test('accepts a complete deployment environment without exposing secrets', () => {
  assert.deepEqual(validateEnvironment(valid), [])
})
test('reports missing credentials by name only', () => {
  const errors = validateEnvironment({ ...valid, DSH_PLATFORM_SERVICE_TOKEN: '' })
  assert.ok(errors.some(value => value.includes('DSH_PLATFORM_SERVICE_TOKEN')))
  assert.ok(errors.every(value => !value.includes('secret')))
})
test('rejects relative data directories, malformed origins and colliding ports', () => {
  const errors = validateEnvironment({ ...valid, DSH_HOME: 'data', DSH_PLATFORM_ORIGIN: 'https://user:secret@example.test/path', DSH_PORT: '3081', DSH_GATEWAY_PORT: '3081' })
  for (const key of ['DSH_HOME', 'DSH_PLATFORM_ORIGIN', 'DSH_GATEWAY_PORT']) assert.ok(errors.some(value => value.includes(key)))
  assert.ok(errors.every(value => !value.includes('secret')))
})
test('rejects invalid ports and overlapping configuration and state', () => {
  assert.ok(validateEnvironment({ ...valid, DSH_PORT: '1.5' }).some(value => value.includes('DSH_PORT')))
  assert.ok(validateEnvironment({ ...valid, DSH_HOME: '/etc/dsh/data' }).some(value => value.includes('overlap')))
})
