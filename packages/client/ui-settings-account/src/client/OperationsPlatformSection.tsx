/** Operations platform list editor mounted as a settings section. */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OperationsPlatformsFormValue } from '../operations-platform.ts'
import type { AccountKey } from './locales.ts'
import { DEFAULT_OPERATIONS_PLATFORMS, operationsPlatformsFromJson, type OperationsPlatformConfig, type OperationsPlatformsConfig } from '../operations-platform.ts'
import css from './OperationsPlatformSection.module.css'

/** Composed settings section props. */
export interface OperationsPlatformSectionProps {
  usePlatforms: <T>(select: (snapshot: ConfigFormSnapshot<OperationsPlatformsFormValue>) => T) => T
  savePlatforms: (value: OperationsPlatformsConfig) => Promise<boolean>
  t: (key: AccountKey) => string
}

function validPlatforms(value: OperationsPlatformsConfig): boolean {
  const ids = value.operationsPlatforms.map(item => item.id)
  return ids.length > 0 && new Set(ids).size === ids.length && ids.includes(value.defaultPlatformId)
    && value.operationsPlatforms.every(item => item.id.trim() && item.name.trim() && /^https?:\/\//.test(item.loginUrl))
}

/** @param props - localized labels, live platform configuration, and persistence operations. @returns platform settings editor. */
export function OperationsPlatformSection({ usePlatforms, savePlatforms, t }: OperationsPlatformSectionProps) {
  const snapshot = usePlatforms(state => state)
  const stored = snapshot.value
    ? operationsPlatformsFromJson(snapshot.value.operationsPlatformsJson, snapshot.value.defaultPlatformId)
    : DEFAULT_OPERATIONS_PLATFORMS
  const [draft, setDraft] = useState<OperationsPlatformsConfig>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'saved' | 'failed' | 'invalid'>()
  const [checking, setChecking] = useState<string>()
  const [health, setHealth] = useState<Record<string, boolean>>({})
  const value = draft ?? stored
  const writable = !busy
  const check = async (platform: OperationsPlatformConfig) => {
    if (!platform.loginUrl) {
      setHealth({ ...health, [platform.id]: false })
      return
    }
    setChecking(platform.id)
    try {
      // 通过 DSH 代理调平台健康检查，验证平台地址真实可达
      const origin = new URL(platform.loginUrl).origin
      const response = await fetch('/api/platform-proxy/health', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin }),
        signal: AbortSignal.timeout(10000),
      })
      const result = await response.json().catch(() => undefined) as { status?: number } | undefined
      setHealth({ ...health, [platform.id]: response.ok && result?.status === 0 })
    } catch { setHealth({ ...health, [platform.id]: false }) }
    finally { setChecking(undefined) }
  }
  const update = (id: string, patch: Partial<OperationsPlatformConfig>) => {
    setNotice(undefined)
    setDraft({
      defaultPlatformId: value.defaultPlatformId,
      operationsPlatforms: value.operationsPlatforms.map(item => item.id === id ? { ...item, ...patch } : item),
    })
  }
  const remove = (id: string) => {
    const operationsPlatforms = value.operationsPlatforms.filter(item => item.id !== id)
    setNotice(undefined)
    setDraft({ operationsPlatforms, defaultPlatformId: operationsPlatforms[0]?.id ?? '' })
  }
  const add = () => {
    const id = `platform-${Date.now()}`
    setNotice(undefined)
    setDraft({ defaultPlatformId: value.defaultPlatformId, operationsPlatforms: [...value.operationsPlatforms, {
      id, name: '', loginUrl: '', ticketLoginUrl: '', healthUrl: '',
      inboundToken: '', workspaceName: '', accounts: [], agentPresets: [], managementUser: 'agentadm', enabled: true,
    }] })
  }
  const save = async () => {
    if (!validPlatforms(value)) { setNotice('invalid'); return }
    setBusy(true)
    setNotice(undefined)
    try {
      const accepted = await savePlatforms(value)
      if (accepted) { setNotice('saved') }
      else { setNotice('failed') }
    } catch {
      setNotice('failed')
    } finally { setBusy(false) }
  }
  return <section className={css.section} aria-label={t('operationsNav')}>
    <div className={css.intro}>
      <h2 className={css.title}>{t('operationsNav')}</h2>
      <p className={css.description}>{t('operationsDescription')}</p>
    </div>
    {value.operationsPlatforms.map(platform => <div className={css.card} key={platform.id}>
      <div className={css.cardHeader}>
        <label className={css.defaultChoice}>
          <input type="radio" name="default-platform" checked={value.defaultPlatformId === platform.id}
            onChange={() => {
              setNotice(undefined)
              setDraft({ defaultPlatformId: platform.id, operationsPlatforms: value.operationsPlatforms })
            }} />
          {t('operationsDefault')}
        </label>
        <Button variant="outline" disabled={busy} onClick={() => { remove(platform.id) }}>{t('operationsDelete')}</Button>
      </div>
      <div className={css.fields}>
        <label className={css.field}>{t('operationsId')}<input value={platform.id} readOnly /></label>
        <label className={css.field}>{t('operationsName')}<input value={platform.name} onChange={(e) => { update(platform.id, { name: e.target.value }) }} /></label>
        <label className={css.field}>{t('operationsLoginUrl')}<input value={platform.loginUrl} placeholder="https://adapter.example/api/login" onChange={(e) => { update(platform.id, { loginUrl: e.target.value }) }} /></label>
        <label className={css.field}>{t('operationsAuthToken')}<input type="password" value={platform.authToken ?? ''} placeholder="平台对接 Token" onChange={(e) => { update(platform.id, { authToken: e.target.value }) }} /></label>
        <label className={css.field}>{t('operationsInboundToken')}
          <input name="inboundToken" type="password" autoComplete="new-password" value={platform.inboundToken ?? ''}
            onChange={(e) => { update(platform.id, { inboundToken: e.target.value }) }} />
        </label>
        <label className={css.field}>{t('operationsWorkspace')}
          <input name="workspaceName" value={platform.workspaceName ?? platform.name}
            onChange={(e) => { update(platform.id, { workspaceName: e.target.value }) }} />
        </label>
        <label className={css.field}>{t('operationsAccounts')}
          <input name="accounts" value={(platform.accounts ?? []).join(',')} spellCheck={false}
            onChange={(e) => { update(platform.id, { accounts: e.target.value.split(',').map(item => item.trim()).filter(Boolean) }) }} />
        </label>
        <label className={css.field}>{t('operationsAgentPresets')}
          <input name="agentPresets" value={(platform.agentPresets ?? []).join(',')} spellCheck={false}
            onChange={(e) => { update(platform.id, { agentPresets: e.target.value.split(',').map(item => item.trim()).filter(Boolean) }) }} />
        </label>
        <label className={css.field}>{t('operationsManagementUser')}
          <input name="managementUser" value={platform.managementUser ?? 'agentadm'} autoComplete="off" spellCheck={false}
            onChange={(e) => { update(platform.id, { managementUser: e.target.value }) }} />
        </label>
        <label className={css.field}>
          <input name="enabled" type="checkbox" checked={platform.enabled !== false}
            onChange={(e) => { update(platform.id, { enabled: e.target.checked }) }} />
          {t('operationsEnabled')}
        </label>
      </div>
      <div className={css.healthRow}>
        <Button variant="outline" disabled={busy || !platform.loginUrl} onClick={() => { void check(platform) }}>
          {checking === platform.id ? t('operationsChecking') : t('operationsCheck')}
        </Button>
        {health[platform.id] !== undefined && <span className={health[platform.id] ? css.success : css.error} role="status">
          {t(health[platform.id] ? 'operationsCheckOk' : 'operationsCheckFailed')}
        </span>}
      </div>
    </div>)}
    <div className={css.actions}>
      <Button variant="outline" disabled={busy} onClick={add}>{t('operationsAdd')}</Button>
      <Button variant="primary" disabled={!writable} onClick={() => { void save() }}>{t('operationsSave')}</Button>
    </div>
    {notice && <p className={notice === 'saved' ? css.success : css.error} role="alert">{t(notice === 'saved' ? 'operationsSaved' : notice === 'invalid' ? 'operationsInvalid' : 'operationsSaveFailed')}</p>}
  </section>
}
