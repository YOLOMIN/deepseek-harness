import { MenuItemButton, IconApiOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
/** Open the reference from More without contributing a sidebar row. */
export function MenuEntry({ closeMenu,openPanel,t }:PropsRuntime<'settings.launcher.action'> & PropsLocale<'platformApiDocs'> & { openPanel:()=>void }) {
  return <MenuItemButton icon={<IconApiOutlineRegular size={16}/>} onSelect={()=>{closeMenu();openPanel()}}>{t('panel')}</MenuItemButton>
}
