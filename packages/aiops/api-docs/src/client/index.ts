import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-typert-registry'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { MenuEntry } from './MenuEntry.tsx'
import { Page } from './Page.tsx'
import { gatewayEntries } from './catalog.ts'
import { NS, zh, en, type Key } from './locales.ts'
declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { platformApiDocs:Key } }
declare global { interface Window { __DSH_PLATFORM_AUTH_ORIGIN__?:string;__DSH_GATEWAY_ORIGIN__?:string } }
export const inject=['slots','locale','typert','layout']
/** Register an independent reference panel owned by this plugin lifetime. */
export function apply(ctx:Context):void {
  ctx.effect(()=>ctx.locale.register(NS,{ zh,en }),'api-docs: dictionaries')
  const face={
    readCatalog:()=>[...gatewayEntries(window.__DSH_GATEWAY_ORIGIN__??'http://127.0.0.1:3081',window.location.origin)],

  }
  const id='platform-api-docs' as MainPanelId
  ctx.slots.inject('main',()=>ctx.slots.register({ name:'main',key:id,locale:NS,inject:()=>face },Page))
  ctx.slots.inject('settings.launcher.action',()=>ctx.slots.register({ name:'settings.launcher.action',id,order:21,locale:NS,inject:()=>({ openPanel:()=>{ ctx.layout.selectPanel(id) } }) },MenuEntry))
}
