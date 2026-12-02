import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { DiagnosisArchiveDialog, type DiagnosisArchiveFace, type DiagnosisArchiveRequest } from './DiagnosisArchive.tsx'
import { OperationsApprovalDock } from './OperationsApproval.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
declare global { interface Window { __DSH_PLATFORM_AUTH_ORIGIN__?: string } }
/** 智能运维控制台的侧边栏入口与六模块管理页面。 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { AuthenticatedConsole } from './AuthenticatedConsole.tsx'
import { AiopsPanelIcon } from './AiopsPanelIcon.tsx'
import { createAiopsAgentsFace } from './agents-face.ts'
import { createAiopsLogsFace } from './logs-face.ts'
import { createAiopsMemoryFace } from './memory-face.ts'
import { createAiopsSkillsFace } from './skills-face.ts'
import { createAiopsMcpFace } from './mcp-face.ts'
import { createAiopsRagFace } from './rag-face.ts'
import { setInitialTab, setLayoutService } from './initial-tab.ts'
import { en, NS, zh, type AiopsLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Aiops console copy. */
    'aiops': AiopsLocaleKey
  }
}

export { NS }

/** The id shared by the sidebar entry and the main panel it opens. */
export const PANEL_ID = 'aiops' as MainPanelId

/** Services required by the sidebar registration and the page. */
export const inject = ['slots', 'locale', 'layout', 'remote', 'remote.aiopsAgents', 'remote.aiopsLogs', 'remote.aiopsMemory', 'remote.aiopsSkills', 'remote.aiopsMcp', 'remote.aiopsRag', 'remoteAccess', 'workspaces', 'uiWorkspace']

/**
 * Contribute the aiops entry to the sidebar with the console page it opens.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-aiops: dictionaries')
  const t = ctx.locale.bind(NS)
  // Platform：布局服务写入模块级引用，供控制台页面"打开会话"时关闭自身面板回到会话主界面。
  setLayoutService(ctx.layout)
  if (window.__DSH_PLATFORM_AUTH_ORIGIN__ !== undefined) {
    const endpoint = new URL('/platform-auth/diagnosis', window.__DSH_PLATFORM_AUTH_ORIGIN__)
    ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock', id: 'operations-approval', order: 20,
      inject: sessionId => ({ request: async (action: string, solutionId?: string) => {
        const response = await fetch(endpoint.href, { method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, action, solutionId }) })
        const body = await response.json() as { result?: { ok?: boolean; value?: unknown } }
        if (!response.ok || body.result?.ok !== true) throw new Error('Operations approval rejected')
        return body.result.value
      } }),
    }, OperationsApprovalDock))
  }
  const faces = {
    agents: createAiopsAgentsFace(ctx),
    logs: createAiopsLogsFace(ctx),
    memory: createAiopsMemoryFace(ctx),
    skills: createAiopsSkillsFace(ctx),
    mcp: createAiopsMcpFace(ctx),
    rag: createAiopsRagFace(ctx),
  }
  const archiveRequest = createSnapshotStore<DiagnosisArchiveRequest | null>(null)
  async function archiveDiagnosis(sessionId: DiagnosisArchiveRequest['sessionId'], rating: 'accurate' | 'inaccurate'): Promise<void> {
    await faces.logs.archiveDiagnosis({ sessionId, rating })
  }
  function requestArchive(sessionId: DiagnosisArchiveRequest['sessionId']): Promise<void> | undefined {
    const permission = ctx.remoteAccess.source('session', sessionId, 'aiopsLogs/archive')
    if (!permission.getSnapshot()) return undefined
    if (archiveRequest.getSnapshot() !== null) return Promise.reject(new Error(t('archive.pending')))
    return new Promise<void>(function waitForEvaluation(resolve, reject) {
      function complete(): void { archiveRequest.set(null); resolve() }
      function cancel(): void { archiveRequest.set(null); reject(new DOMException(t('archive.cancel'), 'AbortError')) }
      archiveRequest.set({ sessionId, title: sessionId, complete, cancel })
    })
  }
  if (ctx.uiWorkspace?.registerArchiveHandler !== undefined) {
    ctx.effect(() => ctx.uiWorkspace.registerArchiveHandler(requestArchive), 'aiops: diagnosis archive handler')
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'diagnosis-evaluation', locale: NS,
      inject: (): DiagnosisArchiveFace => ({ hooks: { diagnosisArchive: archiveRequest }, archiveDiagnosis }),
    }, DiagnosisArchiveDialog))
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: () => faces,
  }, AuthenticatedConsole))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 20,
    label: () => t('panel'),
    locale: NS,
  }, AiopsPanelIcon))
  // Platform：平台入口页模块卡片跳转指定页签——账号认证Gateway经 pf_tab Cookie 携带目标页签，
  // 面板注册完成后延迟读取并清除 Cookie，打开控制台面板（会话管理跳转为会话主界面，不打开面板）。
  ctx.effect(() => {
    const m = /(?:^|;\s*)pf_tab=([a-z]+)/.exec(document.cookie)
    if (!m) return () => undefined
    document.cookie = 'pf_tab=; Path=/; Max-Age=0'
    const tab = m[1]
    if (!tab || tab === 'sessions') return () => undefined
    setInitialTab(tab)
    setTimeout(() => {
      try { ctx.layout.selectPanel(PANEL_ID) } catch { /* 面板未就绪时忽略，用户可手动打开 */ }
    }, 0)
    return () => undefined
  }, 'ui-aiops: initial tab')
}
