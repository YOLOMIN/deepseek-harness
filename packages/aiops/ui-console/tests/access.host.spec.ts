import { expect, it } from 'vitest'
import { publicConsolePage } from '../src/access.ts'

it('shows independent setup without assuming an integrated platform', () => {
  const page = publicConsolePage('http://fallback.test', [])
  expect(page).toContain('href="/platform-setup"')
  expect(page).toContain('尚未配置接入平台')
  expect(page).not.toContain('href="http://fallback.test/')
})

it('projects configured platform names and escapes public links', () => {
  const page = publicConsolePage('http://fallback.test', [
    { name: '<Platform>', loginUrl: 'https://platform.test/api/login' },
    { name: 'unsafe', loginUrl: 'javascript:alert(1)' },
  ])
  expect(page).toContain('href="https://platform.test/"')
  expect(page).toContain('&lt;Platform&gt;')
  expect(page).not.toContain('javascript:')
  expect(page).not.toContain('href="http://fallback.test/')
})

it('keeps login and public setup in separately labelled navigation groups', () => {
  const page = publicConsolePage('https://fallback.test', [
    { name: '调度平台', loginUrl: 'https://scheduler.test/login' },
    { name: '运维平台', loginUrl: 'https://operations.test/login' },
  ])
  expect(page).toContain('aria-label="对接平台登录"')
  expect(page).toContain('aria-label="接入与开发"')
  expect(page).toContain('href="https://scheduler.test/"')
  expect(page).toContain('href="https://operations.test/"')
  expect(page).not.toContain('href="/api-docs"')
  expect(page).toContain(':focus-visible')
  expect(page).not.toContain('<script')
  expect(page).not.toContain('fallback.test')
})
