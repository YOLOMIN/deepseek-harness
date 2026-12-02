/** Independent owner setup reuses the settings platform editor and validation. */
import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { OperationsPlatformSection } from '../../../packages/client/ui-settings-account/src/client/OperationsPlatformSection.js'
import { operationsPlatformsFromJson, type OperationsPlatformsConfig } from '../../../packages/client/ui-settings-account/src/operations-platform.js'
import { zh, type AccountKey } from '../../../packages/client/ui-settings-account/src/client/locales.js'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OperationsPlatformsFormValue } from '../../../packages/client/ui-settings-account/src/operations-platform.js'
import '../../../packages/client/ui-theme/src/styles/base.css'
import '../../../packages/client/ui-theme/src/styles/design-platform.css'
import './platform-setup.css'

type Configuration = OperationsPlatformsFormValue & { revision: number }

function translate(key: AccountKey): string { return zh[key] }

function PlatformSetup() {
  const [configuration, setConfiguration] = useState<Configuration>()
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(function loadOwnerConfiguration() {
    const controller = new AbortController()
    async function load(): Promise<void> {
      try {
        const response = await fetch('/platform-setup/config', { signal: controller.signal })
        if (response.status === 401) { return }
        if (!response.ok) { throw new Error('无法读取平台配置，请刷新重试。') }
        setConfiguration(await response.json() as Configuration)
      } catch (error) {
        if (!controller.signal.aborted) { setStatus(error instanceof Error ? error.message : '配置读取失败') }
      }
    }
    void load()
    return function cancelLoad() { controller.abort() }
  }, [])

  async function authenticate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setBusy(true)
    setStatus('')
    try {
      const response = await fetch('/platform-setup/auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
      })
      setToken('')
      if (!response.ok) { throw new Error('管理员认证失败，请核对当前 DSH 启动令牌。') }
      const config = await fetch('/platform-setup/config')
      if (!config.ok) { throw new Error('认证已完成，但配置读取失败，请刷新重试。') }
      setConfiguration(await config.json() as Configuration)
      setStatus('已通过部署管理员认证。')
    } catch (error) { setStatus(error instanceof Error ? error.message : '认证失败') }
    finally { setBusy(false) }
  }

  async function savePlatforms(value: OperationsPlatformsConfig): Promise<boolean> {
    if (configuration === undefined) { return false }
    const checked = operationsPlatformsFromJson(JSON.stringify(value.operationsPlatforms), value.defaultPlatformId)
    const response = await fetch('/platform-setup/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: configuration.revision,
        operationsPlatformsJson: JSON.stringify(checked.operationsPlatforms), defaultPlatformId: checked.defaultPlatformId }),
    })
    if (response.status === 401) { setConfiguration(undefined); setStatus('认证已失效，请重新认证。'); return false }
    if (!response.ok) {
      const result = await response.json() as { message?: string }
      setStatus(result.message ?? '保存失败，请刷新配置后重试。')
      return false
    }
    const refreshed = await fetch('/platform-setup/config')
    if (!refreshed.ok) { throw new Error('配置已保存，但重新读取失败，请刷新。') }
    setConfiguration(await refreshed.json() as Configuration)
    setStatus('已保存平台配置。')
    return true
  }

  function usePlatforms<T>(select: (snapshot: ConfigFormSnapshot<OperationsPlatformsFormValue>) => T): T {
    return select({ status: configuration === undefined ? 'loading' : 'ready', value: configuration,
      base: undefined, user: undefined, revision: configuration?.revision, writable: configuration !== undefined })
  }

  return <main className="setup-page">
    <header><a href="/" target="_top">DSH</a><nav aria-label="公共导航"><a href="/" target="_top">返回首页</a><a href="/api-docs" target="_top">对外 API 说明</a></nav></header>
    <section className="setup-content">
      <h1>平台对接配置</h1>
      <p className="intro">首次接入不依赖平台登录。配置修改需要 DSH 部署管理员认证。</p>
      {configuration === undefined ? <form className="auth-panel" onSubmit={(event) => { void authenticate(event) }}
        method="post" action="/platform-setup/auth" aria-labelledby="auth-title">
        <h2 id="auth-title">部署管理员认证</h2>
        <label htmlFor="owner-token">DSH 启动令牌（必填）</label>
        <input id="owner-token" name="token" type="password" required autoComplete="current-password"
          value={token} onChange={(event) => { setToken(event.target.value) }} aria-describedby="token-help" />
        <p id="token-help">从本次 DSH 启动认证链接中取得 token。不是平台账户密码，也不是 Gateway Token。</p>
        <button type="submit" disabled={busy}>{busy ? '正在认证…' : '管理员认证'}</button>
      </form> : <div className="editor-panel"><OperationsPlatformSection t={translate} usePlatforms={usePlatforms} savePlatforms={savePlatforms} /></div>}
      <p role="status" aria-live="polite">{status}</p>
    </section>
  </main>
}

const root = document.getElementById('root')
if (root === null) { throw new Error('Missing platform setup root') }
if (window.matchMedia('(prefers-color-scheme: dark)').matches) { document.body.setAttribute('data-ds-dark-theme', '') }
createRoot(root).render(<PlatformSetup />)
